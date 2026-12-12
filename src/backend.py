import base64
import ctypes
import hashlib
import http.client
import json
import math
import os
import queue
import re
import subprocess
import threading
import time
import urllib.request
import urllib.error
from copy import deepcopy
from datetime import timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlsplit

from cad_modes import AUTO_CAD_MODE, CODEMODE_MODES
from bound_mcp import (AUTO_SEQUENCE, CODEMODE_GUIDANCE, CODEMODE_TOOLS, MCP_FALLBACK_GUIDANCE, codemode_fallback_reason,
                       codemode_reported_no_recipe, checked, passport_build_continuation, passport_step_write_error, payload,
                       recover_native_write, native_geometry_outcome)
from runtime_executables import installed_node, resolve_node_executable
from passport_recipe import (construction_passport_blockers, DIRECTED_BORE_PASSPORT_FIELDS,
                             DIRECTED_BORE_PASSPORT_GUIDANCE, DRAWING_PASSPORT_METHOD, passport_rule_questions)

from uuid import uuid4

from chat_system_rules import with_chat_system_rules
from progress import READY_REPLY_GUIDANCE
from api_tool_profiles import (AUTO_SEQUENCE_REQUEST, AUTO_SEQUENCE_SYSTEM, AUTO_SEQUENCE_TOOLS, COMPACT_SYSTEM, DRAWING_TASK, PASSPORT_SYSTEM, PASSPORT_UPDATE_FIELDS, PLAN_BUILD, PLAN_SYSTEM, PLAN_TASK, SLOT_EDIT_DEFINITION, SLOT_EDIT_ID,
    SLOT_EDIT_REQUEST, SLOT_EDIT_SYSTEM, SLOT_EDIT_TOOL, DISCOVERY_FOLLOWUP_TOOLS,
    completion_tools, described_operation_tools, is_bore_only_request, is_flash_next, operation_argument_issue, operation_context_issue, operation_guidance_for_model, project_pinned_write_tools, centered_blind_bore_spec, centered_through_bore_spec, offset_through_bore_spec, single_primitive_spec, starting_primitive,
    block_center_blind_bore_spec, cube_bore_missing_diameter, incomplete_bore_request, rectangular_bore_spec, sphere_request_clarification, use_compact_api_profile)
from support_build import SUPPORT_FIELDS, execute_support, parse_support_prompt
from drawing_diameter import (MODEL_RESIZE_TOOLS, add_end_diameter, change_model_bore,
                              edit_bushing_and_update_sheet, requested_bushing_resize,
                              requested_end_diameter, requested_model_bore_resize)
from drawing_layout_review import (AXIAL_SHEET_TOOLS, LAYOUT_TOOL, MODEL_SHEET_TOOLS,
                                   issue_axial_bushing_sheet, issue_model_sheet, requested_axial_bushing,
                                   requested_model_drawing)
from stepped_bushing import build_flange_pattern, build_stepped_bushing, parse_flange_pattern, parse_stepped_bushing
from sheet_development import sheet_development
from native_thread import (TOOLS as NATIVE_THREAD_TOOLS, THREAD_DEPTH_TOOLS, apply_native_blind_thread,
                           edit_native_thread_depth, explicit_native_thread, explicit_thread_depth_edit)
from machined_plate import execute_machined_plate, parse_machined_plate
from parametric_plate_edit import TOOLS as PARAMETRIC_PLATE_TOOLS, change_parametric_width, parse_parametric_plate_edit
from step_stock_edit import TOOLS as STEP_STOCK_TOOLS, drill_imported_stock, parse_imported_stock_hole
from profile_sweep import TOOLS as STRAIGHT_SWEEP_TOOLS, requests_straight_sweep, sweep_existing_profile
from profile_transition import TOOLS as PROFILE_TRANSITION_TOOLS, loft_existing_sections, requests_profile_transition
from side_blind_bore import TOOLS as SIDE_BORE_TOOLS, drill_side_blind_bore, parse_side_blind_bore
from open_stock_parts import build_fork, build_housing, parse_fork, parse_housing
from linear_bore_edit import TOOLS as LINEAR_BORE_TOOLS, edit_linear_bore_array, parse_linear_bore_edit
from cylinder_height_edit import TOOLS as CYLINDER_HEIGHT_TOOLS, change_cylinder_height, parse_cylinder_height
from edge_finish import (TOOLS as EDGE_FINISH_TOOLS, edge_finish_clarification, edge_finish_starter, finish_edge,
                         outer_edge_sides, parse_edge_finish, verify_finished_edge)
from second_drawing_section import TOOLS as SECOND_SECTION_TOOLS, add_second_section, requests_second_section
from drawing_view_edit import TOOLS as DRAWING_VIEW_EDIT_TOOLS, edit_drawing_views, parse_view_edit
from structured_build_plan import (TOOLS as STRUCTURED_PLAN_TOOLS, explicit_parameters,
                                   plan_schema, plan_steps, planned_operations, schema_arguments)
from plate_edit import MOVE_TOOLS, edit_plate_pocket_and_bore, move_datum_plate_bore, parse_datum_bore_move
from plate_build import (PLATE_RETRY, PLATE_SYSTEM, PLATE_TOOL, corner_plate_plan, execute_plate, matches_plate_arguments,
                         execute_compound_plate, execute_rectangular_cut_plate, parse_compound_plate,
                         parse_plate_prompt, parse_rectangular_cut_plate, plate_tool_definition)

ROOT = Path(__file__).resolve().parents[1]
CHECKED_PLAN_TOOL = 'tflex_execute_checked_plan'
CHECKED_PLAN_DEFINITION = {
    'name':CHECKED_PLAN_TOOL,
    'description':('Построить по проверенному плану через отдельные операции MCP. '
                   'Используйте только для запрошенного построения. Для просмотра плана достаточно предпроверки.'),
    'inputSchema':{'type':'object','additionalProperties':False,
                   'properties':{'plan_id':{'type':'string'}},'required':['plan_id']},
    'annotations':{'readOnlyHint':False},
}
DATA = Path(os.environ.get('LOCALAPPDATA', str(ROOT))) / 'TflexAssistant'
DATA.mkdir(parents=True, exist_ok=True)


def completion_endpoint(settings):
    endpoint = settings['url'].rstrip('/') + '/chat/completions'
    if not endpoint.startswith(('https://', 'http://localhost:', 'http://127.0.0.1:')):
        raise ValueError('Используйте HTTPS либо локальный адрес')
    return endpoint


def shokin_completion_options(model):
    if model.strip().rsplit('/', 1)[-1].casefold() in ('shokin','shokin-medium'):
        return {'chat_template_kwargs': {'enable_thinking': False}}
    return {}


class NoProbeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def check_api_connection(settings):
    if not settings.get('model'):
        raise RuntimeError('Укажите модель на вкладке «Подключение».')
    endpoint = completion_endpoint(settings)
    headers = {'Content-Type': 'application/json'}
    if settings.get('api_key'):
        headers['Authorization'] = 'Bearer ' + settings['api_key']
    body = {'model': settings['model'], 'messages': [{'role': 'user', 'content': 'Reply with OK.'}],
            'stream': False, 'tools': [{'type': 'function', 'function': {
                'name': 'connection_check', 'description': 'Connection check.',
                'parameters': {'type': 'object', 'properties': {}}}}], 'tool_choice': 'none'}
    check_tools = is_flash_next(settings['model'])
    if check_tools:
        body['messages'][0]['content'] = 'Call connection_check with an empty JSON object. Use the tool call, with no prose.'
        body.update(tool_choice='auto',stream=True,temperature=0,max_tokens=256)
    body.update(shokin_completion_options(settings['model']))
    request = urllib.request.Request(endpoint, json.dumps(body).encode('utf-8'), headers)
    try:
        with urllib.request.build_opener(NoProbeRedirect()).open(request, timeout=45 if check_tools else 20) as response:
            if check_tools:
                try:
                    message,_ = api_response(response,lambda _event:None,'probe',
                                             preserve_reasoning=True,max_bytes=1024*1024)
                    calls = message.get('tool_calls') or []
                    if (len(calls)!=1 or calls[0]['function']['name']!='connection_check'
                            or json.loads(calls[0]['function']['arguments'])!={}):
                        raise ValueError
                except (AttributeError, KeyError, TypeError, ValueError):
                    raise RuntimeError('API отвечает, но не вернул структурированный вызов инструмента. '
                                       'Проверьте поддержку tool_calls и разбор потокового ответа на сервере.') from None
            else:
                data = json.loads(response.read(1024 * 1024))
                message = data['choices'][0]['message']
                if not isinstance(message,dict) or not message.get('content'):
                    raise ValueError
    except urllib.error.HTTPError as error:
        raise RuntimeError(f'API вернул HTTP {error.code}. Проверьте адрес, ключ и модель.') from None
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        raise RuntimeError('API не подтвердил соединение. Проверьте адрес, сеть и модель.') from None

def drain(stream):
    for _ in stream:
        pass

class Blob(ctypes.Structure):
    _fields_ = [('size', ctypes.c_uint32), ('data', ctypes.POINTER(ctypes.c_ubyte))]

def secret(value, decrypt=False):
    raw = base64.b64decode(value) if decrypt else value.encode('utf-8')
    buf = ctypes.create_string_buffer(raw)
    src = Blob(len(raw), ctypes.cast(buf, ctypes.POINTER(ctypes.c_ubyte)))
    dst = Blob()
    fn = ctypes.windll.crypt32.CryptUnprotectData if decrypt else ctypes.windll.crypt32.CryptProtectData
    if not fn(ctypes.byref(src), None, None, None, None, 1, ctypes.byref(dst)):
        raise ctypes.WinError()
    try:
        result = ctypes.string_at(dst.data, dst.size)
        return result.decode('utf-8') if decrypt else base64.b64encode(result).decode()
    finally:
        ctypes.windll.kernel32.LocalFree(dst.data)

class Mcp:
    """Persistent JSONL client; pending replies are routed by ID."""
    def __init__(self, settings):
        env=dict(os.environ)
        env['TFLEX_PID']=str(settings['tflex_pid'])
        executable = resolve_node_executable(settings.get('node', settings.get('host')))
        self.proc=subprocess.Popen([executable,str(ROOT/'mcp'/'engineer-server.mjs')],
            stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
            encoding='utf-8',env=env,shell=False,creationflags=subprocess.CREATE_NO_WINDOW)
        self.counter=0;self.pending={};self.guard=threading.RLock();self.writer=threading.Lock();self.dead=False
        threading.Thread(target=self.read,daemon=True).start()
        threading.Thread(target=drain,args=(self.proc.stderr,),daemon=True).start()
        self.call('initialize',{'protocolVersion':'2025-06-18','capabilities':{},'clientInfo':{'name':'TflexAssistant','version':'0.1.0'}})
        self.write({'jsonrpc':'2.0','method':'notifications/initialized'})
        self.tools=self.call('tools/list',{})['tools']
    def read(self):
        try:
            for line in self.proc.stdout:
                try: reply=json.loads(line)
                except ValueError: continue
                with self.guard: target=self.pending.get(reply.get('id'))
                if target:target.put(reply)
        finally:
            self.dead=True
            with self.guard:
                for q in self.pending.values():q.put({'fatal':'MCP завершился; исход текущей операции следует проверить.'})
    def write(self,message):
        with self.writer:
            if self.dead:raise RuntimeError('MCP завершился')
            self.proc.stdin.write(json.dumps(message,ensure_ascii=False)+'\n');self.proc.stdin.flush()
    def call(self,method,params,*,timeout=150):
        with self.guard:
            self.counter+=1;key=self.counter;waiting=queue.Queue();self.pending[key]=waiting
        try:
            self.write({'jsonrpc':'2.0','id':key,'method':method,'params':params})
            reply=waiting.get(timeout=timeout)
            if 'fatal' in reply:raise RuntimeError(reply['fatal'])
            if 'error' in reply:raise RuntimeError(str(reply['error']))
            return reply.get('result',{})
        finally:
            with self.guard:self.pending.pop(key,None)
    def close(self):
        if self.proc.poll() is None:
            try:self.proc.stdin.close()
            except OSError:pass
            try:self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:self.proc.kill();self.proc.wait(timeout=5)
        for stream in (self.proc.stdout,self.proc.stderr):stream.close()

SYSTEM = (ROOT / "mcp" / "building-instructions.txt").read_text(encoding="utf-8").strip()
SYSTEM += "\nВ этом чате экземпляр подключает интерфейс. При необходимости смены цели используй выбор документа в интерфейсе."
SYSTEM += ("\nСначала попробуй вывести недостающие данные из видов и размерных цепочек. Если обязательный размер остаётся неизвестен и пользователь не разрешил допущения, задай один вопрос с меткой [УТОЧНЕНИЕ]. "
           "В следующем сообщении пользователь ответит на него в рамках того же задания. "
           "Если нужно явно закрепить открытую модель или чертёж за заданием, закончи сообщение "
           "меткой [ВЫБОР_ДОКУМЕНТА] и коротким запросом выбора. Интерфейс покажет кнопку выбора документа. "
           "Разрешения MCP обрабатывает интерфейс. Сохраняй паспорт перед построением по чертежу "
           "и сообщай фактическую причину, если инструмент сохранения не сработал. "
           "Для оформления уже созданного листа подбирай контуры по нативным данным вида и наноси размеры "
           "отдельными операциями add_end_diameter_dimension, add_end_linear_dimension, "
           "add_section_linear_dimension и add_section_between_dimension. Проверяй значения, связи и расположение на листе. "
           "После последней операции построения измерь существенные размеры через tflex_measure. "
           "Сохраняй модель по просьбе пользователя. После выполнения задания дай итог без вопроса.")

STABLE_READ_TOOLS = {
    'tflex_get_context','tflex_measure','tflex_list_faces','tflex_list_edges','tflex_sample_material','tflex_get_drawing_passport',
    'tflex_find_operations','tflex_describe_operation','tflex_describe_operations',
    'tflex_find_build_routes','tflex_find_recipe_stages','tflex_describe_recipe','tflex_read_drawing_region_ocr',
    'tflex_prepare_passport_build_plan',
}


def stable_read_count(history, name, args, document, text):
    pin = confirmed_document({'document':document})
    signature = (pin,name,json.dumps(args,sort_keys=True,separators=(',',':')))
    digest = hashlib.sha256(text.encode()).digest()
    previous,count = history.get(signature,(None,0))
    count = count+1 if previous==digest else 1
    history[signature] = digest,count
    return count


def compact_mutation_result(data):
    # Full rollback snapshots and ownership are retained by the bound MCP journal.
    result = {key:value for key,value in data.items() if key not in ('rollback_before', 'ownership')}
    measurements = data.get('measurements')
    if not isinstance(measurements,dict):
        return result
    model = measurements.get('model')
    if isinstance(model,dict) and model.get('before') is not None and result.get('before')==model['before']:
        result.pop('before',None)
    if result.get('before_selected') == {key:(measurements.get(key) or {}).get('before') for key in ('target','tool')}:
        result.pop('before_selected',None)
    return result


def tool_payload(result, *, compact=False, name='', args=None, published_operations=None):
    from recovery import recovery
    if 'structuredContent' in result:
        data = result['structuredContent']
        if (compact and isinstance(data,dict) and not result.get('isError') and
                name in ('tflex_get_drawing_passport','tflex_save_drawing_passport') and
                isinstance(data.get('body'),dict) and isinstance(data.get('audit'),dict)):
            # The stored passport repeats its submitted features and views inside the audit.
            # Keep one canonical copy, plus all sources and actionable inspection results.
            audit = dict(data['audit'])
            for key in ('features','passport'):
                audit.pop(key,None)
            if (audit.get('automatic_review') or {}).get('targets'):
                audit.pop('unclassified_regions',None)
            data = {**data,'audit':audit}
        elif compact and isinstance(data, dict) and not result.get('isError') and data.get('status') == 'succeeded':
            if name == 'tflex_read_drawing_region_ocr':
                # Cache and timing provenance belongs in the journal. It does not make an OCR reading new.
                data = {key:value for key,value in data.items() if key!='cached'}
                if isinstance(data.get('ocr'),dict) and 'elapsed_ms' in data['ocr']:
                    data['ocr'] = {key:value for key,value in data['ocr'].items() if key!='elapsed_ms'}
            if published_operations:
                data = operation_guidance_for_model(name, data, published_operations)
            elif name == 'tflex_get_context' and data.get('tower_slot_research_editing'):
                keys = ('status', 'document', 'tower_slot_research_editing', 'native_mass_properties')
                data = {key: data[key] for key in keys if key in data}
            elif name == 'tflex_measure' and data.get('context'):
                data = {**data, 'context': {'document': data['context'].get('document')}}
            elif name == 'tflex_run' and (args or {}).get('id') == 'test_resize_tower_slot':
                keys = ('status', 'operation_id', 'measurement', 'tower_slot_drawing_evidence', 'document_after')
                data = {key: data[key] for key in keys if key in data}
            elif name == 'tflex_run' and not str((args or {}).get('id','')).startswith('recipe:'):
                data = compact_mutation_result(data)
            elif name == 'tflex_next_build_step' and data.get('passport_plan') is True:
                completed=data.get('completed') or []
                data={**data,'completed':completed[-1:],'completed_count':len(completed)}
        if isinstance(data, dict) and (result.get('isError') or data.get('status') in
                ('failed','partial','outcome_unknown','committed_unverified','verification_failed')):
            kind, summary, action = recovery(data.get('error'), status=data.get('status'),
                operation_id=(data.get('failed_operation_id') if data.get('status') in
                              ('committed_unverified','verification_failed') else None)
                or data.get('operation_id') or (args or {}).get('operation_id'),
                rollback=data.get('rollback'))
            failure = data.get('error')
            if (kind in ('unknown','arguments') and name=='tflex_run' and (args or {}).get('id')=='hole'
                    and data.get('status')=='failed' and isinstance(failure,dict)
                    and failure.get('message')=='PARAMETRIC_SKETCH_ORTHOGONAL_EXTRUSION_REQUIRED'):
                kind,summary,action = (
                    'offset_bore_route',
                    'В текущем теле нельзя задать смещение напрямую через hole.',
                    'Перечитай актуальное тело и ревизию через tflex_get_context. '
                    'Используй существующую заготовку. Создай отдельный цилиндр-резец в указанной точке, '
                    'вычти его через boolean Subtract, затем проверь центр, диаметр и выходы отверстия.',
                )
            if kind != 'unknown':
                data = {**data, 'recovery': {'kind':kind, 'summary':summary, 'action':action}}
        return json.dumps(data, ensure_ascii=False, separators=(',', ':') if compact else None)
    blocks = [b.get('text','') for b in result.get('content',[]) if b.get('type') == 'text']
    return '\n'.join(blocks)


def verified_primitive_text(measurement, size, center):
    if measurement.get('valid') is not True or measurement.get('body_count')!=1:
        return None
    for key,expected in (
            ('size_mm',size), ('min_mm',[x-l/2 for x,l in zip(center,size)]),
            ('max_mm',[x+l/2 for x,l in zip(center,size)])):
        values = measurement.get(key)
        if (not isinstance(values,list) or len(values)!=3 or
                any(type(value) not in (int,float) or not math.isclose(value,want,abs_tol=.001,rel_tol=0)
                    for value,want in zip(values,expected))):
            return None
    dimensions = ' × '.join(format(n,'.8g').replace('.',',') for n in size)
    return 'Построено одно тело. T-FLEX подтвердил габариты '+dimensions+' мм.'


def confirmed_document(data):
    document = data.get('document') or {}
    if not isinstance(document,dict):
        return None
    identifier = document.get('document_id')
    revision = document.get('revision')
    if isinstance(identifier,str) and identifier and type(revision) is int and revision >= 0:
        return identifier, revision


def prior_packet_needed(steps, keys):
    if not isinstance(steps,list) or any(not isinstance(step,dict) for step in steps):
        return False
    local = {step['key'] for step in steps if isinstance(step.get('key'),str)}

    def uses_prior(value):
        if isinstance(value,list):
            return any(uses_prior(item) for item in value)
        if isinstance(value,dict):
            binding=value.get('$step')
            return (isinstance(binding,str) and binding in keys and binding not in local
                    or any(uses_prior(item) for item in value.values()))
        return False

    return any(uses_prior(step.get('args')) for step in steps)


def current_operation_ref(ref, document):
    return (isinstance(ref,dict) and ref.get('kind')=='operation' and type(ref.get('id')) is int
            and (ref.get('document_id'),ref.get('revision'))==document)


def focused_edit_operations(snapshot,pin):
    if not snapshot or snapshot.get('status')!='succeeded' or confirmed_document(snapshot)!=pin:
        return None
    operations=snapshot.get('operations')
    if not isinstance(operations,list) or not 1<=len(operations)<=12:
        return None
    if any(not isinstance(row,dict) or not current_operation_ref(row.get('ref'),pin) or
           type(row.get('top_level')) is not bool or not isinstance(row.get('type'),str)
           for row in operations):
        return None
    return [{key:row[key] for key in ('type','top_level','ref','name') if key in row}
            for row in operations]


_FOCUSED_VOLUME_FIELDS = frozenset(('volume_mm3','volume_delta_mm3','tolerance_mm3'))


def focused_edit_tool(tool,request):
    if 'operation_id' not in tool or re.search(r'\bобъ[её]м\w*|\bvolume\b|(?:мм|mm)\s*[³3]',request,re.I):
        return tool
    schema=tool['inputSchema']
    properties=schema.get('properties',{})
    expected=properties.get('expected') or {}
    checks=expected.get('properties',{})
    if not _FOCUSED_VOLUME_FIELDS.intersection(checks) or _FOCUSED_VOLUME_FIELDS.intersection(expected.get('required',())):
        return tool
    return {**tool,'omit_expected_volume':True,'inputSchema':{**schema,'properties':{**properties,
        'expected':{**expected,'properties':{key:value for key,value in checks.items()
                                            if key not in _FOCUSED_VOLUME_FIELDS}},
    }}}


def geometry_read_ref(reference, snapshot, document):
    """Complete a document-only reference from one current native result."""
    if (not isinstance(reference,dict) or reference.keys()!={'document_id','revision'}
            or not isinstance(snapshot,dict) or snapshot.get('status')!='succeeded'
            or confirmed_document({'document':reference})!=document
            or confirmed_document(snapshot)!=document):
        return None
    operations = snapshot.get('operations')
    if not isinstance(operations,list) or any(
            not isinstance(row,dict) or type(row.get('top_level')) is not bool for row in operations):
        return None
    targets = [row.get('ref') for row in operations if row['top_level']]
    if len(targets)==1 and current_operation_ref(targets[0],document):
        return dict(targets[0])


def cylinder_entry(faces, axis, entry, steps):
    profile = [face for face in faces if len(face.get('cylinder_axis') or [])==3]
    if len(profile)!=1:
        return None
    cylinder = profile[0]
    index = 'XYZ'.index(axis)
    direction = cylinder['cylinder_axis']
    low,high = cylinder.get('min_mm') or [],cylinder.get('max_mm') or []
    diameter = cylinder.get('cylinder_diameter_mm') or 0
    if (len(low)==len(high)==3 and math.isclose(abs(direction[index]),1,abs_tol=1e-7,rel_tol=0)
            and low[index]<high[index]
            and (entry is None or math.isclose(high[index],entry,abs_tol=.001,rel_tol=0))
            and all(0<width<diameter and (depth is None or 0<depth<high[index]-low[index])
                    for width,depth in steps)
            and all(left[0]>right[0] and left[1]<right[1] for left,right in zip(steps,steps[1:]))):
        return cylinder


def centered_bore_features(cylinder, axis, steps):
    low,high = cylinder['min_mm'],cylinder['max_mm']
    bottom = list(high)
    bottom['XYZ'.index(axis)] = low['XYZ'.index(axis)]
    return [{'feature_id':'stock','checks':[
        {'kind':'bounds','expected':{'min_mm':low,'max_mm':high}},
        {'kind':'face','expected':{'surface_type':'CylinderSurface','min_mm':low,'max_mm':high}},
        {'kind':'face','expected':{'surface_type':'PlaneSurface','min_mm':low,'max_mm':bottom}},
    ]}, *centered_bore_checks(low,high,axis,steps)]


def centered_bore_checks(low, high, axis, steps):
    index = 'XYZ'.index(axis)
    transverse = [i for i in range(3) if i!=index]
    center = [(low[i]+high[i])/2 for i in transverse]
    top = high[index]
    features = []
    for i,(diameter,depth) in enumerate(steps):
        through = depth is None
        floor = low[index] if through else high[index]-depth
        checks = [{'kind':'bore_axis','expected':{'axis':axis,'center_uv_mm':center,'diameter_mm':diameter,
            'axial_span_mm':[floor,top],'void_below':through or i+1<len(steps),'void_above':True}}]
        if not through:
            plane_min,plane_max = list(low),list(high)
            plane_min[index] = plane_max[index] = floor
            for k,value in zip(transverse,center):
                plane_min[k],plane_max[k] = value-diameter/2,value+diameter/2
            checks.append({'kind':'face','expected':{'surface_type':'PlaneSurface',
                                                    'min_mm':plane_min,'max_mm':plane_max}})
        features.append({'feature_id':f'bore_{i+1}','checks':checks})
        top = floor
    return features


def has_printed_passport_draft(content):
    if not isinstance(content, str):
        return False
    raw = content.strip()
    blocks = re.findall(r'```(?:json)?[ \t]*\r?\n(.*?)\r?\n```', raw, re.S)
    if raw.startswith('{'):
        blocks.append(raw)
    return any(re.match(r'\s*\{', block)
               and all(re.search(rf'"{name}"\s*:', block) for name in PASSPORT_UPDATE_FIELDS)
               for block in blocks)


def text_tool_name(content, *, embedded=False):
    """Recognize a tool-shaped reply without interpreting its arguments."""
    if not isinstance(content, str):
        return None
    raw = content.strip()
    if raw.startswith('```xml') and raw.endswith('```'):
        xml_text = raw[6:-3].strip()
    else:
        xml_text = raw
    if re.fullmatch(r'<tool_response>.*?</tool_response>',xml_text,re.S):
        return 'tool_response'
    wrapper = re.fullmatch(r'<tool_calls>\s*(.*?)\s*</tool_calls>',xml_text,re.S)
    direct = re.fullmatch(r'<(tflex_[a-z0-9_]+)\b[^<>]*/\s*>',wrapper[1] if wrapper else xml_text)
    if direct:
        return direct[1]
    if re.match(r'<(?:xml|call|tool_call)>', xml_text):
        name = re.search(r'(?:<function_name>\s*|<function\s+name=[\x22\x27])(tflex_[a-z0-9_]+)\b', xml_text)
        if name:
            return name[1]
    blocks = re.findall(r'```(?:json)?[ \t]*\r?\n(.*?)\r?\n```',raw,re.S) if embedded else []
    if raw.startswith(('```json\n', '```\n')) and raw.endswith('\n```'):
        blocks.append(raw.split('\n', 1)[1].rsplit('\n', 1)[0])
    elif raw.startswith(('{','[')):
        blocks.append(raw)
    for block in blocks:
        try:
            command = json.loads(block)
        except ValueError:
            # Some providers print an array of commands with unquoted example values.
            match = re.match(r'\s*(?:\[\s*)?\{\s*"(?:name|function_name|function)"\s*:\s*'
                             r'"(tflex_[a-z0-9_]+)"\s*,\s*"arguments"\s*:', block)
            if match:
                return match[1]
            continue
        for item in command if isinstance(command,list) else [command]:
            if isinstance(item, dict) and 'arguments' in item:
                name = item.get('function_name') or item.get('function') or item.get('name')
                if isinstance(name, str) and name.startswith('tflex_'):
                    return name
    return None


class BuildPlanMaterialMismatch(RuntimeError):
    def __init__(self, detail, repair_candidate):
        super().__init__(detail)
        self.repair_candidate = repair_candidate


class BuildStepOutcomeUnknown(RuntimeError):
    pass


class PassportProviderStalled(RuntimeError):
    """The provider stopped making progress on the dedicated passport turn."""


class PassportPassExhausted(PassportProviderStalled):
    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


class VisionPassportPass:
    """Limit automatic reading and rewriting before a build or user clarification."""
    def __init__(self, *, round_limit=6, completed_rounds=0, request_seconds=75,
                 checkpoint_first_write=False, evidence_driven=False, limit_requests=False):
        self.request_seconds = request_seconds
        self.checkpoint_first_write = checkpoint_first_write
        self.checkpoint_revision = None
        self.evidence_driven = evidence_driven
        self.limit_requests = limit_requests
        self.evidence = set()
        self.request_evidence = None
        self.format_repair_offered = False
        self.deadline = None if evidence_driven else time.monotonic() + 120
        self.round_limit = round_limit
        self.rounds = completed_rounds
        self.writes = 0
        self.inspections = set()
        self.inspected_regions = []

    def check_time(self):
        if self.deadline is not None and time.monotonic() >= self.deadline:
            raise PassportPassExhausted('time_budget')

    @property
    def remaining_requests(self):
        if self.evidence_driven and not self.limit_requests:
            return None
        return max(0, self.round_limit - self.rounds)

    def check_request_budget(self):
        self.check_time()
        if self.remaining_requests == 0:
            raise PassportPassExhausted('provider_rounds')

    def start_request(self, cancelled):
        self.check_request_budget()
        if self.evidence_driven:
            if self.request_evidence == len(self.evidence):
                raise PassportPassExhausted('no_new_evidence')
            self.request_evidence = len(self.evidence)
        self.rounds += 1
        deadline = time.monotonic() + self.request_seconds
        if self.deadline is not None:
            deadline = min(self.deadline, deadline)
        return PassportRequestWindow(cancelled, deadline,
                                     quick=self.evidence_driven or self.round_limit==2)

    def allow_inspection(self, tool, args):
        if self.evidence_driven:
            if tool == 'tflex_analyze_drawing':
                return False  # This pass starts with OCR from the prepared passport.
            args = {key: value for key, value in args.items() if key != 'revision'}
            box = args.get('box')
            if isinstance(box, list) and len(box) == 4 and all(type(value) is int for value in box):
                x, y, width, height = box
                region_key = (tool, json.dumps({key: value for key, value in args.items() if key != 'box'},
                                               sort_keys=True))
                for previous, (left, top, w, h) in self.inspected_regions:
                    intersection = (max(0, min(x+width, left+w)-max(x, left)) *
                                    max(0, min(y+height, top+h)-max(y, top)))
                    if previous == region_key and intersection and intersection >= .9 * max(width*height, w*h):
                        return False
                self.inspected_regions.append((region_key, box))
        key = (tool, json.dumps(args, sort_keys=True))
        if key in self.inspections or (not self.evidence_driven and len(self.inspections) >= 8):
            return False
        self.inspections.add(key)
        return True

    def record_evidence(self, tool, result, content=()):
        if not self.evidence_driven:
            return
        if tool == 'tflex_save_drawing_passport':
            body = result.get('body') or {}
            for view in (body.get('passport') or {}).get('views', ()):
                if view.get('reviewed') and view.get('kind') in ('view','section','detail'):
                    self.evidence.add(('view', view.get('id')))
            for feature in body.get('features', ()):
                for name, parameter in feature.get('parameters', {}).items():
                    if parameter.get('status') in ('confirmed', 'derived') and parameter.get('value') is not None:
                        self.evidence.add((feature['id'], name, json.dumps(parameter['value'], sort_keys=True)))
        elif tool in PASSPORT_INSPECTION_TOOLS and tool != 'tflex_drawing_passport_overlay':
            # An overlay can change when the model rewrites the passport. It is not source evidence.
            ocr = result.get('ocr') or {}
            observation = {
                'readings': [row.get('text') for row in ocr.get('candidates', ()) if row.get('text')],
                'annotations': ocr.get('annotations') or result.get('annotations'),
                'strokes': result.get('strokes'),
                'circles': result.get('circles'),
                'images': [hashlib.sha256(row['data'].encode()).hexdigest()
                           for row in content if row.get('type') == 'image' and row.get('data')],
            }
            if any(observation.values()):
                self.evidence.add((tool, hashlib.sha256(json.dumps(observation, sort_keys=True).encode()).hexdigest()))

    def allow_format_repair(self):
        if self.evidence_driven and not self.format_repair_offered:
            self.format_repair_offered = True
            self.evidence.add(('format_repair',))

    def before_write(self):
        self.check_time()
        if not self.evidence_driven and self.writes >= 3:
            raise PassportPassExhausted('passport_writes')
        self.writes += 1


class PassportRequestWindow:
    def __init__(self, cancelled, deadline, *, quick=False):
        self.cancelled = cancelled
        self.deadline = deadline
        self.quick = quick

    def is_set(self):
        return self.cancelled.is_set() or time.monotonic() >= self.deadline

    def wait(self, timeout):
        return self.cancelled.wait(max(0, min(timeout, self.deadline-time.monotonic()))) or self.is_set()


RECTANGULAR_PLATE_PASSPORT_GUIDANCE = (
    ' Для прямоугольной плиты с читаемыми сквозными отверстиями по нормали к плите: '
    'base с параметрами shape=rectangle, coordinate_basis=world_xyz, length, width, thickness, '
    'x_min, y_min, z_min. Если база CAD свободна, задай начало в нижнем углу заготовки '
    'и запиши систему координат и нули как derived с пояснением выбора начала. '
    'Для каждого hole_1, hole_2 и далее используй параметры axis=Z, mode=through, '
    'coordinate_basis=world_xy, diameter, x, y относительно той же базы. '
    'Если размер центра дан от другой грани или оси, пересчитай его и сохрани формулу. '
    'Для каждого confirmed заполни e.b: для числа рамка самой размерной надписи, '
    'а для формы, оси и сквозности рамка вида, разреза или выноски, где это видно.'
)

FAST_PASSPORT_GUIDANCE = (
    'Первый этап — базовый паспорт для прототипа. За один ответ укажи базу координат, '
    'наружную форму, габариты и читаемые размеры элементов, которые существенно меняют основное тело. '
    'Явную подпись используй только для её элемента и направления. Различай R, Ø, линейные размеры и допуски. '
    'Если мост пересверил неоднозначный OCR, используй согласованное чтение в указанной области. '
    'Сначала сверь все рабочие виды на сквозные и глухие отверстия, расточки и группы крепежа. '
    'По полосам разреза и окружностям запиши подтверждённые размеры отверстий до вопроса. '
    'У одинаковых отверстий запиши диаметр, количество и размещение одной группой. '
    'Окружность без разреза может быть выступом: не назначай ей глубину или сквозное исполнение без источника. '
    'Если не хватает глубины, оси или привязки, спроси только этот параметр. Не проси перечислить отверстия. '
    'При конфликте без подтверждения оставь один существенный пробел. '
    'Отложи мелкие фаски, резьбы, обозначения и проверку оформления на досверку, если они '
    'не определяют основную форму. Отложенные признаки перечисли кратко. '
    'В первом ответе с достаточными размерами вызови tflex_save_drawing_passport сразу: '
    'сохрани подтверждённую заготовку и читаемые элементы. Остальное отметь для последующей сверки. '
    'Для прямоугольной заготовки используй feature id=base, shape=rectangle и length, width, thickness в мм. '
    'Укажи проверенные виды и для каждого габарита сохрани источник в source_requirements, '
    'привязав его к параметру через requirement_ids. Вырезы и другие операции описывай отдельно. '
    'Для досверки назови спорный параметр и прочитай только нужный фрагмент или другой вид. '
    'Если фрагмент уже прочитан и новой опоры нет, используй сохранённые данные и собери пропуски в один вопрос. '
    'Ответ верни сразу в схеме паспорта. Поясняй только необходимое для источника или допущения. '
) + ' ' + DRAWING_PASSPORT_METHOD + RECTANGULAR_PLATE_PASSPORT_GUIDANCE

class InitialPassportRequests:
    """Count actual provider requests across all quick text-passport helpers."""
    def __init__(self, cancelled):
        self.cancelled = cancelled
        self.requests = VisionPassportPass(round_limit=2)
        self.is_set = cancelled.is_set
        self.wait = cancelled.wait

    def start_request(self):
        try:
            return self.requests.start_request(self.cancelled)
        except PassportPassExhausted as error:
            raise PassportDraftBlocked('Первичный разбор завершён. Использую готовую часть паспорта.') from error


PASSPORT_INSPECTION_TOOLS = frozenset({
    'tflex_analyze_drawing', 'tflex_drawing_fragment', 'tflex_drawing_passport_fragments',
    'tflex_read_drawing_region_ocr', 'tflex_read_drawing_strokes', 'tflex_drawing_passport_overlay',
    'tflex_ocr_with_model',
})


class PassportDraftBlocked(RuntimeError):
    def __init__(self,message,*,question=None):
        super().__init__(message)
        self.question=question


class ProviderStreamInterrupted(ValueError):
    """A model reply ended before the tool envelope was complete."""


class ProviderAnswerLimit(ValueError):
    def __init__(self, message, usage=None):
        super().__init__(message)
        self.usage = usage


class ProviderContextLimit(ValueError):
    def __init__(self):
        super().__init__('Провайдер отклонил запрос из-за длины контекста. '
                         'Уточните оставшийся шаг в текущей задаче. Выполненные операции доступны в журнале CAD.')


class ProviderRequestCancelled(RuntimeError):
    def __init__(self):
        super().__init__('Задание остановлено до обработки ответа API. Вызовы из этого ответа не выполнены.')


def without_repeated_attachments(messages):
    history = list(messages)
    later_images = set()
    for i in range(len(messages) - 1, -1, -1):
        message = messages[i]
        content = message.get('content')
        if message.get('role') != 'user' or not isinstance(content, list):
            continue
        images = set()
        parts = []
        changed = False
        for part in content:
            image = part.get('image_url') if part.get('type') == 'image_url' else None
            if not isinstance(image, dict) or not isinstance(image.get('url'), str) or not image['url'].startswith('data:image/'):
                parts.append(part)
                continue
            # Keep visually distinct requests for the same bytes (such as low and high detail).
            key = (image['url'], image.get('detail'))
            images.add(key)
            if key in later_images:
                parts.append({'type': 'text', 'text': '[Копия изображения приложена в более позднем сообщении.]'})
                changed = True
            else:
                parts.append(part)
        later_images.update(images)
        if changed:
            history[i] = {**message, 'content': parts}
    return history


