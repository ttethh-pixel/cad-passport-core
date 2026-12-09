"""Persistent Codex JSON-RPC transport. One reader; replies never eat events."""
import json
import os
import queue
import subprocess
import threading
import time
import tomllib
import re
from pathlib import Path
from bound_mcp import AUTO_SEQUENCE, CODEMODE_DRAWING
from runtime_executables import resolve_codex_executable
from chat_system_rules import with_chat_system_rules
from progress import PASSPORT_SAVE, event, stage_label, safe, tool_failure


def inherited_mcp_overrides(config_home):
    """Keep the bound T-FLEX proxy as the only inherited configured MCP server."""
    path=Path(config_home)/'config.toml'
    if not path.is_file():return {}
    try:
        names=tomllib.loads(path.read_text('utf-8')).get('mcp_servers',{})
        if not isinstance(names,dict):raise ValueError('mcp_servers must be a table')
    except (OSError,ValueError):
        raise RuntimeError('Не удалось прочитать список MCP из конфигурации Codex; запуск чата остановлен.') from None
    # CLI -c splits dotted keys literally; quoted segments become part of the name.
    if any(not re.fullmatch(r'[A-Za-z0-9_-]+',name) for name in names):
        raise RuntimeError('Имя MCP содержит неподдерживаемые символы; безопасная изоляция Codex невозможна.')
    return {'mcp_servers.'+name+'.enabled':False for name in names if name!='tflex'}


