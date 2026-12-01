import base64
import ctypes
import json
import os
import queue
import subprocess
import threading
import time
import urllib.request
import urllib.error
import winreg
from pathlib import Path

from uuid import uuid4

from api_tool_profiles import (COMPACT_SYSTEM, PLATE_BUILD, PLATE_DEFERRED_TOOLS, PLATE_OPERATIONS,
                               completion_tools, use_compact_api_profile)

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get('LOCALAPPDATA', str(ROOT))) / 'TflexAssistant'
DATA.mkdir(parents=True, exist_ok=True)


def installed_node():
    # The CAD process may have inherited PATH before Node.js was installed.
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r'SOFTWARE\Node.js', 0,
                            winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as key:
            directory, _ = winreg.QueryValueEx(key, 'InstallPath')
            candidate = Path(os.path.expandvars(directory)) / 'node.exe'
            if candidate.is_file():
                return str(candidate)
    except OSError:
        pass
    for name in ('ProgramW6432', 'ProgramFiles'):
        if os.environ.get(name):
            candidate = Path(os.environ[name]) / 'nodejs' / 'node.exe'
            if candidate.is_file():
                return str(candidate)
    from shutil import which
    return which('node.exe') or 'node'


def completion_endpoint(settings):
    endpoint = settings['url'].rstrip('/') + '/chat/completions'
    if not endpoint.startswith(('https://', 'http://localhost:', 'http://127.0.0.1:')):
        raise ValueError('Используйте HTTPS либо локальный адрес')
    return endpoint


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
    request = urllib.request.Request(endpoint, json.dumps(body).encode('utf-8'), headers)
    try:
        with urllib.request.build_opener(NoProbeRedirect()).open(request, timeout=20) as response:
            data = json.loads(response.read(1024 * 1024))
        message = data['choices'][0]['message']
        if not isinstance(message, dict) or not message.get('content'):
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
        self.proc=subprocess.Popen([settings.get('node') or settings.get('host') or 'node',str(ROOT/'mcp'/'engineer-server.mjs')],
            stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
            encoding='utf-8',env=env,creationflags=subprocess.CREATE_NO_WINDOW)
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
    def call(self,method,params):
        with self.guard:
            self.counter+=1;key=self.counter;waiting=queue.Queue();self.pending[key]=waiting
        try:
            self.write({'jsonrpc':'2.0','id':key,'method':method,'params':params})
            reply=waiting.get(timeout=150)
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

def tool_payload(result):
    if 'structuredContent' in result:
        return json.dumps(result['structuredContent'], ensure_ascii=False)
    blocks = [b.get('text','') for b in result.get('content',[]) if b.get('type') == 'text']
    return '\n'.join(blocks)