def provider_context_limit(error):
    if not isinstance(error, dict):
        return False
    problem = error.get('error') or error
    if not isinstance(problem, dict):
        return False
    if any(problem.get(key) == 'context_length_exceeded' for key in ('code', 'type')):
        return True
    message = problem.get('message')
    return isinstance(message, str) and bool(re.search(
        r'maximum context length|context length exceeded|exceeds? (?:the )?context (?:window|length)',
        message, re.I))


def compact_snapshot_history(messages):
    snapshots = []
    pending = {}
    for index, message in enumerate(messages):
        if message.get('role') == 'assistant':
            pending = {call['id']: call['function']['name'] for call in message.get('tool_calls') or ()}
        elif message.get('role') == 'tool' and pending.pop(message.get('tool_call_id'), None) == 'tflex_get_context':
            try:
                value = json.loads(message.get('content', ''))
            except (TypeError, ValueError):
                continue
            if not isinstance(value, dict) or value.get('status') != 'succeeded' or 'operations' not in value:
                continue
            document = value.get('document') or {}
            if (isinstance(document, dict) and isinstance(document.get('document_id'), str)
                    and type(document.get('revision')) is int):
                snapshots.append((index, document['document_id'], document['revision']))
    history = list(messages)
    latest = {}
    for index, doc_id, revision in reversed(snapshots):
        if doc_id in latest and latest[doc_id] >= revision:
            history[index] = {**history[index], 'content': json.dumps({
                'status': 'superseded_context', 'document_id': doc_id, 'revision': revision,
                'use_revision': latest[doc_id],
                'message': 'Используй более свежий результат tflex_get_context в этой истории.',
            }, ensure_ascii=False)}
        else:
            latest[doc_id] = revision
    return history


def local_request_history(messages, limit=14000):
    if len(messages)<4:
        return messages
    head,exchanges=messages[:2],[]
    for message in messages[2:]:
        if message['role']=='tool' and exchanges and exchanges[-1][0].get('tool_calls'):
            exchanges[-1].append(message)
        else:
            exchanges.append([message])
    def size(items):
        return len(json.dumps(items,ensure_ascii=False,separators=(',',':')))
    total=size(head)
    selected=[]
    for exchange in reversed(exchanges):
        total+=size(exchange)
        if selected and total>limit:
            break
        selected.append(exchange)
    return [*head,*(message for exchange in reversed(selected) for message in exchange)]


LOCAL_CAD_TOOLS = frozenset((
    'tflex_run','tflex_get_context','tflex_measure','tflex_find_operations','tflex_describe_operation',
    'tflex_describe_operations','tflex_list_faces','tflex_list_edges',
))
LOCAL_REPLY_SYSTEM = (
    'Ты помощник T-FLEX CAD. Размеры в мм. Отвечай кратко. '
    'Для CAD действия используй только предоставленные tool_calls. Для простого действия используй одну операцию. '
    'Параметры бери из задания и актуального документа. Если обязательного размера или элемента нет, '
    'задай один вопрос с меткой [УТОЧНЕНИЕ]. Проверь результат вызова перед ответом. '
    'Не повторяй подтверждённую операцию. Сохраняй по запросу.'
)
LOCAL_TEXT_GREETING = re.compile(r'\s*(?:привет|здравствуй(?:те)?|добр(?:ое утро|ый день|ый вечер)|hello|hi)[!.?]*\s*',re.I)


def provider_retry_delay(error, retry):
    if retry>=2:return None
    if isinstance(error,urllib.error.HTTPError):
        if error.code not in (408,429,500,502,503,504):return None
        hint=error.headers.get('Retry-After','').strip() if error.headers else ''
        if not hint:return 1 << retry
        if hint.isascii() and hint.isdecimal():
            digits=hint.lstrip('0') or '0'
            if len(digits)>2:return None
            delay=int(digits)
        else:
            try:
                deadline=parsedate_to_datetime(hint)
                if deadline.tzinfo is None:
                    deadline=deadline.replace(tzinfo=timezone.utc)
                delay=max(0,deadline.timestamp()-time.time())
            except (ValueError,TypeError,OverflowError,OSError):
                return None
        return delay if delay<=10 else None
    if isinstance(error,urllib.error.URLError):
        error=error.reason
    if isinstance(error,(ProviderStreamInterrupted,TimeoutError,ConnectionResetError,
                         http.client.IncompleteRead,http.client.RemoteDisconnected)):
        return 1 << retry
    return None



OPERATION_STATUS_TOOLS = {'tflex_operation_status','tflex_operation_reconcile'}
_OPERATION_STATUS_REQUEST = re.compile(
    r'\b(?:tflex_operation_status|tflex_operation_reconcile|uuid)\b'
    r'|\b(?:статус|исход|результат)\s+(?:(?:предыдущ\w*|последн\w*|прерванн\w*|незаверш[её]нн\w*)\s+)?(?:операци\w*|вызов\w*)\b', re.I,
)
_OPERATION_UUID = re.compile(r'\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b',re.I)
_PREVIOUS_OPERATION_STATUS = re.compile(
    r'\s*(?:проверь|прочитай|покажи|уточни)\s+(?:статус|исход|результат)\s+'
    r'(?:последней|предыдущей)\s+операции'
    r'(?:\.\s*ответь\s+одной\s+фразой)?[.!?]?\s*', re.I,
)

