"""One pinned MCP transport, shared by API and Codex turns. No lock-file bypass."""
import copy
import math
import ntpath
import re
from random import randint
import ctypes
import json
import os
import secrets
import threading
import time
import tomllib
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from queue import Empty

from cad_modes import DEMO_CAD_MODE, AUTO_CAD_MODE, CODEMODE_MODES
from replay_model import ModelReplayScopeError
from task_journal import document_file


def passport_build_continuation(mcp, missing, attempts):
    document = mcp.document or {}
    document_id = document.get('document_id')
    revision = document.get('revision')
    if (not document_id or document_id != getattr(mcp, 'construction_document_id', None)
            or type(revision) is not int or len(attempts) >= 4):
        return None
    state = (document_id, revision, tuple(sorted(set(missing))))
    if state in attempts:
        return None
    attempts.add(state)
    return (
        f'Продолжи исходное построение в закреплённом документе {document_id}, редакция {revision}. '
        'Прочитай текущий контекст MCP и сохранённые паспорта. Сверь выполненные операции. '
        'При неизвестном исходе сначала проверь исходный UUID. '
        'Собери подтверждения для уже построенных элементов. Для отсутствующих выбери штатные '
        'операции MCP по каталогу и примени их к существующей геометрии. '
        'Если мост выдал проверенный пошаговый план, продолжи с его текущего шага. '
        'После изменений проверь обязательные признаки на последней ревизии. '
        'Если некоторый признак нельзя построить через доступные инструменты, продолжай остальные '
        'и укажи, какой возможности не хватило. '
        'Признаки, требующие построения или подтверждения: '+', '.join(missing)+'.'
    )


def passport_step_write_error(plan,name,args):
    if not plan or name not in ('tflex_run','tflex_codemode_execute',CODEMODE_DRAWING,AUTO_SEQUENCE,'tflex_execute_checked_plan'):
        return None
    current=plan.get('current')
    if name=='tflex_run':
        if current and {key:value for key,value in args.items() if key!='operation_id'}==current:
            return None
        if not current and args.get('id') in ('save_document','save_test_document_copy'):
            return None
    if current:
        return ('Вызов не выполнен. Передай текущий шаг плана как tflex_run с новым UUID: '
                +json.dumps(current,ensure_ascii=False,separators=(',',':')))
    return 'Строительные шаги уже подтверждены. Проверь геометрию по паспорту перед сохранением.'


def native_geometry_checks(receipt):
    labels={'size_mm':('Габариты',' мм'),'volume_mm3':('Объём',' мм³'),
            'volume_delta_mm3':('Изменение объёма',' мм³'),'body_count':('Число тел','')}
    checks=[]
    for item in receipt.get('checks') or ():
        if not isinstance(item,dict) or item.get('scope')!='model' or type(item.get('passed')) is not bool:
            continue
        quantity=item.get('quantity')
        if quantity not in labels:
            continue
        expected,actual=(item.get(key) for key in ('expected','actual'))
        values=[*expected,*actual] if (quantity=='size_mm' and isinstance(expected,list)
                and isinstance(actual,list) and len(expected)==len(actual)==3) else (expected,actual)
        if not all(type(value) in (int,float) and math.isfinite(value) for value in values):
            continue
        label,unit=labels[quantity]
        def display(value):
            return (' × '.join(f'{number:.9g}' for number in value) if isinstance(value,list)
                    else f'{value:.9g}')+unit
        wanted,measured=display(expected),display(actual)
        if item['passed'] and wanted==measured:
            text=f'{label} · {measured} (совпало)'
        else:
            suffix='' if item['passed'] else ' (расхождение)'
            text=f'{label}: ожидалось {wanted}, измерено {measured}{suffix}'
        checks.append(dict(item,text=text))
    return checks


def native_geometry_outcome(receipt):
    operation=receipt.get('id')
    if not isinstance(operation,str) or not operation or operation.startswith(
            ('save_','export_','open_','close_','activate_','recipe:')) or operation=='create_document':
        return None
    document=(receipt.get('context') or {}).get('document') or {}
    measurements=(receipt.get('measurements') or {}).get('model') or {}
    evidence=receipt.get('result_evidence') or {}
    status=receipt.get('status')
    if status not in ('succeeded','verification_failed') or evidence.get('verified') is not True:
        return None
    if not document.get('document_id') or type(document.get('revision')) is not int:
        return None
    checks=native_geometry_checks(receipt)
    if status=='verification_failed' and not any(not check['passed'] for check in checks):
        return None

    def size(measurement):
        value=(measurement or {}).get('size_mm')
        return (value if (measurement or {}).get('valid') is True and isinstance(value,list) and
                len(value)==3 and all(type(item) in (float,int) and math.isfinite(item) for item in value) else None)

    before=size(measurements.get('before'))
    after=size(measurements.get('after'))
    def volume(measurement):
        value=(measurement or {}).get('volume_mm3')
        if ((measurement or {}).get('valid') is True and type(value) in (float,int)
                and math.isfinite(value) and value>=0):
            return value
        return None

    changes=[]
    size_changed=bool(after and after!=before)
    if size_changed and (before is not None or not any(check['quantity']=='size_mm' for check in checks)):
        size_after=' × '.join(f'{item:g}' for item in after)
        size_before=' × '.join(f'{item:g}' for item in before) if before else None
        sizes=f'{size_before} → {size_after}' if size_before else size_after
        changes.append(f'Габариты CAD · {sizes} мм')
    volume_before=volume(measurements.get('before'))
    volume_after=volume(measurements.get('after'))
    if (volume_before is not None and volume_after is not None
            and not math.isclose(volume_before,volume_after,abs_tol=1e-6,rel_tol=0)):
        changes.append(f'Объём CAD · {volume_before:.9g} → {volume_after:.9g} мм³')
    geometry_changed=size_changed or bool(changes)
    changes.extend(check['text'] for check in checks)
    if not changes:return None
    changes.append(f'ревизия {document["revision"]}')
    array=evidence.get('linear_bore_array')
    verified_array=(operation=='test_edit_linear_bore_array' and status=='succeeded' and
                    isinstance(array,dict) and array.get('verified') is True and
                    isinstance(array.get('after_commit'),dict) and bool(array['after_commit'].get('centers_xy_mm')))
    return dict(type='native_geometry_outcome',text=' · '.join(changes),document_id=document.get('document_id'),
                revision=document['revision'],operation_id=receipt.get('operation_id'),
                operation=operation,before_mm=before,after_mm=after,
                before_volume_mm3=volume_before,after_volume_mm3=volume_after,
                native_checks=checks,verified=status=='succeeded',geometry_changed=geometry_changed,
                feature_verified=verified_array)