class CodexSession:
    def __init__(self, settings, mcp, approve, emit, factory=None):
        self.settings=dict(settings); self.mcp=mcp;self.approve=approve;self.emit=emit
        self.factory=factory or subprocess.Popen
        self.proc=None;self.thread_id=None;self.turn_id=None;self.model=None
        self.pending={};self.guard=threading.RLock();self.writer=threading.Lock()
        self.events=queue.Queue();self.counter=0;self.active=False;self.dead=False
        self.stop_requested=threading.Event();self.stop_sent=False;self.turn_starting=False
        self.models=None;self.preparation_s=None
        self.closed=threading.Event()
        self.task_ids={};self.current_task_id=None

    def _write(self,message):
        with self.writer:
            if not self.proc or self.dead:raise RuntimeError('Связь с Codex потеряна. Задание автоматически не повторяется.')
            self.proc.stdin.write(json.dumps(message,ensure_ascii=False)+'\n');self.proc.stdin.flush()

    def _reader(self):
        failure=RuntimeError('Codex завершился. Сеанс потерян; исход текущей CAD-операции нужно проверить.')
        try:
            for line in self.proc.stdout:
                message=json.loads(line)
                if 'id' in message and 'method' not in message:
                    with self.guard:waiting=self.pending.get(message['id'])
                    if waiting:waiting.put(message)
                elif 'id' in message:
                    threading.Thread(target=self._approval,args=(message,),daemon=True).start()
                else:
                    if message.get('method')=='thread/tokenUsage/updated':
                        p=message.get('params',{})
                        if p.get('threadId')==self.thread_id:
                            self.emit(event('usage',usage=p.get('tokenUsage'),
                                task_id=self.task_ids.get(p.get('turnId'),self.current_task_id)))
                    else:self.events.put(message)
        except Exception as e:failure=RuntimeError('Ошибка транспорта Codex: '+str(e))
        finally:
            self.dead=True
            with self.guard:
                for waiting in self.pending.values():waiting.put(failure)
            self.events.put({'fatal':str(failure)})

    def _approval(self,message):
        method=message['method'];params=message.get('params',{})
        try:
            self.emit(event('approval_required',text='Ожидаю подтверждения',technical={'method':method}))
            if method in ('item/commandExecution/requestApproval','item/fileChange/requestApproval'):
                ok=not self.stop_requested.is_set() and self.approve('Действие Codex',safe(params))
                answer={'decision':'accept' if ok else 'decline'}
            elif method=='item/permissions/requestApproval':
                ok=not self.stop_requested.is_set() and self.approve('Разрешения Codex',safe(params))
                answer={'permissions':params.get('permissions',{}) if ok else {},'scope':'turn'}
            elif method=='mcpServer/elicitation/request':
                answer={'action':'decline'}
                meta=params.get('_meta')
                if not isinstance(meta,dict):meta={}
                args=meta.get('tool_params')
                if (self.mcp and self.active and not self.stop_requested.is_set()
                    and params.get('threadId')==self.thread_id
                    and (not self.turn_id or params.get('turnId') in (None,self.turn_id))
                    and params.get('serverName')=='tflex' and params.get('mode')=='form'
                    and params.get('requestedSchema')=={'type':'object','properties':{}}
                    and meta.get('codex_approval_kind')=='mcp_tool_call'
                    and meta.get('tool_name') in ('tflex_run','tflex_codemode_execute',CODEMODE_DRAWING,AUTO_SEQUENCE,'tflex_export_drawing_pdf',PASSPORT_SAVE) and isinstance(args,dict)):
                    ok=meta['tool_name']==PASSPORT_SAVE or self.approve(meta['tool_name'],safe(args))
                    if ok and not self.stop_requested.is_set():
                        answer={'action':'accept','content':{}}
            else:
                self._write({'id':message['id'],'error':{'code':-32601,'message':'Unsupported interactive request'}});return
            self._write({'id':message['id'],'result':answer})
        except Exception:
            if not self.dead:
                self._write({'id':message['id'],'error':{'code':-32603,'message':'Approval unavailable'}})

    def request(self,method,params,timeout=45):
        with self.guard:
            self.counter+=1;key=self.counter;waiting=queue.Queue();self.pending[key]=waiting
        try:
            self._write({'id':key,'method':method,'params':params})
            try:reply=waiting.get(timeout=timeout)
            except queue.Empty:raise TimeoutError('Codex не ответил на '+method)
            if isinstance(reply,Exception):raise reply
            if 'error' in reply:raise RuntimeError(str(reply['error']))
            return reply.get('result',{})
        finally:
            with self.guard:self.pending.pop(key,None)

    def _launch(self):
        from backend import ROOT,DATA,drain
        env=dict(os.environ)
        env.setdefault('CODEX_HOME',str(Path.home()/'.codex'))
        command=[resolve_codex_executable(self.settings.get('codex')),'app-server','--listen','stdio://']
        overrides={'model_reasoning_effort':'medium',**inherited_mcp_overrides(env['CODEX_HOME'])}
        if self.mcp:
            port=str(self.mcp.start_bridge())
            overrides.update({'mcp_servers.tflex.command':str(Path(__import__('sys').executable).with_name('python.exe')),
                'mcp_servers.tflex.args':[str(ROOT/'src'/'mcp_bridge.py')],
                'mcp_servers.tflex.enabled':True,
                'mcp_servers.tflex.env.PYTHONIOENCODING':'utf-8',
                'mcp_servers.tflex.env.PYTHONUTF8':'1',
                'mcp_servers.tflex.env.TFLEX_CHAT_BRIDGE_PORT':port,
                'mcp_servers.tflex.env.TFLEX_CHAT_BRIDGE_TOKEN':self.mcp.token})
        for key,value in overrides.items():command+=['-c',key+'='+json.dumps(value)]
        self.dead=False
        self.proc=self.factory(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
            text=True,encoding='utf-8',env=env,shell=False,creationflags=subprocess.CREATE_NO_WINDOW)
        threading.Thread(target=self._reader,daemon=True).start()
        # Do not persist raw stderr: it may contain provider URLs, keys or payloads.
        threading.Thread(target=drain,args=(self.proc.stderr,),daemon=True).start()
        self.request('initialize',{'clientInfo':{'name':'tflex_chat','version':'0.3.0'},
            'capabilities':{'experimentalApi':True}})
        self._write({'method':'initialized','params':{}})

    def list_models(self):
        if not self.proc:self._launch()
        if self.models is None:
            models=[];cursor=None
            while True:
                response=self.request('model/list',{'cursor':cursor,'limit':100})
                models.extend(response.get('data',[]));cursor=response.get('nextCursor')
                if not cursor:break
            self.models=models
        return self.models

    def check_account(self):
        if not self.proc:self._launch()
        response=self.request('account/read',{'refreshToken':False},timeout=15)
        if response.get('requiresOpenaiAuth') and not response.get('account'):
            raise RuntimeError('Войдите в Codex, затем нажмите «Сохранить и проверить» или выберите API.')

    def start(self):
        if self.thread_id and not self.dead:return
        if self.dead:raise RuntimeError('Сеанс Codex потерян. Создайте новый сеанс следующим сообщением.')
        begun=time.monotonic()
        try:
            models=self.list_models()
            selected=self.settings.get('codex_model')
            chosen=next((m for m in models if selected in (m.get('model'),m.get('id'))),None) if selected else None
            if selected and not chosen:raise RuntimeError('Выбранная модель не найдена в каталоге Codex. Выберите модель в настройках.')
            self.model=(chosen.get('model') or chosen['id']) if chosen else None
            if not self.mcp:raise RuntimeError('Не подключён MCP T-FLEX')
            from backend import DATA,SYSTEM
            params={'cwd':str(DATA),'sandbox':'workspace-write',
                'approvalPolicy':'on-request','ephemeral':True,
                'developerInstructions':with_chat_system_rules(
                    SYSTEM+'\nMCP уже подключён программой к PID '+str(self.mcp.pid)+
                    ', instance_id='+self.mcp.application_id+'. Не переподключайся и не освобождай сеанс. '+
                    'Используй только MCP tflex для CAD. Известные схемы операций используй повторно.\n'+
                    getattr(self.mcp,'mode_instructions',''))}
            if self.model:params['model']=self.model
            result=self.request('thread/start',params)
            self.model=result.get('model') or self.model
            chosen=next((m for m in models if self.model in (m.get('model'),m.get('id'))),None)
            if not chosen:raise RuntimeError('Codex не подтвердил модель текущего чата. Выберите модель явно.')
            efforts={x['reasoningEffort'] for x in chosen.get('supportedReasoningEfforts',[])}
            if 'medium' not in efforts:raise RuntimeError('Выбранная модель не подтвердила поддержку medium. Выберите совместимую модель.')
            self.thread_id=result['thread']['id']
            deadline=time.monotonic()+10
            while True:
                status=self.request('mcpServerStatus/list',{},timeout=5)
                server=next((x for x in status.get('data',status.get('mcpServers',[])) if x.get('name')=='tflex'),None)
                if (server and server.get('tools')) or time.monotonic()>=deadline:break
                time.sleep(.25)
            if not server or not server.get('tools'):raise RuntimeError('Codex не опубликовал инструменты MCP tflex')
            self.preparation_s=time.monotonic()-begun
        except Exception:
            self.close();raise

    def new_chat(self):
        if self.active:raise RuntimeError('Дождитесь завершения текущего задания')
        if self.thread_id:self.request('thread/unsubscribe',{'threadId':self.thread_id})
        self.thread_id=None;self.turn_id=None
        self.start()

    def interrupt(self):
        self.stop_requested.set()
        with self.guard:
            if not self.turn_id or self.stop_sent:return
            self.stop_sent=True;turn=self.turn_id
        self.request('turn/interrupt',{'threadId':self.thread_id,'turnId':turn})

    def send(self,text,images,task_id=None):
        if self.active:raise RuntimeError('Уже выполняется задание')
        self.start();self.active=True;self.stop_sent=False;self.turn_id=None;self.current_task_id=task_id
        # Caller clears cancellation before scheduling; do not clear a pending Stop here.
        metrics={'preparation_s':self.preparation_s,'model':self.model,'effort':'medium'};self.preparation_s=0
        try:
            if images:
                text += '\nЛокальные пути вложений по порядку для OCR:\n' + '\n'.join(str(p.resolve()) for p in images)
            content=[{'type':'text','text':text}]+[{'type':'localImage','path':str(p)} for p in images]
            result=self.request('turn/start',{'threadId':self.thread_id,'input':content,'effort':'medium'})
            self.turn_id=result['turn']['id']
            self.task_ids[self.turn_id]=task_id
            if self.stop_requested.is_set():self.interrupt()
            stop_at=None;warning_sent=False
            answer=(None,'')
            while True:
                if self.stop_requested.is_set():
                    if stop_at is None:stop_at=time.monotonic()
                    if time.monotonic()-stop_at>=30 and not warning_sent:
                        self.emit(event('warning',text='Остановка ожидается: текущая CAD-операция ещё может выполняться.'))
                        warning_sent=True
                try:message=self.events.get(timeout=.2)
                except queue.Empty:continue
                if 'fatal' in message:raise RuntimeError(message['fatal'])
                method=message.get('method','');p=message.get('params',{})
                if p.get('threadId') and p['threadId']!=self.thread_id:continue
                if p.get('turnId') and p['turnId']!=self.turn_id:continue
                if method=='thread/tokenUsage/updated':
                    self.emit(event('usage',usage=p.get('tokenUsage')))
                elif method=='turn/plan/updated':
                    self.emit(event('model_decision_summary',turn_id=self.turn_id,
                                    explanation=p.get('explanation'),plan=p.get('plan')))
                elif method=='item/agentMessage/delta':
                    self.emit(event('message_delta',item_id=p['itemId'],text=p['delta'],phase='preview'))
                elif method in ('item/started','item/completed'):
                    item=p.get('item',{});key=item.get('id','');kind=item.get('type')
                    if kind=='agentMessage':
                        if method=='item/completed':
                            body=item.get('text','')
                            if item.get('phase')=='commentary':
                                self.emit(event('message_completed',item_id=key,text=body,phase='commentary'))
                            else:
                                if answer[1]:
                                    self.emit(event('message_completed',item_id=answer[0],text=answer[1],phase='commentary'))
                                answer=(key,body)
                    elif kind=='reasoning' and method=='item/completed':
                        summary=item.get('summary')
                        if isinstance(summary,list):
                            visible=[value for value in summary if isinstance(value,str)]
                            if visible:self.emit(event('model_decision_summary',item_id=key,summary=visible))
                    elif kind=='mcpToolCall':
                        if method=='item/started' and answer[1]:
                            self.emit(event('message_completed',item_id=answer[0],text=answer[1],phase='commentary'))
                            answer=(None,'')
                        args=item.get('arguments') or {}
                        if isinstance(args,str):
                            try:args=json.loads(args)
                            except ValueError:args={}
                        label=self.mcp.stage_label(item.get('tool',''),args) if hasattr(self.mcp,'stage_label') else stage_label(item.get('tool',''),args)
                        deferred=hasattr(self.mcp,'phase_error') and isinstance(self.mcp.phase_error(item.get('tool',''),args),str)
                        if method=='item/started':self.emit(event('stage_started',operation_id=key,text=label,technical={'tool':item.get('tool'),'arguments':safe(args),'deferred':deferred}))
                        else:
                            result=item.get('result') or {};ok=item.get('status')=='completed' and not item.get('error') and not result.get('isError')
                            structured=result.get('structuredContent') or {}
                            if structured.get('status') and structured['status']!='succeeded':ok=False
                            self.emit(event('stage_completed',operation_id=key,text=label,success=ok,
                                technical={'tool':item.get('tool'),'arguments':safe(args),'status':'deferred' if deferred else item.get('status'),
                                           'error':safe(item.get('error') or tool_failure(result)) if not ok else None}))
                elif method=='turn/completed':
                    turn=p['turn']
                    if turn['id']!=self.turn_id:continue
                    if turn['status']=='failed':raise RuntimeError((turn.get('error') or {}).get('message','Ошибка Codex'))
                    self.mcp.wait_idle()
                    interrupted=turn['status']=='interrupted'
                    if not interrupted and answer[1]:
                        self.emit(event('message_completed',item_id=answer[0],text=answer[1],phase='final_answer'))
                    return answer,interrupted,metrics
                elif method=='error':
                    self.emit(event('warning',text=(p.get('error') or {}).get('message','Ошибка Codex')))
        finally:self.active=False;self.turn_id=None

    def close(self):
        if self.closed.is_set():return
        self.closed.set()
        if self.proc:
            try:self.proc.stdin.close()
            except OSError:pass
            try:self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:self.proc.terminate();self.proc.wait(timeout=5)
            self.proc.stdout.close();self.proc.stderr.close()
        self.thread_id=None;self.dead=True