class ApiAgent:
    def __init__(self, settings, approve, log, mcp=None, emit=None):
        self.settings, self.approve, self.log = settings, approve, log
        self.emit = emit or (lambda e: None)
        self.message_index = 0
        self.mcp = mcp
        self.owns_mcp = mcp is None
        self.needs_resume_context = False
        self.last_mutation_uuid = None
        self.last_native_request = None
        self.last_auto_sequence = None
        target=('\nЦелевой T-FLEX process_id='+settings['tflex_pid']+
            '. Этот экземпляр закреплён программой.') if settings.get('tflex_pid') else ''
        self.compact_tools = use_compact_api_profile(settings)
        self.local_flash_preset = bool(
            str(settings.get('model','')).casefold()=='qwen3.8-flash-next-iq2_xs'
            and urlsplit(settings.get('url','')).hostname in ('127.0.0.1','localhost','::1'))
        self.small_local_context = self.local_flash_preset
        self.local_task_id, self.local_task_start = None, 1
        guidance=getattr(mcp,'mode_instructions','')
        system = (LOCAL_REPLY_SYSTEM if self.small_local_context else COMPACT_SYSTEM if self.compact_tools else SYSTEM)
        system += '\n'+READY_REPLY_GUIDANCE
        self.compact_context_history = False
        self.messages = [{'role':'system','content':system+target+('\n'+guidance if guidance else '')}]
        if mcp and hasattr(mcp,'application_id'):
            self.messages[0]['content']+='\nПодключение уже выполнено. instance_id='+mcp.application_id

    def close(self):
        if self.mcp and self.owns_mcp: self.mcp.close()
        self.mcp = None

    def read_provider_response(self, request, item_id, cancelled):
        reply=queue.Queue()
        abandoned=threading.Event()
        preserve_reasoning=is_flash_next(self.settings['model'])

        def emit(record):
            if not abandoned.is_set():
                reply.put(('event',record))

        def receive():
            try:
                if abandoned.is_set():return
                with urllib.request.urlopen(request,timeout=180) as response:
                    if abandoned.is_set():return
                    result=api_response(response,emit,item_id,preserve_reasoning=preserve_reasoning,
                                        cancelled=abandoned)
            except Exception as error:
                if (isinstance(error, urllib.error.HTTPError) and error.code in (400, 413, 422)
                        and not abandoned.is_set()):
                    try:
                        problem = json.loads(error.read(16384))
                    except (OSError, ValueError):
                        problem = None
                    if provider_context_limit(problem):
                        error.close()
                        error = ProviderContextLimit()
                if abandoned.is_set():
                    if isinstance(error,urllib.error.HTTPError):
                        error.close()
                    return
                reply.put(('error',error))
            else:
                if not abandoned.is_set():
                    reply.put(('result',result))

        # Stopping the chat must not wait for a silent provider to finish reading from the socket.
        threading.Thread(target=receive,name='tflex-api-response',daemon=True).start()
        try:
            while not cancelled.is_set():
                try:
                    kind,value=reply.get(timeout=0.1)
                except queue.Empty:
                    continue
                if cancelled.is_set():
                    if kind=='error' and isinstance(value,urllib.error.HTTPError):
                        value.close()
                    break
                if kind=='event':
                    self.emit(value)
                elif kind=='error':
                    raise value
                else:
                    return value
            raise ProviderRequestCancelled()
        finally:
            abandoned.set()

    def request_completion(self, messages, tools, cancelled, *, response_schema=None, exact_tool=False, focused_edit=False):
        from progress import event

        if cancelled.is_set():
            raise RuntimeError('Остановлено перед следующим вызовом')
        history = without_repeated_attachments(messages)
        task_metrics=getattr(self.mcp,'task_metrics',None)
        if isinstance(task_metrics,dict) and task_metrics.get('locked_construction_passports'):
            history = [
                {**message,'content':[part for part in message['content'] if part.get('type')!='image_url']
                 or [{'type':'text','text':'[Исходный лист прочитан, размеры переданы в паспорте.]'}]}
                if message.get('role')=='user' and isinstance(message.get('content'),list) else message
                for message in history
            ]
        if self.small_local_context:
            history = local_request_history(compact_snapshot_history(history))
        if self.compact_context_history:
            history = compact_snapshot_history(history)
        if history and history[0]['role']=='system':
            history=[{**history[0],'content':with_chat_system_rules(history[0]['content'])},*history[1:]]
        else:
            history=[{'role':'system','content':with_chat_system_rules('')},*history]
        body = {'model':self.settings['model'], 'messages':history, 'tools':tools, 'stream':True}
        body.update(shokin_completion_options(self.settings['model']))
        if exact_tool and (len(tools)!=1 or response_schema is not None):
            raise ValueError('An exact tool request requires one tool and no response schema')
        answer_retried = False
        passport_draft = passport_inventory = passport_write = False
        response_name = (response_schema or {}).get('name')
        source_numbers = response_name == 'drawing_source_numbers'
        passport_review = response_name == 'drawing_passport_view_review'
        passport_checkpoint = response_name == 'drawing_passport_compact_checkpoint'
        quick_schema = (isinstance(cancelled,InitialPassportRequests) or
                        isinstance(cancelled,PassportRequestWindow) and cancelled.quick)
        names = [tool['function']['name'] for tool in tools]
        if self.small_local_context or quick_schema and is_flash_next(self.settings['model']):
            passport_group = names==['drawing_passport_group']
            passport_draft = passport_group or names in (['drawing_passport_draft'],['drawing_passport_compact_draft'])
            view_layout = names==['identify_drawing_views']
            passport_inventory = names==['inventory_drawing_features']
            passport_write = 'tflex_save_drawing_passport' in names
            passport_tokens = 32768
            max_tokens = (384 if view_layout else 1536 if passport_inventory
                          else 2048 if passport_group else passport_tokens if passport_draft or passport_write
                          else 2048 if response_schema else 1280 if focused_edit else 640 if tools else 256)
            body.update(temperature=0,max_tokens=max_tokens)
            if response_schema is None and (quick_schema or focused_edit or exact_tool or passport_draft or view_layout or passport_inventory or
                                            passport_write or len(names)==1 and names[0].startswith('tflex_op_')):
                body['chat_template_kwargs'] = {'enable_thinking':False}
            if exact_tool or passport_draft or view_layout or passport_inventory:
                body['tool_choice'] = {'type':'function','function':{'name':names[0]}}
        if 'tflex_save_drawing_passport' in names and is_flash_next(self.settings['model']):
            body.update(max_tokens=32768, chat_template_kwargs={'enable_thinking':False})
        prototype = len(tools)==1 and tools[0]['function']['name']=='read_axial_prototype'
        if prototype:
            body.update(temperature=0,max_tokens=768,tool_choice={
                'type':'function','function':{'name':'read_axial_prototype'}})
            if is_flash_next(self.settings['model']):
                body['chat_template_kwargs']={'enable_thinking':False}
        if response_schema is not None:
            body.update(stream=False, temperature=0, response_format={
                'type': 'json_schema', 'json_schema': response_schema})
            if source_numbers or passport_review or passport_checkpoint:
                body.update(max_tokens=512 if source_numbers else 768 if passport_review else 32768,
                            chat_template_kwargs={'enable_thinking':False})
        elif self.settings.get('include_stream_usage') is True:
            body['stream_options']={'include_usage':True}
        headers = {'Content-Type':'application/json'}
        key = self.settings.get('api_key','')
        if key:
            headers['Authorization'] = 'Bearer '+key
        request = urllib.request.Request(completion_endpoint(self.settings),json.dumps(body).encode(),headers)
        quick_pass = isinstance(cancelled, InitialPassportRequests)
        if quick_pass:
            cancelled = cancelled.start_request()
        attempts = 1 if prototype or isinstance(cancelled, PassportRequestWindow) else 3
        for retry in range(attempts):
            self.message_index += 1
            item_id = 'api-'+str(self.message_index)
            self.emit(event('provider_request',item_id=item_id,model=self.settings['model'],
                           max_tokens=body.get('max_tokens'),
                           offered_tools=[tool['function']['name'] for tool in tools]))
            started = time.perf_counter()
            completed = False
            delay = 0
            try:
                message,usage=self.read_provider_response(request,item_id,cancelled)
                completed=True
            except ProviderAnswerLimit as error:
                if error.usage is not None:
                    self.emit(event('usage',item_id=item_id,usage=error.usage,provider='API'))
                self.emit(event('provider_output_limit',item_id=item_id,max_tokens=body.get('max_tokens')))
                self.emit(event('message_superseded',item_id=item_id))
                if prototype or not self.small_local_context or passport_draft or passport_inventory or source_numbers or answer_retried or retry+1>=attempts or cancelled.is_set():
                    raise
                next_max_tokens = min(6144 if body.get('tool_choice') else 3072,body['max_tokens']*2)
                if next_max_tokens<=body['max_tokens']:
                    raise
                answer_retried = True
                body['max_tokens'] = next_max_tokens
                request = urllib.request.Request(completion_endpoint(self.settings),json.dumps(body).encode(),headers)
                self.emit(event('provider_retry',item_id=item_id,delay_s=0,reason='output_limit'))
            except ProviderContextLimit:
                self.emit(event('message_superseded',item_id=item_id))
                if cancelled.is_set():
                    raise ProviderRequestCancelled() from None
                if prototype or self.compact_context_history or retry+1>=attempts:
                    raise
                shortened = compact_snapshot_history(history)
                if shortened == history:
                    raise
                self.compact_context_history = True
                body['messages'] = shortened
                request = urllib.request.Request(completion_endpoint(self.settings),json.dumps(body).encode(),headers)
                self.emit(event('provider_context_compacted',item_id=item_id))
            except (urllib.error.URLError,ProviderStreamInterrupted,TimeoutError,ConnectionResetError,
                    http.client.IncompleteRead,http.client.RemoteDisconnected) as error:
                self.emit(event('message_superseded',item_id=item_id))
                if cancelled.is_set():
                    if isinstance(error,urllib.error.HTTPError):
                        error.close()
                    raise ProviderRequestCancelled() from error
                delay=provider_retry_delay(error,retry)
                if isinstance(error,urllib.error.HTTPError):
                    error.close()
                if delay is None or retry+1>=attempts:
                    raise
                self.emit(event('provider_retry',item_id=item_id,delay_s=delay,
                                http_status=error.code if isinstance(error,urllib.error.HTTPError) else None))
            except (ValueError,ProviderRequestCancelled) as error:
                self.emit(event('message_superseded',item_id=item_id))
                if (quick_pass and isinstance(error,ProviderRequestCancelled)
                        and not cancelled.cancelled.is_set()):
                    raise PassportDraftBlocked('Ответ превысил время первого прохода паспорта.') from error
                raise
            finally:
                self.emit(event('provider_response',item_id=item_id,completed=completed,
                                duration_s=time.perf_counter()-started))
            if completed:
                break
            if cancelled.wait(delay):
                raise RuntimeError('Остановлено перед повторным запросом к API.')
        if usage is not None:
            self.emit(event('usage',item_id=item_id,usage=usage,provider='API'))
        calls=[]
        for call in message.get('tool_calls') or ():
            function=call.get('function') or {}
            arguments=function.get('arguments')
            if isinstance(arguments,str):
                try:arguments=json.loads(arguments)
                except ValueError:pass
            calls.append({'id':call.get('id'),'tool':function.get('name'),'arguments':arguments})
        self.emit(event('model_choice',item_id=item_id,text=message.get('content'),tool_calls=calls))
        return item_id,message

    def request_schema_completion(self, messages, schema, description, cancelled):
        function_name = schema['name'] if is_flash_next(self.settings['model']) else None
        if not function_name:
            item_id,message = self.request_completion(messages, [], cancelled, response_schema=schema)
        else:
            tools = [{'type':'function','function':{
                'name':function_name,'description':description,'parameters':schema['schema'],
            }}]
            system = {**messages[0], 'content':messages[0]['content']+
                      ' Передай результат одним вызовом из tools. Не выводи JSON в тексте.'}
            item_id,message = self.request_completion([system,*messages[1:]], tools, cancelled)
        return item_id,message,function_name

    def read_axial_prototype(self, views, cancelled):
        from progress import event

        name='read_axial_prototype'
        deadline=time.monotonic()+55

        class Budget:
            def is_set(self):
                return cancelled.is_set() or time.monotonic()>=deadline

            def wait(self, timeout):
                return cancelled.wait(max(0,min(timeout,deadline-time.monotonic()))) or self.is_set()

        schema={'type':'object','additionalProperties':False,'required':['view','stations'],
                'properties':{'view':{'type':'integer','minimum':0,'maximum':len(views)},
                    'stations':{'type':'array','maxItems':12,'items':{
                        'type':'array','minItems':3,'maxItems':3,'items':{'type':'number'}}}}}
        tool={'type':'function','function':{'name':name,'parameters':schema,
              'description':'Вернуть читаемый осевой профиль заготовки для прототипа.'}}
        instruction=('Выбери один осевой разрез детали вращения с читаемыми размерами. '
                     'Верни только станции [Z, наружный диаметр, внутренний диаметр] в мм. '
                     'Ось модели Z, начало на торце. У резкой ступени повтори Z с двумя диаметрами. '
                     'Для сплошной станции внутренний диаметр 0. Хорды и ширину пояска не считай диаметрами. '
                     'Боковые отверстия, фаски, небольшие канавки и фигурные ушки оставь на досверку. '
                     'Если осевая основа или её размеры не читаются, верни view=0 и stations=[]. '
                     'Не угадывай номиналы и не выбирай неосесимметричную деталь.')
        content=[]
        for index,(image,_) in enumerate(views,1):
            content.extend([{'type':'text','text':f'Фрагмент {index}'},
                {'type':'image_url','image_url':{'url':'data:image/png;base64,'+
                    base64.b64encode(image.read_bytes()).decode()}}])
        item_id,message=self.request_completion([{'role':'system','content':instruction},
            {'role':'user','content':content}],[tool],Budget(),exact_tool=True)
        self.emit(event('message_superseded',item_id=item_id))
        result=schema_arguments(message,name)
        if not isinstance(result,dict) or set(result)!={'view','stations'}:
            return None
        view,stations=result['view'],result['stations']
        if (type(view) is not int or not 1<=view<=len(views) or not isinstance(stations,list)
                or not 2<=len(stations)<=12 or any(not isinstance(row,list) or len(row)!=3
                or any(type(value) not in (int,float) or not math.isfinite(value) for value in row)
                for row in stations)):
            return None
        return views[view-1][1],stations

    def passport_draft_tool(self):
        local=urlsplit(self.settings['url']).hostname in ('localhost','127.0.0.1','::1')
        if not self.compact_tools or not (local or is_flash_next(self.settings['model'])):
            return None
        return next((tool for tool in self.mcp.tools if tool['name']=='tflex_check_drawing_passport_update'),None)

    def drawing_view_hypotheses(self, record, strokes, cancelled, *, circles=()):
        from drawing_view_regions import (DRAWING_VIEW_ROLES, drawing_region_candidates, parse_drawing_region_roles,
                                          persisted_section_hypothesis, prefer_section_with_raster_support)
        from progress import event

        candidates = drawing_region_candidates(record, strokes, circles=circles)
        fixed = persisted_section_hypothesis(record,candidates)
        if fixed:
            candidates = [region for region in candidates if region['id'] not in fixed['region_ids']]
            self.emit(event('passport_section_view_reused',drawing_id=record['drawing_id'],
                            view_id=fixed['passport_view_id'],box=fixed['box']))
        if not candidates or (not fixed and len(candidates)<2):
            return [fixed] if fixed else []
        schema = {
            'type':'object','required':['views'],'additionalProperties':False,
            'properties':{'views':{'type':'array','minItems':1,'maxItems':len(candidates),'items':{
                'type':'object','required':['role','region_ids'],'additionalProperties':False,
                'properties':{
                    'role':{'type':'string','enum':sorted(DRAWING_VIEW_ROLES)},
                    'region_ids':{'type':'array','minItems':1,'maxItems':3,'uniqueItems':True,
                                  'items':{'type':'string','enum':[region['id'] for region in candidates]}},
                },
            }}},
        }
        messages = [
            {'role':'system','content':(
                'Определи расположение основных видов и разрезов чертежа по штрихам и подписям. '
                'Координаты заданы в исходных пикселях. Не выводи размеры или признаки детали. '
                'Ссылайся только на выданные ID областей. Используй unknown при недостатке данных. '
                'Крупные соосные окружности и группы круглых отверстий характерны для вида вдоль оси, '
                'например сверху или с торца. В осевом разрезе стенки вдоль оси видны как парные линии. '
                'parallel_diagonal_runs даёт число повторов параллельных штрихов двух направлений. '
                'Выраженный перевес одного направления на ортогональном виде без крупных колец поддерживает гипотезу разреза. '
                'Если численность обоих направлений близка, сигнал слабый. '
                'Штриховка может быть и на аксонометрии, а малая область с диагоналями может быть местным видом. '
                'Надпись А–А указывает на разрез, одиночная А может стоять на исходном виде. '
                'Объединяй области только когда они принадлежат одному виду.'
                +(' Основной разрез уже измерен и исключён из списка. '
                  'Для другого разреза нужны отдельные признаки разреза в самой области.' if fixed else '')
            )},
            {'role':'user','content':json.dumps(candidates,ensure_ascii=False,separators=(',',':'))},
        ]
        try:
            item_id,message,function_name = self.request_schema_completion(
                messages,{'name':'identify_drawing_views','schema':schema},
                'Предложить роли областей чертежа без изменения паспорта.',cancelled,
            )
        except (urllib.error.URLError, ProviderAnswerLimit, ProviderContextLimit,
                ProviderStreamInterrupted, TimeoutError, ConnectionResetError,
                http.client.IncompleteRead, http.client.RemoteDisconnected):
            result = []
        else:
            self.emit(event('message_superseded',item_id=item_id))
            proposed = parse_drawing_region_roles(schema_arguments(message,function_name),candidates) or []
            if fixed:
                proposed = [fixed,*proposed]
            result = prefer_section_with_raster_support(proposed,candidates)
            if result!=proposed:
                self.emit(event('passport_layout_proposals_reconciled',drawing_id=record['drawing_id'],
                                before=proposed,after=result))
        if fixed and not result:
            result = [fixed]
        self.emit(event('passport_layout_probe',drawing_id=record['drawing_id'],
                        status='proposed' if result else 'unavailable',views=len(result)))
        return result

    def propose_passport_inventory(self, record, context, prompt, cancelled):
        from passport_draft_groups import (INVENTORY_FIELD_LIMIT, axial_bore_diameter_witnesses,
                                           passport_inventory_guide, passport_inventory_schema)
        from progress import event

        # Send groups of features such as a hole pattern, with one ID for each geometric role.
        evidence = {key:context[key] for key in (
            'ocr','view_layout_hypotheses','section_dimension_candidates','section_inner_intervals',
            'section_web_candidate','section_exterior_intervals','section_axial_stations',
            'section_end_hole_circle','raster_circle_scale','raster_bore_steps',
            'raster_rounded_ends','raster_outline_extent','numeric_review_candidates') if key in context}
        saved_features = context.get('preliminary_draft',{}).get('features',[])
        witnesses = axial_bore_diameter_witnesses(context.get('section_end_wall_candidates',()))
        prior_roles = []
        for feature in saved_features:
            role = {key:feature[key] for key in ('id','label','required','view_ids') if key in feature}
            ids = feature.get('parameters',{}).get('diameter',{}).get('candidate_ids',())
            sides = [side for side,witness in witnesses.items() if witness['candidate_id'] in ids]
            if len(sides)==1:
                role['bore_end'] = sides[0]
            prior_roles.append(role)
        evidence['prior_features'] = prior_roles
        if witnesses:
            evidence['bore_end_witnesses'] = witnesses
        schema = {'name':'inventory_drawing_features','schema':passport_inventory_schema(witnesses)}
        retained = ', '.join(f"{row['id']} ({row['label']})" for row in saved_features)
        preserve = f'Обязательно включи эти ID в features: {retained}. Не создавай для тех же элементов другие ID. ' if retained else ''
        messages = [
            {'role':'system','content':(
                'Составь краткий список геометрических признаков всего изделия. '
                'Учти все основные виды и местные разрезы. Сгруппируй повторяющиеся элементы в массивы. '
                f'Для каждого элемента передай имя, ID и до {INVENTORY_FIELD_LIMIT} обязательных полей. '
                f'Для одного наклонного канала по двум точкам зарезервируй поля {", ".join(DIRECTED_BORE_PASSPORT_FIELDS)}. '
                'Размеры сейчас не вычисляй. Для prior_features сохрани точные ID, обязательные поля и bore_end, если указан. '
                +preserve+
                'Различай наружный профиль, фланец, отдельные осевые полости и перемычку, поперечные каналы, '
                'проточки и фаски, если они есть на листе. Рамку, шероховатость и допуски не включай в 3D. '
                'Поле bore_end задавай только для осевой расточки, которая начинается у указанной пары стенок. '
                'Не задавай bore_end для фланца, перемычки или поперечных отверстий. '
                'Результат пока предварительный. Короткая запись OCR: [ID, текст, угол, x, y, w, h].')},
            {'role':'user','content':prompt+'\n'+json.dumps(evidence,ensure_ascii=False,separators=(',',':'))},
        ]
        item_id,message,function_name = self.request_schema_completion(
            messages,schema,'Вернуть только список признаков и ключей полей без значений.',cancelled)
        self.emit(event('message_superseded',item_id=item_id))
        guide = passport_inventory_guide(schema_arguments(message,function_name),saved_features,witnesses=witnesses)
        self.emit(event('passport_draft_inventory',drawing_id=record['drawing_id'],revision=record['revision'],
                        feature_ids=[entry['id'] for entry in guide['features']],
                        unresolved_bore_ends=guide['unresolved_bore_ends']))
        return guide

    def grouped_passport_draft(self, record, context, prompt, cancelled):
        from passport_draft_groups import (
            anchor_axial_inventory_numbers, axial_bore_diameter_witnesses, bind_group_questions_to_views,
            compile_grouped_passport_draft, defer_inventory_conflict, normalize_inventory_group, ocr_for_passport_group,
            partition_passport_features, passport_group_schema,
        )
        from passport_compact_draft import PassportNumericConflict
        from progress import event

        guide = context['candidate_structure']
        witnesses = axial_bore_diameter_witnesses(context.get('section_end_wall_candidates',())) if context.get('inventory_guide') else {}
        groups = partition_passport_features(guide)
        body = record['body']
        preserved = (body.get('passport') or {}).get('views') or []
        if preserved:
            views = [{'i':v['id'],'k':v['kind'],'l':v['label'],'r':v['reviewed'],'b':v['box']} for v in preserved]
        else:
            from drawing_view_regions import grouped_draft_views

            views = grouped_draft_views(context.get('view_layout_hypotheses',()))
        if not views:
            raise PassportDraftBlocked('Не удалось привязать группы признаков к видам исходного листа.')
        evidence = {key:context[key] for key in ('source','ocr','raster_feature_evidence','numeric_review_candidates')
                    if key in context}
        if context.get('inventory_guide') or context.get('bounded_raster_grouping'):
            for key in ('section_dimension_candidates','section_inner_intervals',
                        'section_web_candidate','section_end_wall_candidates','section_exterior_intervals',
                        'section_axial_stations','section_end_hole_circle','raster_circle_scale',
                        'raster_bore_steps','raster_rounded_ends','raster_outline_extent'):
                if key in context:
                    evidence[key] = context[key]
        evidence['views'] = views
        evidence['coordinate_guidance'] = guide['hints']
        names = [view['i'] for view in views]
        drafts = []
        unfinished = []
        last_group_error = None
        last_item_id = None
        while len(drafts)<len(groups):
            if cancelled.is_set():
                return None,None
            index=len(drafts)+1
            group=groups[index-1]
            identifiers = [row['id'] for row in group]
            instructions = (
                'Подготовь компактную группу паспорта в именованных коротких объектах. '
                'Запиши предложенные признаки с полным перечнем ключей. Если факты группы описывают дополнительную геометрию, которую эти поля не представляют, укажи её в gaps. '
                'Когда данных нет, оставь статус estimated и не подставляй размер. '
                'Ссылайся на выданные ID видов и OCR. Не меняй виды. '
                'У наружной стенки diameter_witnesses хранит локально перечитанную надпись и её область. '
                'label_hint_id служит для поиска надписи. Для номинала используй её перечитанный текст и source_box. '
                'Укажи числовые единицы. Не повторяй описание элемента в каждом параметре. '
                'Запиши отдельные исходные требования по имеющимся фактам, '
                'свяжи их с параметрами. Используй префикс идентификатора группы '
                f'g{index}_ для шагов и исходных требований. Только JSON через инструмент.'
            )
            if context.get('inventory_guide'):
                instructions += (
                    ' Для каждого ID верни строго его required в r и по одному параметру на каждый ключ в p. '
                    'Дополнительные вопросы записывай только в общий массив gaps, максимум восемь. '
                    'В доказательстве используй только нужные поля: ссылку на источник, единицу и короткое пояснение. '
                    'Не копируй все поля доказательства из схемы. '
                    'Рамки задавай на листе как [x,y,ширина,высота]. Не вычисляй рамку по отрезку чертёжной размерной линии. '
                    'Без известной области не добавляй необязательное поле b. Для вопроса можно взять рамку его вида. '
                    'В шагах, требованиях и проверках записывай только признаки из feature_group, включая их точные ID. '
                    'Данные других признаков не привязывай к этой группе. '
                    'В section_end_hole_circle диаметр по центрам — оценка делительной окружности. '
                    'diameter_label_evidence связывает кандидата OCR с формой стрелки и радиусом отверстий. '
                    'outer_arc_label_evidence относится к локальной дуге, габарит фланца требует отдельного обмера. '
                    'Наружный диаметр фланца имеет свою отдельную исходную отметку. ')

            if context.get('bounded_raster_grouping'):
                instructions += (
                    ' В raster_outline_extent габариты оценены по полю axis и отдельно по transverse_extent, если оно есть. '
                    'Ширина фланца приведена отдельно. В section_heights.overall_height указана общая высота, '
                    'в section_heights.base_height — высота основания. Для этих полей используй свой номинал и source_box. '
                    'Толщина фланца и глубина расточки относятся к соответствующим локальным элементам. '
                    'Межосевое расстояние не является габаритом. Не подставляй нули вместо неизвестных координат. '
                    'Используй данные raster_bore_steps и raster_rounded_ends только для связанных признаков. '
                    'В bracket_channel_section указана видимая высота и отметка дна канала. Его ширина требует отдельной привязки. '
                    'Координаты section и center_px заданы в пикселях листа. '
                    'У arm_width используй расстояние между касательными основания. '
                    'stem_diameter_witness относится к наружной стенке стойки. '
                    'Диаметр прохода и наружный диаметр стойки являются разными размерами. '
                    'В gaps указывай вопросы только о признаках текущей группы или о видимых элементах вне всей схемы. '
                    'Для рамки вопроса используй готовый box связанного вида, если нет рамки подписи.'
                )
            if any(set(row.get('required',()))==set(DIRECTED_BORE_PASSPORT_FIELDS) for row in group):
                instructions += ' '+DIRECTED_BORE_PASSPORT_GUIDANCE
            started = time.perf_counter()
            tracking = {'drawing_id':record['drawing_id'],'revision':record['revision'],
                        'group':index,'total':len(groups),'feature_ids':identifiers}
            self.emit(event('passport_draft_group',**tracking,status='started'))
            item_id = None
            group_evidence = {**evidence,'feature_group':group}
            if context.get('inventory_guide'):
                previous = context.get('preliminary_draft') or {}
                confirmed = [feature for feature in previous.get('features',()) if feature['id'] in identifiers]
                if confirmed:
                    group_evidence['prior_features'] = confirmed
                if len(confirmed)==len(group) and 'ocr' in evidence:
                    group_evidence['ocr'] = ocr_for_passport_group(evidence['ocr'],confirmed,views)
            schema = {'name':'drawing_passport_group','schema':passport_group_schema(group,view_ids=names)}
            messages = [
                {'role':'system','content':instructions},
                {'role':'user','content':prompt+'\n'+json.dumps(
                    group_evidence,ensure_ascii=False,separators=(',',':'))},
            ]
            try:
                for attempt in range(2):
                    if cancelled.is_set():
                        return None,None
                    item_id,message,function_name = self.request_schema_completion(
                        messages,schema,'Вернуть только запрошенную группу признаков паспорта.',cancelled,
                    )
                    self.emit(event('message_superseded',item_id=item_id))
                    try:
                        part = schema_arguments(message,function_name)
                        if context.get('inventory_guide') or context.get('bounded_raster_grouping'):
                            part = normalize_inventory_group(group,part,views,candidate_ids=body['candidate_ids'],
                                terminal_flange=context.get('section_axial_stations',{}).get('terminal_flange'),
                                group_prefix=f'g{index}_')
                        if context.get('inventory_guide'):
                            anchored = anchor_axial_inventory_numbers(group,part,witnesses,views)
                            if anchored:
                                self.emit(event('passport_axial_diameter_anchored',**tracking,item_id=item_id,
                                                parameters=anchored))
                        if context.get('bounded_raster_grouping'):
                            repaired=bind_group_questions_to_views(part,views,record.get('source'))
                            if repaired:
                                self.emit(event('passport_group_question_boxes_rebound',**tracking,count=repaired))
                            if guide.get('kind')=='two_ear_bracket':
                                from drawing_bracket_projection import (
                                    retain_measured_arm_width, retain_read_arm_height, retain_read_stem_diameter,
                                )
                                if retain_measured_arm_width(part,context):
                                    self.emit(event('passport_bracket_arm_width_rebound',**tracking))
                                if retain_read_arm_height(part,context):
                                    self.emit(event('passport_bracket_arm_height_rebound',**tracking))
                                if retain_read_stem_diameter(part,context):
                                    self.emit(event('passport_bracket_stem_diameter_rebound',**tracking))
                        compile_grouped_passport_draft([group],[part],views,candidate_ids=body['candidate_ids'],
                                                       source=record.get('source'))
                    except ValueError as error:
                        if not (context.get('inventory_guide') or context.get('bounded_raster_grouping')) or cancelled.is_set():
                            raise
                        if attempt:
                            if not isinstance(error,PassportNumericConflict):
                                raise
                            defer_inventory_conflict(part,views,error)
                            compile_grouped_passport_draft([group],[part],views,candidate_ids=body['candidate_ids'],
                                                           source=record.get('source'))
                            self.emit(event('passport_group_dimension_unresolved',**tracking,item_id=item_id,
                                            feature_id=error.feature,parameter=error.parameter,error=str(error)))
                            break
                        self.emit(event('passport_draft_group',**tracking,status='retrying',item_id=item_id,
                                        error=str(error)))
                        if group_evidence.get('ocr') is not evidence.get('ocr'):
                            full_evidence = {**group_evidence,'ocr':evidence['ocr']}
                            messages[1]['content'] = prompt+'\n'+json.dumps(
                                full_evidence,ensure_ascii=False,separators=(',',':'))
                        messages.append({'role':'user','content':(
                            'Повтори только эту группу. В предыдущем ответе ошибка проверки: '+str(error)
                            +'. Если два размера относятся к разным поверхностям, не выравнивай их ради прохождения проверки. '
                            'Если размер нельзя однозначно связать с полем, задай для него ambiguous без v, '
                            'у исходного требования тоже не указывай v и добавь вопрос в gaps. '
                            'Проверь точные ID признаков, ключи полей и привязки к отметкам. '
                            'Верни всю группу по выданной схеме.')})
                    else:
                        break
            except (ValueError,RuntimeError,OSError) as error:
                answer_limit=isinstance(error,ProviderAnswerLimit)
                invalid_group=isinstance(error,ValueError) and not isinstance(error,ProviderContextLimit)
                bounded=context.get('bounded_raster_grouping') and not context.get('preliminary_draft')
                if not cancelled.is_set() and (answer_limit or (bounded and invalid_group)):
                    reason='answer_limit' if answer_limit else 'invalid_response'
                    if len(group)>1:
                        # An invalid or truncated call contributes no rows to the combined draft.
                        groups[index-1:index]=[[feature] for feature in group]
                        self.emit(event('passport_draft_group',**tracking,status='split_after_'+reason,
                                        error=str(error),next_total=len(groups),duration_s=time.perf_counter()-started))
                        continue
                    if bounded:
                        unfinished.append(group[0].get('label',group[0]['id']))
                        last_group_error=error
                        del groups[index-1]
                        self.emit(event('passport_draft_group',**tracking,status='deferred_after_'+reason,
                                        error=str(error),duration_s=time.perf_counter()-started))
                        continue
                self.emit(event('passport_draft_group',**tracking,item_id=item_id,
                                status='cancelled' if cancelled.is_set() else 'failed',
                                error=str(error),duration_s=time.perf_counter()-started))
                raise
            drafts.append(part)
            last_item_id=item_id
            self.emit(event('passport_draft_group',**tracking,item_id=item_id,
                            status='parsed',duration_s=time.perf_counter()-started))
        if cancelled.is_set():
            return None,None
        if not drafts and last_group_error is not None:
            raise last_group_error
        combined=compile_grouped_passport_draft(groups,drafts,views,candidate_ids=body['candidate_ids'],
                source=record.get('source'),raster_scale=context.get('raster_circle_scale'),
                reject_pixel_extents=bool(context.get('bounded_raster_grouping')))
        if unfinished:
            combined['passport']['gaps'].append({
                'question':'Требуют разбора оставшиеся признаки: '+', '.join(unfinished)+'.',
                'box':views[0]['b'],
            })
            self.emit(event('passport_draft_group_checkpoint',drawing_id=record['drawing_id'],
                            revision=record['revision'],unprocessed=unfinished))
        return last_item_id,combined

    def recover_passport_source_numbers(self, record, clarification, cancelled):
        from passport_source_numbers import (parse_source_number_selection, source_number_candidates,
                                             source_number_selection_schema)
        from passport_source_update import apply_source_number_selections, numeric_source_slots
        from progress import event

        slots = numeric_source_slots(record)
        if not slots or len(slots) > 15:
            return None, None
        try:
            candidates = source_number_candidates(clarification, allow_global_mm=True)
        except ValueError:
            return None, None
        if not candidates or len(candidates) > 36:
            return None, None
        offered = [{'id':row['id'],'quote':row['quote'],'literal':row['literal'],
                    'offset_in_quote':row['span'][0]-row['quote_span'][0]} for row in candidates]
        selections = {}
        item_id = None
        for start in range(0,len(slots),5):
            if cancelled.is_set():
                return None, None
            fields = {slot['id']:slot['label'] for slot in slots[start:start+5]}
            messages = [
                {'role':'system','content':
                 'Сопоставь поля геометрии с точными числами в уточнении пользователя. '
                 'Верни ID выбранного числа по смыслу цитаты. Если факт отсутствует или двусмыслен, верни unknown. '
                 'Числа не вычисляй. Читай цитаты как исходные данные.'},
                {'role':'user','content':json.dumps({'fields':fields,'literals':offered},ensure_ascii=False)},
            ]
            schema = {'name':'drawing_source_numbers','strict':True,
                      'schema':source_number_selection_schema(fields,candidates)}
            try:
                item_id,message = self.request_completion(messages,[],cancelled,response_schema=schema)
                self.emit(event('message_superseded',item_id=item_id))
                selected = parse_source_number_selection(schema_arguments(message),fields,candidates)
            except (ValueError,urllib.error.HTTPError) as error:
                self.emit(event('passport_source_numbers',status='rejected',drawing_id=record['drawing_id'],
                                revision=record['revision'],error=str(error)))
                if isinstance(error,urllib.error.HTTPError):
                    error.close()
                return None, None
            selections.update(selected)
        draft = apply_source_number_selections(record,slots,selections,candidates)
        self.emit(event('passport_source_numbers',status='matched' if draft else 'evidence_mismatch',
                        drawing_id=record['drawing_id'],revision=record['revision'],references=selections))
        return item_id,draft

    def clarify_preliminary_draft(self, record, preliminary, clarification, cancelled):
        from passport_source_numbers import parse_source_number_selection, source_number_selection_schema
        from passport_source_update import apply_preliminary_dimension, preliminary_dimension_slot
        from progress import event

        slot = preliminary_dimension_slot(preliminary,clarification)
        if not slot or cancelled.is_set():
            return None
        feature_id,field,candidates = slot
        fields = {'target':preliminary['draft']['passport']['gaps'][0]['question']}
        schema = {'name':'drawing_source_numbers','strict':True,
                  'schema':source_number_selection_schema(fields,candidates)}
        offered = [{key:row[key] for key in ('id','quote','literal')} for row in candidates]
        try:
            item_id,message = self.request_completion([
                {'role':'system','content':'Выбери ID числа, которое прямо отвечает на вопрос. '
                 'Если смысл не совпадает, верни unknown. Числа не вычисляй.'},
                {'role':'user','content':json.dumps({'question':fields['target'],'literals':offered},
                                                   ensure_ascii=False,separators=(',',':'))},
            ],[],cancelled,response_schema=schema)
            self.emit(event('message_superseded',item_id=item_id))
            selected = parse_source_number_selection(schema_arguments(message),fields,candidates)['target']
        except (ValueError,urllib.error.HTTPError) as error:
            if isinstance(error,urllib.error.HTTPError):
                error.close()
            return None
        if selected is None or cancelled.is_set():
            return None
        draft = apply_preliminary_dimension(preliminary,feature_id,field,candidates[0])
        if not draft:
            return None
        checkpoint = self.save_preliminary_draft(record,draft,cancelled)
        if checkpoint:
            self.emit(event('passport_preliminary_clarification',drawing_id=record['drawing_id'],
                            revision=checkpoint['revision'],feature_id=feature_id,field=field))
            raise PassportDraftBlocked(
                f"Уточнение записано в черновик паспорта, редакция {checkpoint['revision']}.",
                question=checkpoint['question'],
            )
        return None

    def recover_passport_draft(self, drawing_id, prompt, cancelled, *, user_clarified=False,
                               clarification='', source_image=None, quick_first_pass=False,
                               on_raster_evidence=None):
        from progress import event
        if quick_first_pass:
            cancelled=InitialPassportRequests(cancelled)
        check = self.passport_draft_tool()
        if not check or cancelled.is_set():
            return None
        ref = {'drawing_id':drawing_id}
        current = self.mcp.call('tools/call',{'name':'tflex_get_drawing_passport','arguments':ref})
        if current.get('isError'):
            return None
        record = payload(current)
        revision = record.get('revision')
        if record.get('drawing_id')!=drawing_id or type(revision) is not int or cancelled.is_set():
            return None
        properties = check['inputSchema']['properties']
        fields = ('features','passport')
        schema = {'type':'object','properties':{field:properties[field] for field in fields},
                  'required':list(fields),'additionalProperties':False}
        source = record.get('source') or {}
        raster_profile = self.local_flash_preset or quick_first_pass and is_flash_next(self.settings['model'])
        local_raster = (raster_profile and self.settings.get('drawing_text_only') is True
                        and bool(source.get('sha256')))
        compact = (raster_profile and self.settings.get('drawing_text_only') is True
                   and (user_clarified or local_raster))
        if compact:
            from passport_compact_draft import COMPACT_PASSPORT_DRAFT_SCHEMA, compile_compact_passport_draft
        if compact and clarification:
            item_id,checked_draft = self.recover_passport_source_numbers(record,clarification,cancelled)
            if cancelled.is_set():
                return None
            if checked_draft and not operation_argument_issue(checked_draft,schema,'Паспорт'):
                update = {**checked_draft,**ref,'expected_revision':revision,'candidate_ids':record['body']['candidate_ids']}
                result = self.mcp.call('tools/call',{'name':check['name'],'arguments':update})
                readiness = payload(result)
                if (not result.get('isError') and readiness.get('status')=='succeeded'
                        and readiness.get('drawing_id')==drawing_id and readiness.get('revision')==revision
                        and readiness.get('ready_for_construction') is True and not cancelled.is_set()):
                    return self.write_recovered_passport(update,item_id)
        provider_schema = ({'name':'drawing_passport_compact_draft','schema':COMPACT_PASSPORT_DRAFT_SCHEMA}
                           if compact else {'name':'drawing_passport_draft','schema':schema})
        context = {key:record[key] for key in ('source','body','ocr') if key in record}
        preliminary = record.get('preliminary_draft')
        if local_raster and preliminary and preliminary.get('source_sha256')==source['sha256']:
            context['preliminary_draft'] = preliminary['draft']
            self.emit(event('passport_preliminary_resumed',drawing_id=drawing_id,revision=revision))
            if clarification:
                self.clarify_preliminary_draft(record,preliminary,clarification,cancelled)
                if cancelled.is_set():
                    return None
        persisted_section = record.get('section_evidence')
        if local_raster and persisted_section and persisted_section.get('source_sha256')==source.get('sha256'):
            context['section_dimension_candidates'] = persisted_section
            self.emit(event('passport_section_evidence_resumed',drawing_id=drawing_id,revision=revision))
        if self.settings.get('drawing_text_only') is True:
            from drawing_input import (drawing_circular_scale, drawing_flange_extent_evidence, drawing_numeric_candidates, drawing_section_bore_evidence,
                                       drawing_rounded_end_evidence, drawing_section_dimension_evidence, drawing_stroke_evidence)
            strokes = drawing_stroke_evidence(self.mcp,drawing_id,revision,source,include_circles=local_raster)
            if cancelled.is_set():
                return None
            if strokes:
                circles = []
                if local_raster:
                    from drawing_feature_evidence import drawing_circle_evidence
                    circles = drawing_circle_evidence(strokes,record.get('ocr'))
                    if circles:
                        scale = drawing_circular_scale(self.mcp,drawing_id,revision,source,strokes,record.get('ocr'))
                        if scale:
                            self.emit(event('passport_raster_scale',drawing_id=drawing_id,
                                            source_spans=scale['source_spans'],px_per_mm=scale['px_per_mm']))
                        if scale:
                            context['raster_circle_scale'] = scale
                            rounded=drawing_rounded_end_evidence(self.mcp,drawing_id,revision,source,scale,strokes)
                            if rounded:
                                context['raster_rounded_ends']=rounded
                                self.emit(event('passport_raster_rounded_ends',drawing_id=drawing_id,ends=rounded))
                            sections=drawing_section_bore_evidence(self.mcp,drawing_id,revision,source,scale)
                            if sections:
                                context['raster_bore_steps'] = sections
                                self.emit(event('passport_raster_bore_steps',drawing_id=drawing_id,steps=sections))
                                extent=drawing_flange_extent_evidence(self.mcp,drawing_id,revision,source,scale,rounded,sections)
                                if extent:
                                    context['raster_outline_extent']=extent
                                    self.emit(event('passport_raster_outline_extent',drawing_id=drawing_id,extent=extent))
                                    if on_raster_evidence and not cancelled.is_set():
                                        built = on_raster_evidence(record, context)
                                        if built:
                                            prompt += ('\nMCP уже подтвердил геометрию в текущей детали: '+built+
                                                       '. Включи эти признаки в черновик. Выдели данные для следующей операции.')
                        if not scale or quick_first_pass:
                            context['circular_strokes_px'] = circles
                context['raster_strokes_px'] = [
                    {key:value for key,value in region.items() if key!='circles'} for region in strokes
                ]
                if not record.get('body',{}).get('passport',{}).get('views') and is_flash_next(self.settings['model']):
                    hypotheses = self.drawing_view_hypotheses(record, strokes, cancelled, circles=circles)
                    if hypotheses:
                        context['view_layout_hypotheses'] = hypotheses
                        from drawing_feature_evidence import drawing_draft_evidence
                        focused = drawing_draft_evidence(hypotheses, strokes, record.get('ocr'))
                        if focused:
                            context.pop('raster_strokes_px',None)
                            context.update(focused)
                            nearby={identifier for circle in circles for identifier in circle.get('nearby_ocr_ids',())}
                            if nearby:
                                retained={item['id'] for item in context['ocr']['candidates']}
                                context['ocr']['candidates'].extend(
                                    item for item in (record.get('ocr') or {}).get('candidates',())
                                    if item.get('id') in nearby-retained)
                            numbers=drawing_numeric_candidates(self.mcp,drawing_id,revision,source)
                            if numbers:
                                context['numeric_review_candidates']=numbers
                        if local_raster and not quick_first_pass and not persisted_section and not cancelled.is_set():
                            chain = drawing_section_dimension_evidence(
                                self.mcp,drawing_id,revision,source,hypotheses,record.get('ocr'))
                            if chain:
                                context['section_dimension_candidates'] = chain
                                self.emit(event('passport_section_dimension_chain',drawing_id=drawing_id,
                                                revision=revision,**chain))
                                persisted = self.save_section_evidence(record,chain,cancelled)
                                if persisted:
                                    record = persisted
                                    revision = persisted['revision']
        if local_raster:
            from drawing_input import drawing_numeric_candidates, reread_ambiguous_dimensions

            numbers=context.get('numeric_review_candidates')
            if quick_first_pass and not numbers and not cancelled.is_set():
                numbers=drawing_numeric_candidates(self.mcp,drawing_id,revision,source)
            if numbers and not cancelled.is_set():
                if source_image:
                    from raster_stock_prototype import read_stock_prototype, resolve_stock_dimension_candidates
                    stock=read_stock_prototype(self.mcp,record,source_image,candidates=numbers)
                    numbers=resolve_stock_dimension_candidates(numbers,stock)
                    if stock and stock.get('diameter_label'):
                        self.emit(event('passport_diameter_label_resolved',drawing_id=drawing_id,
                                        feature='cylindrical_top_boss',**stock['diameter_label']))
                if quick_first_pass:
                    numbers=reread_ambiguous_dimensions(self.mcp,drawing_id,revision,source,numbers,cancelled)
                context['numeric_review_candidates']=numbers
        chain = context.get('section_dimension_candidates')
        if local_raster and chain and not cancelled.is_set():
            from drawing_input import (attach_exterior_diameter_witnesses, drawing_section_axial_stations,
                                       drawing_end_hole_circle, drawing_section_end_walls, drawing_section_exterior,
                                       drawing_section_inner_intervals,
                                       drawing_section_wall_sides, drawing_section_web, read_web_thickness)
            from drawing_section_bores import bind_wall_endpoints

            walls = drawing_section_end_walls(self.mcp,drawing_id,revision,source,chain,record.get('ocr'))
            if walls and not cancelled.is_set():
                drawing_section_wall_sides(self.mcp,drawing_id,revision,source,walls)
                context['section_end_wall_candidates'] = walls
                self.emit(event('passport_section_end_walls',drawing_id=drawing_id,revision=revision,walls=walls))
                if not cancelled.is_set():
                    web = drawing_section_web(self.mcp,drawing_id,revision,chain,walls)
                    if web:
                        context['section_web_candidate'] = web
                        self.emit(event('passport_section_web',drawing_id=drawing_id,revision=revision,web=web))
                        checked_role = self.save_measured_section_role(record,walls,web,cancelled)
                        if checked_role:
                            record = checked_role
                            revision = record['revision']
                            context['section_dimension_candidates'] = record['section_evidence']
                    if not cancelled.is_set():
                        stations = drawing_section_axial_stations(
                            self.mcp,drawing_id,revision,source,chain,walls,record.get('ocr'))
                        if stations:
                            thickness = read_web_thickness(self.mcp,drawing_id,revision,source,chain,
                                                           web,stations,record.get('ocr'))
                            if thickness:
                                stations['web_thickness'] = thickness
                            context['section_axial_stations'] = stations
                            self.emit(event('passport_section_axial_stations',drawing_id=drawing_id,
                                            revision=revision,stations=stations))
                        inner = drawing_section_inner_intervals(self.mcp,drawing_id,revision,source,chain,walls,web)
                        if inner:
                            bind_wall_endpoints(inner,stations)
                            context['section_inner_intervals'] = inner
                            self.emit(event('passport_section_inner_intervals',drawing_id=drawing_id,
                                            revision=revision,intervals=inner))
                        exterior = drawing_section_exterior(self.mcp,drawing_id,revision,source,chain,walls)
                        if exterior:
                            bind_wall_endpoints(exterior,stations)
                            attach_exterior_diameter_witnesses(
                                self.mcp,drawing_id,revision,source,chain,exterior,record.get('ocr'))
                            context['section_exterior_intervals'] = exterior
                            self.emit(event('passport_section_exterior_intervals',drawing_id=drawing_id,
                                            revision=revision,intervals=exterior))
            if not cancelled.is_set():
                end_pattern = drawing_end_hole_circle(self.mcp,drawing_id,revision,source,
                    context['section_dimension_candidates'],context.get('view_layout_hypotheses',()),record.get('ocr'))
                if end_pattern:
                    context['section_end_hole_circle'] = end_pattern
                    self.emit(event('passport_section_end_hole_circle',drawing_id=drawing_id,
                                    revision=revision,pattern=end_pattern))
        family=None
        if compact:
            if all(re.search(pattern,prompt,re.I) for pattern in (r'шестигран',r'р[её]бр',r'(нижн|подошв)',r'сто[йе]к|бобыш')):
                family='rounded_hex_support'
            elif all(re.search(pattern,prompt,re.I) for pattern in (r'фланц|фланец',r'ушк|\bух[ао]',r'канал',r'стойк')):
                family='two_ear_bracket'
        raster_family=bool(local_raster and not context.get('preliminary_draft') and not record['body'].get('features')
                           and context.get('view_layout_hypotheses')
                           and (context.get('raster_outline_extent') or {}).get('bracket_channel_section'))
        if raster_family and family is None:
            family='two_ear_bracket'
        if family and (user_clarified or (raster_family and family=='two_ear_bracket')) and not cancelled.is_set():
            name='tflex_describe_passport_structure'
            if any(tool['name']==name for tool in self.mcp.tools):
                try:
                    result=self.mcp.call('tools/call',{'name':name,'arguments':{'kind':family}})
                    guide=payload(result)
                    if not result.get('isError') and guide.get('status')=='succeeded':
                        context['candidate_structure']={key:value for key,value in guide.items() if key!='status'}
                        if raster_family and family=='two_ear_bracket':
                            context['bounded_raster_grouping']=True
                            self.emit(event('passport_raster_structure',drawing_id=drawing_id,revision=revision,
                                            structure=family))
                except (RuntimeError,OSError):
                    pass
        if cancelled.is_set():
            return None
        format_guidance = (
            'Верни компактный паспорт с массивами views, features, steps, gaps и source_requirements. '
            'Передай строки короткими объектами JSON с полями из схемы. В features укажи обязательные ключи. '
            'Для источников укажи независимые строки source_requirements и параметр, к которому относится факт. '
            'Сомнительную OCR-строку оставь в описании без v. В v передавай только однозначный номинал. '
            'Например, сомнительное O8 не означает диаметр 8 мм. '
            'Передай все виды и все элементы отдельными объектами, а не одной записью на раздел. '
            'Используй краткие ключи доказательств из схемы. Не упаковывай массивы в строки. '
            'Пиши короткие метки. Поясняй только вычисление, допущение или спорный источник. '
            'Не пересказывай ответ пользователя в каждом параметре. Сохрани все прежние требования. '
            'При подходящем candidate_structure используй его '
            'названия признаков и параметры, сохраняя отличающиеся признаки. '
            if compact else
            'Верни полный черновик паспорта в заданной JSON Schema. '
            'features передай массивом JSON, passport — объектом JSON, без строковой упаковки. '
            'Свяжи каждый факт из passport.source_requirements с параметром через requirement_ids. '
        )
        if quick_first_pass and self.settings.get('mode')=='API' and is_flash_next(self.settings.get('model')):
            format_guidance+=(' Перед записью сверь смысл каждого номинала с видом и размерной надписью. '
                              'Для первого шага явно укажи подтверждённые форму, габариты и базу. '
                              'Отметь отдельным пробелом только то, что не удалось привязать.')
            format_guidance+=RECTANGULAR_PLATE_PASSPORT_GUIDANCE
        format_guidance += DIRECTED_BORE_PASSPORT_GUIDANCE
        if 'raster_circle_scale' in context:
            format_guidance += ('raster_circle_scale содержит две размерные линии одного вида в source_spans. '
                                'Используй nominal_mm отдельно по соответствующей базе. center_spacing — расстояние между центрами. '
                                'Не путай их с габаритами всей детали или рамки. '
                                'Сверь оценочные диаметры с номиналами и разрезом. '
                                'Если источник спорный, оставь значение открытым. ')
        if 'section_dimension_candidates' in context:
            format_guidance += ('section_dimension_candidates сопоставляет несколько надписей с выносными линиями '
                                'разреза при одном масштабе. paired_diameters связывает равные диаметры '
                                'с одинаковой высотой и разными выносными линиями. '
                                'Учитывай значения надписей, сохраняй их ID и отмечай необходимость сверки. ')
        if (context.get('section_dimension_candidates') or {}).get('role_review'):
            format_guidance += ('Поле role_review подтверждает роль указанной области как разреза. '
                                'Размеры, границы полостей и полноту паспорта проверяй отдельно. ')
        if 'section_end_wall_candidates' in context:
            format_guidance += ('section_end_wall_candidates даёт раздельные пиксельные опоры у торцов. '
                                'В каждой записи используй только её reading. '
                                'radial_hatch.kind=bore_wall подтверждает штриховку по внешнюю '
                                'сторону обеих стенок, а outer_wall указывает на наружную стенку. '
                                'adjacent_short_step — отдельный диаметр на коротком интервале. '
                                'Не продолжай эту ступень до перемычки. '
                                'Одинаковые расточки в разных окнах не подтверждают сквозной проход. '
                                'Длина наблюдаемого штриха не задаёт глубину расточки. ')
        if 'section_web_candidate' in context:
            format_guidance += ('section_web_candidate: diagonal_counts идут слева, между границами и справа. '
                                'Мост передаёт запись, когда частые однонаправленные штрихи видны '
                                'между границами, а по сторонам подтверждено их отсутствие или редкость. '
                                'Такой контраст поддерживает наличие материала на участке перемычки. '
                                'Не объединяй полости в сквозное отверстие. '
                                'Расстояние в пикселях даёт оценку, не номинал перемычки. '
                                'Признак не подтверждает отсутствие поперечных каналов. ')
        if 'section_inner_intervals' in context:
            format_guidance += ('section_inner_intervals сводит только наблюдаемые участки к одной осевой базе. '
                                'unsampled_axial_intervals — места, требующие обмера или отдельного допущения. '
                                'Координаты интервалов в мм являются оценкой. '
                                'Номиналы относятся только к участкам с соответствующим candidate_id. ')
        if 'section_axial_stations' in context:
            format_guidance += ('section_axial_stations связывает номиналы только по совпавшим выносным линиям. '
                                'Цепочки без общей базы содержат только относительные расстояния. '
                                'terminal_flange связывает толщину фланца с обеими наружными стенками. '
                                'right_counterbore_depth измеряет глубину до уступа за скруглением. '
                                'axial_endpoint_witnesses связывает только совпавшие концы наблюдаемых участков '
                                'с размерной отметкой. Не достраивай отсутствующий конец и не заполняй разрывы '
                                'между участками без отдельного подтверждения. ')
        if 'section_exterior_intervals' in context:
            format_guidance += ('section_exterior_intervals показывает только наблюдаемые наружные стенки. '
                                'Оценка в мм не задаёт номинал. diameter_witnesses связывает локальную надпись '
                                'с той же парой стенок через две выносные линии. Не продолжай контур через '
                                'необмеренный участок. ')
        if 'raster_rounded_ends' in context:
            format_guidance += ('raster_rounded_ends показывает закруглённый наружный конец по дуге и двум касательным. '
                                'Радиус оценён в мм, точку outside_extremum_px используй как край на этом виде. '
                                'Сохрани скругление в описании исходной геометрии. Окончательный габарит требует второго края. ')
        if 'raster_outline_extent' in context:
            format_guidance += ('raster_outline_extent измеряет наружный габарит между двумя проверенными краями. '
                                'flange_width содержит отдельный номинал ширины фланца из разреза. '
                                'В transverse_extent приведена оценка поперечного габарита по двум дугам ушек. '
                                'В section_heights привязаны отдельные номиналы общей высоты и высоты основания. '
                                'Плановые габариты являются оценками. ')
        if 'raster_bore_steps' in context:
            format_guidance += ('raster_bore_steps различает проход и расточку по стенкам разреза. Используй отдельные '
                                'ключи diameter, counterbore_diameter и counterbore_depth. Указанная сторона относится '
                                'к пикселям листа. Оценки сверяй с номиналами и сторонами в паспорте. '
                                'counterbore_diameter_witness связывает локальный OCR с размерной линией расточки. '
                                'throat_diameter_witness связывает подпись с двумя стрелками и торцом прохода. '
                                'Каждое свидетельство относится только к указанному отверстию. Сохрани ссылку на фрагмент. '
                                'В opposed_counterbore полость может иметь более узкий вход. Общая глубина от подошвы '
                                'включает этот вход. Не продолжай больший диаметр до подошвы. ')
        if 'circular_strokes_px' in context:
            format_guidance += ('circular_strokes_px содержит кандидаты окружностей. Общий центр помогает найти '
                                'соосные контуры. Это пиксели, а nearby_ocr_ids означает только близость подписи. ')
        if 'preliminary_draft' in context:
            format_guidance += ('preliminary_draft — прежние непроверенные предложения. '
                                'Используй уточнение пользователя, проверь предложенные размеры и вид по исходнику. '
                                'Не повышай статус других размеров или видов только по наличию уточнения. ')
        prompt_context = context
        separators = None
        ocr_guidance = ''
        if local_raster and ('candidate_structure' not in context or record['body'].get('features')):
            from drawing_input import compact_passport_ocr

            compact_ocr = compact_passport_ocr(context.get('ocr'))
            if compact_ocr:
                prompt_context = {**context,'ocr':compact_ocr}
                separators = (',',':')
                ocr_guidance = (' OCR сжат. Строка candidates: [ID, исходный текст, угол в градусах, x, y, w, h]. '
                                'Строка annotations: [текст, ID исходных кандидатов, x, y, w, h]. '
                                'Рамки округлены наружу до целых пикселей. Привязку делай по ID.')
        messages = [
            {'role':'system','content':(format_guidance+
                'Используй факты из запроса '
                'и последней сохранённой ревизии. Сохрани её ID видов, признаков и исходных требований. '
                'Явно заданную пользователем базу координат, ориентацию и порядок размеров используй как исходные данные. '
                'Если чертёж подписывает координаты точек в том же базисе, привяжи их к надписям. '
                'Измерять их повторно по рисунку не требуется. В gaps оставляй только вопросы, '
                'ответы на которые всё ещё нужны для построения. '
                'Сохрани уже подтверждённые значения, единицы и исходные отметки. '
                'Свяжи каждый элемент с видом. Вынеси заготовку отдельным признаком, если она задана. '
                'Перечисли обязательные параметры. '
                'Укажи источник и статус размера. '
                'В box используй рамки листа в пикселях, для геометрии детали — параметры в мм. '
                'Отверстие внутри проекции принадлежит тому же виду. '
                'Прямые raster_strokes_px даны в пикселях. Это кандидаты, включая размеры, рамку и штриховку. '
                'Предположения view_layout_hypotheses могут помочь связать признаки с видами. '
                'Сами по себе они не подтверждают вид или принадлежность к нему. '
                'raster_feature_evidence содержит наблюдаемые сочетания штрихов. '
                'Сопоставляй их с соседними видами или сведениями пользователя. '
                'ocr.candidates при наличии scoped_to_traces содержит только подписи около связанных штрихов. '
                'Другие фрагменты остаются в исходном паспорте. '
                'numeric_review_candidates группирует локальные readings по одному месту листа без ID элемента. '
                'При ambiguous варианты конфликтуют. Не выбирай один из них по оценке OCR. '
                'При geometry_binding применяй надпись только к указанным признаку и параметру. Диаметр бобышки не является длиной основания. '
                'Эти чтения помогают найти надпись, но сами не подтверждают размер. '
                'Рамки видов в пикселях не являются размерами детали. '
                'Признак — это часть детали: например, стойка, отверстие или паз. Не добавляй как признаки рамку, размерную надпись или OCR-кандидата. '
                'Сомнительный фрагмент связывай с конкретным параметром только при геометрическом основании. '
                'Для числового вывода покажи область или OCR-метки, из которых он получен. '
                'Отмечай существенные пробелы в gaps. Сами кандидаты остаются в OCR текущего паспорта. '
                'В steps перечисли построения и проверки для всех заявленных элементов. '
                'Если вид или размер не подтверждён, укажи неопределённость.'+ocr_guidance)},
            {'role':'user','content':prompt+'\nСохранённый паспорт: '+json.dumps(prompt_context,ensure_ascii=False,separators=separators)},
        ]
        if quick_first_pass:
            messages[0]['content']=(FAST_PASSPORT_GUIDANCE+
                'Используй поля views, features, steps, gaps и source_requirements из компактной схемы. '
                'Укажи единицы, статус и источник каждого размера. Значение в пикселях не является номиналом. '
                'Сохрани подтверждённые данные и ID существующего паспорта. '
                'В numeric_review_candidates geometry_binding определяет конкретный элемент, '
                'а ocr_reread показывает повторное чтение подписи и не определяет её геометрический смысл. '
                'circular_strokes_px — кандидаты окружностей. raster_bore_steps — уже найденные '
                'стенки проходов и расточек на разрезах. Возьми подтверждённые номиналы из '
                'throat_diameter_witness и counterbore_diameter_witness. Метки estimated — оценки, '
                'а не номиналы. Отметь каждый различимый проход и расточку в features. '
                +ocr_guidance)
        repairable={'FEATURE_VIEW_MISSING','FEATURE_UNPLANNED','STEP_FEATURE_UNKNOWN','STEP_INCOMPLETE',
                    'REQUIREMENT_LINK_MISMATCH','SOURCE_REQUIREMENT_UNACCOUNTED'}
        def preflight(update):
            started=time.monotonic()
            self.emit(event('passport_validation_started',drawing_id=drawing_id))
            try:
                result = self.mcp.call('tools/call',{'name':check['name'],'arguments':update})
            finally:
                self.emit(event('passport_validation_completed',drawing_id=drawing_id,
                                duration_s=time.monotonic()-started))
            readiness = payload(result)
            if (result.get('isError') or readiness.get('status')!='succeeded'
                    or readiness.get('drawing_id')!=drawing_id or readiness.get('revision')!=revision
                    or cancelled.is_set()):
                self.emit(event('passport_draft_recovery',drawing_id=drawing_id,status='not_ready',
                                error=readiness.get('error')))
                return None
            return readiness

        bounded_raster = bool(context.get('raster_outline_extent') and context.get('raster_bore_steps'))
        resumed_axial = 'preliminary_draft' in context and 'section_dimension_candidates' in context
        if (local_raster and not quick_first_pass and 'candidate_structure' not in context and (bounded_raster or resumed_axial)
                and context.get('view_layout_hypotheses') and (bounded_raster or separators is not None)
                and not record['body'].get('features') and not cancelled.is_set()):
            inventory_context=prompt_context
            if bounded_raster and (context.get('ocr') or {}).get('scoped_to_traces') and record.get('ocr'):
                inventory_context={**prompt_context,'ocr':record['ocr']}
            try:
                guide = self.propose_passport_inventory(record,inventory_context,prompt,cancelled)
            except (ProviderAnswerLimit,ValueError) as error:
                self.emit(event('passport_draft_inventory',drawing_id=drawing_id,revision=revision,
                                status='incomplete',error=str(error)))
                raise PassportDraftBlocked('Не удалось разделить черновик по геометрическим признакам. '
                                           'Предыдущая редакция сохранена.') from error
            if cancelled.is_set():
                return None
            context = {**inventory_context,'candidate_structure':guide,'inventory_guide':True,
                       'bounded_raster_grouping':bounded_raster}
        grouped=not quick_first_pass and compact and 'candidate_structure' in context and not record['body'].get('features')
        draft_before=None
        for attempt in range(1 if grouped else 2):
            try:
                if grouped:
                    item_id,draft=self.grouped_passport_draft(record,context,prompt,cancelled)
                    if draft is None:
                        return None
                else:
                    item_id,message,function_name = self.request_schema_completion(
                        messages,provider_schema,
                        'Передать черновик для проверки. Этот вызов не изменяет паспорт и не строит модель.',cancelled,
                    )
            except ProviderAnswerLimit as error:
                self.emit(event('passport_draft_recovery',drawing_id=drawing_id,status='answer_limit'))
                if (not quick_first_pass and not attempt and not grouped and local_raster and not cancelled.is_set()
                        and not record['body'].get('features') and context.get('view_layout_hypotheses')):
                    self.emit(event('passport_draft_recovery',drawing_id=drawing_id,status='grouping_after_answer_limit'))
                    try:
                        guide=self.propose_passport_inventory(record,prompt_context,prompt,cancelled)
                    except (ValueError,urllib.error.HTTPError) as inventory_error:
                        if isinstance(inventory_error,urllib.error.HTTPError):
                            inventory_error.close()
                        self.emit(event('passport_draft_inventory',drawing_id=drawing_id,
                                        revision=revision,status='incomplete',error=str(inventory_error)))
                    else:
                        if cancelled.is_set():
                            return None
                        context={**prompt_context,'candidate_structure':guide,'inventory_guide':True,
                                 'bounded_raster_grouping':True}
                        grouped=True
                        continue
                raise PassportDraftBlocked('Локальная модель не уместила черновик паспорта в лимит ответа.') from error
            except urllib.error.HTTPError as error:
                if error.code not in (400,422):
                    raise
                error.close()
                self.emit(event('passport_draft_recovery',drawing_id=drawing_id,status='schema_rejected'))
                return None
            except ValueError as error:
                if not grouped:
                    raise
                self.emit(event('passport_draft_recovery',drawing_id=drawing_id,
                                status='invalid_grouped_draft',error=str(error)))
                raise PassportDraftBlocked('Не удалось согласовать группы признаков паспорта. '+str(error)) from error
            if not grouped:
                self.emit(event('message_superseded',item_id=item_id))
                draft = schema_arguments(message,function_name)
            if compact and not grouped:
                try:
                    draft=compile_compact_passport_draft(
                        draft,candidate_ids=record['body']['candidate_ids'],allow_json_sections=True,
                        raster_ocr=(record.get('ocr') or {}).get('candidates') if local_raster else None,
                        reject_pixel_extents=local_raster and not user_clarified,
                        raster_scale=context.get('raster_circle_scale'))
                except ValueError as error:
                    self.emit(event('passport_draft_recovery',drawing_id=drawing_id,
                                    status='invalid_compact_draft',error=str(error)))
                    if local_raster:
                        failure = str(error)
                        if (attempt==0 and not cancelled.is_set() and isinstance(draft,dict)
                                and len(failure)<200 and ('unknown row field:' in failure or any(failure.endswith(suffix) for suffix in (
                                    'expected an array','unknown row field','missing required row field',
                                    'expected a short-key row object','expected nonempty text','unknown parameter status')))):
                            encoded=json.dumps(draft,ensure_ascii=False,separators=(',',':'))
                            if len(encoded)<=16000:
                                messages.append({'role':'user','content':(
                                    'Исправь только структуру предыдущего черновика. '
                                    'Сохрани значения, знаки, признаки и ссылки на источники. '
                                    'Поля верхнего уровня должны быть JSON-массивами, без JSON внутри строк. '
                                    'Объекты признаков и параметры размещай в своих массивах. '
                                    'В параметре оставь k, s, v и вложенное e для источника и единицы. '
                                    'Допустимые статусы s: confirmed, derived, assumed, estimated, ambiguous. '
                                    'Необязательное пустое поле пропусти. Ошибка формата: '+failure+
                                    '. Предыдущий черновик: '+encoded)})
                                continue
                        if 'duplicate identifier' in failure:
                            reason = 'В черновике повторяется ключ размера или элемента.'
                        elif 'requirement value conflicts' in failure:
                            reason = 'Значение размера расходится с записью в исходных требованиях.'
                        elif 'positive dimensions' in failure:
                            reason = 'Модель указала некорректную область отметки на чертеже.'
                        else:
                            reason = 'Модель вернула поля, которые не согласуются со схемой паспорта.'
                        raise PassportDraftBlocked(reason+' Паспорт остался на прежней редакции.') from error
                    return None
            elif not grouped and isinstance(draft,dict):
                # Flash Next can JSON-encode a top-level tool field a second time.
                for field,kind in (('features',list),('passport',dict)):
                    encoded=draft.get(field)
                    if isinstance(encoded,str) and len(encoded)<=65536:
                        try:
                            decoded=json.loads(encoded)
                        except (ValueError,RecursionError):
                            continue
                        if isinstance(decoded,kind):
                            draft[field]=decoded
            if isinstance(draft,dict) and 'preliminary_draft' in context and draft.get('features'):
                from passport_source_update import restore_preliminary_confirmations
                restored,missing_confirmations = restore_preliminary_confirmations(preliminary,draft)
                if missing_confirmations:
                    raise PassportDraftBlocked(
                        'Новый черновик пропустил элементы с принятыми уточнениями: '
                        +', '.join(missing_confirmations)+f'. Сохранена редакция {revision}.')
                if restored:
                    self.emit(event('passport_confirmations_restored',drawing_id=drawing_id,
                                    revision=revision,parameters=restored))
            issue = operation_argument_issue(draft,schema,'Паспорт')
            if issue or cancelled.is_set():
                self.emit(event('passport_draft_recovery',drawing_id=drawing_id,status='invalid_draft',error=issue))
                return None
            if local_raster and (not user_clarified or 'preliminary_draft' in context):
                proposed=self.keep_only_reviewed_raster_views(record,draft)
                if proposed:
                    self.emit(event('passport_draft_recovery',drawing_id=drawing_id,
                                    status='unconfirmed_view_claims',view_ids=proposed))
            if local_raster:
                from passport_source_update import confirm_user_declared_frame
                frame=confirm_user_declared_frame(record,draft,prompt)
                if frame:
                    self.emit(event('passport_user_frame_confirmed',drawing_id=drawing_id,revision=revision,
                                    evidence=frame))
            if self.settings.get('drawing_text_only') is True and not user_clarified:
                uncertain=self.mark_unanchored_raster_dimensions(record,draft)
                if uncertain:
                    self.emit(event('passport_draft_recovery',drawing_id=drawing_id,
                                    status='unanchored_dimensions',parameters=uncertain))
            if grouped and context.get('inventory_guide') and not cancelled.is_set():
                from drawing_end_hole_circle import measured_end_view_id
                end_view = measured_end_view_id(record,draft,context.get('section_end_hole_circle'))
                if end_view:
                    next(view for view in draft['passport']['views'] if view['id']==end_view)['reviewed']=True
                    self.emit(event('passport_end_view_verified',drawing_id=drawing_id,
                                    revision=revision,view_id=end_view))
                    from passport_mounting_roles import reclassify_mounting_facts, record_flange_flat_observation
                    pattern = context['section_end_hole_circle']
                    flat = record_flange_flat_observation(record,draft,end_view,pattern)
                    if flat:
                        self.emit(event('passport_flange_flat_observed',drawing_id=drawing_id,
                                        revision=revision,feature_id=flat,evidence=pattern['flat_offset_evidence']))
                    mounting = reclassify_mounting_facts(record,draft,end_view,pattern)
                    if mounting:
                        self.emit(event('passport_mounting_facts_reclassified',drawing_id=drawing_id,
                                        revision=revision,features=mounting))
                from passport_draft_groups import (confirm_axial_bore_diameters, confirm_rounded_right_bore_depth,
                                                    confirm_short_axial_step, confirm_terminal_flange_thickness)
                diameters = confirm_axial_bore_diameters(record,draft,context['candidate_structure'],
                    context.get('section_end_wall_candidates',()))
                if diameters:
                    self.emit(event('passport_end_bore_diameters_confirmed',drawing_id=drawing_id,
                                    revision=revision,parameters=diameters))
                neck = confirm_short_axial_step(record,draft,diameters,
                    context.get('section_axial_stations',{}).get('short_bore_step'))
                if neck:
                    self.emit(event('passport_short_bore_step_confirmed',drawing_id=drawing_id,
                                    revision=revision,parameters=neck))
                depth = confirm_rounded_right_bore_depth(record,draft,diameters,
                    context.get('section_axial_stations',{}).get('right_counterbore_depth'))
                if depth:
                    self.emit(event('passport_right_bore_depth_confirmed',drawing_id=drawing_id,
                                    revision=revision,parameter=depth))
                from drawing_web_thickness import confirm_web_thickness
                web_thickness = confirm_web_thickness(record,draft,
                    context.get('section_axial_stations',{}).get('web_thickness'))
                if web_thickness:
                    self.emit(event('passport_web_thickness_confirmed',drawing_id=drawing_id,
                                    revision=revision,parameter=web_thickness))
                confirmed = confirm_terminal_flange_thickness(record,draft,
                    context.get('section_axial_stations',{}).get('terminal_flange'))
                if confirmed:
                    self.emit(event('passport_terminal_flange_confirmed',drawing_id=drawing_id,
                                    revision=revision,parameter=confirmed))
            conflict=self.saved_passport_conflict(record['body'],draft)
            if conflict:
                self.emit(event('passport_draft_recovery',drawing_id=drawing_id,status='saved_fact_conflict',
                                conflicting_fact=conflict,revision=revision))
                raise PassportDraftBlocked(
                    f'Черновик меняет подтверждённые данные редакции {revision}: {conflict}.',
                    question=(f'Я сохранил редакцию {revision} паспорта. Черновик противоречит '
                              f'подтверждённым данным ({conflict}). Оставить прежнее значение '
                              'или внести исправление? Если нужно исправить, укажите точное значение.'),
                )
            if draft_before is not None and not self.preserves_passport_facts(draft_before,draft):
                self.emit(event('passport_draft_recovery',drawing_id=drawing_id,status='changed_facts'))
                raise PassportDraftBlocked('При исправлении привязок модель изменила исходные признаки или размеры.')
            update = {**draft,**ref,'expected_revision':revision,'candidate_ids':record['body']['candidate_ids']}
            readiness=preflight(update)
            if readiness is None:
                return None
            issues=readiness.get('issues') or []
            if (not attempt and readiness.get('ready_for_construction') is not True and issues
                    and not (readiness.get('missing') or readiness.get('uncertain'))
                    and all(issue.get('code')=='FEATURE_VIEW_MISSING' for issue in issues)):
                missing_views={issue['id'] for issue in issues}
                linked=self.link_passport_views(draft,missing_views,record['body'])
                if linked is not None and not cancelled.is_set():
                    self.emit(event('passport_draft_recovery',drawing_id=drawing_id,
                                    status='view_links_recovered',features=sorted(missing_views)))
                    update={**update,'features':linked}
                    readiness=preflight(update)
                    if readiness is None:
                        return None
            if readiness.get('ready_for_construction') is True:
                break
            if (quick_first_pass and readiness.get('next_stage')
                    and self.settings.get('mode')=='API' and is_flash_next(self.settings.get('model'))):
                return self.write_recovered_passport(update,item_id,partial=True)
            issues=readiness.get('issues') or []
            missing=readiness.get('missing') or []
            uncertain=readiness.get('uncertain') or []
            self.emit(event('passport_draft_recovery',drawing_id=drawing_id,status='not_ready',
                            issues=issues,missing=missing,uncertain=uncertain))
            if (quick_first_pass or grouped or attempt or missing or uncertain or not issues
                    or any(issue.get('code') not in repairable for issue in issues)):
                details=[]
                views={item['id']:item['label'] for item in draft['passport']['views']}
                features={item['id']:item['label'] for item in draft['features']}
                for issue in issues:
                    if len(details)==3:
                        break
                    identifier=issue.get('id') or issue.get('feature_id') or ''
                    if issue.get('code')=='VIEW_UNREVIEWED':
                        details.append(f'вид {views.get(identifier,identifier)} нужно сверить с исходным листом')
                    elif issue.get('code')=='FEATURE_VIEW_MISSING':
                        details.append(f'элемент {features.get(identifier,identifier)} нужно связать с его видом')
                    elif issue.get('code')=='GAP' and isinstance(issue.get('question'),str):
                        details.append(issue['question'].rstrip('.?'))
                    elif issue.get('code')=='SOURCE_REQUIREMENT_UNACCOUNTED':
                        label=issue.get('description') or identifier
                        details.append(f'требование «{label}» не связано с параметрами элемента')
                if missing:
                    details.append('пропущены обязательные поля: '+', '.join(
                        f"{features.get(item['feature_id'],item['feature_id'])} / {item['parameter']}"
                        for item in missing[:3]
                    ))
                if uncertain:
                    details.append('параметры без достаточного подтверждения: '+', '.join(
                        f"{features.get(item['feature_id'],item['feature_id'])} / {item['parameter']}"
                        for item in uncertain[:3]
                    ))
                if local_raster and not record['body'].get('features') and not cancelled.is_set():
                    checkpoint = self.save_preliminary_draft(record,update,cancelled)
                    if checkpoint:
                        reason = f"Черновик сохранён в редакции {checkpoint['revision']} и ждёт сверки."
                        if details:
                            reason += ' '+', '.join(details)+'.'
                        raise PassportDraftBlocked(reason,question=checkpoint['question'])
                if details:
                    raise PassportDraftBlocked('Черновик не прошёл проверку. '+', '.join(details)+'.')
                return None
            draft_before=draft
            repair_message=('Исправь только перечисленные связи и шаги. Сохрани все элементы, их размеры, '
                            'статусы, источники и ранее указанные виды. Ошибки MCP: '+json.dumps(issues,ensure_ascii=False))
            if function_name:
                messages.extend([
                    message,
                    {'role':'tool','tool_call_id':message['tool_calls'][0]['id'],'content':repair_message},
                ])
            else:
                messages.extend([
                    {'role':'assistant','content':json.dumps(draft,ensure_ascii=False)},
                    {'role':'user','content':repair_message},
                ])
        if cancelled.is_set():
            return None
        return self.write_recovered_passport(update,item_id)

    def save_preliminary_draft(self, record, draft, cancelled):
        from progress import PASSPORT_SAVE, event

        tool = next((item for item in self.mcp.tools if item['name']==PASSPORT_SAVE),None)
        if (cancelled.is_set() or not tool or not draft['features']
                or 'preliminary_draft' not in tool.get('inputSchema',{}).get('properties',{})):
            return None
        drawing_id,revision = record['drawing_id'],record['revision']
        result = self.mcp.call('tools/call',{'name':PASSPORT_SAVE,'arguments':{
            'drawing_id':drawing_id,'expected_revision':revision,'preliminary_draft':{
                'source_sha256':record['source']['sha256'],'features':draft['features'],'passport':draft['passport'],
            },
        }})
        checkpoint = payload(result)
        if (result.get('isError') or checkpoint.get('ready_for_construction') is not False
                or checkpoint.get('drawing_id')!=drawing_id
                or checkpoint.get('revision') not in (revision,revision+1)
                or not isinstance(checkpoint.get('question'),str)):
            return None
        self.emit(event('passport_preliminary_saved',drawing_id=drawing_id,revision=checkpoint['revision']))
        return checkpoint

    def save_measured_section_role(self, record, walls, web, cancelled):
        from progress import PASSPORT_SAVE, event

        section = record.get('section_evidence') or {}
        preliminary = record.get('preliminary_draft') or {}
        tool = next((item for item in self.mcp.tools if item['name']==PASSPORT_SAVE),None)
        if (cancelled.is_set() or section.get('role_review') or not preliminary or len(walls)!=2 or not tool
                or 'section_role' not in tool.get('inputSchema',{}).get('properties',{})):
            return None
        views = [view for view in preliminary['draft']['passport']['views']
                 if view['kind']=='section' and view['box']==section.get('section_box')]
        if len(views)!=1 or any(wall.get('radial_hatch',{}).get('kind')!='bore_wall' for wall in walls):
            return None
        if len(web.get('boundary_windows',()))!=2 or len(web.get('boundary_lines_px',()))!=2:
            return None
        drawing_id,revision = record['drawing_id'],record['revision']
        proof = {'source_sha256':record['source']['sha256'],'view_id':views[0]['id'],
                 'walls':[{'box':wall['box'],'lines':wall['walls_px']} for wall in walls],
                 'boundaries':[{'box':box,'line':line} for box,line in zip(
                     web['boundary_windows'],web['boundary_lines_px'])]}
        reply = self.mcp.call('tools/call',{'name':PASSPORT_SAVE,'arguments':{
            'drawing_id':drawing_id,'expected_revision':revision,'section_role':proof}})
        saved = payload(reply)
        if reply.get('isError'):
            self.emit(event('passport_section_role',drawing_id=drawing_id,revision=revision,status='not_verified',
                            error=saved.get('error')))
            return None
        if ((saved.get('drawing_id'),saved.get('revision'))!=(drawing_id,revision+1)
                or saved.get('ready_for_construction') is not False):
            raise PassportDraftBlocked('MCP не подтвердил сохранение результата сверки разреза.')
        latest = payload(self.mcp.call('tools/call',{'name':'tflex_get_drawing_passport','arguments':{
            'drawing_id':drawing_id,'revision':revision+1}}))
        role = latest.get('section_evidence',{}).get('role_review') or {}
        if (latest.get('revision')!=revision+1 or role.get('view_id')!=proof['view_id']
                or role.get('source_sha256')!=proof['source_sha256'] or role.get('geometry_role')!='axial_section'):
            raise PassportDraftBlocked('MCP не подтвердил результат сверки в новой редакции паспорта.')
        self.emit(event('passport_section_role',drawing_id=drawing_id,revision=revision+1,status='verified',role=role))
        return latest

    def save_section_evidence(self, record, chain, cancelled):
        from progress import PASSPORT_SAVE, event

        tool = next((item for item in self.mcp.tools if item['name']==PASSPORT_SAVE),None)
        if (cancelled.is_set() or not tool or
                'section_evidence' not in tool.get('inputSchema',{}).get('properties',{})):
            return None
        drawing_id,revision = record['drawing_id'],record['revision']
        pairs = [{**{key:pair[key] for key in ('bars_px','nominal_mm_candidate')},
                  'candidate_ids':[row['candidate_id'] for row in pair['readings']]}
                 for pair in chain.get('paired_diameters',())]
        evidence = {'source_sha256':record['source']['sha256'],'section_box':chain['section_box'],
                    'dimensions':[{key:row[key] for key in ('bar_px','nominal_mm_candidate','candidate_id')}
                                  for row in chain['dimensions']],
                    'paired_diameters':pairs}
        response = self.mcp.call('tools/call',{'name':PASSPORT_SAVE,'arguments':{
            'drawing_id':drawing_id,'expected_revision':revision,'section_evidence':evidence}})
        saved = payload(response)
        if response.get('isError') or saved.get('revision')!=revision+1 or saved.get('drawing_id')!=drawing_id:
            raise PassportDraftBlocked('Паспорт изменился или MCP отклонил запись обмера. Проверьте текущую редакцию.')
        latest = payload(self.mcp.call('tools/call',{'name':'tflex_get_drawing_passport','arguments':{
            'drawing_id':drawing_id}}))
        if latest.get('revision')!=revision+1 or latest.get('section_evidence',{}).get('source_sha256')!=evidence['source_sha256']:
            raise PassportDraftBlocked('MCP не подтвердил сохранённый обмер. Проверьте текущую редакцию.')
        self.emit(event('passport_section_evidence_saved',drawing_id=drawing_id,revision=revision+1))
        return latest

    def review_saved_visual_passport(self, record, attachments, vision_pass, cancelled):
        from drawing_input import read_drawing_stroke_boxes
        from drawing_passport_review import (VIEW_REVIEW_SCHEMA, apply_review, nominal_review_schema,
                                             nominal_review_targets, review_views)
        from progress import event

        source=record.get('source') or {}
        digest=source.get('sha256')
        original=None
        for path in dict.fromkeys(attachments.values()):
            if cancelled.is_set():
                raise ProviderRequestCancelled()
            try:
                data=path.read_bytes()
            except OSError:
                continue
            if digest and hashlib.sha256(data).hexdigest()==digest:
                original=path,data
                break

        views=review_views(record)
        targets=nominal_review_targets(record) if self.settings.get('mcp_mode')=='MCP' else []
        if any(issue.get('code')=='OCR_VALUE_MISMATCH' and (not targets or
                issue.get('parameter','').removesuffix('_mm') in ('length','width','height','thickness','depth'))
               for issue in (record.get('audit') or {}).get('issues',())):
            # Audit boxes use original pixels. Ask for the whole owning view, not just the wrong label.
            boxes=[row['box'] for row in views if row.get('reviewed') and
                   all(type(n) is int for n in row['box'])]
            boxes=list(dict.fromkeys(tuple(box) for box in boxes))
            selected=[]
            for box in boxes:
                if len(selected)==3 or sum(w*h for _,_,w,h in selected)+box[2]*box[3]>4000000:
                    continue
                selected.append(list(box))
            strokes=read_drawing_stroke_boxes(self.mcp,record['drawing_id'],record['revision'],selected,
                                               line_limit=32) if selected else []
            if strokes:
                vision_pass.record_evidence('tflex_read_drawing_strokes',{'strokes':strokes})
        else:
            strokes=[]

        review={}
        item_id='passport-review-'+str(uuid4())
        if original and views and not cancelled.is_set():
            path,data=original
            mime='image/jpeg' if path.suffix.lower() in ('.jpg','.jpeg') else 'image/png'
            content=[
                {'type':'text','text':'Исходный лист и рамки видов в его пикселях: '+json.dumps(
                    views,ensure_ascii=False,separators=(',',':'))},
                {'type':'image_url','image_url':{'url':'data:'+mime+';base64,'+base64.b64encode(data).decode()}},
            ]
            if targets:
                content[0]['text']+='\nСпорные привязки и размеры: '+json.dumps(targets,ensure_ascii=False,separators=(',',':'))
                from io import BytesIO
                from PIL import Image
                crop_boxes={}
                for target in targets:
                    box=target.get('prior_box')
                    if (isinstance(box,list) and len(box)==4 and all(type(value) is int for value in box)
                            and 0<max(box[2:])<=180):
                        crop_boxes.setdefault(tuple(box),[]).append((target['feature_id'],target['parameter']))
                if crop_boxes:
                    try:
                        with Image.open(BytesIO(data)) as image:
                            for (x,y,w,h),identifiers in list(crop_boxes.items())[:3]:
                                bounds=(max(0,x-16),max(0,y-16),min(image.width,x+w+16),min(image.height,y+h+16))
                                zoom=image.crop(bounds)
                                zoom=zoom.resize((zoom.width*3,zoom.height*3),Image.Resampling.LANCZOS)
                                with BytesIO() as stream:
                                    zoom.save(stream,format='PNG')
                                    encoded=base64.b64encode(stream.getvalue()).decode()
                                content.append({'type':'text','text':f'Увеличенная область {bounds} исходного листа: {identifiers}'})
                                content.append({'type':'image_url','image_url':{'url':'data:image/png;base64,'+encoded}})
                    except (OSError,ValueError):
                        pass    # The original drawing remains attached.
            guidance=(
                'Верни в nominals только явно прочитанные размерные надписи из указанного списка. '
                'Сверь выноску и нужный вид. mark — точная надпись, value_mm — её числовой номинал, '
                'box — рамка самой надписи в пикселях исходного листа. Для диаметра сохрани знак Ø. '
                'Пустой nominals допустим, если надпись отсутствует или она относится к другому элементу. '
                if targets else 'Размеры, шаги и признаки хранятся в прежней редакции.'
            )
            try:
                request_window=vision_pass.start_request(cancelled)
                item_id,message=self.request_completion([
                    {'role':'system','content':(
                        'Сверь названия и роли существующих видов по приложенному листу. '
                        'Для перепутанного вида верни его прежний id, правильные label и kind. '
                        'Оставляй пропуски в views, если роль ясна уже сейчас или ты сомневаешься. '
                        'Ответ — только JSON по схеме. '+guidance
                    )},
                    {'role':'user','content':content},
                ],[],request_window,response_schema=nominal_review_schema() if targets else VIEW_REVIEW_SCHEMA)
                if message.get('tool_calls'):
                    raise ValueError('Досверка ждёт JSON в тексте ответа.')
                review=json.loads(message.get('content') or '',object_pairs_hook=unique_json_object)
            except (ProviderRequestCancelled, PassportPassExhausted, TimeoutError, OSError, ValueError) as error:
                if cancelled.is_set():
                    raise ProviderRequestCancelled() from error
                self.emit(event('passport_view_review_unavailable',error_type=type(error).__name__))
        if cancelled.is_set():
            raise ProviderRequestCancelled()
        update=apply_review(record,strokes,review,nominal_targets=targets)
        if update is None:
            text='Досверка сохранила текущую редакцию. Для оставшихся размеров нужен источник на чертеже.'
            questions=passport_rule_questions(record)
            if questions:
                text='Досверка сохранила текущую редакцию.\n[УТОЧНЕНИЕ] '+' '.join(questions)
        else:
            item_id,text=self.write_recovered_passport(update,item_id,partial=True)
        self.messages.append({'role':'assistant','content':text})
        self.emit(event('message_completed',item_id=item_id,text=text))
        return item_id,text

    def write_recovered_passport(self, update, item_id, *, partial=False):
        from progress import PASSPORT_SAVE, event

        drawing_id,revision = update['drawing_id'],update['expected_revision']
        result = self.mcp.call('tools/call',{'name':PASSPORT_SAVE,'arguments':update})
        saved = payload(result)
        if result.get('isError') or saved.get('drawing_id')!=drawing_id or saved.get('revision')!=revision+1:
            raise RuntimeError('MCP не подтвердил запись восстановленного паспорта. Проверьте его текущую редакцию.')
        self.emit(event('passport_draft_recovery',drawing_id=drawing_id,status='saved',revision=revision+1))
        text='Подтверждённые размеры сохранены. Остальные элементы ещё проверяются.' if partial else (
            'Паспорт проверен и сохранён в редакции '+str(revision+1)+'.')
        return item_id,text

    @staticmethod
    def keep_only_reviewed_raster_views(record,draft):
        trusted={view['id']:view for view in record['body'].get('passport',{}).get('views',[])
                 if view.get('reviewed') is True}
        proposed=[]
        for view in draft['passport']['views']:
            if view.get('reviewed') is not True:
                continue
            prior=trusted.get(view['id'])
            if not prior or any(view.get(key)!=prior.get(key) for key in ('kind','label','box')):
                view['reviewed']=False
                proposed.append(view['id'])
        return proposed

    @staticmethod
    def mark_unanchored_raster_dimensions(record,draft):
        source=record.get('source') or {}
        width,height=source.get('width'),source.get('height')
        if type(width) is not int or type(height) is not int or min(width,height)<=0:
            return []
        known={entry['id'] for entry in (record.get('ocr') or {}).get('candidates',[])}
        prior={feature['id']:feature['parameters'] for feature in record['body'].get('features',[])}
        unanchored=[]
        for feature in draft['features']:
            for name,entry in feature['parameters'].items():
                if entry['status']!='derived' or type(entry.get('value')) not in (int,float):
                    continue
                if entry==prior.get(feature['id'],{}).get(name) or known.intersection(entry.get('candidate_ids',[])):
                    continue
                box=entry.get('source_box')
                if box and box[0]>=0 and box[1]>=0 and box[2]>0 and box[3]>0 and (
                        box[0]+box[2]<=width and box[1]+box[3]<=height):
                    continue
                entry['status']='estimated'
                unanchored.append(f"{feature['id']}.{name}")
        return unanchored

    @staticmethod
    def link_passport_views(draft, feature_ids, previous):
        prior_links={item['id'] for item in previous.get('features',[]) if item.get('view_ids')}
        if feature_ids & prior_links:
            return None
        views=[view for view in draft['passport']['views']
               if view['reviewed'] and view['kind'] in ('view','section','detail','isometry')]

        def contains(view_box, source_box):
            x,y,w,h=view_box
            sx,sy,sw,sh=source_box
            return (w>0 and h>0 and sw>0 and sh>0 and x<=sx and y<=sy
                    and sx+sw<=x+w and sy+sh<=y+h)

        linked=[]
        for feature in draft['features']:
            if feature['id'] not in feature_ids:
                linked.append(feature)
                continue
            if feature.get('view_ids'):
                return None
            boxes=[item['source_box'] for item in feature['parameters'].values() if 'source_box' in item]
            boxes.extend(item['box'] for item in draft['passport'].get('source_requirements',[])
                         if item['feature_id']==feature['id'] and 'box' in item)
            if not boxes:
                return None
            candidates={tuple(view['id'] for view in views if contains(view['box'],box)) for box in boxes}
            if len(candidates)!=1:
                return None
            [matches]=candidates
            if len(matches)!=1:
                return None
            linked.append({**feature,'view_ids':list(matches)})
        return linked

    @staticmethod
    def saved_passport_conflict(previous, draft):
        features={item['id']:item for item in draft['features']}
        for feature in previous.get('features',[]):
            updated=features.get(feature['id'],{}).get('parameters',{})
            for name,old in feature['parameters'].items():
                if old.get('status')!='confirmed':
                    continue
                new=updated.get(name,{})
                if any(key in old and new.get(key)!=old[key]
                       for key in ('status','value','unit','quantity','source_box')) or not set(
                           old.get('candidate_ids',[])).issubset(new.get('candidate_ids',[])):
                    label=f"{feature['label']} / {name}"
                    if 'value' in old:
                        unit={'mm':'мм','deg':'°'}.get(old.get('unit'),old.get('unit',''))
                        saved=f"{old['value']} {unit}".strip()
                        return f"{label}, сохранено {saved}"
                    return label
        requirements={item['id']:item for item in draft['passport'].get('source_requirements',[])}
        for old in previous.get('passport',{}).get('source_requirements',[]):
            if 'expected_value' not in old:
                continue
            new=requirements.get(old['id'],{})
            if any(key in old and new.get(key)!=old[key] for key in ('feature_id','expected_value','box')):
                return f"исходное требование {old['id']}"
        return None

    @staticmethod
    def preserves_passport_facts(previous, updated):
        # A retry may repair relationships, but cannot alter the geometry/evidence it was asked to link.
        def facts(record):
            return {
                item['id']:(item['label'],item['required'],{
                    key:{name:value for name,value in param.items() if name!='requirement_ids'}
                    for key,param in item['parameters'].items()
                }) for item in record['features']
            }
        return (facts(previous)==facts(updated) and all(
            previous['passport'].get(key)==updated['passport'].get(key)
            for key in ('views','gaps','source_requirements')
        ))

    def recover_chat_recipe(self, name, args, original, cancelled):
        parent = args['operation_id']
        expected = {key: value for key, value in args.items() if key != 'operation_id'}
        invoke = self.build_invoker(cancelled, 'chat_recipe_reconcile')
        try:
            receipt = invoke('tflex_operation_reconcile', {
                'operation_id': parent, 'expected_request': expected,
            }, accept_partial=True)
        except RuntimeError:
            return original
        if (receipt.get('operation_id') != parent or receipt.get('request_matches') is not True
                or receipt.get('checkpoint_confirmed') is not True):
            return original
        children = receipt.get('children') or []
        count = receipt.get('step_count')
        if type(count) is not int or not 0 < len(children) <= count:
            return original
        model_receipt = {key: value for key, value in receipt.items() if key != 'child_statuses'}
        if receipt.get('status') == 'succeeded' and len(children) == count:
            return {'structuredContent': {**model_receipt, 'recovered_from_journal': True}}
        if receipt.get('auto_resume') is not True or len(children) == count or cancelled.is_set():
            return {'structuredContent': model_receipt, 'isError': True}
        revision = receipt['context']['document']['revision']
        resumed_id = str(uuid4())
        continuation = {**args, 'operation_id': resumed_id, 'expected_revision': revision, 'resume_from': parent}
        try:
            result = self.mcp.call('tools/call', {'name': name, 'arguments': continuation})
        except Exception:
            result = {'structuredContent': {'status': 'outcome_unknown'}, 'isError': True}
        return {**result, 'structuredContent': {
            **(result.get('structuredContent') or {}), 'operation_id': resumed_id,
            'resume_from': parent, 'recovered_from_journal': True,
        }}

    @staticmethod
    def has_revision_bound_request(args):
        return (isinstance(args.get('args'), dict) and bool(args.get('document_id'))
                and type(args.get('expected_revision')) is int and bool(args.get('operation_id')))

    @staticmethod
    def is_plain_native_write(name, args):
        return (name == 'tflex_run' and not str(args.get('id', '')).startswith('recipe:')
                and not args.get('passport_source') and not args.get('resume_from'))

    def remember_mutation(self, name, args):
        self.last_mutation_uuid = args['operation_id']
        self.last_native_request = (deepcopy(args) if self.is_plain_native_write(name,args)
                                    and self.has_revision_bound_request(args) else None)
        self.last_auto_sequence = deepcopy(args) if name==AUTO_SEQUENCE else None

    def recover_chat_auto_sequence(self, args, cancelled):
        if cancelled.is_set():
            return None
        identifier=args['operation_id']
        try:
            recovered=self.mcp.call('tools/call',{'name':'tflex_operation_reconcile',
                                                'arguments':{'operation_id':identifier}})
        except (queue.Empty, TimeoutError, ConnectionResetError, BrokenPipeError, RuntimeError):
            return None
        row=recovered.get('structuredContent') or {}
        if (not cancelled.is_set() and row.get('id')=='auto:sequence' and
                row.get('operation_id')==identifier and row.get('document_id')==args['document_id'] and
                row.get('status') in ('succeeded','partial','committed_unverified','verification_failed')):
            return {**recovered,'structuredContent':{**row,'recovered_from_journal':True}}
        return None

    def call_chat_tool(self, name, args, cancelled):
        recipe = (name in ('tflex_run', 'tflex_codemode_execute')
                  and str(args.get('id', '')).startswith('recipe:'))
        native = self.is_plain_native_write(name, args)
        auto_sequence = name==AUTO_SEQUENCE
        recovery_args = {**args,'args':{}} if auto_sequence else args
        recovery_allowed = (native or recipe or auto_sequence) and self.has_revision_bound_request(recovery_args)
        try:
            result = self.mcp.call('tools/call', {'name': name, 'arguments': args})
        except (queue.Empty, TimeoutError, ConnectionResetError, BrokenPipeError, RuntimeError):
            if not recovery_allowed:
                raise
            result = {'structuredContent': {'status': 'outcome_unknown'}, 'isError': True}
        status = (result.get('structuredContent') or {}).get('status')
        if not recovery_allowed or status not in ('running', 'outcome_unknown') or cancelled.is_set():
            return result
        if recipe:
            return self.recover_chat_recipe(name, args, result, cancelled)
        if auto_sequence:
            return self.recover_chat_auto_sequence(args,cancelled) or result
        invoke = self.build_invoker(cancelled, 'chat_mutation_reconcile')
        recovered = recover_native_write(invoke, args, cancelled, match_request=True)
        if recovered:
            return {'structuredContent': {**recovered, 'recovered_from_journal': True}}
        return result

    def build_invoker(self, cancelled, route, *, recover_plan=False):
        from progress import event, stage_label, safe, tool_failure

        def invoke(name,args,*,validate=None,accept_partial=False):
            if cancelled.is_set():
                raise RuntimeError('Построение остановлено перед следующей операцией.')
            mutation = name in ('tflex_run',AUTO_SEQUENCE)
            if mutation and self.settings.get('confirm_mutations') and not self.approve(name,args):
                raise RuntimeError('Пользователь отменил операцию '+args.get('id',name)+'. Построение остановлено.')
            if cancelled.is_set():
                raise RuntimeError('Построение остановлено перед следующей операцией.')
            operation_id = args.get('operation_id') or str(uuid4())
            label = ('Проверяю признаки по паспорту' if name=='tflex_verify_model_features'
                     else self.mcp.stage_label(name,args) if hasattr(self.mcp,'stage_label') else stage_label(name,args))
            technical = {'tool':name,'arguments':safe(args),'execution_route':route}
            self.emit(event('stage_started',operation_id=operation_id,text=label,technical=technical))
            original_error = None
            try:
                if mutation and args.get('operation_id'):
                    self.remember_mutation(name,args)
                result = (self.call_chat_tool(name,args,cancelled) if name==AUTO_SEQUENCE
                          else self.mcp.call('tools/call',{'name':name,'arguments':args}))
            except Exception as error:
                original_error = error
                result = {'structuredContent': {
                    'status': 'outcome_unknown' if mutation else 'failed',
                    'error': str(error),
                }, 'isError': True}
            data = result.get('structuredContent') or {}
            can_reconcile = name=='tflex_run' and (recover_plan or (self.is_plain_native_write(name, args)
                                                           and self.has_revision_bound_request(args)))
            if can_reconcile and data.get('status') in ('running', 'outcome_unknown'):
                recovered = recover_native_write(invoke, args, cancelled, match_request=not recover_plan)
                if recovered:
                    original_error = None
                    result = {'structuredContent': recovered}
                    data = recovered
                    technical = {**technical, 'recovered_from_journal': True}
            if original_error is not None:
                self.emit(event('stage_completed',operation_id=operation_id,text=label,success=False,
                                technical={**technical,'status':data['status'],'error':safe(str(original_error))}))
                if can_reconcile or name==AUTO_SEQUENCE:
                    raise BuildStepOutcomeUnknown('MCP не подтвердил исход операции '+operation_id+
                                                  '. Сверьте журнал перед продолжением.') from None
                if mutation:
                    raise RuntimeError('MCP не подтвердил исход операции '+operation_id+'; автоматического повтора нет.') from None
                raise RuntimeError('MCP не подтвердил чтение '+name+'. Построение остановлено.') from None
            ok = ((not result.get('isError') and data.get('status') == 'succeeded')
                  or (accept_partial and data.get('status') == 'partial'))
            failure = tool_failure(result) if not ok else None
            if name=='tflex_verify_model_features' and ok:
                ok = data.get('all_checks_passed') is True and data.get('geometry_valid') is True and data.get('body_count')==1
                if not ok:
                    failure = 'Нативная проверка не подтвердила все элементы одного тела.'
            status = data.get('status')
            if ok and validate:
                failure = validate(data)
                if failure is not None:
                    ok, status = False, 'verification_failed'
            self.emit(event('stage_completed',operation_id=operation_id,text=label,success=ok,
                            technical={**technical,'status':status,'rollback':data.get('rollback'),'error':safe(failure)}))
            if not ok:
                if (can_reconcile or name==AUTO_SEQUENCE) and status in ('running', 'outcome_unknown'):
                    raise BuildStepOutcomeUnknown('MCP не подтвердил исход операции '+operation_id+
                                                  '. Сверьте журнал перед продолжением.')
                if (name=='tflex_next_build_step' and status=='verification_failed'
                        and isinstance(failure,dict) and isinstance(failure.get('repair_candidate'),dict)):
                    raise BuildPlanMaterialMismatch(failure['message'],failure['repair_candidate'])
                suffix = (' UUID '+operation_id+'.') if mutation else ''
                raise RuntimeError(str(failure or 'MCP отклонил '+name)+suffix)
            return data

        return invoke

    def execute_checked_plan(self, plan_id, plan, cancelled, *, checkpoint=None):
        if 'result' in plan:
            return plan['result']
        # Reserve the plan first. An interrupted mutation is never retried blindly.
        result = {'status':'failed','completed':[],'applied_steps':0,'plan_id':plan_id}
        plan['result'] = result
        invoke = self.build_invoker(cancelled,'checked_plan_stepwise',recover_plan=True)
        command = plan['first_call']
        try:
            for _ in range(plan['step_count']):
                operation_id = str(uuid4())
                result['last_operation_id'] = operation_id
                request = {**command,'operation_id':operation_id}
                if checkpoint is not None:
                    checkpoint['attempted'] = request
                invoke('tflex_run',request)
                result['applied_steps'] += 1
                state = invoke('tflex_next_build_step',{'plan_id':plan_id,'operation_id':operation_id})
                result['completed'] = state['completed']
                if checkpoint is not None:
                    checkpoint.update(current=state.get('next_call'),completed_operations=[
                        row['operation_id'] for row in result['completed']])
                if state.get('execution_finished') is True:
                    result.update(status='succeeded',verification_pending=state.get('verification_pending',True))
                    return result
                command = state.get('next_call')
                if not isinstance(command,dict):
                    raise RuntimeError('MCP не подтвердил следующий шаг плана.')
            raise RuntimeError('MCP не подтвердил завершение проверенного плана.')
        except RuntimeError as error:
            status = ('outcome_unknown' if isinstance(error, BuildStepOutcomeUnknown)
                      else 'partial' if result['applied_steps'] else 'failed')
            result.update(status=status,error={'message':str(error)})
            if isinstance(error,BuildPlanMaterialMismatch):
                result['repair_candidate'] = error.repair_candidate
            return result

    def try_material_plan_repair(self, original_prompt, result, cancelled):
        from progress import event

        candidate = result.get('repair_candidate')
        if not isinstance(candidate,dict) or not original_prompt:
            return
        local = urlsplit(self.settings.get('url','')).hostname in ('localhost','127.0.0.1','::1')
        if not (local or is_flash_next(self.settings['model'])):
            return
        expected = (candidate['document_id'],candidate['expected_revision'])
        if confirmed_document({'document':getattr(self.mcp,'document',None)})!=expected:
            return
        schema = {'name':'tflex_material_check_placement','schema':{
            'type':'object','additionalProperties':False,'required':['placement','quote'],'properties':{
                'placement':{'type':'string','enum':['after','before','unclear']},
                'quote':{'type':'string'},
            },
        }}
        system = (
            'Classify when the original user asks to check the sample point. '
            'Use after when the user says to check the point after the listed operation '
            'and the proposed operation matches the user request. Use before for a precondition, '
            'or unclear if the timing or operation does not match. Quote the complete, exact sentence '
            'from the original request, including the timing and point. Do not paraphrase or propose a different operation.'
        )
        step = candidate['steps'][0]
        evidence = {
            'request':original_prompt,
            'remaining_operation':{'id':step['id'],'args':{key:value for key,value in step['args'].items()
                                                          if key!='target_ref'}},
            'sample_to_check':candidate['original_check']['expected'],
        }
        try:
            item_id,message,function_name = self.request_schema_completion(
                [{'role':'system','content':system},
                 {'role':'user','content':json.dumps(evidence,ensure_ascii=False)}],
                schema,'Указать место проверки по исходному запросу.',cancelled,
            )
        except (RuntimeError,urllib.error.HTTPError,ValueError):
            if cancelled.is_set():
                raise
            return
        self.emit(event('message_superseded',item_id=item_id))
        decision = schema_arguments(message,function_name)
        if not isinstance(decision,dict) or decision.get('placement')!='after':
            return
        quote = decision.get('quote')
        if not isinstance(quote,str) or len(quote.strip())<12 or quote.strip() not in original_prompt:
            return
        if not re.search(r'после|по окончании|в результате|\bafter\b',quote,re.I):
            return
        sample, = candidate['original_check']['expected']['samples']
        points = re.findall(r'\[\s*([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)\s*\]',quote)
        material = (r'пустот|\bvoid\b|\bempty\b' if sample['enclosure']=='outside'
                    else r'материал|сплошн|\bmaterial\b|\bsolid\b')
        if (not any([float(value) for value in point]==sample['point_mm'] for point in points)
                or not re.search(material,quote,re.I)):
            return
        if confirmed_document({'document':getattr(self.mcp,'document',None)})!=expected:
            return
        invoke = self.build_invoker(cancelled,'checked_plan_repair')
        request = {key:value for key,value in candidate.items() if key!='original_check'}
        try:
            plan = invoke('tflex_check_build_plan',request)
        except RuntimeError:
            if cancelled.is_set():
                raise
            return
        self.emit(event('build_plan_repair',text='Проверка относится к результату оставшейся операции.',
                        technical={'quote':quote,'failed_plan':result['plan_id'],'prepared_plan':plan['plan_id']}))
        return self.execute_checked_plan(plan['plan_id'],{'first_call':plan['first_call'],
                                         'step_count':len(plan['steps'])},cancelled)

    def finish_material_repair(self, item_id, sample_count):
        from progress import event

        answer = ('Исправленный план выполнен в текущем документе. '
                  f'Проверено точек материала и пустоты: {sample_count}.')
        self.emit(event('message_superseded',item_id=item_id))
        self.messages.append({'role':'assistant','content':answer})
        item_id += '-cad-proof'
        self.emit(event('message_completed',item_id=item_id,text=answer))
        return item_id,answer

    def try_axial_stations(self, prompt, cancelled):
        from progress import event

        header = re.match(r'\s*построй(?:те)?\s+осевой профиль\s+по станциям\s*:?\s*', prompt, re.I)
        if not header:
            return None
        try:
            stations, end = json.JSONDecoder().raw_decode(prompt, header.end())
        except ValueError:
            return None
        if (prompt[end:].strip().rstrip('.').strip() or not isinstance(stations, list)
                or not 2 <= len(stations) <= 40 or any(
                    not isinstance(row, list) or len(row) != 3
                    or any(type(value) not in (int, float) or abs(value) > 1e9 or not math.isfinite(value)
                           for value in row)
                    for row in stations)):
            return None
        tools = {'tflex_get_context', 'tflex_check_build_plan', 'tflex_next_build_step', 'tflex_run'}
        identity = confirmed_document({'document': self.mcp.document})
        if not identity or not tools <= {tool['name'] for tool in self.mcp.tools}:
            return None
        invoke = self.build_invoker(cancelled, 'axial_stations')
        context = invoke('tflex_get_context', {})
        if (confirmed_document(context) != identity or context.get('operations') != []
                or any(context.get(key) for key in ('profiles', 'sketches', 'nodes', 'paths', 'lcss', 'drawing_views'))):
            return None
        preview = invoke('tflex_check_build_plan', {
            'document_id': identity[0], 'expected_revision': identity[1], 'axial_stations_mm': stations,
        })
        plan_id, steps, first = (preview.get(key) for key in ('plan_id', 'steps', 'first_call'))
        if not plan_id or not isinstance(first, dict) or not steps:
            raise RuntimeError('MCP не подтвердил план осевого профиля.')
        result = self.execute_checked_plan(plan_id, {'first_call': first, 'step_count': len(steps)}, cancelled)
        if result['status'] != 'succeeded':
            raise RuntimeError(result['error']['message'])
        if result.get('verification_pending') is not False:
            raise RuntimeError('MCP не подтвердил проверки осевого профиля.')
        summary = 'Осевой профиль построен. T‑FLEX подтвердил одно тело, габариты и цилиндрические участки.'
        item_id = 'native-'+str(uuid4())
        self.messages.append({'role':'assistant','content':summary})
        self.emit(event('message_completed',item_id=item_id,text=summary))
        return item_id,summary


    def try_offset_block_bore(self, spec, snapshot, tools, cancelled):
        from progress import event

        top_level = [row for row in snapshot.get('operations') or [] if row.get('top_level') is True]
        blocks = [row for row in top_level if row.get('type')=='Block' and not row.get('orthogonal_parameters')]
        if not blocks:
            return None
        if len(top_level)!=1:
            raise RuntimeError('Для смещённого отверстия нужен один основной прямоугольный блок.')
        required = {'tflex_measure','tflex_check_build_plan','tflex_next_build_step',
                    'tflex_run','tflex_verify_model_features'}
        if not required <= tools:
            raise RuntimeError('В MCP недоступен проверяемый план смещённого отверстия.')
        pin = confirmed_document(snapshot)
        stock = blocks[0].get('ref')

        def current_document():
            return confirmed_document({'document':self.mcp.document})

        stale = 'Документ или ревизия блока изменились. Снова укажите актуальную модель.'
        if not pin or current_document()!=pin or not current_operation_ref(stock,pin):
            raise RuntimeError(stale)
        invoke = self.build_invoker(cancelled,'offset_block_bore')
        measured = invoke('tflex_measure',{'target_ref':stock})
        if confirmed_document(measured.get('context') or {})!=pin or current_document()!=pin:
            raise RuntimeError(stale)
        measurement = measured.get('measurement') or {}
        low,high = measurement.get('min_mm'),measurement.get('max_mm')
        if (measurement.get('valid') is not True or measurement.get('body_count')!=1
                or any(not isinstance(bounds,list) or len(bounds)!=3 or
                       any(type(value) not in (float,int) or not math.isfinite(value) for value in bounds)
                       for bounds in (low,high))
                or any(lower>=upper for lower,upper in zip(low,high))):
            raise RuntimeError('T-FLEX не подтвердил габариты одного тела прямоугольного блока.')
        diameter,xy = spec
        radius = diameter/2
        face_tolerance = .001
        if not all(lower+face_tolerance < center-radius and center+radius < upper-face_tolerance
                   for lower,center,upper in zip(low[:2],xy,high[:2])):
            raise RuntimeError('Окружность отверстия должна целиком лежать внутри габаритов блока по X и Y.')

        def verify(features, revision):
            def checked_revision(data):
                if (data.get('document_id'),data.get('revision'))!=revision or current_document()!=revision:
                    return stale

            return invoke('tflex_verify_model_features',{'document_id':revision[0],'expected_revision':revision[1],
                'required_features':[{'feature_id':row['feature_id'],'source':'запрос и нативный обмер блока'}
                                     for row in features],
                'features':features},validate=checked_revision)

        # A transformed Block can have a world bounding box larger than its actual stock.
        planes = []
        for axis in range(3):
            for side in (low,high):
                minimum,maximum = low.copy(),high.copy()
                minimum[axis] = maximum[axis] = side[axis]
                planes.append({'kind':'face','expected':{'surface_type':'PlaneSurface','min_mm':minimum,
                    'max_mm':maximum,'tolerance_mm':face_tolerance}})
        verify([{'feature_id':'rectangular_stock','checks':planes}],pin)

        size = [upper-lower for lower,upper in zip(low,high)]
        height = size[2]+2
        center = [*xy,low[2]+size[2]/2]
        if (not all(math.isfinite(value) for value in (*size,height,center[2])) or
                not center[2]-height/2 < low[2] < high[2] < center[2]+height/2):
            raise RuntimeError('Габариты блока выходят за пределы расчёта инструмента.')
        cutter = {'axis':'Z','diameter_mm':diameter,'height_mm':height,'center_mm':center}
        steps = [
            {'key':'cutter','id':'create_cylinder','args':cutter},
            {'key':'bore','id':'boolean','args':{'type':'Subtract','target_ref':stock,'tool_ref':{'$step':'cutter'}}},
        ]
        checked = invoke('tflex_check_build_plan',{'document_id':pin[0],'expected_revision':pin[1],
            'steps':steps,'checks':[{'after':'bore','scope':'model','expected':{'body_count':1,'size_mm':size}}]})
        first = checked.get('first_call') or {}
        if (current_document()!=pin or (first.get('document_id'),first.get('expected_revision'))!=pin):
            raise RuntimeError(stale)
        if (not checked.get('plan_id') or first.get('id')!='create_cylinder'
                or any((first.get('args') or {}).get(key)!=value for key,value in cutter.items())):
            raise RuntimeError('MCP не подтвердил план смещённого отверстия.')
        result = self.execute_checked_plan(checked['plan_id'],
            {'first_call':first,'step_count':len(steps)},cancelled)
        if result['status']=='outcome_unknown':
            raise BuildStepOutcomeUnknown(result['error']['message'])
        if result['status']!='succeeded':
            raise RuntimeError(result['error']['message'])

        final = current_document()
        completed = result.get('completed') or []
        target = completed[-1].get('created_ref') if completed else None
        if (result.get('verification_pending') is not False or [row.get('key') for row in completed]!=['cutter','bore']
                or not final or final[0]!=pin[0] or final[1]<=pin[1] or not current_operation_ref(target,final)):
            raise RuntimeError('MCP не подтвердил результат и новую ревизию детали с отверстием.')
        features = [
            {'feature_id':'stock','checks':[{'kind':'bounds','expected':{'min_mm':low,'max_mm':high}}]},
            {'feature_id':'offset_bore','checks':[{'kind':'bore_z','expected':{
                'center_xy_mm':xy,'diameter_mm':diameter,'z_span_mm':[low[2],high[2]],
                'void_below':True,'void_above':True}}]},
        ]

        verify(features,final)
        summary = (f'T-FLEX подтвердил одно тело и сквозное отверстие Ø{diameter:g} мм вдоль Z '
                   f'с центром X={xy[0]:g} мм, Y={xy[1]:g} мм.')
        item_id = 'native-'+str(uuid4())
        self.messages.append({'role':'assistant','content':summary})
        self.emit(event('message_completed',item_id=item_id,text=summary))
        return item_id,summary

    def try_rectangular_bore_packet(self,prompt,cancelled):
        from progress import event

        spec=rectangular_bore_spec(prompt)
        pin=confirmed_document({'document':getattr(self.mcp,'document',None)})
        packet=self.settings.get('mcp_mode')==AUTO_CAD_MODE
        required={'tflex_get_context','tflex_verify_model_features'}
        required |= {AUTO_SEQUENCE} if packet else {'tflex_check_build_plan','tflex_next_build_step','tflex_run'}
        if (not spec or not pin or getattr(self.mcp,'construction_passports',None) or
                not required <= {tool['name'] for tool in self.mcp.tools}):
            return None
        invoke=self.build_invoker(cancelled,'rectangular_bore_auto' if packet else 'rectangular_bore_plan')
        snapshot=invoke('tflex_get_context',{})
        if (confirmed_document(snapshot)!=pin or snapshot.get('operations')!=[] or
                any(snapshot.get(key) for key in ('profiles','sketches','nodes','paths','lcss','drawing_views'))):
            return None

        size,center,axis,diameter,depth=spec
        low=[position-length/2 for position,length in zip(center,size)]
        high=[position+length/2 for position,length in zip(center,size)]
        hole={'target_ref':{'$step':'stock'},'diameter_mm':diameter,'axis':axis,
              'mode':'through' if depth is None else 'blind'}
        if depth is not None:
            hole['depth_mm']=depth
        args={'document_id':pin[0],'expected_revision':pin[1],'operation_id':str(uuid4()),'steps':[
            {'key':'stock','id':'create_block','args':dict(zip(('x_mm','y_mm','z_mm'),size),center_mm=center)},
            {'key':'bore','id':'hole','args':hole},
        ]}
        def check_receipt(data):
            document=confirmed_document(data.get('context') or {})
            if (data.get('operation_id')!=args['operation_id'] or not document or document[0]!=pin[0] or
                    document[1]<=pin[1] or document!=confirmed_document({'document':self.mcp.document})):
                return 'T-FLEX не подтвердил документ и ревизию построенного тела.'
            return None

        if packet:
            receipt=invoke(AUTO_SEQUENCE,args,validate=check_receipt)
            revision=receipt['context']['document']['revision']
        else:
            checked_plan=invoke('tflex_check_build_plan',{key:args[key]
                for key in ('document_id','expected_revision','steps')})
            first=checked_plan.get('first_call')
            if not checked_plan.get('plan_id') or not isinstance(first,dict):
                raise RuntimeError('MCP не подтвердил план блока с отверстием.')
            result=self.execute_checked_plan(checked_plan['plan_id'],
                {'first_call':first,'step_count':len(args['steps'])},cancelled)
            if result['status']!='succeeded':
                raise RuntimeError(result['error']['message'])
            current=confirmed_document({'document':self.mcp.document})
            if not current or current[0]!=pin[0] or current[1]<=pin[1]:
                raise RuntimeError('MCP не подтвердил новую ревизию детали с отверстием.')
            revision=current[1]
        features=[{'feature_id':'stock','checks':[
            {'kind':'bounds','expected':{'min_mm':low,'max_mm':high}},
        ]}, *centered_bore_checks(low,high,axis,[(diameter,depth)])]
        invoke('tflex_verify_model_features',{'document_id':pin[0],'expected_revision':revision,
            'required_features':[{'feature_id':row['feature_id'],'source':'размеры из запроса'} for row in features],
            'features':features})
        dimensions=' × '.join(format(value,'g') for value in size)
        bore='сквозное отверстие' if depth is None else f'глухое отверстие глубиной {depth:g} мм'
        summary=f'Построил деталь {dimensions} мм. T-FLEX подтвердил одно тело и {bore} Ø{diameter:g} по оси {axis}.'
        item_id='native-'+str(uuid4())
        self.messages.append({'role':'assistant','content':summary})
        self.emit(event('message_completed',item_id=item_id,text=summary))
        return item_id,summary

    def try_corner_plate(self, prompt, cancelled):
        from progress import event

        definition = corner_plate_plan(prompt)
        required = {'tflex_get_context','tflex_check_build_plan','tflex_next_build_step','tflex_run','tflex_measure'}
        current = getattr(self.mcp,'document',None)
        if not definition or not current or not required <= {tool['name'] for tool in self.mcp.tools}:
            return
        invoke = self.build_invoker(cancelled,'corner_plate')
        snapshot = invoke('tflex_get_context', {})
        document = confirmed_document(snapshot)
        if (not document or document[0] != current['document_id'] or snapshot.get('operations') != []
                or any(snapshot.get(key) for key in ('profiles','sketches','nodes','paths','lcss'))):
            raise RuntimeError('Для построения плиты с вырезом выберите пустую 3D-деталь.')
        steps, checks = definition
        preflight = invoke('tflex_check_build_plan', {'document_id':document[0],
            'expected_revision':document[1],'steps':steps,'checks':checks})
        plan_id = preflight.get('plan_id')
        if not plan_id or not isinstance(preflight.get('first_call'),dict):
            raise RuntimeError('MCP не зарегистрировал план построения плиты.')
        plan = {'first_call':preflight['first_call'],'step_count':len(steps)}
        result = self.execute_checked_plan(plan_id,plan,cancelled)
        if result['status']!='succeeded':
            raise RuntimeError(result['error']['message'])
        measured = invoke('tflex_measure',{})['measurement']
        if measured.get('valid') is not True or measured.get('body_count') != 1:
            raise RuntimeError('T-FLEX не подтвердил корректное тело плиты.')
        item_id = 'native-'+str(uuid4())
        summary = 'Построил плиту с угловым вырезом. T-FLEX подтвердил одно тело, габариты и шесть стенок контура.'
        self.messages.append({'role':'assistant','content':summary})
        self.emit(event('message_completed',item_id=item_id,text=summary))
        return item_id,summary

    def try_structured_plan(self, prompt, snapshot, available_tools, cancelled):
        from progress import event

        operations = planned_operations(self.settings, prompt)
        document = confirmed_document(snapshot)
        if (not operations or not document or not STRUCTURED_PLAN_TOOLS <= available_tools
                or snapshot.get('operations') != []):
            return
        explicit = explicit_parameters(prompt, operations[1])
        if not explicit:
            return
        base_parameters, edge_parameters = explicit
        size = [base_parameters[key] for key in ('x_mm', 'y_mm', 'z_mm')]
        low, high = [-n/2 for n in size], [n/2 for n in size]
        bounds, = edge_parameters['edge_refs']
        try:
            sides = outer_edge_sides(bounds['min_mm'],bounds['max_mm'],low,high)
        except RuntimeError as error:
            raise RuntimeError(str(error)+' Блок не создан.') from None
        kind = 'fillet' if operations[1] == 'fillet_edges' else 'chamfer'
        finish_size = edge_parameters['radius_mm' if kind == 'fillet' else 'width_mm']
        if finish_size < .01 or any(finish_size >= size[i]-.01 for i in sides):
            raise RuntimeError('Размер обработки не помещается у заданной кромки. Блок не создан.')
        if kind == 'chamfer' and edge_parameters['angle_deg'] != 45:
            return
        expected_body = {'body_count': 1, 'size_mm': size}
        invoke = self.build_invoker(cancelled, 'structured_build_plan')
        try:
            catalogue = invoke('tflex_describe_operations', {'ids': list(operations)})
            schema = plan_schema(operations, catalogue['operations'], explicit)
            if not schema:
                return
            system = (
                'Заполни параметры двух шагов T-FLEX по запросу. Все длины в мм. '
                'Координаты границ ребра относятся к заготовке до обработки. Не выдумывай '
                'размеры, ребро или угол. Если не хватает данных или нужны дополнительные операции, '
                'укажи complete=false.'
            )
            item_id, message, function_name = self.request_schema_completion(
                [{'role':'system','content':system},{'role':'user','content':prompt}],
                schema, 'Передать два шага на проверку T-FLEX.', cancelled,
            )
            self.emit(event('message_superseded', item_id=item_id))
            steps = plan_steps(message, operations, explicit, function_name=function_name)
            if not steps or cancelled.is_set():
                return
            preflight = invoke('tflex_check_build_plan', {
                'document_id': document[0], 'expected_revision': document[1], 'steps': steps,
                'checks': [{'after': step['key'], 'scope': 'model', 'expected': expected_body} for step in steps],
            })
        except (RuntimeError, urllib.error.HTTPError, ValueError):
            if cancelled.is_set():
                raise
            return
        plan_id, first_call = preflight.get('plan_id'), preflight.get('first_call')
        if not plan_id or not isinstance(first_call, dict):
            return
        result = self.execute_checked_plan(plan_id, {'first_call': first_call, 'step_count': len(steps)}, cancelled)
        if result['status'] != 'succeeded':
            raise RuntimeError(result['error']['message'])
        completed = result['completed']
        end = completed[-1] if completed else {}
        target = end.get('created_ref')
        if end.get('key') != 'edge' or not target:
            raise RuntimeError('MCP не подтвердил ссылку на обработанную кромку.')
        mass_available = snapshot.get('native_mass_properties') is not False
        verify_finished_edge((kind,finish_size,sides),low,high,target,invoke,mass_available)
        dimensions = ' × '.join(format(n, 'g') for n in size)
        summary = (f'Построил блок {dimensions} мм и обработал выбранное ребро. '
                   'T-FLEX подтвердил размер и положение обработки и габариты тела.')
        if mass_available:
            summary += ' Объём совпал с расчётом.'
        self.messages.append({'role': 'assistant', 'content': summary})
        self.emit(event('message_completed', item_id=item_id+'-result', text=summary))
        return item_id+'-result', summary

    def run_plate(self, spec, parts, cancelled):
        from progress import event

        required = {'tflex_run','tflex_list_documents','tflex_get_context','tflex_verify_model_features'}
        if required - {tool['name'] for tool in self.mcp.tools}:
            raise RuntimeError('Подключённый MCP не поддерживает все операции построения и проверки плиты.')
        document = getattr(self.mcp,'document',None)
        if not document:
            raise RuntimeError('Выберите пустой целевой документ перед построением плиты.')
        pinned = (document.get('document_id'),document.get('revision'))
        messages = [{'role':'system','content':PLATE_SYSTEM}, {'role':'user','content':parts}]
        tools = [plate_tool_definition()]
        structured = spec.compact_input and self.compact_tools
        if structured:
            schema = {'name':PLATE_TOOL,'schema':tools[0]['function']['parameters']}
            normalized = json.dumps(spec.geometry,ensure_ascii=False)
            prompt = next((part['text'] for part in parts if part.get('type')=='text'),'')
            messages = [
                {'role':'system','content':('Return the machining dimensions as the required schema. '
                 'Preserve the confirmed world coordinates and diameters exactly.')},
                {'role':'user','content':prompt+'\nПараметры, прочитанные из команды: '+normalized},
            ]
            native_item = 'native-'+str(uuid4())
            try:
                item_id,message,function_name = self.request_schema_completion(
                    messages,schema,'Подтвердить размеры плиты из команды.',cancelled)
                self.emit(event('message_superseded',item_id=item_id))
                if not matches_plate_arguments(schema_arguments(message,function_name),spec.geometry):
                    self.emit(event('structured_geometry_fallback',text='Использую размеры, однозначно заданные в команде.'))
            except (RuntimeError,urllib.error.URLError,ValueError):
                if cancelled.is_set():
                    raise
                self.emit(event('structured_geometry_fallback',text='Использую размеры, однозначно заданные в команде.'))
            item_id = native_item
        else:
            for _ in range(2):
                item_id,message = self.request_completion(messages,tools,cancelled)
                calls = message.get('tool_calls') or []
                if len(calls) == 1 and isinstance(calls[0],dict):
                    call = calls[0]
                    function = call.get('function') or {}
                    if call.get('id') and function.get('name') == PLATE_TOOL:
                        try:
                            args = json.loads(function.get('arguments',''))
                        except (TypeError,ValueError):
                            args = None
                        if matches_plate_arguments(args,spec.geometry):
                            break
                messages.append({'role':'user','content':PLATE_RETRY})
            else:
                raise RuntimeError('Модель не передала точные размеры плиты структурированным вызовом. CAD не изменён.')

        current = self.mcp.document or {}
        if (current.get('document_id'),current.get('revision')) != pinned:
            raise RuntimeError('Закреплённый документ изменился во время разбора задания.')

        route = 'stepwise_native'
        codemode = self.settings.get('mcp_mode') in CODEMODE_MODES
        if getattr(self.mcp,'task_metrics',None) is not None:
            self.mcp.task_metrics['execution_route'] = route
        self.log('Построение','Пошаговый MCP в режиме Codemode' if codemode else 'Пошаговый MCP')

        invoke = self.build_invoker(cancelled, route)

        if not structured:
            self.messages.append(message)
        try:
            execute_plate(spec,lambda:self.mcp.document,invoke)
        except Exception as error:
            if not structured:
                self.messages.append({'role':'tool','tool_call_id':call['id'],'content':str(error)})
            raise
        if not structured:
            self.messages.append({'role':'tool','tool_call_id':call['id'],'content':
                                  'Пошаговый MCP подтвердил геометрию плиты, обоих отверстий и кармана.'})
        summary = 'Построил одно тело. Проверил размеры плиты, центры и диаметры обоих сквозных отверстий, дно и четыре стенки кармана.'
        if spec.save_path:
            summary += '\nМодель сохранена в «'+spec.save_path+'».'
        if codemode:
            summary += '\nВ режиме Codemode использованы пошаговые операции MCP.'
        self.messages.append({'role':'assistant','content':summary})
        self.log('Модель',summary)
        self.emit(event('message_completed',item_id=item_id,text=summary))
        return item_id,summary

    def run_support(self, spec, prompt, cancelled):
        from progress import event

        required = {'tflex_run', 'tflex_list_documents', 'tflex_get_context', 'tflex_measure', 'tflex_list_faces'}
        if required - {tool['name'] for tool in self.mcp.tools}:
            raise RuntimeError('Подключённый MCP не поддерживает все операции построения и проверки опоры.')
        geometry = spec.geometry
        context_result = self.mcp.call('tools/call', {'name': 'tflex_get_context', 'arguments': {}})
        context = context_result.get('structuredContent') or {}
        document = context.get('document')
        if (context_result.get('isError') or context.get('status') != 'succeeded' or not document
                or context.get('operations') or context.get('profiles')):
            raise RuntimeError('Для построения опоры по паспорту требуется закреплённая пустая деталь.')

        properties = {}
        for key, value in geometry.items():
            description = SUPPORT_FIELDS[key]
            properties[key] = {'type': 'number', 'description': description}
            if isinstance(value, list):
                properties[key].update(type='array', items={'type': 'number'},
                                       minItems=len(value), maxItems=len(value))
        schema = {'name': 'support_passport', 'strict': True, 'schema': {
            'type': 'object', 'properties': properties,
            'required': list(properties), 'additionalProperties': False}}
        fields = json.dumps(SUPPORT_FIELDS, ensure_ascii=False)
        system = 'Передай явно указанные размеры опоры по предложенной схеме. Поля: '+fields
        # The parser already checked that the cutouts lie on both end faces.
        model_prompt = re.sub(r'X=\s*[−-][\d.,]+\s+и\s+\+[\d.,]+\s+(?=прямоугольный сквозной вырез)',
                              '', prompt)
        messages = [{'role': 'system', 'content': system}, {'role': 'user', 'content': model_prompt}]
        for _ in range(2):
            try:
                item_id, message, function_name = self.request_schema_completion(
                    messages, schema, 'Подтвердить размеры опоры из паспорта.', cancelled,
                )
            except urllib.error.HTTPError as error:
                if error.code not in (400, 422):
                    raise
                return None
            decoded = schema_arguments(message,function_name)
            self.emit(event('message_superseded',item_id=item_id))
            # JSON booleans compare equal to some numbers in Python.
            if (isinstance(decoded, dict) and decoded.keys() == geometry.keys()
                    and all((type(value) in (int, float) if not isinstance(geometry[key], list)
                             else isinstance(value, list) and all(type(x) in (int, float) for x in value))
                            and value == geometry[key] for key, value in decoded.items())):
                break
            messages.append({'role': 'user', 'content': 'Сверь все числа с паспортом. Нужна глубина выреза внутрь, без координат X торцов.'})
        else:
            raise RuntimeError('Модель не подтвердила номиналы паспорта. Геометрия не изменена.')

        if cancelled.is_set() or self.mcp.document != document:
            raise RuntimeError('Сеанс или ревизия пустой детали изменились. Построение не начато.')
        route = 'stepwise_native_support'
        if getattr(self.mcp, 'task_metrics', None) is not None:
            self.mcp.task_metrics['execution_route'] = route
        self.log('Построение', 'Пошаговый MCP по проверенному паспорту опоры')
        verification = execute_support(spec, lambda: self.mcp.document, self.build_invoker(cancelled, route))
        summary = ('Опора построена одним телом. Проверены габариты, два торцевых выреза, стойка, оба ребра, '
                   'сквозное отверстие, расточка и верхний паз. Модель открыта для сохранения.')
        if verification['volume_status'] == 'unavailable':
            summary += ' Эта версия API CAD не предоставляет нативный обмер объёма.'
        if self.settings.get('mcp_mode') in CODEMODE_MODES:
            summary += '\nВ режиме Codemode использованы пошаговые операции MCP.'
        self.messages.append({'role': 'assistant', 'content': summary})
        self.emit(event('message_completed', item_id=item_id, text=summary))
        return item_id, summary

    def try_slot_edit(self, prompt, cancelled):
        from progress import event, safe, tool_failure

        requested = SLOT_EDIT_REQUEST.fullmatch(prompt)
        if not requested or self.settings.get('mcp_mode') not in CODEMODE_MODES or os.environ.get('TFLEX_RESEARCH_MODE') != '1':
            return None
        depth = float(requested['depth'].replace(',', '.'))
        sheet = requested['sheet'] is not None
        output = Path(requested['path']) if requested['path'] else None
        if not 0 < depth < float('inf') or cancelled.is_set():
            return None
        if output is not None and (not output.is_absolute() or not output.parent.is_dir() or output.exists()):
            raise RuntimeError('Укажите путь нового GRB в существующей папке.')

        def call(name, args):
            return self.mcp.call('tools/call', {'name': name, 'arguments': args})

        context_result = call('tflex_get_context', {})
        context = context_result.get('structuredContent') or {}
        candidate = context.get('tower_slot_research_editing') or {}
        document = context.get('document') or {}
        if (context_result.get('isError') or context.get('status') != 'succeeded' or not candidate
                or bool(candidate.get('update_existing_drawing')) != sheet):
            return None
        floor = candidate.get('floor_z_mm')
        if type(floor) not in (int, float) or not math.isfinite(floor):
            measurement_result = call('tflex_measure', {'target_ref': candidate['tool_ref']})
            measured = measurement_result.get('structuredContent') or {}
            minimum = measured.get('measurement', {}).get('min_mm')
            if (measurement_result.get('isError') or measured.get('status') != 'succeeded'
                    or measured.get('context', {}).get('document') != document
                    or not isinstance(minimum, list) or len(minimum) != 3
                    or type(minimum[2]) not in (int, float) or not math.isfinite(minimum[2])):
                return None
            floor = minimum[2]

        if not sheet or requested['verb'].casefold() != 'измени':
            top = candidate.get('top_z_mm')
            if type(top) not in (int, float) or not math.isfinite(top):
                model_result = call('tflex_measure', {})
                model = model_result.get('structuredContent') or {}
                maximum = model.get('measurement', {}).get('max_mm')
                if (model_result.get('isError') or model.get('status') != 'succeeded'
                        or model.get('context', {}).get('document') != document
                        or not isinstance(maximum, list) or len(maximum) != 3
                        or type(maximum[2]) not in (int, float) or not math.isfinite(maximum[2])):
                    return None
                top = maximum[2]
            current_depth = top - floor
            shrinking = requested['verb'].casefold() == 'уменьши'
            if requested['verb'].casefold() != 'измени' and (depth >= current_depth if shrinking else depth <= current_depth):
                raise RuntimeError(f'Сейчас глубина паза {current_depth:g} мм. Новая глубина противоречит направлению правки.')

        depth_request=f'{requested["verb"]} глубину паза до {requested["depth"]} мм.'
        messages = [{'role': 'system', 'content': SLOT_EDIT_SYSTEM}, {'role': 'user', 'content': depth_request}]
        for _ in range(2):
            item_id, message = self.request_completion(messages, [SLOT_EDIT_DEFINITION], cancelled)
            calls = message.get('tool_calls') or []
            if len(calls) == 1 and calls[0].get('id') and calls[0].get('function', {}).get('name') == SLOT_EDIT_TOOL:
                try:
                    arguments = json.loads(calls[0]['function']['arguments'])
                except (KeyError, TypeError, ValueError):
                    arguments = None
                if (isinstance(arguments, dict) and set(arguments) == {'depth_mm'}
                        and type(arguments['depth_mm']) in (int, float) and arguments['depth_mm'] == depth):
                    break
            messages.append({'role': 'user', 'content': 'Передай только глубину из запроса вызовом инструмента.'})
        else:
            raise RuntimeError('Модель не передала запрошенную глубину паза. Геометрия не изменена.')

        if cancelled.is_set() or self.mcp.document != document:
            raise RuntimeError('Сеанс или ревизия детали изменились до правки паза.')
        request = {'id': SLOT_EDIT_ID, 'operation_id': str(uuid4()),
                   'document_id': document['document_id'], 'expected_revision': document['revision'],
                   'args': {'target_ref': candidate['target_ref'], 'tool_ref': candidate['tool_ref'],
                            'expected_floor_z_mm': floor, 'depth_mm': depth, 'update_existing_drawing': sheet}}
        if candidate.get('input_grb_sha256'):
            request['args']['input_grb_sha256'] = candidate['input_grb_sha256']
        if not self.approve('tflex_run', request) or cancelled.is_set():
            raise RuntimeError('Правка паза остановлена до вызова CAD.')

        identifier = request['operation_id']
        label = 'Изменяю глубину паза и обновляю существующий лист' if sheet else 'Изменяю глубину паза'
        technical = {'tool': 'tflex_run', 'arguments': safe(request)}
        self.emit(event('stage_started', operation_id=identifier, text=label, technical=technical))
        try:
            result = call('tflex_run', request)
        except Exception:
            self.emit(event('stage_completed', operation_id=identifier, text=label, success=False, technical=technical))
            raise RuntimeError('Исход правки неизвестен. Проверьте UUID '+identifier+' в журнале MCP.') from None
        data = result.get('structuredContent') or {}
        drawing = data.get('tower_slot_drawing_evidence') or {}
        geometry = data.get('tower_slot_evidence') or {}
        def matches_depth(value):
            return type(value) in (int, float) and math.isclose(value, depth, rel_tol=0, abs_tol=.002)
        if sheet:
            confirmed = drawing.get('after_commit_verified') is True and matches_depth(drawing.get('depth_mm'))
        else:
            after = geometry.get('after') or {}
            level = after.get('floor_z_mm')
            confirmed = (geometry.get('verified') is True and geometry.get('verified_before_commit') is True
                         and type(level) in (int,float) and matches_depth(top-level)
                         and after.get('floor_faces') == 2)
        ok = not result.get('isError') and data.get('status') == 'succeeded' and confirmed
        self.emit(event('stage_completed', operation_id=identifier, text=label, success=ok,
                        technical={**technical, 'status':data.get('status'),
                                   'error':safe(tool_failure(result)) if not ok else None}))
        if not ok:
            raise RuntimeError(str(tool_failure(result) or 'Мост не подтвердил правку паза.')+' UUID '+identifier+'.')
        route = 'tower_slot_with_drawing' if sheet else 'tower_slot_geometry'
        metrics = getattr(self.mcp,'task_metrics',None)
        if isinstance(metrics,dict):
            metrics['execution_route'] = route
        verified_document = dict(self.mcp.document or {})
        invoke = self.build_invoker(cancelled,route)
        summary = f'Глубина паза {depth:g} мм.'
        if sheet:
            self.verify_slot_drawing(call,drawing,document['document_id'],matches_depth,identifier)
            summary += (f' Обновлён тот же лист, сохранены виды ({drawing["view_count"]}) '
                        f'и привязки размеров ({drawing["dimension_count"]}).')
        else:
            readback = invoke('tflex_measure', {})
            measured = readback.get('measurement') or {}
            expected, volume = after.get('volume_mm3'), measured.get('volume_mm3')
            if ((readback.get('context') or {}).get('document') != verified_document or
                    measured.get('valid') is not True or measured.get('body_count') != 1 or
                    type(expected) not in (int,float) or expected <= 0 or type(volume) not in (int,float) or
                    not math.isclose(volume,expected,rel_tol=0,abs_tol=.02)):
                raise RuntimeError('Правка применена, но повторный обмер не подтвердил модель. UUID '+identifier+'.')
            summary += f' Два участка дна подтверждены на Z={level:g} мм.'
        if output is not None:
            current = self.mcp.document or {}
            if output.exists() or current != verified_document or current.get('document_id') != document['document_id']:
                raise RuntimeError('Правка выполнена. Для сохранения выберите новый GRB в том же документе.')
            saved=invoke('tflex_run',{'id':'save_document','args':{'path':str(output)},'operation_id':str(uuid4()),
                                       'document_id':current['document_id'],'expected_revision':current['revision']})
            if not output.is_file() or (saved.get('context',{}).get('document') or {}).get('document_id')!=document['document_id']:
                raise RuntimeError('Мост не подтвердил путь сохранённого GRB.')
            summary += f' Сохранено в «{output}».'
        self.messages.append({'role': 'assistant', 'content': summary})
        self.log('Модель', summary)
        self.emit(event('message_completed', item_id=item_id, text=summary))
        return item_id, summary

    def verify_slot_drawing(self,call,evidence,document_id,matches_depth,identifier):
        from progress import event
        review_tool = 'tflex_inspect_flange_dimension_layout'
        review_id, review_label = str(uuid4()), 'Проверяю размер паза и привязки на листе'
        self.emit(event('stage_started', operation_id=review_id, text=review_label, technical={'tool': review_tool}))
        try:
            inspection = call(review_tool, {'include_contours': True, 'include_rendered_annotations': True})
            layout = inspection.get('structuredContent') or {}
            dimensions = layout.get('dimensions', [])
            slot = next((item for item in dimensions if item['object_id'] == evidence['depth_dimension_id']), {})
            ink = layout.get('rendered_annotation_ink') or {}
            verified = (not inspection.get('isError') and layout.get('status') == 'succeeded'
                        and layout.get('document_id') == document_id
                        and layout.get('revision_read_end') == (self.mcp.document or {}).get('revision')
                        and layout.get('page_name') == evidence['page_name']
                        and len(layout.get('views', [])) == evidence['view_count']
                        and len(dimensions) == evidence['dimension_count']
                        and all(item.get('linked_outline_ids') for item in dimensions)
                        and matches_depth(slot.get('value')) and ink.get('status') == 'checked')
        except Exception:
            verified = False
        self.emit(event('stage_completed', operation_id=review_id, text=review_label, success=verified,
                        technical={'tool': review_tool}))
        if not verified:
            raise RuntimeError('Правка применена, но итоговый лист не подтверждён. Проверьте UUID '+identifier+'.')


    def read_previous_operation(self, cancelled, *, recover=False):
        from progress import event, tool_failure
        from recovery import recovery

        identifier = self.last_mutation_uuid
        if not identifier:
            return 'not_found', 'В этом чате ещё нет отправленной операции CAD. Можно проверить текущую модель.'
        if cancelled.is_set():
            raise RuntimeError('Задание остановлено перед чтением статуса операции.')
        name = 'tflex_operation_status'
        args = {'operation_id':identifier}
        read_id = str(uuid4())
        technical = {'tool':name,'arguments':args}
        label = 'Читаю статус операции CAD'
        read_ok = False
        self.emit(event('stage_started',operation_id=read_id,text=label,technical=technical))
        try:
            result = self.mcp.call('tools/call',{'name':name,'arguments':args})
            row = result.get('structuredContent') or {}
            status = row.get('status')
            if cancelled.is_set():
                raise RuntimeError('Задание остановлено во время чтения статуса операции.')
            if status!='not_found' and row.get('operation_id')!=identifier:
                raise RuntimeError(str(tool_failure(result) or 'Мост не подтвердил запись операции в журнале.'))
            read_ok = True
            if row.get('reconcile_required') is True:
                status = 'outcome_unknown'
            request = self.last_native_request
            if (recover and status in ('not_found','running','outcome_unknown') and request
                    and request['operation_id']==identifier
                    and any(tool['name']=='tflex_operation_reconcile' for tool in self.mcp.tools)):
                invoke = self.build_invoker(cancelled,'resume_native_reconcile')
                recovered = recover_native_write(invoke,request,cancelled,match_request=True)
                if recovered:
                    status = 'succeeded'
            packet=self.last_auto_sequence
            if (recover and status in ('not_found','running','outcome_unknown') and packet
                    and packet['operation_id']==identifier
                    and any(tool['name']=='tflex_operation_reconcile' for tool in self.mcp.tools)):
                recovered=self.recover_chat_auto_sequence(packet,cancelled)
                if recovered:
                    row=recovered['structuredContent']
                    status=row['status']
            if status == 'not_found':
                return status, f'В журнале текущего T-FLEX нет записи для операции {identifier}.'
            if status == 'succeeded':
                return status, f'T-FLEX подтвердил выполнение операции {identifier}.'
            _, reason, action = recovery(row.get('error'),status=status,operation_id=identifier)
            return status, f'Операция {identifier}. {reason or str(status)} {action}'
        finally:
            self.emit(event('stage_completed',operation_id=read_id,text=label,success=read_ok,technical=technical))

    def seal_interrupted_tool_exchange(self):
        """Keep historical tool calls paired when a turn exits midway through them."""
        completed = set()
        for message in reversed(self.messages):
            if message['role'] == 'tool':
                completed.add(message['tool_call_id'])
                continue
            for call in message.get('tool_calls') or []:
                if call['id'] not in completed:
                    self.messages.append({'role':'tool','tool_call_id':call['id'],
                                          'content':json.dumps({
                        'status':'interrupted',
                        'action':'В журнале чата нет подтверждённого ответа MCP. Проверь документ и исход операции перед продолжением.',
                    },ensure_ascii=False)})
            break

    def run(self, prompt, images, cancelled, *, source_images=None, plate_prompt=None,
            require_execution=False, ready_passport_id=None, task_id=None, vision_pass=None):
        if self.small_local_context and task_id and task_id!=self.local_task_id:
            self.local_task_id, self.local_task_start = task_id,len(self.messages)
        try:
            return self._run(prompt, images, cancelled, source_images=source_images, plate_prompt=plate_prompt,
                             require_execution=require_execution, ready_passport_id=ready_passport_id, vision_pass=vision_pass)
        except Exception:
            self.needs_resume_context = True
            raise
        finally:
            self.seal_interrupted_tool_exchange()
            if cancelled.is_set():
                self.needs_resume_context = True

    def _run(self, prompt, images, cancelled, *, source_images=None, plate_prompt=None,
            require_execution=False, ready_passport_id=None, vision_pass=None):
        from progress import PASSPORT_SAVE, Task, asks_for_document, clarification, event, stage_label, safe, tool_failure
        original_request = plate_prompt or prompt.partition('\n')[0]
        if not images and not source_images:
            question=edge_finish_clarification(original_request)
            if question:
                item_id='edge-clarification-'+str(uuid4())
                self.emit(event('message_completed',item_id=item_id,text=question))
                return item_id,'[УТОЧНЕНИЕ] '+question
        if not self.mcp:
            if not self.owns_mcp:raise RuntimeError('Связь с закреплённым MCP потеряна. Освободите MCP и подключитесь заново; исход операции нужно проверить.')
            self.mcp = Mcp(self.settings)
        attachments = {f'attachment:{i}': path.resolve()
                       for i, path in enumerate(images if source_images is None else source_images, 1)}
        requested_uuid = _OPERATION_UUID.search(original_request)
        previous_uuid = (self.last_mutation_uuid
                         if self.needs_resume_context or _OPERATION_STATUS_REQUEST.search(original_request) else None)
        status_requested = bool(requested_uuid or _OPERATION_STATUS_REQUEST.search(original_request))
        read_previous = (self.compact_tools and not attachments and not images
                         and _PREVIOUS_OPERATION_STATUS.fullmatch(prompt)
                         and any(tool['name']=='tflex_operation_status' for tool in self.mcp.tools))
        request_text = prompt
        if self.needs_resume_context and not read_previous:
            request_text += ('\nПредыдущий ход прерван. Если задача продолжает его, начни с текущего '
                             'документа и сохранённого паспорта. Используй подтверждённые результаты и актуальную ревизию.')
            if previous_uuid and any(tool['name']=='tflex_operation_status' for tool in self.mcp.tools):
                status, summary = self.read_previous_operation(cancelled,recover=True)
                if status in (None, 'running', 'outcome_unknown', 'not_found'):
                    raise BuildStepOutcomeUnknown(summary)
                request_text += '\nСостояние по журналу MCP: '+summary
            self.needs_resume_context = False
        if images:
            request_text += '\nЛокальные идентификаторы вложений по порядку: ' + ', '.join(attachments)
        parts = [{'type':'text','text':request_text}]
        for path in images:
            mime = 'image/jpeg' if path.suffix.lower() in ('.jpg','.jpeg') else 'image/png'
            parts.append({'type':'image_url','image_url':{'url':'data:'+mime+';base64,'+
                base64.b64encode(path.read_bytes()).decode()}})
        self.messages.append({'role':'user','content':parts})
        if read_previous:
            _, summary = self.read_previous_operation(cancelled)
            item_id = 'native-'+str(uuid4())
            self.messages.append({'role':'assistant','content':summary})
            self.emit(event('message_completed',item_id=item_id,text=summary))
            return item_id,summary
        original_prompt = plate_prompt if plate_prompt is not None else prompt
        if (require_execution and not attachments and not images and not status_requested
                and not getattr(self.mcp,'construction_passports',None)
                and getattr(self.mcp,'passport_only',False) is not True
                and getattr(self.mcp,'save_only',False) is not True):
            axial = self.try_axial_stations(original_prompt, cancelled)
            if axial:
                return axial
        summary = None
        if require_execution and not attachments and not images:
            sphere_question = sphere_request_clarification(original_prompt)
            if sphere_question:
                summary = '[УТОЧНЕНИЕ] '+sphere_question
        if summary is None and self.small_local_context and not attachments and not images:
            if cube_bore_missing_diameter(original_prompt):
                summary='[УТОЧНЕНИЕ] Какой диаметр сквозного отверстия? Укажите также грань и смещение, если оно должно быть не по центру.'
            elif incomplete_bore_request(original_prompt):
                summary=('[УТОЧНЕНИЕ] Укажите положение оси и уточните, отверстие сквозное или глухое. '
                         'Для глухого укажите глубину, а если диаметр ещё не задан, укажите его.')
        if summary:
            item_id='native-'+str(uuid4())
            self.messages.append({'role':'assistant','content':summary})
            self.emit(event('message_completed',item_id=item_id,text=summary))
            return item_id,summary
        if ((self.settings.get('mcp_mode')==AUTO_CAD_MODE or self.small_local_context) and not attachments and not images and
                getattr(self.mcp,'passport_only',False) is not True and
                getattr(self.mcp,'save_only',False) is not True):
            rectangular_bore=self.try_rectangular_bore_packet(original_prompt,cancelled)
            if rectangular_bore:
                return rectangular_bore
        axial_sheet = requested_axial_bushing(original_prompt) if self.compact_tools and not attachments else None
        if (axial_sheet and self.settings.get('mcp_mode')=='MCP'
                and AXIAL_SHEET_TOOLS <= {tool['name'] for tool in self.mcp.tools}):
            summary = issue_axial_bushing_sheet(axial_sheet,lambda:self.mcp.document,
                self.build_invoker(cancelled,'axial_bushing_sheet_stepwise'))
            item_id = 'native-'+str(uuid4())
            self.messages.append({'role':'assistant','content':summary})
            self.emit(event('message_completed',item_id=item_id,text=summary))
            return item_id,summary

        if (self.compact_tools and self.settings.get('mcp_mode')=='MCP' and not attachments and not images
                and getattr(self.mcp,'passport_only',False) is not True
                and getattr(self.mcp,'save_only',False) is not True):
            drawing_options = requested_model_drawing(original_prompt)
            if drawing_options is not None and MODEL_SHEET_TOOLS <= {tool['name'] for tool in self.mcp.tools}:
                summary = issue_model_sheet(
                    drawing_options, lambda:self.mcp.document, self.build_invoker(cancelled,'model_sheet_stepwise'),
                    lambda review,text: self.emit(event('drawing_layout_review',review=review,text=text)),
                )
                if summary:
                    item_id = 'native-'+str(uuid4())
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary

        if (self.compact_tools and not attachments and not images
                and getattr(self.mcp,'passport_only',False) is not True
                and getattr(self.mcp,'save_only',False) is not True):
            diameter = requested_end_diameter(original_prompt)
            bore_edit = requested_bushing_resize(original_prompt) if os.environ.get('TFLEX_RESEARCH_MODE')=='1' else None
            required_drawing = {LAYOUT_TOOL,'tflex_run','tflex_get_context'}
            if ((diameter is not None or bore_edit) and getattr(self.mcp,'document',None)
                    and required_drawing <= {tool['name'] for tool in self.mcp.tools}):
                if bore_edit:
                    summary = edit_bushing_and_update_sheet(bore_edit, lambda:self.mcp.document,
                                                            self.build_invoker(cancelled,'bushing_drawing_edit'))
                else:
                    summary = add_end_diameter(diameter, lambda:self.mcp.document,
                                               self.build_invoker(cancelled,'drawing_diameter'))
                item_id = 'native-'+str(uuid4())
                self.messages.append({'role':'assistant','content':summary})
                self.emit(event('message_completed',item_id=item_id,text=summary))
                return item_id,summary
            developed = sheet_development(self, original_prompt, cancelled)
            if developed:
                return developed
            edited = self.try_slot_edit(original_prompt, cancelled)
            if edited:
                return edited
            if os.environ.get('TFLEX_RESEARCH_MODE') == '1':
                view_edit = parse_view_edit(original_prompt)
                if view_edit and DRAWING_VIEW_EDIT_TOOLS <= {tool['name'] for tool in self.mcp.tools}:
                    summary = edit_drawing_views(view_edit, lambda:self.mcp.document,
                                                 self.build_invoker(cancelled, 'drawing_view_edit'))
                    item_id = 'native-'+str(uuid4())
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                if requests_second_section(original_prompt) and SECOND_SECTION_TOOLS <= {tool['name'] for tool in self.mcp.tools}:
                    summary = add_second_section(lambda:self.mcp.document,
                                                 self.build_invoker(cancelled, 'second_drawing_section'))
                    item_id = 'native-'+str(uuid4())
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                model_bore = requested_model_bore_resize(original_prompt)
                if model_bore:
                    if os.environ.get('TFLEX_RESEARCH_MODE')!='1' or not MODEL_RESIZE_TOOLS <= {
                            tool['name'] for tool in self.mcp.tools}:
                        raise RuntimeError('Правка диаметра учебного сквозного отверстия доступна в исследовательской сборке.')
                    summary = change_model_bore(model_bore, lambda:self.mcp.document,
                        self.build_invoker(cancelled,'model_bore_resize'))
                    item_id = 'native-'+str(uuid4())
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                cylinder_height = parse_cylinder_height(original_prompt)
                if cylinder_height and CYLINDER_HEIGHT_TOOLS <= {tool['name'] for tool in self.mcp.tools}:
                    summary = change_cylinder_height(cylinder_height, getattr(self.mcp, 'document', None),
                                                     self.build_invoker(cancelled, 'cylinder_height'))
                    item_id = 'native-'+str(uuid4())
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                linear_bore = parse_linear_bore_edit(original_prompt)
                if linear_bore and LINEAR_BORE_TOOLS <= {tool['name'] for tool in self.mcp.tools}:
                    summary = edit_linear_bore_array(linear_bore, getattr(self.mcp, 'document', None),
                                                     self.build_invoker(cancelled, 'linear_bore_array'))
                    item_id = 'native-'+str(uuid4())
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                side_bore = parse_side_blind_bore(original_prompt)
                if side_bore and SIDE_BORE_TOOLS <= {tool['name'] for tool in self.mcp.tools}:
                    summary = drill_side_blind_bore(side_bore, getattr(self.mcp, 'document', None),
                                                    self.build_invoker(cancelled, 'side_blind_bore'))
                    item_id = 'native-'+str(uuid4())
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                thread_depth = explicit_thread_depth_edit(original_prompt)
                if thread_depth is not None:
                    if os.environ.get('TFLEX_RESEARCH_MODE')!='1' or not THREAD_DEPTH_TOOLS <= {
                            tool['name'] for tool in self.mcp.tools}:
                        raise RuntimeError('Правка подготовительного канала с резьбой доступна в исследовательской сборке.')
                    summary = edit_native_thread_depth(thread_depth, getattr(self.mcp,'document',None),
                        self.build_invoker(cancelled,'native_thread_depth_edit'))
                    item_id = 'native-'+str(uuid4())
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                thread = explicit_native_thread(original_prompt)
                machined = parse_machined_plate(original_prompt)
                required = NATIVE_THREAD_TOOLS | ({'tflex_list_documents'} if machined else set())
                if (thread or machined) and required <= {tool['name'] for tool in self.mcp.tools}:
                    connection = getattr(self.mcp,'connection',None)
                    if isinstance(connection,dict):
                        capabilities = connection.get('structuredContent') or {}
                        version = capabilities.get('drawing_annotations_version',0)
                        cad = (capabilities.get('versions') or {}).get('tflex_version')
                        if type(version) is not int or version<50 or not str(cad).startswith('17.1.33.'):
                            raise RuntimeError('Нативная резьба заданной длины требует T-FLEX 17.1.33 и актуальный тестовый мост.')
                    document = getattr(self.mcp,'document',None)
                    if not document:
                        raise RuntimeError('Закрепите активную тестовую деталь для нативной резьбы.')
                    if machined:
                        execute_machined_plate(machined,lambda:self.mcp.document,
                                               self.build_invoker(cancelled,'machined_plate'))
                        summary = ('Построил плиту. T-FLEX подтвердил цековку, зенковку, глухое отверстие '
                                   'и нативную резьбу заданной длины.')
                    else:
                        apply_native_blind_thread(thread,document,self.build_invoker(cancelled,'native_blind_thread'))
                        nominal,pitch,length,*_ = thread
                        summary = f'T-FLEX подтвердил внутреннюю резьбу M{nominal:g} × {pitch:g} длиной {length:g} мм на заданной глухой стенке.'
                    item_id = 'native-'+str(uuid4())
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                width_edit = parse_parametric_plate_edit(original_prompt)
                if width_edit and PARAMETRIC_PLATE_TOOLS <= {tool['name'] for tool in self.mcp.tools}:
                    target = getattr(self.mcp,'document',None)
                    if not target:
                        raise RuntimeError('Закрепите тестовую параметрическую плиту для правки ширины.')
                    connection = getattr(self.mcp,'connection',None)
                    if isinstance(connection,dict):
                        capabilities = connection.get('structuredContent') or {}
                        if not capabilities.get('parametric_plate_candidate'):
                            raise RuntimeError('Подключённый мост не поддерживает правку параметрической плиты.')
                    offset = change_parametric_width(width_edit,target,
                        self.build_invoker(cancelled,'parametric_plate_width'))
                    item_id = 'native-'+str(uuid4())
                    summary = (f'Изменил ширину плиты до {width_edit[1]:g} мм. '
                               f'Подтверждены исходный эскиз, формула и отступ отверстия {offset:g} мм от правого торца.')
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                bore_move = parse_datum_bore_move(original_prompt)
                if bore_move:
                    if os.environ.get('TFLEX_RESEARCH_MODE')!='1':
                        raise RuntimeError('Перенос отверстия с сохранением трёх базовых опор доступен в исследовательской сборке.')
                    if not MOVE_TOOLS <= {tool['name'] for tool in self.mcp.tools}:
                        raise RuntimeError('Подключённый мост не поддерживает перенос и проверку отверстия.')
                    summary = move_datum_plate_bore(bore_move, getattr(self.mcp,'document',None),
                                                    self.build_invoker(cancelled,'datum_plate_bore_move'))
                    item_id = 'native-'+str(uuid4())
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                edited_plate = edit_plate_pocket_and_bore(self, original_prompt, cancelled)
                if edited_plate:
                    return edited_plate
            support = parse_support_prompt(original_prompt)
            if support:
                built = self.run_support(support, original_prompt, cancelled)
                if built is not None:
                    return built
            if (requests_straight_sweep(original_prompt) and
                    STRAIGHT_SWEEP_TOOLS <= {tool['name'] for tool in self.mcp.tools}):
                target = getattr(self.mcp,'document',None)
                if not target:
                    raise RuntimeError('Закрепите деталь с профилем и направляющей.')
                length,verification = sweep_existing_profile(target,self.build_invoker(cancelled,'straight_sweep'))
                item_id = 'native-'+str(uuid4())
                summary = f'Провёл профиль по исходной направляющей длиной {length:g} мм. T-FLEX подтвердил одно тело и оба торца.'
                if verification == 'verified':
                    summary += ' Радиусы обоих торцов и объём совпали с расчётом.'
                elif verification == 'volume_unavailable':
                    summary += ' Радиусы торцов подтверждены. Нативный обмер объёма недоступен в этой версии API.'
                else:
                    summary += ' Подтверждены габариты торцов. Площадь сечения отдельно не проверялась.'
                self.messages.append({'role':'assistant','content':summary})
                self.emit(event('message_completed',item_id=item_id,text=summary))
                return item_id,summary
            if (requests_profile_transition(original_prompt) and
                    PROFILE_TRANSITION_TOOLS <= {tool['name'] for tool in self.mcp.tools}):
                target = getattr(self.mcp,'document',None)
                if not target:
                    raise RuntimeError('Закрепите деталь с круговыми сечениями.')
                count,rims_checked,volume_checked = loft_existing_sections(
                    target,self.build_invoker(cancelled,'profile_transition'))
                item_id = 'native-'+str(uuid4())
                summary = f'Построил переход по {count} круговым сечениям в порядке Z. T-FLEX подтвердил одно тело и оба торца.'
                if rims_checked:
                    summary += ' Круглые контуры подтверждены на всех отметках профилей.'
                elif count == 3:
                    summary += ' Для среднего диаметра требуется отдельный контроль сечения.'
                if volume_checked:
                    summary += ' Объём совпал с расчётным.'
                else:
                    summary += ' Нативный обмер объёма недоступен в этой версии API.'
                self.messages.append({'role':'assistant','content':summary})
                self.emit(event('message_completed',item_id=item_id,text=summary))
                return item_id,summary
            step_stock = parse_imported_stock_hole(original_prompt)
            if step_stock and STEP_STOCK_TOOLS <= {tool['name'] for tool in self.mcp.tools}:
                if step_stock[0]:
                    connection = getattr(self.mcp,'connection',None)
                    if isinstance(connection,dict) and not (connection.get('structuredContent') or {}).get('step_exchange_candidate'):
                        raise RuntimeError('Подключённый мост не поддерживает нативный импорт STEP.')
                source_hash = drill_imported_stock(step_stock,lambda:self.mcp.document,
                                                   self.build_invoker(cancelled,'step_stock_hole'))
                item_id = 'native-'+str(uuid4())
                summary = ('В копии STEP построено сквозное отверстие. '
                           'T-FLEX подтвердил исходные габариты, шесть наружных граней и положение отверстия.')
                if source_hash:
                    summary += ' Контрольная сумма исходного файла STEP совпадает.'
                self.messages.append({'role':'assistant','content':summary})
                self.emit(event('message_completed',item_id=item_id,text=summary))
                return item_id,summary
            edge = parse_edge_finish(original_prompt)
            if edge and EDGE_FINISH_TOOLS <= {tool['name'] for tool in self.mcp.tools}:
                summary = finish_edge(edge, getattr(self.mcp, 'document', None),
                                      self.build_invoker(cancelled, 'edge_finish'))
                item_id = 'native-'+str(uuid4())
                self.messages.append({'role':'assistant','content':summary})
                self.emit(event('message_completed',item_id=item_id,text=summary))
                return item_id,summary
            corner_plate = self.try_corner_plate(original_prompt, cancelled)
            if corner_plate:
                return corner_plate
            cuts = parse_rectangular_cut_plate(original_prompt)
            target = getattr(self.mcp,'document',None)
            required_cuts = {'tflex_run','tflex_list_documents','tflex_get_context','tflex_verify_model_features'}
            if (cuts and isinstance(target,dict) and target.get('has_model') is not True
                    and required_cuts <= {tool['name'] for tool in self.mcp.tools}):
                execute_rectangular_cut_plate(cuts,lambda:self.mcp.document,self.build_invoker(cancelled,'rectangular_cuts'))
                item_id = 'native-'+str(uuid4())
                summary = 'Построил плиту с выемками. T-FLEX подтвердил габариты и стенки каждой выемки, дно глухих выемок и открытые торцы сквозных.'
                self.messages.append({'role':'assistant','content':summary})
                self.emit(event('message_completed',item_id=item_id,text=summary))
                return item_id,summary
            spec = parse_plate_prompt(original_prompt)
            if spec:
                return self.run_plate(spec,parts,cancelled)
            required = {'tflex_run','tflex_get_context','tflex_list_documents','tflex_verify_model_features'}
            compound = parse_compound_plate(original_prompt)
            if (compound and isinstance(target,dict) and target.get('has_model') is not True
                    and required <= {tool['name'] for tool in self.mcp.tools}):
                invoke = self.build_invoker(cancelled,'compound_plate')
                execute_compound_plate(compound,lambda:self.mcp.document,invoke)
                summary = ('Построил одно тело плиты. T-FLEX подтвердил габариты и каждый вырез. '
                           f'Сквозных круглых отверстий: {len(compound.bores)}. Прямоугольных выемок: {len(compound.cuts)}.')
                item_id = 'native-'+str(uuid4())
                self.messages.append({'role':'assistant','content':summary})
                self.emit(event('message_completed',item_id=item_id,text=summary))
                return item_id,summary
            if getattr(self.mcp,'document',None) and required <= {tool['name'] for tool in self.mcp.tools}:
                routes = (
                    ('open_housing', parse_housing, build_housing,
                     'Короб построен. T-FLEX подтвердил полость, её дно и стенки, обе бобышки.'),
                    ('fork', parse_fork, build_fork,
                     'Вилка построена. T-FLEX подтвердил перемычку, зазор и два соосных сквозных отверстия.'),
                    ('stepped_bushing', parse_stepped_bushing, build_stepped_bushing,
                     'Втулка построена. T-FLEX подтвердил обе наружные ступени, сквозной канал и расточку с уступом.'),
                    ('flange_pattern', parse_flange_pattern, build_flange_pattern,
                     'Фланец построен. T-FLEX подтвердил ступицу, сквозной канал и все крепёжные отверстия.'),
                )
                for route, parse, build, summary in routes:
                    geometry = parse(original_prompt)
                    if geometry is not None:
                        build(geometry, lambda:self.mcp.document,self.build_invoker(cancelled,route))
                        item_id = 'native-'+str(uuid4())
                        self.messages.append({'role':'assistant','content':summary})
                        self.emit(event('message_completed',item_id=item_id,text=summary))
                        return item_id,summary
        passport_only = getattr(self.mcp,'passport_only',False) is True
        if passport_only and ready_passport_id and not self.settings.get('drawing_text_only'):
            vision_pass = vision_pass or VisionPassportPass()
        else:
            vision_pass = None
        passports = getattr(self.mcp,'construction_passports',None)
        task_plan = Task(original_request).plan
        text_verification = (not require_execution and not images and not ready_passport_id
                             and not (isinstance(passports,dict) and passports)
                             and 'verify' in task_plan and 'build' not in task_plan)
        selected = completion_tools(self.mcp.tools, self.compact_tools, prompt=prompt,
            has_attachments=bool(attachments), passport_only=passport_only,
            text_only=self.settings.get('drawing_text_only') is True,text_verification=text_verification)
        task_system = None
        if self.compact_tools and passport_only:
            task_system = {'role':'system','content':PASSPORT_SYSTEM+'\n'+READY_REPLY_GUIDANCE}
        elif (self.compact_tools and not attachments and PLAN_TASK.search(prompt) and not DRAWING_TASK.search(prompt)):
            task_system = {'role':'system','content':PLAN_SYSTEM}
        plan_build_requested = bool(task_system and task_system['content']==PLAN_SYSTEM and PLAN_BUILD.search(prompt))
        prior_packet = None
        plan_executed = False
        asked_to_finish_plan = False
        plan_correction_required = False
        plan_correction_detail = ''
        confirmed_repair_samples = 0
        repair_pin = None
        tried_plan_correction = False
        base_tools = {tool['name']:tool for tool in selected}
        packet_requested = (self.compact_tools and AUTO_SEQUENCE in base_tools and not task_system and
                            not attachments and AUTO_SEQUENCE_REQUEST.search(prompt) is not None)
        cad_writes = {'tflex_run','tflex_codemode_execute','tflex_codemode_drawing',AUTO_SEQUENCE,CHECKED_PLAN_TOOL}
        needs_build_receipt = (require_execution and not passport_only
                               and getattr(self.mcp,'save_only',False) is not True)
        build_observed = False
        build_declined = False
        edit_failed = None
        rejected_stock = set()
        edit_requested = require_execution and Task(original_request).edits_model() and not attachments
        asked_to_execute = False
        check_passports = (isinstance(passports,dict) and bool(passports) and not passport_only
                           and getattr(self.mcp,'save_only',False) is not True)
        verification_only = False
        construction_attempts = set()
        discovered = {}
        checked_plans = {}
        focus_on_discovered = False
        confirmed_context = None
        native_snapshot = None
        native_mass_properties = None
        starter_notes = ''
        shortlist_requested = False
        single_primitive = None
        bore_ref = None
        bore_axis = None
        bore_features = None
        bore_verification = None
        bore_only_request = False
        pending_bores = []
        through_bore = block_bore = None
        offset_center = None
        def local_context_issue(operation):
            if ((self.local_flash_preset or operation=='resize_parametric_block') and native_snapshot and
                    confirmed_document(native_snapshot)==confirmed_context and
                    confirmed_document({'document':getattr(self.mcp,'document',None)})==confirmed_context):
                return operation_context_issue(operation,native_snapshot)

        run_tool = base_tools.get('tflex_run') if self.compact_tools else None
        current = getattr(self.mcp,'document',None)
        if (run_tool and isinstance(current,dict) and current.get('document_id')
                and 'tflex_get_context' in base_tools and not attachments
                and getattr(self.mcp,'save_only',False) is not True):
            read = self.build_invoker(cancelled, 'compact_context')
            try:
                snapshot = read('tflex_get_context', {})
            except RuntimeError:
                snapshot = {}
            confirmed_context = confirmed_document(snapshot)
            native_mass_properties = snapshot.get('native_mass_properties')
            if confirmed_context and confirmed_context[0] != current['document_id']:
                confirmed_context = None
            if confirmed_context:
                native_snapshot = snapshot
            if plan_build_requested and confirmed_context:
                structured_plan = self.try_structured_plan(
                    prompt, snapshot, set(base_tools), cancelled)
                if structured_plan:
                    return structured_plan
            requested_primitive = single_primitive_spec(original_prompt)
            primitive = requested_primitive[0] if requested_primitive else starting_primitive(original_prompt)
            through_bore = centered_through_bore_spec(original_prompt)
            block_bore = through_bore or block_center_blind_bore_spec(original_prompt)
            bore = ((block_bore or centered_blind_bore_spec(original_prompt)) if confirmed_context and not primitive
                    and not task_system and 'tflex_list_faces' in base_tools else None)
            if bore:
                top_level = [row for row in snapshot.get('operations', []) if row.get('top_level') is True]
                if len(top_level)==1 and top_level[0].get('type')=='Cylinder' and (through_bore or not block_bore):
                    ref = top_level[0].get('ref')
                    if current_operation_ref(ref,confirmed_context):
                        try:
                            faces = read('tflex_list_faces',{'target_ref':ref,'include_bore_evidence':True})['faces']
                        except (RuntimeError,KeyError):
                            faces = []
                        cylinder = cylinder_entry(faces,*bore)
                        if cylinder:
                            bore_ref = ref
                            bore_axis,_,pending_bores = bore
                            if 'tflex_verify_model_features' in base_tools:
                                bore_only_request = bool(through_bore) or is_bore_only_request(
                                    original_prompt,bore_axis,cylinder,pending_bores)
                                bore_features = centered_bore_features(cylinder,bore_axis,pending_bores)
                elif (block_bore and len(top_level)==1 and top_level[0].get('type')=='Block'
                      and {'tflex_verify_model_features','tflex_measure'} <= set(base_tools)):
                    ref = top_level[0].get('ref')
                    if current_operation_ref(ref,confirmed_context):
                        measurement = read('tflex_measure',{'target_ref':ref})['measurement']
                        low,high = measurement.get('min_mm',[]),measurement.get('max_mm',[])
                        axis,_,steps = block_bore
                        diameter,depth = steps[0]
                        index = 'XYZ'.index(axis)
                        if (measurement.get('valid') is True and measurement.get('body_count')==1
                                and len(low)==len(high)==3 and (depth is None or 0<depth<high[index]-low[index])
                                and 0<diameter<min(high[i]-low[i] for i in range(3) if i!=index)):
                            bore_ref,bore_axis,pending_bores = ref,axis,steps
                            bore_only_request = True
                            bore_features = [{'feature_id':'stock','checks':[
                                {'kind':'bounds','expected':{'min_mm':low,'max_mm':high}},
                            ]}, *centered_bore_checks(low,high,axis,steps)]
            edge_query = original_prompt or prompt.partition('\n')[0]
            offset_bore=offset_through_bore_spec(original_prompt)
            if offset_bore and confirmed_context and require_execution and not (task_system or check_passports):
                native_bore = self.try_offset_block_bore(offset_bore,snapshot,base_tools.keys(),cancelled)
                if native_bore:
                    return native_bore
            if (offset_bore and confirmed_context and not task_system and
                    {'tflex_verify_model_features','tflex_measure'}<=set(base_tools)):
                targets=[row for row in snapshot.get('operations',[]) if row.get('top_level') is True
                         and row.get('orthogonal_parameters')]
                if len(targets)==1 and current_operation_ref(targets[0].get('ref'),confirmed_context):
                    ref=targets[0]['ref']
                    measurement=read('tflex_measure',{'target_ref':ref})['measurement']
                    low,high=measurement.get('min_mm',[]),measurement.get('max_mm',[])
                    diameter,xy=offset_bore
                    if measurement.get('valid') is True and measurement.get('body_count')==1 and len(low)==len(high)==3:
                        bore_ref,bore_axis,pending_bores=ref,'Z',[(diameter,None)]
                        offset_center=xy
                        bore_only_request=True
                        bore_features=[
                            {'feature_id':'stock','checks':[{'kind':'bounds','expected':{'min_mm':low,'max_mm':high}}]},
                            {'feature_id':'offset_bore','checks':[{'kind':'bore_z','expected':{
                                'center_xy_mm':xy,'diameter_mm':diameter,'z_span_mm':[low[2],high[2]],
                                'void_below':True,'void_above':True}}]},
                        ]
            starter_operation = 'hole' if bore_ref else primitive or edge_finish_starter(edge_query)
            if confirmed_context and starter_operation and 'tflex_describe_operation' in base_tools:
                try:
                    description = read('tflex_describe_operation', {'id':starter_operation})
                except RuntimeError:
                    description = {}
                for tool in described_operation_tools(
                        'tflex_describe_operation', {'structuredContent':description}, run_tool):
                    if primitive and 'tflex_measure' in base_tools:
                        single_primitive = single_primitive_spec(original_prompt)
                    if single_primitive and single_primitive[0] == primitive:
                        tool['inputSchema']['properties']['args']['properties'].pop('expected', None)
                        tool['description'] += (' Параметры из запроса в мм — '+
                                                json.dumps(single_primitive[3],separators=(',',':'))+
                                                '. Размеры проверит чат после построения.')
                    discovered[tool['name']] = tool
                    operation = description['result']
                    if operation.get('limitations'):
                        starter_notes = ' Ограничения '+tool['name']+': '+' '.join(operation['limitations'])
            shortlist_requested = bool(
                self.local_flash_preset and confirmed_context and needs_build_receipt and original_request.strip()
                and not (starter_operation or discovered or task_system or attachments or packet_requested or check_passports)
                and {'tflex_find_operations','tflex_describe_operations'} <= base_tools.keys())
            if shortlist_requested:
                try:
                    search = read('tflex_find_operations', {'query':original_request,'limit':5})
                    ids = list(dict.fromkeys(
                        row['id'] for row in search.get('operations') or []
                        if isinstance(row,dict) and row.get('mutates') is True
                        and isinstance(row.get('id'),str) and row['id'] and not row['id'].startswith('recipe:')
                        and not local_context_issue(row['id'])
                    ))[:5]
                    if ids:
                        description = read('tflex_describe_operations', {'ids':ids})
                        for tool in described_operation_tools(
                                'tflex_describe_operations', {'structuredContent':description}, run_tool):
                            if tool['operation_id'] in ids:
                                discovered[tool['name']] = tool
                except RuntimeError:
                    if cancelled.is_set():
                        raise
            focus_on_discovered = bool(discovered)
        retried_unknown_tool = False
        attempted_tool_recovery = set()
        start_checked_plan = False
        invalid_arguments = 0
        invalid_passport_parameter_maps=set()
        stale_passport_writes=set()
        retried_text_tool = False
        passport_repair_pending = False
        task_metrics=getattr(self.mcp,'task_metrics',None)
        fallback_stepwise=isinstance(task_metrics,dict) and bool(task_metrics.get('codemode_fallback'))
        passport_plan=task_metrics.get('passport_stepwise_plan') if isinstance(task_metrics,dict) else None
        codemode = self.settings.get('mcp_mode') in CODEMODE_MODES
        if self.compact_tools and check_passports and passport_plan and passport_plan.get('current'):
            first = passport_plan['current']
            current_pin = confirmed_document({'document':getattr(self.mcp,'document',None)})
            if ((first.get('document_id'),first.get('expected_revision')) != current_pin
                    or passports.get(passport_plan['drawing_id']) != passport_plan['passport_revision']):
                raise RuntimeError('План строительства относится к другой редакции детали или паспорта.')
            task_metrics['execution_route'] = 'checked_passport_plan'
            result = self.execute_checked_plan(passport_plan['plan_id'],{
                'first_call':first,'step_count':passport_plan.get('step_count',32),
            },cancelled,checkpoint=passport_plan)
            if result['status']=='outcome_unknown':
                raise BuildStepOutcomeUnknown(result['error']['message'])
            if result['status'] != 'succeeded':
                raise RuntimeError(result['error']['message'])
            plan_executed = build_observed = True
            confirmed_context = confirmed_document({'document':getattr(self.mcp,'document',None)})
            if confirmed_context and 'tflex_verify_model_features' in base_tools:
                drawing_id=passport_plan['drawing_id']
                invoke=self.build_invoker(cancelled,'checked_passport_verify')
                try:
                    invoke('tflex_verify_model_features',{
                        'document_id':confirmed_context[0],'expected_revision':confirmed_context[1],
                        'drawing_id':drawing_id,'passport_revision':passports[drawing_id],'features':[],
                    })
                except RuntimeError:
                    if cancelled.is_set():
                        raise
                else:
                    if (not self.mcp.feature_report_problems(passports) and 'save' not in Task(original_request).plan):
                        summary='Модель построена по проверенному плану. T-FLEX подтвердил геометрию по паспорту.'
                        item_id='native-'+str(uuid4())
                        self.messages.append({'role':'assistant','content':summary})
                        self.emit(event('message_completed',item_id=item_id,text=summary))
                        return item_id,summary
            self.messages.append({'role':'user','content':
                'Чат уже выполнил все операции проверенного плана. Не повторяй их. Проверь признаки по паспорту.'})
        stable_reads = {}
        refreshed_revision = False
        native_verify_tool = 'tflex_verify_model_features'
        focused_text_check = (
            self.small_local_context and text_verification and confirmed_context
            and native_verify_tool in base_tools
            and 'required_features' in base_tools[native_verify_tool]['inputSchema'].get('required',())
        )
        focus_native_verification = focused_text_check
        focused_edit_attempts = 0
        focused_edit_write_attempted = False
        verified_edit_pin = None
        extra_edit_check = re.search(r'\b(?:проверь|сверь|замерь|измерь|подтверди|проконтролируй)\w*\b',
                                     original_request,re.I)
        followup_tools = DISCOVERY_FOLLOWUP_TOOLS
        if self.local_flash_preset:
            followup_tools = followup_tools | {'tflex_find_operations'}
        source_by_sha = None
        for _ in range(80):
            if invalid_arguments >= 3:
                if passport_only:
                    raise PassportProviderStalled(
                        'Модель трижды передала неполные или неверные поля паспорта. '
                        'Последняя сохранённая редакция остаётся доступна.')
                raise ValueError("Модель трижды передала неполные или неверные аргументы JSON. Уточните следующую операцию.")
            unknown_in_response = False
            history_start = self.local_task_start if self.small_local_context else 1
            history = [task_system or self.messages[0],*self.messages[history_start:]]
            base = ({name:tool for name, tool in base_tools.items() if name in followup_tools}
                    if focus_on_discovered else base_tools)
            offered = ({**base, **{name:tool for name,tool in discovered.items()
                        if not local_context_issue(tool['operation_id'])}} if focus_on_discovered else base)
            if packet_requested and not fallback_stepwise:
                offered = {name:tool for name,tool in base_tools.items() if name in AUTO_SEQUENCE_TOOLS
                           and (build_observed or name!='tflex_verify_model_features')
                           and (not needs_build_receipt or build_observed or name!='tflex_measure')}
                history = [{'role':'system','content':AUTO_SEQUENCE_SYSTEM}, *history[1:]]
            if checked_plans:
                offered = {**offered,CHECKED_PLAN_TOOL:CHECKED_PLAN_DEFINITION}
            if verification_only or focused_text_check:
                offered = {name:tool for name,tool in base_tools.items()
                           if tool.get('annotations',{}).get('readOnlyHint') is True}
            if self.compact_tools and not status_requested:
                offered = {name:tool for name,tool in offered.items() if name not in OPERATION_STATUS_TOOLS}
            elif self.compact_tools and previous_uuid and not requested_uuid:
                history = [{**history[0], 'content':history[0]['content']+
                            '\nUUID последнего отправленного изменения CAD — '+previous_uuid+'.'}, *history[1:]]
            if fallback_stepwise:
                offered = {name:tool for name,tool in offered.items() if name not in CODEMODE_TOOLS
                           and (build_observed or not needs_build_receipt or name!='tflex_verify_model_features')}
                history = [{**history[0], 'content':(
                    history[0]['content'].replace(CODEMODE_GUIDANCE,'').rstrip()+'\n'+MCP_FALLBACK_GUIDANCE)
                }, *history[1:]]
            if bore_verification and bore_verification==confirmed_document({
                    'document':getattr(self.mcp,'document',None)}):
                history = [{
                    **history[0],
                    'content':(history[0]['content']+'\nОтверстия и габариты подтверждены нативным обмером. '
                               'Ответь обычным текстом, в 1–3 предложениях. Используй только подтверждённые данные. '
                               'Если исходное задание содержит другие действия, выполни их отдельно.'),
                },*history[1:]]
            context_at_request = confirmed_context
            pinned_writes = project_pinned_write_tools(offered) if self.compact_tools and context_at_request else {}
            offered = {**offered,**pinned_writes}
            focused_bore_request = False
            if context_at_request:
                identifier, revision = context_at_request
                context_hint = 'Подтверждено MCP: document_id='+identifier+', revision='+str(revision)+'.'
                if native_mass_properties is False:
                    context_hint += ' native_mass_properties=false.'
                if pinned_writes:
                    context_hint += (' Для '+', '.join(pinned_writes)+
                                     ' передай id и args. Документ, ревизию и UUID добавит чат.')
                if shortlist_requested and not build_observed:
                    context_hint += (' Если ни одна схема не подходит для нужного действия, '
                                     'вызови tflex_find_operations с точным названием действия, затем опиши выбранные ID.')
                if focus_on_discovered:
                    context_hint += ' Передай параметры tflex_op_* прямо по её схеме. Документ и UUID добавит чат.'
                    if starter_notes:
                        context_hint += starter_notes
                    if pending_bores and 'tflex_op_hole' in offered and current_operation_ref(bore_ref,context_at_request):
                        focused_bore_request = True
                        diameter,depth = pending_bores[0]
                        mode = 'through' if depth is None else 'blind'
                        kind = 'сквозное' if depth is None else 'глухое'
                        depth_argument = '' if depth is None else f', depth_mm={depth:g}'
                        depth_description = '' if depth is None else f' глубиной {depth:g} мм'
                        position_argument='' if offset_center is None else f' center_xy_mm={offset_center}.'
                        position_description='' if offset_center is None else f' Центр X={offset_center[0]:g}, Y={offset_center[1]:g} мм.'
                        history = [{
                            'role':'system','content':(
                                'В открытом теле выполни один шаг через tflex_op_hole. Единицы мм. '
                                f'Для этого шага mode="{mode}", diameter_mm={diameter:g}{depth_argument}. '
                                f'Ось {bore_axis}.{position_argument} После ответа CAD получишь следующую ревизию. '
                                'Ссылку на закреплённое тело подставит чат. Отправь одну функцию через tool_calls. '
                                'Не записывай вызов текстом.'
                                + (' Предыдущий ответ был текстом и ничего не выполнил. '
                                   'Верни фактический вызов из tools, без XML и Markdown.' if retried_text_tool else '')
                            ),
                        },{
                            'role':'user','content':(
                                f'Просверли одно {kind} отверстие Ø{diameter:g} мм{depth_description} вдоль оси {bore_axis}.'+position_description
                            ),
                        }]
                        context_hint = ''
                        tool = offered['tflex_op_hole']
                        parameters = tool['inputSchema']['properties']['args']
                        hidden = {'target_ref','expected'}
                        hidden.add('center_xy_mm' if offset_center is None else 'entry_face_ref')
                        if block_bore and not through_bore:
                            hidden.add('entry_face_ref')
                        if depth is None:
                            hidden.add('depth_mm')
                        parameters = {**parameters,
                            'properties':{key:value for key,value in parameters['properties'].items() if key not in hidden},
                            'required':[key for key in parameters.get('required',[]) if key not in hidden]}
                        offered = {'tflex_op_hole':{**tool,'inputSchema':{
                            **tool['inputSchema'],
                            'properties':{**tool['inputSchema']['properties'],'args':parameters},
                        }}}
                    if context_hint:
                        context_hint += ' Передай параметры геометрии из задания. Для проверки размеров после операции используй tflex_measure.'
                history = [{**history[0], 'content':history[0]['content']+'\n'+context_hint}, *history[1:]]
                for name in discovered.keys() & offered.keys():
                    tool = offered[name]
                    offered[name] = {**tool, 'inputSchema':tool['inputSchema']['properties']['args']}
            focused_request = focus_on_discovered
            focus_on_discovered = False
            if passport_repair_pending:
                offered = {PASSPORT_SAVE:offered[PASSPORT_SAVE]}
                passport_repair_pending = False
            if self.small_local_context and not (passport_only or attachments):
                if LOCAL_TEXT_GREETING.fullmatch(original_request):
                    offered = {}
                elif single_primitive and not build_observed and any(name.startswith('tflex_op_') for name in offered):
                    offered = {name:tool for name,tool in offered.items() if name=='tflex_op_'+single_primitive[0]}
                elif not (task_system or check_passports or passport_plan or DRAWING_TASK.search(original_request)
                          or packet_requested or verification_only):
                    allowed = LOCAL_CAD_TOOLS | OPERATION_STATUS_TOOLS | {CHECKED_PLAN_TOOL}
                    if build_observed or 'verify' in Task(original_request).plan and not needs_build_receipt:
                        allowed |= {'tflex_verify_model_features','tflex_sample_material'}
                    offered = {name:tool for name,tool in offered.items() if name in allowed or name.startswith('tflex_op_')}
            focused_verification = focus_native_verification and native_verify_tool in offered
            focus_native_verification = False
            if focused_verification:
                offered = {native_verify_tool:offered[native_verify_tool]}
                history = [{
                    'role':'system','content':(
                        f'Проверь только признаки, заданные пользователем, через {native_verify_tool}. '
                        f'Документ {context_at_request[0]}, редакция {context_at_request[1]} уже подтверждены MCP. '
                        'Перенеси каждое условие из запроса в required_features и features. '
                        'Используй числовые массивы для координат и границ. '
                        'Если данных для проверки не хватает, укажи, каких.'
                    ),
                },{'role':'user','content':original_request}]
            if (verified_edit_pin is not None and not extra_edit_check and
                    verified_edit_pin==confirmed_document({'document':getattr(self.mcp,'document',None)})):
                offered.pop(native_verify_tool,None)
                history = [{**history[0], 'content':history[0]['content']+
                            '\nНативная проверка только что изменённого признака пройдена на текущей редакции. '
                            'Не перепроверяй этот признак. Сообщи подтверждённый результат или выполни '
                            'другие явно запрошенные действия.'},*history[1:]]
            edit_operations = None
            if (shortlist_requested and edit_requested and focused_request and focused_edit_attempts < 3 and
                    not focused_edit_write_attempted and
                    not (build_observed or status_requested or verification_only or focused_verification) and
                    any(name in discovered for name in offered) and
                    context_at_request==confirmed_document({'document':getattr(self.mcp,'document',None)})):
                edit_operations = focused_edit_operations(native_snapshot,context_at_request)
            if edit_operations:
                focused_edit_attempts += 1
                offered={name:focused_edit_tool(tool,original_request) for name,tool in offered.items()
                         if name!='tflex_get_context'}
                history = [{'role':'system','content':(
                    'Выполни следующий шаг правки существующей модели T-FLEX. '
                    'Выбери одну подходящую операцию из предложенных инструментов. '
                    'Передай параметры напрямую по схеме инструмента, без обёртки args, '
                    'идентификатора документа, редакции и UUID на верхнем уровне. '
                    'Эти три поля подставит чат. Внутри target_ref и tool_ref копируй ссылку целиком. '
                    'Не добавляй expected, если пользователь не задал там проверяемый итог. '
                    'Выбранный инструмент вызывай через tool_calls. '
                    'Если данных для правки не хватает, запроси обмер или уточнение. '
                    'Актуальные операции закреплённой детали: '+
                    json.dumps(edit_operations,ensure_ascii=False,separators=(',',':'))
                )},*history[1:]]
            tools = [{'type':'function','function':{'name':tool['name'],
                      'description':tool.get('description',''),'parameters':tool['inputSchema']}}
                     for tool in offered.values()]
            compact_passport_source = None
            unlisted_features = []
            mcp_visual=self.settings.get('mcp_mode')=='MCP'
            if (vision_pass and vision_pass.evidence_driven and ready_passport_id
                    and not getattr(self.mcp,'passport_first_look',False) and PASSPORT_SAVE in offered):
                from passport_compact_draft import (COMPACT_PASSPORT_DRAFT_SCHEMA,
                    UNLISTED_FEATURE_PREFIX, VISUAL_PASSPORT_DRAFT_SCHEMA, compile_compact_passport_draft,
                    unwrap_visual_passport_draft)
                reply = self.mcp.call('tools/call',{'name':'tflex_get_drawing_passport',
                                      'arguments':{'drawing_id':ready_passport_id}})
                saved = payload(reply)
                if not reply.get('isError') and saved.get('drawing_id')==ready_passport_id:
                    compact_passport_source = saved
                    draft_schema=VISUAL_PASSPORT_DRAFT_SCHEMA if mcp_visual else COMPACT_PASSPORT_DRAFT_SCHEMA
                    body=saved.get('body') or {}
                    passport=body.get('passport') or {}
                    if saved.get('revision',0)>1 and body.get('features'):
                        unlisted_features=[gap['question'] for gap in passport.get('gaps',())
                                           if gap.get('question','').startswith(UNLISTED_FEATURE_PREFIX)]
                        identifiers={
                            'views':[row['id'] for row in passport.get('views',())],
                            'features':{row['id']:list(row['parameters']) for row in body['features']},
                            'source_requirements':{row['id']:row['feature_id']
                                                   for row in passport.get('source_requirements',())},
                        }
                        history=[{**history[0],'content':history[0]['content']+
                            '\nПродолжай сохранённую редакцию. Запись передаёт весь паспорт. '
                            'Сохрани существующие ID видов, признаков и исходных требований, а также прежние ключи '
                            'параметров. Исправляй спорный параметр по его текущему ID, сохраняя остальные факты. '
                            'Добавляй ID только для нового признака или требования. Текущие ID: '+
                            json.dumps(identifiers,ensure_ascii=False,separators=(',',':'))},*history[1:]]
                    for item in tools:
                        if item['function']['name']==PASSPORT_SAVE:
                            item['function'].update(
                                description='Сохрани черновик по компактной схеме. Мост подставит ID, ревизию и исходные OCR-кандидаты.',
                                parameters={'type':'object','properties':{'draft':draft_schema},
                                            'required':['draft'],'additionalProperties':False})
                            break
            if vision_pass and not start_checked_plan:
                vision_pass.check_request_budget()
            if (compact_passport_source and vision_pass.limit_requests and vision_pass.remaining_requests==1
                    and compact_passport_source.get('revision',0)>1):
                if not unlisted_features:
                    return self.review_saved_visual_passport(compact_passport_source,attachments,vision_pass,cancelled)
                history=[{**history[0],'content':history[0]['content']+
                          '\nВосстанови только геометрию пропущенных признаков, сохрани остальной паспорт по его ID. '
                          'Добавь для каждого пропущенного признака параметры, источник и шаг. '
                          'Если геометрия не читается, оставь вопрос только о ней. '
                          +json.dumps(unlisted_features,ensure_ascii=False)},*history[1:]]
            if (compact_passport_source and attachments
                    and (vision_pass.rounds > 0 or compact_passport_source['revision'] > 1)):
                source_hash=(compact_passport_source.get('source') or {}).get('sha256')
                if source_hash and source_by_sha is None:
                    source_by_sha={}
                    for path in dict.fromkeys(attachments.values()):
                        if cancelled.is_set():
                            break
                        try:
                            source_by_sha.setdefault(hashlib.sha256(path.read_bytes()).hexdigest(),path)
                        except OSError:
                            continue
                source_image=(source_by_sha or {}).get(source_hash)
                if source_image is not None:
                    audit=compact_passport_source.get('audit') or {}
                    targets=(audit.get('automatic_review') or {}).get('targets', ())
                    regions=[]
                    ocr_conflicts=('ocr_value_mismatch','ocr_dimension_kind_mismatch')
                    for target in sorted(targets,key=lambda row:not any(
                            reason.get('reason') in ocr_conflicts for reason in row.get('reasons',()))):
                        if not any(reason.get('reason') in ('declared_gap','parameter','ocr_value_mismatch',
                                   'ocr_dimension_kind_mismatch','source_requirement','unreviewed_view')
                                   for reason in target.get('reasons',())):
                            continue
                        bounds=target.get('box')
                        if not bounds:
                            continue
                        crop={'image_path':str(source_image),'box':bounds}
                        if not vision_pass.allow_inspection('tflex_drawing_fragment',crop):
                            continue
                        probe=self.mcp.call('tools/call',{'name':'tflex_drawing_fragment','arguments':crop})
                        if probe.get('isError'):
                            continue
                        pictures=[item for item in probe.get('content',())
                                  if item.get('type')=='image' and item.get('data')]
                        if not pictures:
                            continue
                        vision_pass.record_evidence('tflex_drawing_fragment',payload(probe),pictures)
                        reasons=target.get('reasons',())
                        review={'reasons':reasons}
                        if any(row.get('reason') in ocr_conflicts for row in reasons):
                            name='tflex_read_drawing_region_ocr'
                            reread={'drawing_id':ready_passport_id,'revision':compact_passport_source['revision'],
                                    'box':bounds,'engine':'tesseract'}
                            if name in offered and vision_pass.allow_inspection(name,reread):
                                regional=self.mcp.call('tools/call',{'name':name,'arguments':reread})
                                if not regional.get('isError'):
                                    observation=payload(regional)
                                    readings=(observation.get('ocr') or {}).get('candidates',[])
                                    if readings:
                                        vision_pass.record_evidence(name,observation)
                                        review['regional_ocr']=readings
                        regions.append({'type':'text','text':f'Фрагмент {bounds}. Сверь: '+json.dumps(
                            review,ensure_ascii=False,separators=(',',':'))})
                        regions.extend({'type':'image_url','image_url':{'url':'data:'+item['mimeType']+
                                       ';base64,'+item['data']}} for item in pictures)
                        if len(regions)>=4:  # Two targeted images, each paired with its evidence text.
                            break
                    if regions:
                        history=[*history,{'role':'user','content':regions}]
            if (vision_pass and (vision_pass.round_limit==1 or vision_pass.checkpoint_first_write
                    and not vision_pass.evidence_driven and vision_pass.rounds+1==vision_pass.round_limit)):
                tools=[tool for tool in tools if tool['function']['name']==PASSPORT_SAVE] or tools
            if start_checked_plan:
                start_checked_plan = False
                item_id,message = 'checked-plan-'+str(uuid4()),{'role':'assistant','content':''}
            else:
                request_cancelled = cancelled
                if vision_pass:
                    request_cancelled = vision_pass.start_request(cancelled)
                    if vision_pass.round_limit == 2 and FAST_PASSPORT_GUIDANCE not in history[0]['content']:
                        history = [{**history[0], 'content': history[0]['content']+'\n'+FAST_PASSPORT_GUIDANCE}, *history[1:]]
                    if vision_pass.rounds >= 4:
                        history = [{**history[0], 'content': history[0]['content']+
                            '\nЗаверши сверку. Сохрани размеры с проверяемыми источниками в текущий паспорт. '
                            'Если исходных данных недостаточно, задай один конкретный вопрос. '
                            'Используй уже полученные фрагменты и OCR.'}, *history[1:]]
                try:
                    first_compact_write = compact_passport_source and vision_pass.rounds == 1
                    if first_compact_write:
                        feature_guidance=('Каждый элемент — отдельная строка features. Размеры запиши в общем '
                                          'массиве facts, где f — ID элемента, k — параметр. Например, f=base '
                                          'для габаритов и f=hole_1 для отверстия. Обязательные размеры, '
                                          'которые не читаются, оставь без числа. Сохрани короткие '
                                          'source_requirements для номиналов с выноской. '
                                          if mcp_visual else '')
                        history = [{**history[0], 'content':history[0]['content']+
                            '\nПервый черновик: для простого листа запиши за один ответ все различимые признаки, '
                            'включая отверстия, разрезы и вырезы. '+feature_guidance+
                            'На сложном листе сохрани виды, базу и уверенно прочитанные признаки. '
                            'Опускай неприменимые поля, например единицу у shape. '
                            'Для оставшихся существенных областей добавь gaps с рамками исходного листа. '
                            'Не ставь confirmed для числа, если не установлены элемент и смысл надписи. '
                            'Если на простом листе конкретный признак виден, но его размер неясен, укажи этот пробел.'}, *history[1:]]
                        item_id,message = self.request_completion(history,
                            [item for item in tools if item['function']['name']==PASSPORT_SAVE],
                            request_cancelled,exact_tool=True)
                    elif compact_passport_source and vision_pass.remaining_requests==0:
                        # The first answer may have failed before a draft existed. Keep the last request structured.
                        item_id,reply = self.request_completion(history,[],request_cancelled,response_schema={
                            'name':'drawing_passport_compact_checkpoint','strict':True,
                            'schema':draft_schema,
                        })
                        try:
                            if reply.get('tool_calls'):
                                raise ValueError('Expected JSON passport data.')
                            draft=json.loads(reply.get('content') or '',object_pairs_hook=unique_json_object)
                            arguments=json.dumps({'draft':draft},ensure_ascii=False,allow_nan=False)
                        except ValueError as error:
                            raise PassportProviderStalled('Модель не вернула структурированный паспорт.') from error
                        message={'role':'assistant','content':None,'tool_calls':[{
                            'id':'passport-'+str(uuid4()),'type':'function',
                            'function':{'name':PASSPORT_SAVE,'arguments':arguments},
                        }]}
                    elif focused_verification:
                        item_id,message = self.request_completion(history,tools,request_cancelled,exact_tool=True)
                    elif edit_operations:
                        item_id,message = self.request_completion(history,tools,request_cancelled,focused_edit=True)
                    else:
                        item_id,message = self.request_completion(history,tools,request_cancelled)
                except RuntimeError as error:
                    if vision_pass and request_cancelled.is_set() and not cancelled.is_set():
                        raise PassportPassExhausted('provider_deadline') from error
                    raise
                except ProviderAnswerLimit as error:
                    if vision_pass:
                        raise PassportPassExhausted('output_limit') from error
                    if not passport_only:
                        raise
                    raise PassportProviderStalled(
                        'Модель исчерпала лимит ответа при заполнении паспорта. '
                        'Последняя сохранённая редакция доступна для продолжения.'
                    ) from error
            if cancelled.is_set():
                self.emit(event('message_superseded',item_id=item_id))
                raise RuntimeError('Задание остановлено до обработки ответа модели.')
            calls = message.get('tool_calls') or []
            if focused_verification and not calls:
                self.emit(event('message_superseded',item_id=item_id))
                continue
            call_ids = [call.get('id') for call in calls]
            if any(not isinstance(identifier, str) or not identifier for identifier in call_ids):
                raise ValueError('API вернул вызов без идентификатора. Вызовы из этого ответа не выполнены.')
            if len(set(call_ids)) != len(call_ids):
                raise ValueError('API вернул повторяющиеся идентификаторы. Вызовы из этого ответа не выполнены.')
            can_report_repair = (confirmed_repair_samples and repair_pin is not None and not check_passports
                                 and repair_pin==confirmed_document({'document':getattr(self.mcp,'document',None)}))
            if (can_report_repair and calls
                    and all(call.get('function',{}).get('name') not in offered for call in calls)):
                return self.finish_material_repair(item_id,confirmed_repair_samples)
            self.messages.append(message)
            content = message.get('content') or ''
            if (not calls and (needs_build_receipt or plan_build_requested) and not verification_only
                    and not (build_declined or clarification(content) or asks_for_document(content))):
                current = confirmed_document({'document':getattr(self.mcp,'document',None)})
                ready = [(plan_id, plan) for plan_id, plan in checked_plans.items()
                         if 'result' not in plan and current is not None
                         and (plan['first_call'].get('document_id'),
                              plan['first_call'].get('expected_revision')) == current]
                if len(ready) == 1:
                    plan_id, plan = ready[0]
                    self.emit(event('message_superseded',item_id=item_id))
                    self.messages.pop()
                    result = self.execute_checked_plan(plan_id,plan,cancelled)
                    if result['status'] == 'outcome_unknown':
                        raise BuildStepOutcomeUnknown(result['error']['message'])
                    if result['status']=='partial' and not tried_plan_correction and not cancelled.is_set():
                        corrected = self.try_material_plan_repair(original_prompt,result,cancelled)
                        if corrected is not None:
                            tried_plan_correction = True
                            result = corrected
                            if (result['status']=='succeeded' and result.get('verification_pending') is False
                                    and result.get('completed')):
                                confirmed_repair_samples = sum(len(row.get('material_samples',[]))
                                                               for row in result['completed'])
                                ref = result['completed'][-1].get('created_ref')
                                repair_pin = confirmed_document({'document':ref})
                            if result['status']=='outcome_unknown':
                                raise BuildStepOutcomeUnknown(result['error']['message'])
                    if result['status'] != 'succeeded':
                        detail = result['error']['message']
                        if (result['status']=='partial' and not tried_plan_correction and not cancelled.is_set()):
                            tried_plan_correction = plan_correction_required = True
                            plan_correction_detail = detail
                            confirmed_context = None
                            recovery_hint = ''
                            if 'tflex_get_context' in base_tools:
                                inspect = self.build_invoker(cancelled,'checked_plan_repair')
                                snapshot = inspect('tflex_get_context',{})
                                confirmed_context = confirmed_document(snapshot)
                                if not confirmed_context or confirmed_context[0]!=current[0]:
                                    raise RuntimeError('Перед исправлением изменился целевой документ.')
                                targets = [row['ref'] for row in snapshot.get('operations',[])
                                           if row.get('top_level') and current_operation_ref(row.get('ref'),confirmed_context)]
                                remaining = plan.get('step_ids',[])[result.get('applied_steps',0):]
                                recovery_hint = (' Актуальные ссылки итоговых тел: '+json.dumps(targets,ensure_ascii=False)
                                                 +'. Операции оставшейся части плана: '+json.dumps(remaining)+'.')
                                if remaining and 'tflex_describe_operation' in base_tools and run_tool:
                                    try:
                                        description = inspect('tflex_describe_operation',{'id':remaining[0]})
                                    except RuntimeError:
                                        if cancelled.is_set():
                                            raise
                                        description = {}
                                    for tool in described_operation_tools('tflex_describe_operation',
                                            {'structuredContent':description},run_tool):
                                        discovered[tool['name']] = tool
                                        recovery_hint += ' Для подходящего шага вызови '+tool['name']+' через tool_calls.'
                                        focus_on_discovered = True
                            self.messages.append({'role':'user','content':(
                                'MCP подтвердил часть шагов плана. '
                                'Исправь причину и выполни оставшиеся действия исходной задачи. '
                                'Опирайся на актуальное состояние CAD и не повторяй подтверждённые операции. '
                                'Следующее действие передай настоящим вызовом инструмента. Квитанция MCP: '
                                +json.dumps(result,ensure_ascii=False)+recovery_hint)})
                            continue
                        raise RuntimeError(detail)
                    plan_correction_required = False
                    plan_executed = build_observed = True
                    if result.get('verification_pending') is False:
                        edit_failed = None
                    confirmed_context = None
                    self.messages.append({'role':'user','content':(
                        'Чат выполнил проверенный план через MCP. Не повторяй выполненные шаги. '
                        'Проверь оставшиеся признаки исходной задачи по свежему контексту. Квитанция MCP: '
                        +json.dumps(result,ensure_ascii=False))})
                    continue
            if (not calls and codemode and needs_build_receipt and not build_observed
                    and not fallback_stepwise and codemode_reported_no_recipe(message.get('content') or '')
                    and not clarification(message.get('content') or '')):
                fallback_stepwise = True
                if isinstance(task_metrics,dict):task_metrics['codemode_fallback']='no_matching_recipe'
                self.emit(event('message_superseded',item_id=item_id))
                self.emit(event('recipe_selection',reason='no_matching_recipe'))
                self.messages[-1] = {'role':'assistant','content':'Пакетный рецепт не выбран.'}
                continue
            printed_passport = (not calls and passport_only and PASSPORT_SAVE in offered
                                and has_printed_passport_draft(content)
                                and not (clarification(content) or asks_for_document(content)))
            if (not calls and (self.compact_tools or needs_build_receipt or passport_only)
                    and (printed_passport or focused_bore_request or text_tool_name(content,
                        embedded=passport_only or (needs_build_receipt and not build_observed)))):
                if not printed_passport:
                    self.messages.pop()
                if retried_text_tool and can_report_repair:
                    return self.finish_material_repair(item_id,confirmed_repair_samples)
                self.emit(event('message_superseded',item_id=item_id))
                if retried_text_tool:
                    if focused_bore_request:
                        raise RuntimeError('Модель не передала вызов для отверстия Ø'
                                           + format(pending_bores[0][0],'g')+' мм. Посмотрите выполненные шаги в журнале.')
                    if passport_only:
                        raise PassportProviderStalled(
                            'Модель дважды вернула команду сохранения или проверки паспорта текстом. '
                            'Этот ответ не изменил паспорт. Продолжите в текущей задаче с моделью, '
                            'которая поддерживает структурированные вызовы инструментов для паспорта.')
                    raise RuntimeError('API дважды вернул команду в тексте ответа. Проверьте поддержку tool_calls на сервере.')
                retried_text_tool = True
                if focused_bore_request:
                    focus_on_discovered = True
                passport_repair_pending = printed_passport
                repair = ('Черновик остался в тексте. Вызови tflex_save_drawing_passport через tool_calls с заполненными '
                          'данными этого же паспорта. Сверь текущую редакцию и ID из исходного черновика. '
                          'Исправь JSON по схеме. Недоказанные параметры оставь спорными.'
                          if printed_passport else
                          'Текстовая команда не выполнила операцию. Вызови нужную функцию через tool_calls из списка tools.')
                self.messages.append({'role':'user','content':repair})
                continue
            if (not calls and plan_build_requested and (not plan_executed or plan_correction_required)
                    and not (clarification(content) or asks_for_document(content))):
                self.emit(event('message_superseded',item_id=item_id))
                if asked_to_finish_plan:
                    if plan_correction_required:
                        raise RuntimeError('Исправление осталось невыполненным. '+plan_correction_detail)
                    raise RuntimeError('Запрошенный план не выполнен. Проверьте в подробностях последний подтверждённый шаг CAD.')
                asked_to_finish_plan = True
                self.messages.append({'role':'user','content':(
                    'Мост ещё не подтвердил завершение плана. Используй доступные tool_calls. '
                    'Проверь фактическую ревизию и выполненные шаги. Не повторяй уже выполненные операции.')})
                continue
            if (not calls and edit_failed and not (clarification(content) or asks_for_document(content))):
                self.emit(event('message_superseded',item_id=item_id))
                raise RuntimeError('Запрошенная правка не подтверждена. '+edit_failed[1])
            if (not calls and needs_build_receipt and (not build_observed or build_declined or plan_correction_required)
                    and not (clarification(content) or asks_for_document(content))):
                self.emit(event('message_superseded',item_id=item_id))
                if build_declined:
                    raise RuntimeError('Пользователь отменил построение. Проверьте текущую деталь перед продолжением.')
                if asked_to_execute:
                    if plan_correction_required:
                        raise RuntimeError('Исправление осталось невыполненным. '+plan_correction_detail)
                    raise RuntimeError('MCP не подтвердил построение. Проверьте текущий документ и последний вызов в подробностях.')
                asked_to_execute = True
                self.messages.append({'role':'user','content':(
                    'MCP ещё не подтвердил построение. Продолжи исходную задачу через доступные tool_calls. '
                    'Сначала сверь текущее состояние CAD, если уже был вызов. '
                    'При нехватке обязательных данных задай один вопрос с меткой [УТОЧНЕНИЕ].')})
                continue
            if not calls and check_passports and not (clarification(content) or asks_for_document(content)):
                missing = self.mcp.feature_report_problems(passports)
                if missing:
                    self.emit(event('message_superseded',item_id=item_id))
                    detail = ', '.join(missing)
                    recovery = (passport_build_continuation(self.mcp, missing, construction_attempts)
                                if not verification_only and 'tflex_run' in base_tools else None)
                    if recovery:
                        if codemode:
                            fallback_stepwise = True
                            if isinstance(task_metrics, dict):
                                task_metrics.setdefault('codemode_fallback', 'incomplete_passport_build')
                        focus_on_discovered = False
                        self.emit(event('passport_build_continuation', text='Продолжаю построение в текущей детали.'))
                        self.messages.append({'role':'user','content':recovery})
                        continue
                    if construction_attempts or verification_only or 'tflex_verify_model_features' not in base_tools:
                        raise RuntimeError('Полнота модели не подтверждена. Нужно проверить: '+detail+
                                           '. Продолжите работу в текущем документе.')
                    verification_only = True
                    self.messages.append({'role':'user','content':(
                        'Подтверди обязательные признаки по актуальной ревизии модели и паспортов. '
                        'Прочитай контекст и используй tflex_verify_model_features. '
                        'В этом ходе доступны только операции чтения. Осталось проверить: '+detail+'.')})
                    continue
            if content:
                self.log('Модель',content)
                self.emit(event('message_completed',item_id=item_id,text=content,
                                phase='commentary' if calls else 'final_answer'))
            if not calls:return item_id,content
            mutation_blocked = self.compact_tools and any(call['function']['name'] not in offered for call in calls)
            exhausted_reads = 0
            cad_write_sent = False
            visual_messages = []
            pending_cad_error = None
            committed_without_proof = None
            read_after_commit = False
            for call in calls:
                if pending_cad_error:
                    self.messages.append({'role':'tool','tool_call_id':call['id'],
                                          'content':'Не выполнено. '+pending_cad_error})
                    continue
                name = call['function']['name']
                tool = offered.get(name)
                if not tool:
                    if self.compact_tools and name==CHECKED_PLAN_TOOL:
                        detail = ('План ещё не подтверждён. Вызови tflex_check_build_plan с полными steps и '
                                  'текущей ревизией. Используй plan_id только из успешного ответа MCP.')
                        self.emit(event('model_tool_rejected',tool=name,error=detail))
                        if retried_unknown_tool:
                            raise ValueError(detail)
                        unknown_in_response = True
                        self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                        continue
                    if self.compact_tools and name in OPERATION_STATUS_TOOLS and not status_requested:
                        detail = ('Для этой задачи нет UUID незавершённой операции. '
                                  'Используй tflex_get_context для документа или tflex_measure для геометрии. '
                                  'Для следующего изменения выбери штатную команду из tools.')
                        self.emit(event('model_tool_rejected',tool=name,error=detail))
                        self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                        if retried_unknown_tool:
                            raise ValueError(detail)
                        unknown_in_response = True
                        continue
                    if (self.compact_tools and run_tool and focused_request and not focused_bore_request
                            and not verification_only and not passport_only and name not in attempted_tool_recovery
                            and (name=='tflex_run' or name in discovered)):
                        attempted_tool_recovery.add(name)
                        # Reject this response, then restore the runner with a fresh document pin.
                        focus_on_discovered = False
                        unknown_in_response = True
                        if 'tflex_get_context' in base_tools and context_at_request:
                            snapshot = self.build_invoker(cancelled,'restore_operation_runner')('tflex_get_context',{})
                            confirmed_context = confirmed_document(snapshot)
                            if not confirmed_context or confirmed_context[0]!=context_at_request[0]:
                                raise RuntimeError('Перед продолжением изменился целевой документ.')
                            native_mass_properties = snapshot.get('native_mass_properties')
                        self.emit(event('model_tool_rejected',tool=name,error='Возвращаю штатную схему операции'))
                        self.messages.append({'role':'tool','tool_call_id':call['id'],'content':
                            'Вызов не выполнен. В следующем запросе используй tflex_run с id операции и args. '
                            'Сохрани применённые шаги. Используй текущую ревизию и ссылки из ответа MCP.'})
                        continue
                    self.emit(event('model_tool_rejected',tool=name,error='Не предложен на текущем этапе'))
                    if not self.compact_tools or retried_unknown_tool:
                        raise ValueError('Недоступный на текущем этапе инструмент '+name)
                    unknown_in_response = True
                    self.log('Инструмент','Вызов не выполнен: '+name)
                    discovery_hint = (
                        ' Для схемы операции вызови tflex_describe_operation с параметром id из каталога.'
                        if 'tflex_describe_operation' in offered else ''
                    )
                    self.messages.append({'role':'tool','tool_call_id':call['id'],'content':
                        'Вызов не выполнен. Выбери точное имя и аргументы из tools текущего запроса. '
                        'Доступны: '+', '.join(offered)+'.'+discovery_hint})
                    continue
                try:
                    args = json.loads(call['function']['arguments'])
                    if not isinstance(args, dict):
                        raise ValueError('Expected a JSON object')
                except (KeyError, TypeError, ValueError):
                    invalid_arguments += 1
                    mutation_blocked = True
                    self.emit(event('model_tool_rejected',tool=name,error='Аргументы должны быть объектом JSON'))
                    self.messages.append({'role':'tool','tool_call_id':call['id'],'content':
                        'Вызов не выполнен. Передай один полный объект JSON по схеме инструмента.'})
                    continue
                if name in ('tflex_list_edges','tflex_list_faces') and context_at_request==confirmed_context:
                    pin = confirmed_document({'document':getattr(self.mcp,'document',None)})
                    if pin and pin==context_at_request:
                        target = geometry_read_ref(args.get('target_ref'),native_snapshot,pin)
                        if target:
                            args['target_ref'] = target
                            self.emit(event('geometry_read_target_bound',tool=name,document_id=pin[0],
                                            revision=pin[1],operation_ref=target['id']))
                is_cad_write = name in cad_writes or 'operation_id' in tool
                if self.compact_tools and is_cad_write and cad_write_sent and not mutation_blocked:
                    detail = ('Следующая операция CAD отложена. Возьми текущую ревизию и свежие ссылки '
                              'из результата предыдущей операции или перечитай tflex_get_context. '
                              'Передай только оставшийся шаг новым вызовом.')
                    self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                    self.emit(event('model_tool_deferred',tool=name,error=detail))
                    continue
                if 'operation_id' in tool:
                    schema = tool['inputSchema']
                    if not context_at_request:
                        schema = schema['properties']['args']
                    if context_at_request and 'args' not in args:
                        args = {'args':args}
                    values=args.get('args')
                    expected=values.get('expected') if isinstance(values,dict) else None
                    if tool.get('omit_expected_volume') and isinstance(expected,dict):
                        values['expected']={key:value for key,value in expected.items()
                                            if key not in _FOCUSED_VOLUME_FIELDS}
                        if not values['expected'] and 'expected' not in schema.get('required',()):
                            del values['expected']
                    issue = operation_argument_issue(values,schema)
                    guided_bore = (pending_bores and name=='tflex_op_hole'
                                   and current_operation_ref(bore_ref,context_at_request))
                    if not issue and guided_bore:
                        diameter,depth = pending_bores[0]
                        values = args['args']
                        mode = 'through' if depth is None else 'blind'
                        if (values.get('mode'),values.get('diameter_mm'),values.get('depth_mm')) != (mode,diameter,depth):
                            depth_argument = ' без depth_mm' if depth is None else f', depth_mm={depth:g}'
                            issue = f'Для следующего шага укажи mode={mode}, diameter_mm={diameter:g}{depth_argument}.'
                        elif values.get('axis',bore_axis)!=bore_axis:
                            issue = 'Ось отверстия по заданию: '+bore_axis+'.'
                        elif values.get('center_xy_mm')!=offset_center:
                            issue = ('Не передавай center_xy_mm для отверстия по центру.' if offset_center is None else
                                     f'Передай center_xy_mm={offset_center} из задания.')
                        elif 'target_ref' in values and values['target_ref']!=bore_ref:
                            issue = 'Операция относится к закреплённому телу. Уберите target_ref из вызова.'
                        else:
                            values.update(target_ref=bore_ref,axis=bore_axis)
                    if issue:
                        detail = issue+' Исправь параметры по схеме '+name+'.'
                        self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                        self.emit(event('model_tool_rejected',tool=name,error=detail))
                        invalid_arguments += 1
                        mutation_blocked = True
                        focus_on_discovered = True
                        continue
                    name = 'tflex_run'
                    args['id'] = tool['operation_id']
                    if args.get('passport_source') == {}:
                        del args['passport_source']
                    if args.get('resume_from') == '':
                        del args['resume_from']
                if context_at_request and ('operation_id' in tool or name in pinned_writes):
                    current = getattr(self.mcp,'document',None)
                    anchor_matches = (confirmed_context==context_at_request and
                                      confirmed_document({'document':current})==context_at_request)
                    binding = dict(zip(('document_id','expected_revision'),context_at_request))
                    if not anchor_matches or any(args.get(key,value)!=value for key,value in binding.items()):
                        detail = ('Закреплённый документ или ревизия изменились либо не совпадают с вызовом. '
                                  'Прочитай tflex_get_context и проверь ссылки перед продолжением.')
                        self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                        self.emit(event('model_tool_rejected',tool=name,error=detail))
                        confirmed_context = None
                        mutation_blocked = True
                        continue
                    if name!='tflex_run' or args.get('id') not in ('create_document','open_document'):
                        args.update(binding)
                    args['operation_id'] = str(uuid4())
                if (name==AUTO_SEQUENCE and prior_packet and 'bindings_from' not in args and
                        not args.get('resume_from') and
                        (args.get('document_id'),args.get('expected_revision'))==prior_packet['document'] and
                        prior_packet_needed(args.get('steps'),prior_packet['keys'])):
                    args['bindings_from']=prior_packet['operation_id']
                operation=args.get('id') if name=='tflex_run' else None
                pin=confirmed_document({'document':getattr(self.mcp,'document',None)})
                context_issue=local_context_issue(operation)
                if (operation=='resize_parametric_block' and pin and not context_issue
                        and (native_snapshot is None or confirmed_document(native_snapshot)!=pin)
                        and 'tflex_get_context' in base_tools):
                    snapshot=self.build_invoker(cancelled,'stock_edit_preflight')('tflex_get_context',{})
                    if confirmed_document(snapshot)!=pin:
                        context_issue='Документ изменился перед проверкой заготовки.'
                    else:
                        confirmed_context=pin
                        native_snapshot=snapshot
                        context_issue=local_context_issue(operation)
                if context_issue and operation=='resize_parametric_block' and pin:
                    if pin in rejected_stock:
                        self.emit(event('model_tool_rejected',tool=name,error=context_issue))
                        raise RuntimeError(context_issue+' Выберите размер или укажите, какой элемент нужно изменить.')
                    rejected_stock.add(pin)
                if operation in ('create_document','open_document') and pin in rejected_stock and edit_requested:
                    context_issue='Правка относится к текущей детали. Продолжи с её параметрами или запроси уточнение.'
                if context_issue:
                    detail=context_issue+' Выбери операцию по текущей геометрии или уточни цель.'
                    self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                    self.emit(event('model_tool_rejected',tool=name,error=detail))
                    invalid_arguments += 1
                    mutation_blocked = True
                    continue
                status_read = name in OPERATION_STATUS_TOOLS
                if self.compact_tools and (is_cad_write or status_read) and 'operation_id' not in tool:
                    schema = base_tools[name]['inputSchema'] if name in pinned_writes else tool['inputSchema']
                    issue = operation_argument_issue(args,schema,'Вызов')
                    if issue:
                        detail = issue+' Исправь вызов по схеме '+name+'.'
                        if name=='tflex_codemode_execute':
                            detail += (' Используй ID только описанного рецепта в поле id. '
                                       'Если такого рецепта нет, найди схему операции и выполни её пошагово.')
                        elif status_read:
                            detail += (' Возьми UUID исходной мутации из её запроса или журнала. '
                                       'Если мутацию ещё не отправляли, прочитай tflex_get_context.')
                        self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                        self.emit(event('model_tool_rejected',tool=name,error=detail))
                        invalid_arguments += 1
                        mutation_blocked = True
                        continue
                if name==PASSPORT_SAVE and compact_passport_source and 'draft' in args:
                    source_ids=compact_passport_source['body']['candidate_ids']
                    try:
                        partial=unwrap_visual_passport_draft(
                            args['draft'],expected_revision=compact_passport_source['revision'],
                            mcp_visual=mcp_visual)
                        draft=compile_compact_passport_draft(partial,candidate_ids=source_ids,
                            raster_ocr=(compact_passport_source.get('ocr') or {}).get('candidates'),
                            allow_json_sections=True,reject_pixel_extents=True,mcp_visual=mcp_visual)
                    except ValueError as error:
                        vision_pass.allow_format_repair()
                        detail='Черновик не записан: '+str(error)+'. Исправь конкретное поле или уточни размер.'
                        self.emit(event('model_tool_rejected',tool=name,error=detail))
                        self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                        continue
                    args={**draft,'drawing_id':ready_passport_id,'candidate_ids':source_ids,
                          'expected_revision':compact_passport_source['revision']}
                if passport_only and name==PASSPORT_SAVE:
                    required = (('drawing_id','expected_revision') if {'axial_checkpoint','axial_review','section_evidence','section_role','preliminary_draft'} & args.keys()
                                else PASSPORT_UPDATE_FIELDS)
                    missing = [key for key in required if key not in args]
                    issue = ('Передай все обязательные поля сохранения: '+', '.join(missing)+'.' if missing
                             else operation_argument_issue(args,tool['inputSchema'],'Паспорт'))
                    if issue:
                        invalid_arguments += 1
                        invalid_parameter_map=bool(re.fullmatch(
                            r'Паспорт\.features\[\d+\]\.parameters должен быть объектом\.',issue))
                        detail = issue+' Исправь этот вызов записи. Не подставляй значения для непрочитанных размеров.'
                        if invalid_parameter_map:
                            detail+=(' В parameters передавай объект, ключ — имя размера. Пример формы для '
                                     'непрочитанного диаметра: "required":["diameter"], '
                                     '"parameters":{"diameter":{"status":"ambiguous","unit":"mm"}}. '
                                     'Если для продолжения нужны сведения пользователя, задай вопрос с меткой [УТОЧНЕНИЕ].')
                        self.emit(event('model_tool_rejected',tool=name,error=detail))
                        self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                        if invalid_parameter_map:
                            if issue in invalid_passport_parameter_maps:
                                raise PassportProviderStalled(
                                    'Модель повторила неверный формат карты параметров паспорта. '
                                    'Последняя сохранённая редакция остаётся доступна.')
                            invalid_passport_parameter_maps.add(issue)
                        continue
                if single_primitive and is_cad_write and not build_observed:
                    operation, _, _, parameters = single_primitive
                    values = args.get('args')
                    if isinstance(values,dict):
                        for key in ('axis','center_mm'):
                            if key in parameters:
                                values.setdefault(key,parameters[key])
                    if (name!='tflex_run' or args.get('id')!=operation or not isinstance(values,dict)
                            or any(values.get(key)!=value for key,value in parameters.items())):
                        detail = ('Для запрошенной детали нужна операция '+operation+' с размерами в мм. '
                                  'Передай параметры из задания '+json.dumps(parameters,separators=(',',':'))+'.')
                        self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                        self.emit(event('model_tool_rejected',tool=name,error=detail))
                        invalid_arguments += 1
                        mutation_blocked = True
                        focus_on_discovered = True
                        continue
                detail=passport_step_write_error(passport_plan,name,args)
                if (not detail and name=='tflex_run' and edit_failed
                        and edit_failed[2] in ('CAD_API_MASS_PROPERTIES_UNAVAILABLE','RESEARCH_MODE_REQUIRED')):
                    detail=('Исходная правка недоступна. Дальше разрешены чтение модели и подготовка '
                            'проверенного альтернативного плана для этой же правки.')
                if detail:
                    self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                    self.emit(event('model_tool_rejected',tool=name,error=detail))
                    invalid_arguments += 1
                    mutation_blocked = True
                    continue
                readonly = tool.get('annotations',{}).get('readOnlyHint',False)
                if mutation_blocked and not readonly:
                    detail = ('Вызов не выполнен. В этом же ответе есть ошибка или неизвестный инструмент. '
                              'Проверь состояние CAD и отправь исправленную команду.')
                    self.messages.append({'role':'tool','tool_call_id':call['id'],'content':detail})
                    self.emit(event('model_tool_rejected',tool=name,error=detail))
                    continue
                if name==CHECKED_PLAN_TOOL:
                    plan_id = args.get('plan_id')
                    plan = checked_plans.get(plan_id) if isinstance(plan_id,str) and len(args)==1 else None
                    if plan is None:
                        result = {'status':'failed','error':{'message':'Укажите plan_id из текущей проверенной задачи.'}}
                    else:
                        cad_write_sent = True
                        result = self.execute_checked_plan(plan_id,plan,cancelled)
                        if result['status'] == 'outcome_unknown':
                            pending_cad_error = result['error']['message']
                        plan_executed |= result['status']=='succeeded'
                        build_observed |= result['status']=='succeeded'
                        if result['status']=='succeeded':
                            plan_correction_required = False
                        confirmed_context = None
                    mutation_blocked |= result['status']!='succeeded'
                    self.messages.append({'role':'tool','tool_call_id':call['id'],
                                          'content':json.dumps(result,ensure_ascii=False)})
                    continue
                if edit_requested and is_cad_write and not readonly:
                    focused_edit_write_attempted = True
                build_write = name in cad_writes and Task.tool_phase({'tool':name,'arguments':args})=='build'
                allowed = not cancelled.is_set() and (readonly or name==PASSPORT_SAVE or
                    not self.settings.get('confirm_mutations',False) or self.approve(name,args))
                if allowed and not cancelled.is_set():
                    if vision_pass:
                        vision_pass.check_time()
                        if name == PASSPORT_SAVE:
                            vision_pass.before_write()
                        if name in PASSPORT_INSPECTION_TOOLS and not vision_pass.allow_inspection(name,args):
                            self.messages.append({'role':'tool','tool_call_id':call['id'],'content':
                                'Новых данных с этого участка нет. '
                                'Используй полученные данные и сохрани паспорт либо уточни конкретный размер.'})
                            continue
                    self.log('Инструмент',name)
                    label=self.mcp.stage_label(name,args) if hasattr(self.mcp,'stage_label') else stage_label(name,args)
                    deferred=hasattr(self.mcp,'phase_error') and isinstance(self.mcp.phase_error(name,args),str)
                    self.emit(event('stage_started',operation_id=call['id'],text=label,
                                    technical={'tool':name,'arguments':safe(args),'deferred':deferred}))
                    drawing_tool = name in ('tflex_analyze_drawing', 'tflex_drawing_fragment', 'tflex_prepare_drawing_passport') or (
                        name == 'tflex_save_drawing_passport' and 'image_path' in args)
                    image = attachments.get(args.get('image_path')) if drawing_tool else None
                    if drawing_tool and image is None:
                        self.emit(event('model_tool_rejected',tool=name,error='Вложение не найдено',arguments=args))
                        result = {'isError':True,'content':[{'type':'text','text':
                            'Укажите идентификатор изображения из текущего сообщения.'}]}
                    else:
                        if image is not None:
                            args = dict(args, image_path=str(image))
                        cad_write_sent |= name in cad_writes
                        if name in cad_writes and args.get('operation_id'):
                            proposed=passport_plan.get('current') if passport_plan else None
                            if name=='tflex_run' and proposed and all(args.get(key)==value for key,value in proposed.items()):
                                passport_plan['attempted']=dict(args)
                                passport_plan['attempt_call_id']=call['id']
                            self.remember_mutation(name,args)
                        try:
                            result = self.call_chat_tool(name, args, cancelled)
                        except Exception:
                            if name not in cad_writes:
                                if self.owns_mcp:
                                    self.close()
                                raise RuntimeError('Связь с MCP потеряна. Исход последнего вызова неизвестен; автоматического повтора нет.')
                            result = {'structuredContent': {'status': 'outcome_unknown'}, 'isError': True}
                    structured = result.get('structuredContent') or {}
                    if name in cad_writes and structured.get('status') in ('running', 'outcome_unknown'):
                        identifier = structured.get('operation_id') or args.get('operation_id')
                        suffix = ' UUID '+identifier+'.' if isinstance(identifier,str) and identifier else ''
                        pending_cad_error = 'Исход операции T-FLEX требует сверки.'+suffix+' Проверьте журнал перед продолжением.'
                        result = {**result, 'isError': True, 'structuredContent': {
                            **structured, 'status':'outcome_unknown', 'error':pending_cad_error,
                        }}
                    # Keep the catalog guidance in history and offer the schema only in tools.
                    published_operations = {}
                    if run_tool:
                        for operation_tool in described_operation_tools(name, result, run_tool):
                            if local_context_issue(operation_tool['operation_id']):
                                continue
                            operation_name = operation_tool['name']
                            discovered.pop(operation_name, None)
                            discovered[operation_name] = operation_tool
                            published_operations[operation_tool['operation_id']] = operation_name
                            focus_on_discovered = True
                            if len(discovered) > 8:
                                del discovered[next(iter(discovered))]
                    if passport_plan and not result.get('isError') and structured.get('status')=='succeeded':
                        next_args=passport_plan.get('current')
                        if (name=='tflex_run' and next_args and not cancelled.is_set()
                                and all(args.get(key)==value for key,value in next_args.items())):
                            try:
                                next_step=checked(self.call_chat_tool('tflex_next_build_step',{
                                    'plan_id':passport_plan['plan_id'],'operation_id':args['operation_id'],
                                },cancelled))
                            except (queue.Empty, RuntimeError, ValueError, OSError) as error:
                                result={**result,'structuredContent':{**structured,'passport_plan_read_error':str(error)}}
                            else:
                                passport_plan['current']=next_step.get('next_call')
                                completed=next_step.get('completed') or []
                                passport_plan['completed_operations']=[step['operation_id'] for step in completed]
                                result={**result,'structuredContent':{**structured,'passport_plan_next':{
                                    'next_call':next_step.get('next_call'),
                                    'completed_count':len(completed),
                                    'execution_finished':next_step.get('execution_finished') is True,
                                }}}
                    if self.local_flash_preset and edit_requested and name=='tflex_run' and not result.get('isError'):
                        proof=native_geometry_outcome(result.get('structuredContent') or {})
                        if proof and proof.get('feature_verified'):
                            verified_edit_pin=(proof['document_id'],proof['revision'])
                            result={**result,'structuredContent':{**result['structuredContent'],'next_action':(
                                'Мост уже проверил изменённый признак после записи. '
                                'Не повторяй проверку этой правки. Сообщи подтверждённые параметры кратко. '
                                'Если в исходном задании есть другие действия, выполни их отдельно.')}}
                    # INVARIANT: return model screenshots as visual content, not giant base64 text.
                    text = tool_payload(result, compact=self.compact_tools, name=name, args=args,
                                        published_operations=published_operations)
                    structured=result.get('structuredContent') or {}
                    reason=codemode_fallback_reason(name,args,structured) if codemode else None
                    if reason and not fallback_stepwise:
                        fallback_stepwise = True
                        focus_on_discovered = False
                        self.emit(event('recipe_selection',reason=reason))
                        text=tool_payload({**result,'structuredContent':{
                            **structured,'next_action':MCP_FALLBACK_GUIDANCE}},compact=self.compact_tools,name=name,args=args)
                    if structured.get('codemode_restored'):
                        fallback_stepwise=False
                        focus_on_discovered=False
                        self.emit(event('codemode_restored',route=structured['codemode_restored']))
                    ok=not result.get('isError') and structured.get('status','succeeded')=='succeeded'
                    if name in cad_writes and structured.get('status') in ('committed_unverified','verification_failed'):
                        committed_without_proof = structured.get('operation_id') or args.get('operation_id') or call['id']
                    elif committed_without_proof and name=='tflex_get_context' and ok:
                        read_after_commit = True
                    if self.compact_tools and readonly and ok and name in STABLE_READ_TOOLS:
                        count = stable_read_count(stable_reads,name,args,getattr(self.mcp,'document',None),text)
                        # An unchanged reread of a pinned region supplies no new source evidence.
                        limit = 2 if (self.local_flash_preset and passport_only and
                                      name=='tflex_read_drawing_region_ocr') else 4
                        if count>=min(3,limit):
                            hint = ('Повторное чтение вернуло те же данные. Используй этот результат для следующего '
                                    'шага задачи или завершай задачу с подтверждённым результатом.')
                            self.emit(event('model_read_repeated',tool=name,operation_id=call['id'],count=count))
                            text = json.dumps({'status':'unchanged','message':hint,'last_result':json.loads(text)
                                               if 'structuredContent' in result else text},ensure_ascii=False,
                                              separators=(',',':'))
                            if count>=limit:
                                exhausted_reads += 1
                    if name==AUTO_SEQUENCE and ok and structured.get('id')=='auto:sequence':
                        document=confirmed_document(structured.get('context') or {})
                        if (document and document==confirmed_document({'document':getattr(self.mcp,'document',None)})
                                and structured.get('operation_id')==args.get('operation_id')):
                            prior_packet={'document':document,'operation_id':args['operation_id'],
                                          'keys':{row['key'] for row in structured.get('results',[])
                                                  if row.get('status')=='succeeded'}}
                    build_observed |= build_write and ok and structured.get('status')=='succeeded'
                    if (name in ('tflex_check_build_plan','tflex_prepare_passport_build_plan') and self.compact_tools and ok
                            and 'tflex_next_build_step' in base_tools and run_tool):
                        plan_id, first_call, steps = (structured.get(key) for key in ('plan_id','first_call','steps'))
                        max_steps = 32 if name=='tflex_prepare_passport_build_plan' or {'axial_stations_mm','lobed_flange'} & args.keys() else 20
                        if isinstance(plan_id,str) and isinstance(first_call,dict) and isinstance(steps,list) and 1<=len(steps)<=max_steps:
                            definition = {'first_call':first_call,'step_count':len(steps)}
                            if all(isinstance(step,dict) and isinstance(step.get('id'),str) for step in steps):
                                definition['step_ids'] = [step['id'] for step in steps]
                            checked_plans.setdefault(plan_id,definition)
                            pin = confirmed_document({'document':getattr(self.mcp,'document',None)})
                            if ((check_passports or edit_requested) and needs_build_receipt and len(calls)==1 and pin
                                    and not build_declined and not verification_only and not cancelled.is_set()
                                    and (first_call.get('document_id'),first_call.get('expected_revision'))==pin
                                    and len(checked_plans)==1):
                                if isinstance(task_metrics,dict):
                                    task_metrics['execution_route'] = 'checked_build_plan'
                                start_checked_plan = True
                    if name=='tflex_next_build_step' and ok and structured.get('execution_finished') is True:
                        plan_executed = True
                        plan_correction_required = False
                    if name=='tflex_get_context':
                        confirmed_context = confirmed_document(structured) if ok else None
                        native_snapshot = structured if confirmed_context else None
                        native_mass_properties = structured.get('native_mass_properties') if ok else None
                    elif not readonly:
                        confirmed_context = None
                        native_snapshot = None
                        if ok and context_at_request and name in pinned_writes:
                            receipt = (structured.get('context') or {}).get('document') or structured.get('document_after')
                            after = confirmed_document({'document':receipt})
                            current = getattr(self.mcp,'document',None)
                            if (after and after==confirmed_document({'document':current})
                                    and after[0]==context_at_request[0] and after[1]>context_at_request[1]):
                                confirmed_context = after
                        if focused_bore_request and name=='tflex_run' and args.get('id')=='hole':
                            current = getattr(self.mcp,'document',None)
                            after = confirmed_document({'document':current})
                            ref = structured.get('created_ref')
                            if (ok and after and context_at_request and after[0]==context_at_request[0]
                                    and after[1]>context_at_request[1] and current_operation_ref(ref,after)):
                                confirmed_context, bore_ref = after, ref
                                if pending_bores:
                                    pending_bores.pop(0)
                                retried_text_tool = False
                                focus_on_discovered = bool(pending_bores) and 'tflex_op_hole' in discovered
                            else:
                                bore_ref = None
                    if edit_requested and name=='tflex_run' and args.get('id'):
                        if not ok and structured.get('status') != 'deferred':
                            failure = tool_failure(result)
                            detail = failure.get('message') if isinstance(failure,dict) else failure
                            code = failure.get('code') if isinstance(failure,dict) else None
                            if not code and isinstance(detail,str):
                                code = detail.partition(':')[0]
                            edit_failed = edit_failed or (args['id'],str(detail or args['id']),code)
                        elif edit_failed and args['id']==edit_failed[0]:
                            edit_failed = None
                    mutation_blocked |= not ok and structured.get('status') != 'deferred'
                    if focused_request and readonly and name in {
                            'tflex_get_context', 'tflex_measure', 'tflex_list_faces', 'tflex_list_edges',
                            'tflex_operation_status', 'tflex_operation_reconcile'}:
                        focus_on_discovered = True
                    self.emit(event('stage_completed',operation_id=call['id'],text=label,success=ok,
                        technical={'tool':name,'status':structured.get('status'),'rollback':structured.get('rollback'),
                                   'recovered_from_journal': structured.get('recovered_from_journal', False),
                                   'error':safe(tool_failure(result)) if not ok else None}))
                    if (self.compact_tools and name=='tflex_run' and context_at_request
                            and args.get('document_id')==context_at_request[0]
                            and structured.get('status')=='failed' and structured.get('cad_entered') is False
                            and structured.get('operation_id')==args.get('operation_id')
                            and structured.get('error')=={'code':'PREFLIGHT_REJECTED','message':'REVISION_MISMATCH'}):
                        if refreshed_revision:
                            raise RuntimeError('Ревизия детали снова изменилась. Проверьте текущий документ перед продолжением.')
                        refreshed_revision = True
                        refreshed = self.build_invoker(cancelled,'revision_refresh')('tflex_get_context',{})
                        current_pin = confirmed_document(refreshed)
                        if (not current_pin or current_pin[0]!=context_at_request[0]
                                or current_pin[1]<=context_at_request[1]):
                            raise RuntimeError('Не удалось подтвердить новую ревизию закреплённого документа.')
                        if single_primitive and refreshed.get('operations')!=[]:
                            raise RuntimeError('В целевой детали появилась геометрия. Уточните, как продолжить построение.')
                        confirmed_context = current_pin
                        native_snapshot = refreshed
                        native_mass_properties = refreshed.get('native_mass_properties')
                        checked_plans.clear()
                        bore_ref = bore_verification = None
                        text = (f'CAD отклонил операцию до изменения. Тот же документ теперь на ревизии {current_pin[1]}. '
                                'Перечитай задействованную геометрию и спланируй оставшиеся действия со свежими ссылками. '
                                'Ранее выполненные шаги сохрани.')
                    pictures = [] if self.settings.get('drawing_text_only') else [
                        b for b in result.get('content',[]) if b.get('type')=='image']
                else:
                    allowed = False
                    stopped = cancelled.is_set()
                    text = ('Задание остановлено до отправки операции в T-FLEX.' if stopped
                            else 'Пользователь отменил вызов. Не повторять.')
                    pictures = []
                    build_declined |= build_write and not stopped
                    mutation_blocked = True
                    self.emit(event('model_tool_rejected',tool=name,arguments=args,error=text))
                    if stopped:
                        self.messages.append({'role':'tool','tool_call_id':call['id'],'content':text})
                        raise RuntimeError(text)
                if (allowed and ok and focused_bore_request and name=='tflex_run'
                        and args.get('id')=='hole'):
                    receipt = {key:structured[key] for key in ('status','operation_id','created_ref','document_after')
                               if key in structured}
                    receipt['hole'] = {key:args['args'][key] for key in ('axis','mode','diameter_mm','depth_mm')
                                       if key in args['args']}
                    if bore_features and not pending_bores and confirmed_context:
                        required = [{'feature_id':feature['feature_id'],'source':'Текст задания'}
                                    for feature in bore_features]
                        proof = self.build_invoker(cancelled,'compact_bore_verify')('tflex_verify_model_features',{
                            'document_id':confirmed_context[0],'expected_revision':confirmed_context[1],
                            'target_ref':bore_ref,'features':bore_features,'required_features':required,
                        },accept_partial=True)
                        if (proof.get('all_checks_passed') is not True
                                or (proof.get('document_id'),proof.get('revision'))!=confirmed_context):
                            raise RuntimeError('Не удалось подтвердить отверстия на текущей ревизии детали.')
                        bore_verification = confirmed_context
                        receipt['geometry_verified'] = True
                    text = json.dumps(receipt,ensure_ascii=False,separators=(',',':'))
                self.messages.append({'role':'tool','tool_call_id':call['id'],'content':text})
                if allowed and not ok and passport_only and name==PASSPORT_SAVE:
                    error=structured.get('error') or {}
                    if isinstance(error,dict) and error.get('code')=='PASSPORT_REVISION_MISMATCH':
                        stale=(args.get('drawing_id'),args.get('expected_revision'),error.get('current_revision'))
                        if stale in stale_passport_writes:
                            raise PassportProviderStalled('Модель повторила запись устаревшей ревизии паспорта. '
                                                         'Продолжаю с актуальной редакции.')
                        stale_passport_writes.add(stale)
                if allowed and vision_pass and name==PASSPORT_SAVE and compact_passport_source and not ok:
                    # One correction based on an actual validator response, without reading the sheet again.
                    vision_pass.allow_format_repair()
                if allowed and ok and vision_pass:
                    vision_pass.record_evidence(name,structured,result.get('content', ()))
                if (allowed and ok and passport_only and ready_passport_id and name==PASSPORT_SAVE
                        and len(calls)==1 and not cancelled.is_set()
                        and structured.get('drawing_id')==args.get('drawing_id')==ready_passport_id
                        and type(args.get('expected_revision')) is int
                        and structured.get('revision')==args['expected_revision']+1
                        and (construction_passport_blockers(structured) is None
                             or vision_pass and vision_pass.checkpoint_first_write)
                        and not (clarification(content) or asks_for_document(content))):
                    if vision_pass and vision_pass.checkpoint_first_write:
                        vision_pass.checkpoint_first_write=False
                        vision_pass.checkpoint_revision=structured['revision']
                    summary=f'Паспорт сохранён в редакции {structured["revision"]}.'
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                if (allowed and focused_bore_request and bore_verification and len(calls)==1
                        and bore_only_request):
                    steps = [feature['checks'][0]['expected'] for feature in bore_features[1:]]
                    if through_bore or offset_center is not None:
                        summary = ('T-FLEX подтвердил одно тело, исходные габариты и сквозное '
                                   f"отверстие Ø{steps[0]['diameter_mm']:g} мм вдоль {bore_axis}. Деталь открыта.")
                    else:
                        top = steps[0]['axial_span_mm'][1]
                        dimensions = ', '.join(f"Ø{step['diameter_mm']:g} мм, глубина {top-step['axial_span_mm'][0]:g} мм"
                                               for step in steps)
                        feature = 'глухое отверстие' if len(steps)==1 else 'соосные глухие отверстия'
                        summary = ('Обработка завершена. T-FLEX подтвердил одно тело, исходные габариты и '
                                   f'{feature} вдоль {bore_axis} ({dimensions}). Деталь открыта.')
                    self.messages.append({'role':'assistant','content':summary})
                    self.emit(event('message_completed',item_id=item_id,text=summary))
                    return item_id,summary
                if (allowed and single_primitive and len(calls)==1 and ok and not cancelled.is_set()
                        and name=='tflex_run' and args.get('id')==single_primitive[0]):
                    ref = structured.get('created_ref')
                    if isinstance(ref,dict) and ref.get('kind')=='operation':
                        def check_bounds(review):
                            nonlocal summary
                            summary = verified_primitive_text(review.get('measurement') or {}, *single_primitive[1:3])
                            if summary is None:
                                return ('T-FLEX построил тело, но обмер не подтвердил запрошенные размеры '
                                        'или положение. Проверьте модель перед продолжением.')

                        summary = None
                        self.build_invoker(cancelled,'compact_primitive_verify')(
                            'tflex_measure',{'target_ref':ref},validate=check_bounds)
                        self.messages.append({'role':'assistant','content':summary})
                        self.emit(event('message_completed',item_id=item_id,text=summary))
                        return item_id,summary
                if pictures:
                    content = [{'type':'text','text':'Снимок, возвращённый инструментом '+name}]
                    for b in pictures:
                        content.append({'type':'image_url','image_url':{'url':
                            'data:'+b['mimeType']+';base64,'+b['data']}})
                    visual_messages.append({'role':'user','content':content})
            if (pending_bores and focused_request and mutation_blocked
                    and current_operation_ref(bore_ref,confirmed_context)):
                focus_on_discovered = True
            if not focus_on_discovered:
                discovered.clear()
            self.messages.extend(visual_messages)
            if pending_cad_error:
                raise BuildStepOutcomeUnknown(pending_cad_error)
            if committed_without_proof:
                detail = (f'T-FLEX не подтвердил результат операции {committed_without_proof}. '
                          'Изменение могло примениться. Сверьте исходную операцию и обмер в «Подробнее» перед продолжением.')
                if not read_after_commit and 'tflex_get_context' in base_tools and not cancelled.is_set():
                    try:
                        self.build_invoker(cancelled,'post_commit_readback')('tflex_get_context',{})
                    except RuntimeError as error:
                        detail += ' Не удалось перечитать документ: '+str(error)
                raise BuildStepOutcomeUnknown(detail)
            if exhausted_reads==len(calls):
                error_type=PassportProviderStalled if passport_only else RuntimeError
                raise error_type('Модель повторила чтение без новых данных. Посмотрите последнее подтверждённое состояние в подробностях и продолжите с нужного шага.')
            retried_unknown_tool = unknown_in_response
        raise RuntimeError('Достигнут предел 80 циклов. Продолжите новым сообщением.')