class ApiAgent:
    def __init__(self, settings, approve, log, mcp=None, emit=None):
        self.settings, self.approve, self.log = settings, approve, log
        self.emit = emit or (lambda e: None)
        self.message_index = 0
        self.mcp = mcp
        self.owns_mcp = mcp is None
        target=('\nЦелевой T-FLEX process_id='+settings['tflex_pid']+
            '. Этот экземпляр закреплён программой.') if settings.get('tflex_pid') else ''
        self.compact_tools = use_compact_api_profile(settings)
        self.plate_tool_definitions = None
        guidance=getattr(mcp,'mode_instructions','')
        system = COMPACT_SYSTEM if self.compact_tools else SYSTEM
        self.messages = [{'role':'system','content':system+target+('\n'+guidance if guidance else '')}]
        if mcp and hasattr(mcp,'application_id'):
            self.messages[0]['content']+='\nПодключение уже выполнено. instance_id='+mcp.application_id

    def close(self):
        if self.mcp and self.owns_mcp: self.mcp.close()
        self.mcp = None

    def plate_tools(self):
        if self.plate_tool_definitions is not None:
            return self.plate_tool_definitions
        result=self.mcp.call('tools/call',{'name':'tflex_describe_operations',
            'arguments':{'ids':list(PLATE_OPERATIONS)}})
        descriptions=(result.get('structuredContent') or {}).get('operations',[])
        definitions={}
        for item in descriptions:
            operation=item.get('id')
            if operation in PLATE_OPERATIONS:
                definitions['tflex_'+operation]={
                    'name':'tflex_'+operation,
                    'description':item['purpose'],
                    'inputSchema':item['inputSchema'],
                }
        self.plate_tool_definitions=definitions
        return definitions

    def run(self, prompt, images, cancelled, *, source_images=None):
        from progress import PASSPORT_SAVE, event, stage_label, safe, tool_failure
        if not self.mcp:
            if not self.owns_mcp:raise RuntimeError('Связь с закреплённым MCP потеряна. Освободите MCP и подключитесь заново; исход операции нужно проверить.')
            self.mcp = Mcp(self.settings)
        attachments = {f'attachment:{i}': path.resolve()
                       for i, path in enumerate(images if source_images is None else source_images, 1)}
        if images:
            prompt += '\nЛокальные идентификаторы вложений по порядку: ' + ', '.join(attachments)
        parts = [{'type':'text','text':prompt}]
        for path in images:
            mime = 'image/jpeg' if path.suffix.lower() in ('.jpg','.jpeg') else 'image/png'
            parts.append({'type':'image_url','image_url':{'url':'data:'+mime+';base64,'+
                base64.b64encode(path.read_bytes()).decode()}})
        document=getattr(self.mcp,'document',None)
        plate_build=(self.compact_tools and not attachments and isinstance(document,dict)
                     and getattr(self.mcp,'passport_only',False) is not True and bool(PLATE_BUILD.search(prompt)))
        direct=self.plate_tools() if plate_build else {}
        if direct:
            parts[0]['text']+=('\nДля этой плиты начни с tflex_create_block. Используй tflex_create_cylinder '
                              'и tflex_boolean с type=Subtract для смещённых отверстий. Для кармана вычти '
                              'прямоугольный резец, нижняя грань которого на отметке дна. '
                              'Документ, ревизию и UUID для этих трёх вызовов подставляет чат. '
                              'Ссылки на тела возьми из created_ref и актуального контекста. '
                              'Проверь геометрию после построения.')
        self.messages.append({'role':'user','content':parts})
        selected_tools = completion_tools(self.mcp.tools, self.compact_tools, prompt=prompt,
            has_attachments=bool(attachments), passport_only=getattr(self.mcp, 'passport_only', False) is True)
        plate_mutated=False
        for _ in range(80):
            offered=selected_tools
            if direct and not plate_mutated:
                offered=[entry for entry in offered if entry['name'] not in PLATE_DEFERRED_TOOLS]
            tools=[{'type':'function','function':{'name':t['name'],
                'description':t.get('description',''),'parameters':t['inputSchema']}}
                for t in [*direct.values(),*offered]]
            if cancelled.is_set(): raise RuntimeError('Остановлено перед следующим вызовом')
            body = {'model':self.settings['model'],'messages':self.messages,'tools':tools,'stream':True}
            if self.settings.get('include_stream_usage') is True:
                body['stream_options']={'include_usage':True}
            endpoint = completion_endpoint(self.settings)
            headers = {'Content-Type':'application/json'}
            key = self.settings.get('api_key','')
            if key: headers['Authorization'] = 'Bearer '+key
            req = urllib.request.Request(endpoint,json.dumps(body).encode(),headers)
            self.message_index += 1
            item_id='api-'+str(self.message_index)
            self.emit(event('provider_request'))
            started = time.perf_counter()
            try:
                with urllib.request.urlopen(req, timeout=180) as res:
                    message,usage = api_response(res,self.emit,item_id)
            finally:
                self.emit(event('provider_response', duration_s=time.perf_counter() - started))
            if usage is not None:self.emit(event('usage',usage=usage,provider='API'))
            self.messages.append(message)
            if message.get('content'):
                self.log('Модель',message['content'])
                self.emit(event('message_completed',item_id=item_id,text=message['content']))
            calls = message.get('tool_calls',[])
            if not calls:return item_id,message.get('content') or ''
            for call in calls:
                name = call['function']['name']
                args = json.loads(call['function']['arguments'])
                if direct and not plate_mutated and name in PLATE_DEFERRED_TOOLS:
                    self.messages.append({'role':'tool','tool_call_id':call['id'],
                                          'content':'Сначала создай или измени геометрию плиты.'})
                    continue
                alias=name in direct
                if alias:
                    document=self.mcp.document
                    if not document or type(document.get('revision')) is not int:
                        raise RuntimeError('Перед построением выберите целевой документ.')
                    args={'id':name.removeprefix('tflex_'),'args':args,'operation_id':str(uuid4()),
                          'document_id':document['document_id'],'expected_revision':document['revision']}
                    name='tflex_run'
                tool = next((t for t in self.mcp.tools if t['name']==name),None)
                if not tool: raise ValueError('Неизвестный инструмент '+name)
                readonly = tool.get('annotations',{}).get('readOnlyHint',False)
                allowed = not cancelled.is_set() and (readonly or name==PASSPORT_SAVE or
                    not self.settings.get('confirm_mutations',False) or self.approve(name,args))
                if allowed:
                    self.log('Инструмент',name)
                    label=self.mcp.stage_label(name,args) if hasattr(self.mcp,'stage_label') else stage_label(name,args)
                    deferred=hasattr(self.mcp,'phase_error') and isinstance(self.mcp.phase_error(name,args),str)
                    self.emit(event('stage_started',operation_id=call['id'],text=label,
                                    technical={'tool':name,'arguments':safe(args),'deferred':deferred}))
                    drawing_tool = name in ('tflex_analyze_drawing', 'tflex_drawing_fragment', 'tflex_prepare_drawing_passport') or (
                        name == 'tflex_save_drawing_passport' and 'image_path' in args)
                    image = attachments.get(args.get('image_path')) if drawing_tool else None
                    if drawing_tool and image is None:
                        result = {'isError':True,'content':[{'type':'text','text':
                            'Укажите идентификатор изображения из текущего сообщения.'}]}
                    else:
                        if image is not None:
                            args = dict(args, image_path=str(image))
                        try: result = self.mcp.call('tools/call',{'name':name,'arguments':args})
                        except Exception:
                            self.close()
                            raise RuntimeError('Связь с MCP потеряна. Исход последнего вызова неизвестен; автоматического повтора нет.')
                    # INVARIANT: return model screenshots as visual content, not giant base64 text.
                    text = tool_payload(result)
                    structured=result.get('structuredContent') or {}
                    ok=not result.get('isError') and structured.get('status','succeeded')=='succeeded'
                    if direct and name in ('tflex_run','tflex_codemode_execute'):
                        plate_mutated=True
                    if alias and ok:
                        context=structured.get('context') or {}
                        text=json.dumps({'status':'succeeded','created_ref':structured.get('created_ref'),
                                         'document':context.get('document')},ensure_ascii=False)
                    self.emit(event('stage_completed',operation_id=call['id'],text=label,success=ok,
                        technical={'tool':name,'status':structured.get('status'),'error':safe(tool_failure(result)) if not ok else None}))
                    pictures = [] if self.settings.get('drawing_text_only') else [
                        b for b in result.get('content',[]) if b.get('type')=='image']
                else: text, pictures = 'Пользователь отменил вызов. Не повторять.', []
                self.messages.append({'role':'tool','tool_call_id':call['id'],'content':text})
                if pictures:
                    content = [{'type':'text','text':'Снимок, возвращённый инструментом '+name}]
                    for b in pictures:
                        content.append({'type':'image_url','image_url':{'url':
                            'data:'+b['mimeType']+';base64,'+b['data']}})
                    self.messages.append({'role':'user','content':content})
        raise RuntimeError('Достигнут предел 80 циклов. Продолжите новым сообщением.')


def api_response(response, emit, item_id):
    from progress import event
    if 'text/event-stream' not in response.headers.get('Content-Type',''):
        data=json.load(response)
        return data['choices'][0]['message'],data.get('usage')
    content=[];calls={};usage=None
    for line in response:
        line=line.decode('utf-8').strip()
        if not line.startswith('data:'):continue
        raw=line[5:].strip()
        if raw=='[DONE]':break
        data=json.loads(raw)
        if data.get('usage'):usage=data['usage']
        for choice in data.get('choices',[]):
            delta=choice.get('delta',{})
            if delta.get('content'):
                content.append(delta['content']);emit(event('message_delta',item_id=item_id,text=delta['content']))
            for tool in delta.get('tool_calls',[]):
                entry=calls.setdefault(tool['index'],{'id':'','type':'function','function':{'name':'','arguments':''}})
                if tool.get('id'):entry['id']+=tool['id']
                fn=tool.get('function',{})
                entry['function']['name']+=fn.get('name','')
                entry['function']['arguments']+=fn.get('arguments','')
    message={'role':'assistant','content':''.join(content) or None}
    if calls:message['tool_calls']=[calls[k] for k in sorted(calls)]
    return message,usage