def linked_open_drawing_sheets(documents,model):
    model_id=model.get('document_id')
    if not model_id or not any(document.get('document_id')==model_id for document in documents):
        return []
    model_file=document_file(model)
    canonical_file=ntpath.normcase(ntpath.normpath(model_file)) if model_file else None
    sheets=[]
    for document in documents:
        document_id=document.get('document_id')
        if not document_id:
            continue
        pages=set()
        for source in document.get('projection_sources') or ():
            page=source.get('page')
            if not isinstance(page,str) or not page.strip():
                continue
            source_file=source.get('source_file')
            if (source.get('source_kind')=='same_document' and document_id==model_id or
                    source.get('source_kind')=='external_file' and canonical_file and
                    isinstance(source_file,str) and ntpath.isabs(source_file) and
                    ntpath.normcase(ntpath.normpath(source_file))==canonical_file):
                pages.add(page)
        if pages:
            sheets.append(dict(document_id=document_id,title=document.get('title') or 'Чертёж',
                               pages=sorted(pages)))
    return sheets


def codex_mcp_config():
    home = Path(os.environ.get('CODEX_HOME', str(Path.home()/'.codex')))
    path = home/'config.toml'
    if not path.exists(): return None
    config = tomllib.loads(path.read_text('utf-8')).get('mcp_servers', {}).get('tflex', {})
    args = config.get('args', [])
    if '--config' in args:
        return Path(args[args.index('--config')+1])
    return None


class TargetProcess:
    def __init__(self, pid):
        self.pid = int(pid)
        self.kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        self.kernel.OpenProcess.argtypes = [ctypes.c_ulong, ctypes.c_int, ctypes.c_ulong]
        self.kernel.OpenProcess.restype = ctypes.c_void_p
        self.kernel.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
        self.kernel.CloseHandle.argtypes = [ctypes.c_void_p]
        self.handle = self.kernel.OpenProcess(0x101000, False, self.pid)
        if not self.handle: raise ctypes.WinError(ctypes.get_last_error())
        times = [ctypes.c_ulonglong() for _ in range(4)]
        self.kernel.GetProcessTimes.argtypes = [ctypes.c_void_p] + [ctypes.POINTER(ctypes.c_ulonglong)]*4
        if not self.kernel.GetProcessTimes(self.handle, *(ctypes.byref(t) for t in times)):
            raise ctypes.WinError(ctypes.get_last_error())
        self.instance_key = str(self.pid)+'-'+str(times[0].value)

    def alive(self):
        return bool(self.handle) and self.kernel.WaitForSingleObject(self.handle, 0) == 258

    def close(self):
        if self.handle: self.kernel.CloseHandle(self.handle); self.handle = None


def payload(value):
    if 'structuredContent' in value: return value['structuredContent']
    for block in value.get('content', []):
        if block.get('type') == 'text':
            try: return json.loads(block['text'])
            except ValueError: pass
    raise RuntimeError('MCP вернул ответ без структурированного результата')


def checked(value):
    data = payload(value)
    if value.get('isError') or data.get('status') != 'succeeded':
        error = data.get('error') or {}
        raise RuntimeError(str(error.get('code', 'MCP_ERROR'))+': '+str(error.get('message', data)))
    return data


def recover_native_write(invoke, command, cancelled, *, match_request=False):
    operation_id = command['operation_id']
    reconcile = {'operation_id': operation_id}
    if match_request:
        reconcile['expected_request'] = {
            key: command[key] for key in ('id', 'args', 'document_id', 'expected_revision')
        }
    for delay in (0, 0.25, 1):
        if cancelled.wait(delay):
            return
        try:
            state = invoke('tflex_operation_reconcile', reconcile)
        except (RuntimeError,Empty,TimeoutError,ConnectionResetError,BrokenPipeError):
            continue
        row = state.get('operation') or {}
        if row.get('status') in (None, 'running', 'outcome_unknown'):
            continue
        current = (state.get('context') or {}).get('document') or {}
        after = row.get('document_after') or (row.get('context') or {}).get('document') or {}
        revision=after.get('revision')
        expected=command['expected_revision']
        advanced=type(revision) is int and (revision>expected or
            (revision==expected and command['id']=='save_document' and match_request))
        if (row.get('status') == 'succeeded' and row.get('operation_id') == operation_id
                and (not match_request or state.get('request_matches') is True)
                and row.get('id') == command['id'] and state.get('mutation_unblocked') is not False
                and current.get('document_id') == after.get('document_id') == command['document_id']
                and advanced and current.get('revision')==revision):
            # Registered plans can instead prove the exact command in tflex_next_build_step.
            return row
        return


class PassportRevisionChanged(RuntimeError):
    def __init__(self,drawing_id,expected,actual,action):
        super().__init__(f'{action}. Паспорт {drawing_id} изменился с редакции {expected} на {actual}. '
                         'Проверьте новую редакцию.')
        self.drawing_id=drawing_id
        self.expected=expected
        self.actual=actual


CODEMODE_EXECUTE = 'tflex_codemode_execute'
CODEMODE_DRAWING = 'tflex_codemode_drawing'
AUTO_SEQUENCE = 'tflex_run_auto_sequence'
CODEMODE_TOOLS = frozenset({AUTO_SEQUENCE,CODEMODE_DRAWING,CODEMODE_EXECUTE,
                            'tflex_find_recipe_stages','tflex_describe_recipe','tflex_match_passport_recipe'})
MCP_FALLBACK_GUIDANCE = (
    'Продолжай ту же задачу пошагово через MCP. Не ищи новые рецепты. Используй закреплённый '
    'документ: получи контекст и при необходимости прочитай грани или кромки. Вызови '
    'tflex_describe_operation для нужной нативной операции, затем выполни её через tflex_run '
    'с актуальной ревизией. Проверку результата начинай после изменения. Не выводи вызов '
    'текстом и не проси пользователя подставлять ID или ревизию.'
)