def rejected_completion(reason, usage=None):
    cause={'length':'лимит длины ответа','content_filter':'фильтр содержимого'}[reason]
    message=f'Ответ API остановлен сервером. Причина — {cause}. Инструменты из ответа не выполнены.'
    return ProviderAnswerLimit(message,usage) if reason=='length' else ValueError(message)


def provider_reasoning(message):
    for field in ('reasoning_content','reasoning'):
        value = message.get(field)
        if isinstance(value,str) and value:
            return field,value
    return None,''


def require_provider_answer(content, calls, finish_reason, *, require_content):
    if not calls and (finish_reason=='tool_calls' or require_content and not (content or '').strip()):
        raise ProviderStreamInterrupted('Ответ API завершился без сообщения или полного вызова инструмента.')


def provider_events(response, *, max_bytes=None, cancelled=None):
    """Yield complete SSE frames with the optional event type."""
    lines = []
    event_type = ''
    received_bytes = 0
    for raw_line in response:
        if cancelled is not None and cancelled.is_set():
            raise ProviderRequestCancelled()
        if max_bytes is not None:
            received_bytes += len(raw_line)
            if received_bytes>max_bytes:
                raise ProviderStreamInterrupted('API превысил размер ответа проверки подключения.')
        try:
            line = raw_line.decode('utf-8').rstrip('\r\n')
        except UnicodeDecodeError as error:
            raise ProviderStreamInterrupted('API вернул повреждённый текст потока.') from error
        if not line:
            if lines or event_type == 'error':
                yield event_type, '\n'.join(lines)
            lines.clear()
            event_type = ''
        elif line.startswith('data:'):
            lines.append(line[5:].removeprefix(' '))
        elif line.startswith('event:'):
            event_type = line[6:].strip()
    if lines or event_type == 'error':
        yield event_type, '\n'.join(lines)


