"""One pinned MCP transport, shared by API and Codex turns. No lock-file bypass."""
import copy
import ctypes
import json
import os
import secrets
import threading
import tomllib
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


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


class BoundMcp:
    """One owned Node MCP process, shared by API and Codex with a guarded proxy."""
    def __init__(self,settings,log,target=None,factory=None,confirm_document=None):
        from backend import Mcp
        self.pid=int(settings.get('tflex_pid') or 0)
        if not self.pid:raise RuntimeError('Запустите чат из нужного окна T-FLEX: PID не задан.')
        self.target=target or TargetProcess(self.pid);self.owns_target=target is None
        self.lock=threading.RLock();self.mcp=None;self.connected=False;self.log=log
        self.drawing_text_only=bool(settings.get('drawing_text_only'))
        self.schema_cache={};self.operation_titles={};self.token=secrets.token_urlsafe(32);self.server=None;self.document=None
        self.operation_guard=threading.Lock();self.active_operation_id=None
        self.confirm_document=confirm_document
        try:
            self.mcp=(factory or Mcp)(dict(settings));self.check_alive()
            self.connection=self.mcp.call('tools/call',{'name':'tflex_connect','arguments':{'process_id':self.pid}})
            data=checked(self.connection)
            if int(data.get('pid',0))!=self.pid:raise RuntimeError('MCP не подтвердил целевой PID T-FLEX.')
            self.application_id=data['instance_id'];self.connected=True
            self.documents=data.get('documents',[])
            self.tools=[t for t in self.mcp.tools if t['name'] not in ('tflex_connect','tflex_disconnect','tflex_bind_document')]
            active=[d for d in self.documents if d.get('active')]
            if len(active)==1:self.bind_document(active[0]['document_id'])
            log('Подключение','T-FLEX PID '+str(self.pid))
        except Exception:
            self.close();raise
    def check_alive(self):
        if not self.target.alive():raise RuntimeError('Целевой T-FLEX завершён. Подключение к другому PID запрещено.')
    def wait_idle(self):
        with self.lock:pass
    def list_documents(self):
        with self.lock:
            data=checked(self.mcp.call('tools/call',{'name':'tflex_list_documents','arguments':{}}))
            self.documents=data.get('documents',[]);return self.documents
    def bind_document(self,document_id):
        with self.lock:
            data=checked(self.mcp.call('tools/call',{'name':'tflex_bind_document','arguments':{'document_id':document_id}}))
            self.document=data.get('document') or data.get('context',{}).get('document')
            if not self.document:raise RuntimeError('MCP не подтвердил закрепление документа.')
            return self.document
    def stage_label(self,name,args):
        from progress import stage_label
        op=args.get('id',name) if name=='tflex_run' else name
        return self.operation_titles.get(op) or stage_label(name,args)
    def call(self,method,params):
        with self.lock:
            self.check_alive()
            if method=='tools/list':return {'tools':self.tools}
            if method=='resources/list':return {'resources':[]}
            if method=='prompts/list':return {'prompts':[]}
            if method!='tools/call':raise ValueError('Неподдерживаемый метод '+method)
            name=params['name'];args=params.get('arguments',{})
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
                if self.confirm_document is None or not self.confirm_document(question,args):
                    raise ValueError('Смена документа не подтверждена. Продолжайте работу в закреплённой модели.')
            if name=='tflex_run':
                with self.operation_guard:self.active_operation_id=args.get('operation_id')
            try:result=self.mcp.call(method,params)
            finally:
                if name=='tflex_run':
                    with self.operation_guard:self.active_operation_id=None
            try:
                data=payload(result)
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
                document=data.get('document') or data.get('context',{}).get('document')
                if document:self.document=document
            except (RuntimeError,ValueError,AttributeError):pass
            return result
    def cancel_current(self):
        # Cancellation must not wait behind the synchronous run/operation lock.
        with self.operation_guard:operation_id=self.active_operation_id
        transport=self.mcp
        if not operation_id or transport is None:return None
        self.check_alive()
        return transport.call('tools/call',{'name':'tflex_operation_cancel','arguments':{'operation_id':operation_id}})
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
        if self.mcp:
            if self.connected and self.target.alive():
                checked(self.mcp.call('tools/call',{'name':'tflex_disconnect','arguments':{}}))
            self.mcp.close();self.mcp=None;self.connected=False
        if self.owns_target:self.target.close()