def codemode_fallback_reason(name, args, result):
    if (name=='tflex_find_operations' and str(args.get('group','')).strip().lower()=='recipe'
            and result.get('status')=='succeeded' and result.get('operations')==[]):
        return 'no_matching_recipe'
    if name==CODEMODE_DRAWING and result.get('status')=='not_applicable':
        return 'drawing_batch_not_applicable'
    error=result.get('error')
    if ((name==AUTO_SEQUENCE or
         name in (CODEMODE_EXECUTE,'tflex_run') and str(args.get('id','')).startswith('recipe:'))
            and not args.get('resume_from') and result.get('status')=='failed' and result.get('mutation_started') is False
            and isinstance(error,dict)
            and str(error.get('code','')).startswith(('WORKFLOW_','CAD_API_'))):
        return error['code'].lower()


def confirmed_mcp_fallback_step(name,args,before,receipt):
    identifier=args.get('id')
    operation_id=args.get('operation_id')
    revision=args.get('expected_revision')
    document_id=args.get('document_id')
    if (name!='tflex_run' or not isinstance(identifier,str) or not identifier
            or identifier.startswith(('recipe:','test_','save_','export_','open_','close_','activate_','delete_','remove_'))
            or identifier in ('create_document','bind_document','connect','disconnect')
            or type(revision) is not int or not document_id or not operation_id
            or not before or (before.get('document_id'),before.get('revision'))!=(document_id,revision)
            or receipt.get('operation_id')!=operation_id or receipt.get('id')!=identifier
            or receipt.get('status')!='succeeded' or (receipt.get('result_evidence') or {}).get('verified') is not True):
        return False
    after=(receipt.get('context') or {}).get('document') or {}
    return (after.get('document_id')==document_id and type(after.get('revision')) is int
            and after['revision']>revision)


def codemode_reported_no_recipe(text):
    return bool(re.search(
        r'(?:нет|не наш[её]л|не найден[оы]?|отсутств\w*)[^.\n]{0,90}(?:рецепт|workflow)'
        r'|(?:рецепт\w*|workflow)[^.\n]{0,70}(?:не найден|не подход|недоступ)',text,re.I))


CODEMODE_GUIDANCE = (
    'Режим Codemode. Для выпуска нового листа по готовой закреплённой модели сначала вызови '
    'tflex_codemode_drawing, если инструмент доступен. Он запускает встроенное оформление самостоятельно. '
    'Если он вернул not_applicable, выбери типизированные операции для компоновки и выпуска листа. '
    'Для построения 3D найди подходящий исполняемый workflow через tflex_find_operations с group="recipe" '
    'и status="verified". Открой схему через tflex_describe_operation. Если workflow точно подходит, '
    'вызови tflex_codemode_execute с его ID recipe:…, аргументами, UUID и свежей ревизией закреплённого документа. '
    'Если подходящего workflow нет, используй обычные типизированные операции MCP. '
    'При неизвестном исходе сверяй первоначальный UUID. После подтверждения остановленного пакета '
    'продолжай только по просьбе пользователя: передай прежний UUID как resume_from, прежние аргументы, '
    'новый UUID вызова и свежую ревизию того же документа.'
)


def demo_pauses(random=randint):
    initial=random(13,25)
    remaining=random(54,min(66,initial+50))-initial
    later=[]
    for following in range(4,-1,-1):
        pause=random(max(3,remaining-following*10),min(10,remaining-following*3))
        later.append(pause)
        remaining-=pause
    return initial,later