def provider_choices(data, *, error_event=False):
    if not isinstance(data, dict):
        raise ProviderStreamInterrupted('API вернул некорректный ответ.')
    if error_event or data.get('error') is not None:
        if provider_context_limit(data):
            raise ProviderContextLimit()
        error = data.get('error') or data
        codes = {str(error[key]).strip().lower() for key in ('status','code','type')
                 if error.get(key) is not None} if isinstance(error,dict) else set()
        transient = {'408','429','500','502','503','504','timeout','rate_limit','rate_limit_error','rate_limit_exceeded',
                     'server_error','internal_server_error','overloaded_error','service_unavailable'}
        if codes & transient or not any(codes):
            raise ProviderStreamInterrupted('Провайдер прервал ответ. Вызовы инструментов из этого ответа не выполнены.')
        raise ValueError('Провайдер отклонил запрос. Проверьте подключение и выбранную модель.')
    choices = data.get('choices', [])
    if not isinstance(choices,list) or any(not isinstance(choice,dict) for choice in choices):
        raise ProviderStreamInterrupted('API вернул некорректный список вариантов ответа.')
    return choices


def validate_finish_reason(reason, usage=None):
    if reason in ('length','content_filter'):
        raise rejected_completion(reason,usage)
    if reason == 'error':
        raise ProviderStreamInterrupted('Провайдер прервал ответ. Вызовы инструментов из этого ответа не выполнены.')
    if reason not in (None,'','stop','tool_calls'):
        raise ValueError('Провайдер завершил ответ в неподдерживаемом режиме. Вызовы инструментов не выполнены.')


def unique_json_object(pairs):
    values = {}
    for key,value in pairs:
        if key in values:
            raise ValueError('Repeated JSON key')
        values[key] = value
    return values


def validate_provider_calls(calls):
    if calls is None:
        return
    if not isinstance(calls, list):
        raise ProviderStreamInterrupted('API вернул неполный блок вызовов инструментов.')
    ids = set()
    for call in calls:
        if not isinstance(call, dict) or not isinstance(call.get('function'), dict):
            raise ProviderStreamInterrupted('API вернул неполное описание вызова.')
        identifier = call.get('id')
        function = call['function']
        name = function.get('name')
        arguments = function.get('arguments')
        if (not isinstance(identifier, str) or not identifier.strip()
                or not isinstance(name, str) or not name.strip()
                or call.get('type', 'function') != 'function'
                or not isinstance(arguments, str)):
            raise ProviderStreamInterrupted('API вернул вызов без имени, ID или аргументов.')
        if identifier in ids:
            raise ValueError('API вернул повторяющиеся идентификаторы. Вызовы из этого ответа не выполнены.')
        ids.add(identifier)
        try:
            parameters = json.loads(arguments,object_pairs_hook=unique_json_object)
            if not isinstance(parameters, dict):
                raise ValueError('Expected object')
            json.dumps(parameters, allow_nan=False)
        except ValueError as error:
            raise ProviderStreamInterrupted('API вернул незавершённые или неверные аргументы вызова.') from error