class BoundMcp:
    """One owned Node MCP process, shared by API and Codex with a guarded proxy."""
    def __init__(self,settings,log,target=None,factory=None,confirm_document=None,get_journal=None,emit=None,cancelled=None):
        from backend import Mcp
        self.pid=int(settings.get('tflex_pid') or 0)
        if not self.pid:raise RuntimeError('Запустите чат из нужного окна T-FLEX: PID не задан.')
        self.target=target or TargetProcess(self.pid);self.owns_target=target is None
        self.lock=threading.RLock();self.mcp=None;self.connected=False;self.log=log
        self.drawing_text_only=bool(settings.get('drawing_text_only'))
        self.schema_cache={};self.operation_titles={};self.token=secrets.token_urlsafe(32);self.server=None;self.document=None
        self.operation_guard=threading.Lock();self.active_operation_id=None
        self.confirm_document=confirm_document
        self.get_journal=get_journal
        self.emit=emit
        self.cancelled=cancelled if cancelled is not None else threading.Event()
        self.passport_only=False
        self.passport_first_look=False
        self.drawing_assumptions_allowed=False
        self.save_only=False
        self.model_feature_reports={}
        self.construction_document_id=None
        self.construction_passports={}
        self.task_metrics=None
        self.pdf_output_requested=None
        self.model_replay_scope=None
        try:
            self.mcp=(factory or Mcp)(dict(settings));self.check_alive()
            self.connection=self.audit_transport('tflex_connect',{'process_id':self.pid})
            data=checked(self.connection)
            if int(data.get('pid',0))!=self.pid:raise RuntimeError('MCP не подтвердил целевой PID T-FLEX.')
            self.application_id=data['instance_id'];self.connected=True
            self.documents=data.get('documents',[])
            self.selection_supported=(data.get('selection_context') is True and
                                      any(t['name']=='tflex_read_selection' for t in self.mcp.tools))
            self.selected_face_bore_supported=data.get('selected_face_bore') is True
            self.base_tools=[t for t in self.mcp.tools if t['name'] not in ('tflex_connect','tflex_disconnect','tflex_bind_document')]
            self.set_cad_mode(settings.get('mcp_mode'))
            if len(self.documents)==1 and self.documents[0].get('active'):
                self.bind_document(self.documents[0]['document_id'])
            log('Подключение','T-FLEX PID '+str(self.pid))
        except Exception:
            self.close();raise
    def check_alive(self):
        if not self.target.alive():raise RuntimeError('Целевой T-FLEX завершён. Подключение к другому PID запрещено.')
    def wait_idle(self):
        with self.lock:pass
    def list_documents(self,*,include_projection_sources=False,timeout=None):
        with self.lock:
            options={} if timeout is None else {'timeout':timeout}
            args={'include_projection_sources':True} if include_projection_sources else {}
            data=checked(self.audit_transport('tflex_list_documents',args,**options))
            documents=data.get('documents')
            if not isinstance(documents,list):
                raise RuntimeError('MCP не подтвердил список открытых документов.')
            self.documents=documents
            return documents
    def read_selection(self, *, timeout=None):
        deadline=None if timeout is None else time.monotonic()+timeout
        if not self.lock.acquire(timeout=-1 if timeout is None else min(timeout,.5)):
            raise TimeoutError('Мост занят чтением документа.')
        try:
            self.check_alive()
            remaining=None if deadline is None else deadline-time.monotonic()
            if remaining is not None and remaining<=0:
                raise TimeoutError('Время чтения выделения истекло.')
            options={} if remaining is None else {'timeout':remaining}
            try:
                return checked(self.audit_transport('tflex_read_selection', {}, **options))
            except Empty as exc:
                raise TimeoutError('T-FLEX не ответил на запрос выделения.') from exc
        finally:
            self.lock.release()
    def bind_document(self,document_id):
        with self.lock:
            scope=getattr(self,'model_replay_scope',None)
            if scope is not None and document_id!=scope.document_id:
                raise ValueError('Нельзя переключать документ во время повтора.')
            data=checked(self.audit_transport('tflex_bind_document',{'document_id':document_id}))
            document=data.get('document') or data.get('context',{}).get('document')
            if not document or document.get('document_id')!=document_id or type(document.get('revision')) is not int:
                self.document=None
                raise RuntimeError('MCP не подтвердил выбранный документ и его ревизию.')
            self.document=document
            return document
    def stage_label(self,name,args):
        from progress import stage_label
        op=args.get('id',name) if name in ('tflex_run',CODEMODE_EXECUTE) else name
        return self.operation_titles.get(op) or stage_label(name,args)

    def is_drawing_operation(self,operation_id):
        def describe(identifier):
            result=self.call('tools/call',{'name':'tflex_describe_operation','arguments':{'id':identifier}})
            return checked(result)['result']

        def drawing(identifier):
            if identifier.startswith(('save_','export_','open_','close_','delete_','remove_')):
                return False
            operation=describe(identifier)
            return (operation['id']==identifier and operation.get('mutates') is True
                    and operation.get('reachable_via')=='run'
                    and (operation.get('group')=='drawing' or identifier in {
                        'create_flange_drawing','regenerate_flange_drawing',
                        'add_subsequent_drawing_sheet','add_roughness_absolute'}))

        if not isinstance(operation_id,str) or not operation_id:return False
        try:
            if not operation_id.startswith('recipe:'):return drawing(operation_id)
            workflow=describe(operation_id)
            steps=workflow['steps']
            return bool(workflow.get('source_sha256') and steps and
                        all(drawing(step['id']) for step in steps))
        except (RuntimeError,ValueError,KeyError,TypeError,AttributeError):
            return False

    def set_cad_mode(self,mode):
        with self.lock:
            self.demode=mode==DEMO_CAD_MODE
            self.set_codemode(mode in CODEMODE_MODES or self.demode,automatic=mode==AUTO_CAD_MODE)

    def demo_pause(self, seconds, phase):
        if self.cancelled.is_set():return False
        if self.emit:
            self.emit(dict(type='demode_progress',text=f'Demode · {phase} · Пауза {seconds} с',pause_s=seconds))
        return not self.cancelled.wait(seconds)

    def set_codemode(self, enabled, *, automatic=False):
        with self.lock:
            self.automatic_cad=automatic
            self.tools=[tool for tool in self.base_tools if (enabled or tool['name']!=CODEMODE_DRAWING)
                        and (automatic or tool['name']!=AUTO_SEQUENCE)]
            self.mode_instructions=CODEMODE_GUIDANCE if enabled else ''
            if enabled:
                execution=copy.deepcopy(next(tool for tool in self.base_tools if tool['name']=='tflex_run'))
                execution['name']=CODEMODE_EXECUTE
                execution['description']=CODEMODE_GUIDANCE
                schema=execution['inputSchema']
                schema['properties']['id']={'type':'string','pattern':r'^recipe:[a-z][a-z0-9_-]{0,63}$'}
                schema['properties']['operation_id'] = {
                    **schema['properties'].get('operation_id', {}),
                    'type':'string',
                    'pattern':r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$',
                }
                schema['required']=['id','args','operation_id','document_id','expected_revision']
                self.tools.append(execution)

    def create_task_document(self,operation_id,*,prototype=None):
        arguments={'prototype':prototype} if prototype is not None else {}
        args={'id':'create_document','args':arguments,'operation_id':operation_id}
        with self.lock:
            previous_id=(self.document or {}).get('document_id')
            try:
                result=self.call('tools/call',{'name':'tflex_run','arguments':args},new_task_document=True)
            except (Empty,TimeoutError,ConnectionResetError,BrokenPipeError):
                result={'isError':True,'structuredContent':{'status':'outcome_unknown','error':{
                    'code':'DOCUMENT_CREATE_TIMEOUT',
                    'message':'Ответ на создание детали не получен. Сверьте операцию '+operation_id+' в журнале.',
                }}}
            data=result.get('structuredContent') or {}
            if data.get('status') not in ('running','outcome_unknown','committed_unverified'):
                return result
            try:
                proof=payload(self.audit_transport('tflex_operation_reconcile',{'operation_id':operation_id}))
            except (RuntimeError,TimeoutError,Empty,ConnectionResetError,BrokenPipeError):
                return result
            if not isinstance(proof,dict):
                return result
            receipt=proof.get('operation')
            context=proof.get('context')
            if not isinstance(receipt,dict) or not isinstance(context,dict):
                return result
            after=receipt.get('document_after')
            document=context.get('document')
            if not isinstance(after,dict) or not isinstance(document,dict):
                return result
            document_id=document.get('document_id')
            if (proof.get('status')!='succeeded' or proof.get('mutation_unblocked') is False
                    or receipt.get('operation_id')!=operation_id or receipt.get('id')!='create_document'
                    or receipt.get('args')!={} or receipt.get('instance_id')!=self.application_id
                    or receipt.get('status') not in ('succeeded','committed_unverified')
                    or (data.get('request_hash') and data['request_hash']!=receipt.get('request_hash'))
                    or context.get('status')!='succeeded' or context.get('instance_id')!=self.application_id
                    or not document_id or document_id==previous_id or after.get('document_id')!=document_id
                    or type(document.get('revision')) is not int or document['revision']!=after.get('revision')
                    or document.get('path')!='' or after.get('path')!=''
                    or any(context.get(key)!=[] for key in ('operations','profiles','sketches','nodes','paths','lcss'))):
                return result
            # An untouched T-FLEX 3D prototype can expose its three native standard workplanes.
            planes=context.get('planes')
            if not isinstance(planes,list) or len(planes)>3 or any(
                    not isinstance(plane,dict) or plane.get('type')!='StandardWorkplane' for plane in planes):
                return result
            self.document=document
            confirmation={'status':'succeeded','document':document,'context':context,
                          'recovered_document_creation':True,'operation_id':operation_id,
                          'original_status':data['status']}
            return {'structuredContent':confirmation,'content':[{'type':'text','text':
                    json.dumps(confirmation,ensure_ascii=False)}]}

    def save_checked_grb(self,target,document,cancelled,*,journal=None,current=False,copy=False,operation_id=None):
        args={'expected_current_path':str(target)} if current else {'path':str(target)}
        if copy:args['copy_only']=True
        command={'id':'save_document','args':args,'document_id':document['document_id'],
                 'expected_revision':document['revision'],'operation_id':operation_id or str(uuid.uuid4())}
        if cancelled.is_set():
            raise RuntimeError('Сохранение остановлено до передачи команды в CAD.')
        try:
            result=self.call('tools/call',{'name':'tflex_run','arguments':command},journal=journal)
        except (Empty,TimeoutError,ConnectionResetError,BrokenPipeError):
            result={'structuredContent':{'status':'outcome_unknown'}}
        if payload(result).get('status') in ('running','outcome_unknown'):
            def reconcile(tool,arguments):
                return checked(self.call('tools/call',{'name':tool,'arguments':arguments},journal=journal))
            receipt=recover_native_write(reconcile,command,cancelled,match_request=True)
            if not receipt:
                raise RuntimeError('Исход сохранения не подтверждён. UUID '+command['operation_id']+'.')
            if journal:
                journal.record('model_save_recovered',operation_id=command['operation_id'],path=str(target))
        else:
            receipt=checked(result)
        if copy:
            evidence=receipt.get('saved_copy_evidence') or {}
            if not (evidence.get('verified') is True and evidence.get('working_file_unchanged') is True):
                raise RuntimeError('T-FLEX не подтвердил копию и состояние рабочего файла.')
        if not target.is_file() or target.stat().st_size==0:
            raise RuntimeError('Получена квитанция сохранения, но файл GRB недоступен.')

    def feature_report_problems(self,drawing_ids):
        document=self.document or {}
        problems=[]
        for drawing_id in drawing_ids:
            report=self.model_feature_reports.get(drawing_id) or {}
            expected=self.construction_passports.get(drawing_id)
            if (not document or report.get('document_id')!=document.get('document_id')
                    or report.get('revision')!=document.get('revision')
                    or (expected is not None and report.get('passport_revision')!=expected)):
                problems.append(drawing_id+': нет проверки для актуального документа и редакции паспорта')
                continue
            features=report.get('features') or []
            missing=[row['feature_id'] for row in features if row['status']!='checks_passed']
            if report.get('geometry_valid') is not True:
                missing.append('геометрия модели не прошла проверку')
            if not missing and (not features or report.get('all_checks_passed') is not True
                                or type(report.get('body_count')) is not int or report['body_count']<1):
                missing.append(drawing_id+': проверка признаков или числа тел не завершена')
            problems.extend(missing)
        return problems

    def passport_save_error(self,name,args):
        if (not self.construction_passports or name!='tflex_run'
                or args.get('id') not in ('save_document','save_test_document_copy')):
            return None
        document=self.document or {}
        if (self.construction_document_id!=document.get('document_id')
                or args.get('document_id')!=self.construction_document_id
                or args.get('expected_revision')!=document.get('revision')):
            return 'Перед сохранением перечитайте закреплённый документ и его ревизию.'
        problems=self.feature_report_problems(self.construction_passports)
        if problems:
            return 'Сохранение ждёт проверки паспорта. Вызовите tflex_verify_model_features. '+', '.join(problems)
        return None

    def check_current_passport_revisions(self,revisions, *, action='Сохранение остановлено'):
        for drawing_id,revision in revisions.items():
            response=self.audit_transport('tflex_get_drawing_passport',{'drawing_id':drawing_id})
            record=payload(response)
            actual=record.get('revision')
            if response.get('isError') or record.get('drawing_id')!=drawing_id or type(actual) is not int:
                raise RuntimeError(f'{action}. MCP не подтвердил текущую редакцию паспорта {drawing_id}.')
            if actual!=revision:
                raise PassportRevisionChanged(drawing_id,revision,actual,action)

    def phase_error(self,name,args):
        if getattr(self,'passport_first_look',False) and name in ('tflex_drawing_passport_fragments','tflex_drawing_fragment',
                'tflex_drawing_passport_overlay','tflex_read_drawing_region_ocr','tflex_analyze_drawing'):
            return ('Основные фрагменты уже приложены к этому ходу. Сохрани читаемую осевую часть '
                    'или закончи первый обзор. Дополнительные фрагменты доступны в следующем ходе.')
        locked=(getattr(self,'task_metrics',None) or {}).get('locked_construction_passports',{})
        if name in ('tflex_save_drawing_passport','tflex_ocr_commit') and args.get('drawing_id') in locked:
            return ('Паспорт закреплён для текущего построения. Используйте сохранённые значения. '
                    'Для изменения размеров завершите этот ход и откройте отдельную сверку паспорта.')
        save_error=self.passport_save_error(name,args)
        if save_error:return save_error
        if not (self.passport_only or self.save_only):return None
        tool=next((tool for tool in self.tools if tool['name']==name),{})
        if tool.get('annotations',{}).get('readOnlyHint',False):return None
        if self.passport_only and name in ('tflex_save_drawing_passport','tflex_ocr_commit'):return None
        if self.save_only and name=='tflex_run' and args.get('id')=='save_document':return None
        return 'Текущий этап разрешает только '+(
            'подготовку паспорта.' if self.passport_only else 'проверку и сохранение готовой модели.')

    def audit_transport(self, name, arguments, transport=None, **options):
        endpoint = transport or self.mcp
        return self.audit_call(name, arguments, lambda: endpoint.call(
            'tools/call', {'name': name, 'arguments': arguments}, **options))

    def audit_call(self, name, arguments, execute, journal=None):
        resolver = getattr(self, 'get_journal', None)
        journal = journal or (resolver() if resolver else None)
        if journal is None:
            return execute()
        call_id = uuid.uuid4().hex
        instance_id = getattr(self, 'application_id', None)
        previous = self.document
        started = time.monotonic()
        operation_id = arguments.get('operation_id')
        journal.record('mcp_request', instance_id=instance_id, documents=[previous] if previous else [],
                       call_id=call_id, operation_id=operation_id, tool=name, arguments=arguments)
        try:
            result = execute()
        except Exception as error:
            journal.record('mcp_response', instance_id=instance_id, call_id=call_id, tool=name,
                           operation_id=operation_id, status='exception', error=str(error),
                           duration_s=time.monotonic()-started)
            raise
        try:
            data = payload(result)
        except (RuntimeError, AttributeError, TypeError):
            data = {}
        if not isinstance(data, dict):
            data = {}
        context = data.get('context')
        after = data.get('document') or (context.get('document') if isinstance(context, dict) else None)
        documents = [doc for doc in (previous, after or self.document) if doc]
        is_error = isinstance(result, dict) and result.get('isError', False)
        journal.record('mcp_response', instance_id=data.get('instance_id') or instance_id,
                       documents=documents, call_id=call_id, tool=name, operation_id=operation_id,
                       status=data.get('status', 'failed' if is_error else 'ok'), is_error=is_error,
                       error=data.get('error'), duration_s=time.monotonic()-started,
                       result=journal.mcp_response(result))
        return result

    def read_model_passport(self, document, selection=None):
        identity=(document['document_id'],document['revision'])
        with self.lock:
            reply=checked(self.call('tools/call',{'name':'tflex_measure','arguments':{}}))
            context=reply.get('context') or {}
            recorded=context.get('document') or {}
            current=self.document or {}
            if any((value.get('document_id'),value.get('revision'))!=identity for value in (recorded,current)):
                raise ValueError('Модель изменилась во время чтения паспорта.')
            measured=reply.get('measurement') or {}
            if not measured.get('body_count'):
                return None
            operations=[{key:row[key] for key in ('name','type','ref','top_level') if key in row}
                        for row in context.get('operations',())]
            owner=(selection or {}).get('document') or {}
            selected=selection.get('items') if (owner.get('document_id'),owner.get('revision'))==identity else None
            return dict(document_id=identity[0],revision=identity[1],
                        title=recorded.get('title'),path=document_file(recorded),
                        body_count=measured['body_count'],measurement={
                            key:measured[key] for key in ('valid','size_mm','volume_mm3') if key in measured},
                        operations=operations,selection=selected or [])

    def call(self, method, params, *, new_task_document=False, journal=None):
        if method != 'tools/call':
            return self._call(method, params, new_task_document=new_task_document)
        with self.lock:
            name=params.get('name')
            args=params.get('arguments') or {}
            invoke=lambda:self.audit_call(name,args,
                lambda:self._call(method,params,new_task_document=new_task_document),journal=journal)
            if (getattr(self,'demode',False) and name in ('tflex_run', CODEMODE_EXECUTE)
                    and str(args.get('id','')).startswith('recipe:')):
                initial,later=demo_pauses()
                if not self.demo_pause(initial,'Перед построением'):
                    return {'structuredContent':{'status':'partial','mutation_started':False},'isError':True}
                if self.emit:
                    self.emit(dict(type='demode_progress',text='Demode · Выполняется сценарий в T-FLEX'))
                result=invoke()
                if payload(result).get('status')=='succeeded':
                    for index,seconds in enumerate(later,1):
                        if not self.demo_pause(seconds,f'Сценарий выполнен · {index}/{len(later)}'):
                            break
                return result
            return invoke()

    def _call(self,method,params,*,new_task_document=False):
        with self.lock:
            self.check_alive()
            stepwise=bool(self.task_metrics and self.task_metrics.get('codemode_fallback'))
            if method=='tools/list':
                return {'tools':[tool for tool in self.tools if tool['name'] not in CODEMODE_TOOLS]
                        if stepwise else self.tools}
            if method=='resources/list':return {'resources':[]}
            if method=='prompts/list':return {'prompts':[]}
            if method!='tools/call':raise ValueError('Неподдерживаемый метод '+method)
            name=params['name'];args=params.get('arguments',{})
            scope=getattr(self,'model_replay_scope',None)
            if scope is not None:
                try:
                    scope.check(name,args,self.document,new_task_document=new_task_document)
                except ModelReplayScopeError as error:
                    data={'status':'deferred','mutation_started':False,
                          'error':{'code':'REPLAY_SCOPE','message':str(error)}}
                    return {'isError':True,'structuredContent':data,
                            'content':[{'type':'text','text':json.dumps(data,ensure_ascii=False)}]}
            if stepwise and (name in (CODEMODE_EXECUTE,CODEMODE_DRAWING,AUTO_SEQUENCE)
                    or name=='tflex_run' and str(args.get('id','')).startswith('recipe:')):
                return {'isError':True,'content':[{'type':'text','text':MCP_FALLBACK_GUIDANCE}],
                        'structuredContent':{'status':'deferred','mutation_started':False,
                                             'next_action':MCP_FALLBACK_GUIDANCE}}
            if (stepwise and name=='tflex_find_operations' and str(args.get('group','')).strip().lower()=='recipe'):
                args={key:value for key,value in args.items() if key not in ('group','status')}
                params={**params,'arguments':args}
            if name==AUTO_SEQUENCE and (not self.automatic_cad or not self.document or
                    args.get('document_id')!=self.document['document_id'] or
                    type(args.get('expected_revision')) is not int or
                    args['expected_revision']!=self.document.get('revision')):
                raise ValueError('AUTO_SEQUENCE_REQUIRES_AUTO_MODE_AND_CURRENT_DOCUMENT_REVISION')
            if name==CODEMODE_DRAWING and (not self.mode_instructions or not self.document or
                args.get('document_id')!=self.document['document_id']):
                raise ValueError('Пакетное оформление требует Codemode и закреплённую исходную модель.')
            if name=='tflex_export_drawing_pdf' and self.pdf_output_requested is False:
                message='Для проверки листа используйте tflex_preview_drawing. Экспорт PDF выполняется по запросу пользователя.'
                return {'isError':True,'content':[{'type':'text','text':message}],
                        'structuredContent':{'status':'failed','error':{'code':'PDF_OUTPUT_NOT_REQUESTED','message':message}}}
            passport_plan=self.task_metrics.get('passport_stepwise_plan') if self.task_metrics else None
            message=passport_step_write_error(passport_plan,name,args) or self.phase_error(name,args)
            if message:
                return {'isError':True,'content':[{'type':'text','text':message}],
                        'structuredContent':{'status':'deferred','error':{'code':'TASK_PHASE','message':message}}}
            if (self.construction_passports and name=='tflex_run'
                    and args.get('id') in ('save_document','save_test_document_copy')):
                try:
                    self.check_current_passport_revisions(self.construction_passports)
                except RuntimeError as error:
                    message=str(error)
                    return {'isError':True,'content':[{'type':'text','text':message}],
                            'structuredContent':{'status':'failed','error':{
                                'code':'PASSPORT_REVISION_MISMATCH','message':message}}}
            if name==CODEMODE_EXECUTE:
                if not self.mode_instructions:
                    raise ValueError('CODEMODE_DISABLED: выберите Codemode в окне чата.')
                if not re.fullmatch(r'recipe:[a-z][a-z0-9_-]{0,63}',str(args.get('id',''))):
                    raise ValueError('Codemode принимает ID проверенного workflow в формате recipe:имя.')
                if not self.document or args.get('document_id')!=self.document['document_id']:
                    raise ValueError('Codemode требует закреплённый документ.')
                if type(args.get('expected_revision')) is not int:
                    raise ValueError('Codemode требует ожидаемую ревизию документа.')
                name='tflex_run'
                params={**params,'name':name}
            if name in ('tflex_save_drawing_passport','tflex_check_drawing_passport_update'):
                args={**args,'allow_assumptions':self.drawing_assumptions_allowed}
                params={**params,'arguments':args}
            cache_key=args.get('id') if name=='tflex_describe_operation' else None
            if isinstance(cache_key,str) and cache_key in self.schema_cache:
                return copy.deepcopy(self.schema_cache[cache_key])
            if name in ('tflex_connect','tflex_disconnect','tflex_bind_document'):
                raise ValueError('Подключением и выбором документа управляет окно чата.')
            if name=='tflex_run' and args.get('id') in ('connect','disconnect','bind_document'):
                raise ValueError('Переключение сеанса через каталог запрещено.')
            if name=='tflex_run' and args.get('id') in ('create_document','open_document'):
                question=('Создать новую деталь и переключить закрепление?' if args['id']=='create_document' else
                    'Открыть другую деталь и переключить закрепление?')
                if not (new_task_document and args['id']=='create_document') and (
                        self.confirm_document is None or not self.confirm_document(question,args)):
                    raise ValueError('Смена документа не подтверждена. Продолжайте работу в закреплённой модели.')
            if name in ('tflex_run',CODEMODE_DRAWING,AUTO_SEQUENCE):
                if name=='tflex_run' and passport_plan and passport_plan.get('current') and args.get('operation_id'):
                    passport_plan['attempted']=dict(args)
                with self.operation_guard:self.active_operation_id=args.get('operation_id')
                if self.task_metrics is not None and args.get('id') not in (
                        'create_document','open_document','save_document','close_test_document','close_step_analysis','activate_test_document'):
                    self.task_metrics['cad_mutation_attempted']=True
            track=(self.task_metrics is not None and name in (
                'tflex_run',CODEMODE_DRAWING,AUTO_SEQUENCE,'tflex_measure','tflex_list_faces','tflex_list_edges',
                'tflex_verify_model_features','tflex_get_context','tflex_inspect_flange_dimension_layout'))
            started=time.monotonic() if track else None
            try:result=self.mcp.call(method,params)
            finally:
                if track:
                    metrics=self.task_metrics
                    metrics['cad_tool_calls']=metrics.get('cad_tool_calls',0)+1
                    metrics['cad_tool_wall_s']=metrics.get('cad_tool_wall_s',0)+time.monotonic()-started
                if name in ('tflex_run',CODEMODE_DRAWING,AUTO_SEQUENCE):
                    with self.operation_guard:self.active_operation_id=None
            try:
                data=payload(result)
                if (passport_plan and name=='tflex_next_build_step' and args.get('plan_id')==passport_plan['plan_id']
                        and args.get('operation_id')==(passport_plan.get('attempted') or {}).get('operation_id')
                        and not result.get('isError') and data.get('status')=='succeeded' and data.get('passport_plan') is True):
                    passport_plan['current']=data.get('next_call')
                    passport_plan['completed_operations']=[step['operation_id'] for step in data.get('completed',[])]
                if scope is not None and name=='tflex_list_documents' and data.get('status')=='succeeded':
                    data={'status':'succeeded','documents':scope.visible_documents(data.get('documents',[]))}
                    result={'structuredContent':data,
                            'content':[{'type':'text','text':json.dumps(data,ensure_ascii=False)}]}
                if (scope is not None and name in ('tflex_prepare_drawing_passport','tflex_save_drawing_passport')
                        and data.get('status')=='succeeded' and data.get('drawing_id')):
                    scope.passports.add(data['drawing_id'])
                fallback=codemode_fallback_reason(name,args,data) if self.mode_instructions else None
                if fallback:
                    if self.task_metrics is not None:
                        self.task_metrics['codemode_fallback']=fallback
                    data={**data,'next_action':MCP_FALLBACK_GUIDANCE}
                    result={**result,'structuredContent':data,
                            'content':[{'type':'text','text':json.dumps(data,ensure_ascii=False)}]}
                if (stepwise and getattr(self,'automatic_cad',False) and not passport_plan
                        and not result.get('isError') and confirmed_mcp_fallback_step(name,args,self.document,data)):
                    reason=self.task_metrics.pop('codemode_fallback')
                    route={'reason':reason,'operation_id':args['operation_id'],'operation':args['id'],
                           'revision':data['context']['document']['revision']}
                    self.task_metrics.setdefault('codemode_resumptions',[]).append(route)
                    data={**data,'codemode_restored':route,'next_action':
                          'Шаг MCP подтверждён. Для следующего шага снова доступны проверенные рецепты Codemode.'}
                    result={**result,'structuredContent':data,
                            'content':[{'type':'text','text':json.dumps(data,ensure_ascii=False)}]}
                if name=='tflex_describe_operation':
                    item=data.get('operation',data.get('result',data))
                    if item.get('id') and item.get('title'):self.operation_titles[item['id']]=item['title'][:100]
                    if isinstance(cache_key,str) and not cache_key.startswith('recipe:') and not result.get('isError') and data.get('status')=='succeeded':
                        self.schema_cache[cache_key]=copy.deepcopy(result)
                if name=='tflex_describe_operations' and not result.get('isError') and data.get('status')=='succeeded':
                    for item in data.get('operations',[]):
                        operation_id=item.get('id')
                        if not isinstance(operation_id,str) or operation_id.startswith('recipe:'):continue
                        if item.get('title'):self.operation_titles[operation_id]=item['title'][:100]
                        entry={'status':'succeeded','result':copy.deepcopy(item)}
                        self.schema_cache[operation_id]={'structuredContent':entry,'isError':False,
                            'content':[{'type':'text','text':json.dumps(entry,ensure_ascii=False)}]}
                if (name=='tflex_verify_model_features' and data.get('status')=='succeeded'
                        and not result.get('isError') and data.get('drawing_id')):
                    self.model_feature_reports[data['drawing_id']]=data
                if name in ('tflex_save_drawing_passport','tflex_ocr_commit') and data.get('drawing_id'):
                    self.model_feature_reports.pop(data['drawing_id'],None)
                document=data.get('document') or (data.get('context') or {}).get('document')
                if (name=='tflex_run' and args.get('id')=='close_step_analysis' and self.document
                        and not result.get('isError') and data.get('status')=='succeeded'
                        and (data.get('closed_document') or {}).get('document_id')==self.document.get('document_id')
                        and (data.get('context') or {}).get('document') is None):
                    self.document=None
                if document and name!='tflex_operation_status':
                    current=self.document or {}
                    switch=(name=='tflex_run' and args.get('id') in ('create_document','open_document')
                            and not result.get('isError') and data.get('status')=='succeeded')
                    known_revision=current.get('revision')
                    revision=document.get('revision')
                    same_document=(document.get('document_id')==current.get('document_id')
                                   and type(revision) is int
                                   and (type(known_revision) is not int or revision>=known_revision))
                    if switch or same_document or (not current and name=='tflex_get_context'):
                        self.document=document
                        if (same_document and type(known_revision) is int and revision>known_revision
                                and self.task_metrics is not None and getattr(self,'emit',None)):
                            self.emit(dict(type='native_document_revision',document_id=document['document_id'],
                                           revision=revision))
                if name=='tflex_run' and self.task_metrics is not None and getattr(self,'emit',None):
                    outcome=native_geometry_outcome(data)
                    if outcome:
                        if outcome['verified'] and outcome['geometry_changed'] and not result.get('isError'):
                            self.task_metrics['last_measured_model_change']=dict(
                                document_id=outcome['document_id'],revision=outcome['revision'])
                        self.emit(outcome)
            except (RuntimeError,ValueError,AttributeError):pass
            return result
    def cancel_current(self):
        # Cancellation must not wait behind the synchronous run/operation lock.
        with self.operation_guard:operation_id=self.active_operation_id
        transport=self.mcp
        if not operation_id or transport is None:return None
        self.check_alive()
        return self.audit_transport('tflex_operation_cancel',{'operation_id':operation_id},transport)
    def start_bridge(self):
        if self.server:return self.server.server_port
        owner=self
        class Handler(BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_POST(self):
                if self.path!='/rpc' or not secrets.compare_digest(self.headers.get('Authorization',''),'Bearer '+owner.token):
                    self.send_error(403);return
                try:
                    size=int(self.headers.get('Content-Length','0'))
                    if not 0<size<=16*1024*1024:raise ValueError('Размер запроса')
                    message=json.loads(self.rfile.read(size))
                    result=owner.call(message['method'],message.get('params',{}))
                    if owner.drawing_text_only and message['method']=='tools/call':
                        result=dict(result,content=[block for block in result.get('content',[]) if block.get('type')!='image'])
                    answer={'result':result}
                except Exception as e:answer={'error':str(e)}
                raw=json.dumps(answer,ensure_ascii=False).encode('utf-8')
                self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
        self.server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
        threading.Thread(target=self.server.serve_forever,daemon=True).start();return self.server.server_port
    def close(self):
        if self.server:self.server.shutdown();self.server.server_close();self.server=None
        try:
            if self.mcp:
                transport=self.mcp
                try:
                    if self.connected and self.target.alive() and getattr(transport,'dead',False) is not True:
                        reply=self.audit_transport('tflex_disconnect',{})
                        if reply.get('isError') and (payload(reply).get('error') or {}).get('message')=='NATIVE_TRANSACTION_REENTRANT_CALL':
                            self.log('MCP','Локальное подключение закрыто. T-FLEX ещё выполняет операцию. '
                                     'Перед повтором проверьте её исход по журналу.')
                        else:
                            checked(reply)
                except (Empty, RuntimeError, OSError):
                    if getattr(transport,'dead',False) is not True:
                        raise
                finally:
                    self.mcp=None
                    self.connected=False
                    transport.close()
        finally:
            if self.owns_target:self.target.close()