def api_response(response, emit, item_id, *, preserve_reasoning=False, max_bytes=None, cancelled=None):
    from progress import event
    if 'text/event-stream' not in response.headers.get('Content-Type',''):
        try:
            if max_bytes is None:
                data=json.load(response,object_pairs_hook=unique_json_object)
            else:
                raw=response.read(max_bytes+1)
                if len(raw)>max_bytes:
                    raise ValueError('Response too large')
                data=json.loads(raw,object_pairs_hook=unique_json_object)
        except (ValueError,UnicodeError) as error:
            raise ProviderStreamInterrupted('API вернул незавершённый JSON-ответ.') from error
        choices=provider_choices(data)
        if len(choices)!=1:
            raise ValueError('API вернул неожидаемое число вариантов ответа. Вызовы инструментов не выполнены.')
        choice=choices[0]
        validate_finish_reason(choice.get('finish_reason'),data.get('usage'))
        message = choice.get('message')
        if (not isinstance(message,dict) or message.get('role') not in (None,'assistant')
                or message.get('content') is not None and not isinstance(message['content'],str)):
            raise ProviderStreamInterrupted('API вернул некорректное сообщение.')
        validate_provider_calls(message.get('tool_calls'))
        require_provider_answer(message.get('content'),message.get('tool_calls'),choice.get('finish_reason'),
                                require_content=preserve_reasoning)
        return message,data.get('usage')
    content=[];calls={};usage=None
    reasoning=[]
    reasoning_field = None
    finished = False
    finish_reason = None
    choice_index = None
    for event_type,raw in provider_events(response,max_bytes=max_bytes,cancelled=cancelled):
        error_event = event_type=='error'
        if raw.strip()=='[DONE]' and not error_event:
            finished = True
            break
        try:
            data=json.loads(raw,object_pairs_hook=unique_json_object) if raw else {}
        except ValueError as error:
            raise ProviderStreamInterrupted('API вернул незавершённый кадр потока.') from error
        choices=provider_choices(data,error_event=error_event)
        if data.get('usage'):usage=data['usage']
        if finish_reason=='length':
            continue
        for choice in choices:
            index=choice.get('index',0)
            if choice_index is not None and choice_index!=index:
                raise ValueError('API вернул неожидаемое число вариантов ответа. Вызовы инструментов не выполнены.')
            choice_index=index
            reason = choice.get('finish_reason')
            if reason=='length':
                # The optional usage-only frame follows the last choice in OpenAI-style SSE.
                finish_reason = reason
                finished = True
                continue
            validate_finish_reason(reason)
            delta=choice.get('delta')
            if delta is None:
                delta={}
            if (not isinstance(delta,dict) or delta.get('role') not in (None,'assistant')
                    or delta.get('content') is not None and not isinstance(delta['content'],str)):
                raise ProviderStreamInterrupted('API вернул некорректный кадр сообщения.')
            if finished and any(delta.get(key) for key in ('content','tool_calls','reasoning','reasoning_content')):
                raise ProviderStreamInterrupted('API прислал данные после окончания сообщения.')
            if reason:
                finish_reason = reason
                finished = True
            if preserve_reasoning:
                field,value = provider_reasoning(delta)
                if field:
                    reasoning_field = reasoning_field or field
                    reasoning.append(value)
            if delta.get('content'):
                content.append(delta['content'])
                emit(event('message_delta',item_id=item_id,text=delta['content'],phase='preview'))
            fragments = delta.get('tool_calls')
            if fragments is not None and not isinstance(fragments,list):
                raise ProviderStreamInterrupted('API вернул неполный кадр вызовов.')
            for tool in fragments or ():
                if (not isinstance(tool,dict) or type(tool.get('index')) is not int
                        or tool['index'] < 0 or tool.get('type') not in (None,'function')):
                    raise ProviderStreamInterrupted('API вернул вызов с неизвестным индексом или типом.')
                function = tool.get('function') or {}
                if not isinstance(function,dict):
                    raise ProviderStreamInterrupted('API вернул некорректный кадр функции.')
                parts = (tool.get('id'), function.get('name'), function.get('arguments'))
                if any(value is not None and not isinstance(value,str) for value in parts):
                    raise ProviderStreamInterrupted('API вернул повреждённый фрагмент функции.')
                entry=calls.setdefault(tool['index'],{'id':'','type':'function','function':{'name':'','arguments':''}})
                identifier, name, arguments = parts
                entry['id'] += identifier or ''
                entry['function']['name'] += name or ''
                entry['function']['arguments'] += arguments or ''
    validate_finish_reason(finish_reason,usage)
    if not finished:
        raise ProviderStreamInterrupted('Ответ API оборвался. Вызовы инструментов из этого ответа не выполнены.')
    message={'role':'assistant','content':''.join(content) or None}
    if calls:
        if set(calls) != set(range(len(calls))):
            raise ProviderStreamInterrupted('В потоке API пропущена часть вызовов.')
        message['tool_calls']=[calls[k] for k in sorted(calls)]
        validate_provider_calls(message['tool_calls'])
    require_provider_answer(message['content'],calls,finish_reason,require_content=preserve_reasoning)
    if preserve_reasoning and reasoning_field:
        message[reasoning_field] = ''.join(reasoning)
    return message,usage

