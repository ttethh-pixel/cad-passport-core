import json
import os
import queue
import threading
import shutil
from tempfile import TemporaryDirectory
import tkinter as tk
from tkinter import ttk, filedialog, messagebox, scrolledtext
from pathlib import Path
from PIL import ImageGrab
from backend import ApiAgent, DATA, ROOT, secret
from bound_mcp import BoundMcp, TargetProcess, checked
from codex_session import CodexSession
from drawing_input import prepare_drawing_input
from progress import Task, event, stage_label, safe
from chat_ui import RoundButton, Card, Transcript, apply_theme
import time

DEFAULT = {
 'mode':'Codex','url':'https://api.openai.com/v1','model':'','api_key':'',
 'node':shutil.which('node.exe') or 'node','codex':shutil.which('codex.exe') or '',
 'codex_model':'','tflex_pid':'','theme':'dark','confirm_mutations':False,'drawing_text_only':False}

def load_settings():
    values = dict(DEFAULT)
    if not values['codex']:
        candidates=list((Path(os.environ.get('LOCALAPPDATA',''))/'OpenAI'/'Codex'/'bin').glob('*/codex.exe'))
        if candidates: values['codex']=str(max(candidates,key=lambda p:p.stat().st_mtime))
    for folder in ('models','export','logs','journal','attachments'): (DATA/folder).mkdir(exist_ok=True)
    path = DATA/'settings.json'
    if path.exists():
        values.update(json.loads(path.read_text('utf-8')))
        values['api_key'] = secret(values.pop('protected_key'),True) if values.get('protected_key') else ''
    return values

class App(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title('T-FLEX · ИИ-чат');self.geometry('560x800')
        self.settings=load_settings()
        import sys
        self.bound_pid=''
        if '--tflex-pid' in sys.argv:
            self.bound_pid=str(int(sys.argv[sys.argv.index('--tflex-pid')+1]))
            self.settings['tflex_pid']=self.bound_pid
            self.after(100,self.place_right)
        if self.bound_pid:self.title('T-FLEX · ИИ-чат · PID '+self.bound_pid)
        self.target=TargetProcess(self.bound_pid) if self.bound_pid else None
        self.mcp=None;self.codex=None;self.agent=None
        self.events=queue.Queue();self.cancelled=threading.Event()
        self.busy=False;self.closing=False;self.cleanup_running=False;self.last_error=None
        self.images=[];self.tasks={};self.active_task=None;self.detail_windows={}
        self.mode=tk.StringVar(value=self.settings['mode'])
        self.body=ttk.Frame(self,padding=8);self.body.pack(fill='both',expand=True)
        top=ttk.Frame(self.body);top.pack(fill='x',pady=(0,6))
        ttk.Label(top,text='T-FLEX  /  Чат',font=('Segoe UI',13,'bold')).pack(side='left')
        RoundButton(top,text='◐ Тема',command=self.toggle_theme).pack(side='right')
        controls=ttk.Frame(self.body);controls.pack(fill='x',pady=4)
        self.selector=ttk.Combobox(controls,textvariable=self.mode,values=['Codex','API'],state='readonly',width=9)
        self.selector.pack(side='left');self.selector.bind('<<ComboboxSelected>>',self.mode_changed)
        self.settings_button=RoundButton(controls,text='Подключение',command=self.open_settings)
        self.settings_button.pack(side='right')
        actions=ttk.Frame(self.body);actions.pack(fill='x',pady=4)
        self.new_button=RoundButton(actions,text='Новый чат',command=self.reset);self.new_button.pack(side='left')
        self.release_button=RoundButton(actions,text='Освободить MCP',command=self.release);self.release_button.pack(side='right')
        self.document_status=tk.StringVar(value='Документ не закреплён')
        docrow=ttk.Frame(self.body);docrow.pack(fill='x',pady=3)
        ttk.Label(docrow,textvariable=self.document_status,wraplength=370).pack(side='left')
        self.document_button=RoundButton(docrow,text='Документ…',command=self.select_document);self.document_button.pack(side='right')
        inspectrow=ttk.Frame(self.body);inspectrow.pack(fill='x',pady=3)
        self.measure_button=RoundButton(inspectrow,text='Проверить геометрию',command=self.check_geometry);self.measure_button.pack(side='left')
        self.journal_button=RoundButton(inspectrow,text='Журнал изменений',command=self.show_journal);self.journal_button.pack(side='right')
        self.status=tk.StringVar(value='Готово')
        ttk.Label(self.body,textvariable=self.status,wraplength=510).pack(fill='x',pady=(4,8))
        self.chat=Transcript(self.body,self.show_details);self.chat.pack(fill='both',expand=True)
        self.preview=ttk.Frame(self.body);self.preview.pack(fill='x')
        self.preview_images=[]
        self.attachment=tk.StringVar(value='')
        ttk.Label(self.body,textvariable=self.attachment,wraplength=500).pack(fill='x',pady=4)
        card=Card(self.body);card.pack(fill='x',pady=4)
        self.entry=tk.Text(card.inner,height=4,wrap='word',font=('Segoe UI',11),bd=0,highlightthickness=0)
        self.entry.pack(fill='x');self.entry.bind('<Control-Return>',lambda e:self.send())
        self.entry.bind('<Control-v>',self.paste)
        self.entry.bind('<ButtonRelease-1>',lambda e:self.after_idle(self.entry.focus_force),add='+')
        bottom=ttk.Frame(self.body);bottom.pack(fill='x',pady=4)
        RoundButton(bottom,text='+ Картинка',command=self.attach).pack(side='left')
        RoundButton(bottom,text='Убрать',command=self.clear_images).pack(side='left',padx=4)
        self.send_button=RoundButton(bottom,text='Отправить',command=self.send,primary=True);self.send_button.pack(side='right')
        RoundButton(bottom,text='Стоп',command=self.stop).pack(side='right',padx=4)
        apply_theme(self,self.settings.get('theme','dark'))
        self.protocol('WM_DELETE_WINDOW',self.shutdown)
        self.after(200,self.poll)
        if self.target:self.background(self.prepare,'Подключаю T-FLEX и Codex…')

    def set_busy(self,busy):
        self.busy=busy;state='disabled' if busy else 'normal'
        for button in (self.send_button,self.new_button,self.release_button,self.settings_button,self.document_button,self.measure_button,self.journal_button):button.configure(state=state)
        self.selector.configure(state='disabled' if busy else 'readonly')

    def background(self,fn,status='Подготавливаю…'):
        if self.busy:return
        self.last_error=None;self.set_busy(True);self.status.set(status)
        def run():
            try:fn()
            except Exception as e:self.events.put(('error',str(e)))
            finally:self.events.put(('done',))
        threading.Thread(target=run,daemon=True).start()

    def ensure_mcp(self):
        if self.mcp is None or self.mcp.mcp is None:
            self.mcp=BoundMcp(dict(self.settings),self.log,target=self.target,confirm_document=self.approve)
            if self.mcp.document is None and self.mcp.documents:
                answer=[];ready=threading.Event();self.events.put(('choose_document',self.mcp.documents,answer,ready))
                while not ready.wait(.2):
                    if self.closing:raise RuntimeError('Выбор документа отменён')
                if answer and answer[0]:self.mcp.bind_document(answer[0])

    def ensure_codex(self):
        self.ensure_mcp()
        if self.codex is None or self.codex.dead:
            if self.codex:self.codex.close()
            self.codex=CodexSession(dict(self.settings),self.mcp,self.approve,self.emit)
        self.codex.start()

    def prepare(self):
        self.ensure_mcp()
        if self.settings['mode']=='Codex':self.ensure_codex()

    def mode_changed(self,event=None):
        self.settings['mode']=self.mode.get()
        if self.mode.get()=='Codex':self.background(self.ensure_codex,'Подготавливаю Codex…')

    def emit(self,e):
        e=dict(e);e.setdefault('task_id',self.active_task)
        self.events.put(('progress',e))

    def log(self,role,text):
        # Legacy adapters must not duplicate model messages or tool calls.
        if role not in ('Модель','Codex','Инструмент'):
            self.events.put(('diagnostic',role,str(text)))

    def poll(self):
        if self.target and not self.target.alive() and not self.closing:self.shutdown()
        try:
            for _ in range(2000):
                message=self.events.get_nowait();kind=message[0]
                if kind=='progress':
                    e=message[1];task=self.tasks.get(e.get('task_id'))
                    if task:
                        task.accept(e)
                        if e['type'] in ('task_completed','task_failed'):
                            self.write_metrics(task)
                        elif e['type']=='usage' and task.finished is not None:self.write_metrics(task)
                elif kind=='approve':
                    _,name,args,answer,ready=message
                    answer.append(False if self.closing or self.cancelled.is_set() else
                        messagebox.askyesno('Подтверждение действия',name+'\n\n'+json.dumps(safe(args),ensure_ascii=False,indent=2),parent=self))
                    ready.set()
                elif kind=='choose_document':
                    _,docs,answer,ready=message
                    try:answer.append(self.document_dialog(docs))
                    finally:ready.set()
                elif kind=='inspection':
                    _,title,content=message
                    self.show_inspection(title,content)
                elif kind=='models':
                    combo,button,note,models,error=message[1:]
                    if combo.winfo_exists():
                        button.configure(state='normal')
                        if error:note.set('Ошибка: '+error)
                        else:combo.configure(values=['']+models);note.set('Моделей: '+str(len(models))+' · уровень medium')
                elif kind=='clear':
                    self.tasks.clear();self.active_task=None;self.chat.clear()
                elif kind=='done':
                    self.set_busy(False)
                    if self.closing:self.finish_shutdown()
                    else:self.status.set(('Ошибка: '+self.last_error) if self.last_error else 'Готово · '+self.mode.get()+(' · medium' if self.mode.get()=='Codex' else ''))
                elif kind=='error':
                    self.last_error=message[1];self.status.set('Ошибка: '+message[1])
                    if self.active_task and self.tasks[self.active_task].finished is None:
                        self.tasks[self.active_task].accept(event('task_failed',text=message[1]))
                        self.write_metrics(self.tasks[self.active_task])
                elif kind=='diagnostic':
                    task=self.tasks.get(self.active_task)
                    if task:task.details.append({'type':'diagnostic','role':message[1],'text':safe(message[2])})
                elif kind=='closed':self.destroy();return
        except queue.Empty:pass
        if self.mcp and self.mcp.document:
            doc=self.mcp.document;self.document_status.set('Документ: '+str(doc.get('title',doc.get('document_id','?')))+' · ревизия '+str(doc.get('revision','?')))
        else:self.document_status.set('Документ не закреплён · новый — только по вашей команде')
        for task in self.tasks.values():self.chat.update_task(task)
        for key,(window,text) in list(self.detail_windows.items()):
            if not window.winfo_exists():self.detail_windows.pop(key,None);continue
            task=self.tasks.get(key)
            if task:
                current=task.detail_text()
                if current!=getattr(text,'last_content',None):
                    follow=text.yview()[1]>=.98;position=text.yview()[0]
                    text.configure(state='normal');text.delete('1.0','end');text.insert('1.0',current);text.configure(state='disabled')
                    text.last_content=current
                    if follow:text.see('end')
                    else:text.yview_moveto(position)
        self.after(200,self.poll)

    def write_metrics(self,task):
        try:
            with (DATA/'performance.jsonl').open('a',encoding='utf-8') as stream:
                stream.write(json.dumps({'task_id':task.id,'mode':self.settings['mode'],'model':self.codex.model if self.codex else self.settings.get('model'),
                    'effort':'medium' if self.settings['mode']=='Codex' else None,'status':task.state,**task.metrics},ensure_ascii=False)+'\n')
        except OSError:pass

    def show_details(self,key):
        if key in self.detail_windows and self.detail_windows[key][0].winfo_exists():self.detail_windows[key][0].lift();return
        window=tk.Toplevel(self);window.title('Подробности задания');window.geometry('760x600')
        text=scrolledtext.ScrolledText(window,wrap='word',state='disabled',font=('Consolas',10));text.pack(fill='both',expand=True)
        self.detail_windows[key]=(window,text);apply_theme(window,self.settings.get('theme','dark'))

    def show_inspection(self,title,content):
        window=tk.Toplevel(self);window.title(title);window.geometry('760x600')
        text=scrolledtext.ScrolledText(window,wrap='word',font=('Consolas',10));text.pack(fill='both',expand=True)
        text.insert('1.0',content);text.configure(state='disabled')
        apply_theme(window,self.settings.get('theme','dark'))
        return window

    def check_geometry(self):
        def work():
            self.ensure_mcp()
            data=checked(self.mcp.call('tools/call',{'name':'tflex_measure','arguments':{}}))
            self.events.put(('inspection','Проверка геометрии',measurement_text(data)))
        self.background(work,'Измеряю закреплённую модель…')

    def show_journal(self):
        def work():
            pid=self.bound_pid or self.settings.get('tflex_pid')
            if not pid:raise RuntimeError('PID T-FLEX не выбран. Запустите чат из нужного окна T-FLEX.')
            registry=DATA/'instances'/(str(int(pid))+'.json')
            self.events.put(('inspection','Журнал изменений',read_journal_text(registry)))
        self.background(work,'Читаю журнал изменений…')

    def approve(self,name,args):
        self.emit(event('approval_required',text='Ожидаю подтверждения',technical={'action':name}))
        answer=[];ready=threading.Event();self.events.put(('approve',stage_label(name,args) if name.startswith('tflex_') else name,args,answer,ready))
        while not ready.wait(.2):
            if self.cancelled.is_set() or self.closing:return False
        return answer[0]

    def attach(self):
        for name in filedialog.askopenfilenames(parent=self,filetypes=[('Картинки','*.png *.jpg *.jpeg')]):
            p=Path(name)
            if p.stat().st_size>20*1024*1024:messagebox.showerror('Размер','Максимум 20 МБ',parent=self);continue
            self.images.append(p)
        self.update_attachments();self.after(100,self.entry.focus_force)

    def paste(self,event=None):
        try:
            image=ImageGrab.grabclipboard()
            if hasattr(image,'save'):
                import uuid
                p=DATA/'attachments'/(uuid.uuid4().hex+'.png');image.save(p);self.images.append(p)
                self.update_attachments();return 'break'
        except Exception as e:self.status.set('Буфер изображения: '+str(e))

    def update_attachments(self):
        from PIL import Image,ImageTk
        for child in self.preview.winfo_children():child.destroy()
        self.preview_images=[]
        self.attachment.set(', '.join(p.name for p in self.images))
        for path in self.images:
            try:
                with Image.open(path) as image:
                    image.thumbnail((76,64));photo=ImageTk.PhotoImage(image.copy())
                self.preview_images.append(photo)
                button=tk.Button(self.preview,image=photo,command=lambda p=path:self.remove_image(p),relief='flat')
                button.pack(side='left',padx=3);button.bind('<Enter>',lambda e,p=path:self.status.set(p.name+' · нажмите, чтобы убрать'))
            except Exception as e:self.status.set('Не удалось открыть изображение: '+str(e))
    def remove_image(self,path):
        self.images=[p for p in self.images if p!=path];self.update_attachments()
    def clear_images(self):self.images=[];self.update_attachments()

    def document_dialog(self,documents):
        if not documents:
            messagebox.showinfo('Документ','В T-FLEX нет открытых документов. Создайте деталь или явно попросите создать её в чате.',parent=self);return None
        answer=[];win=tk.Toplevel(self);win.title('Закрепить документ T-FLEX');win.transient(self);win.grab_set()
        ttk.Label(win,text='Дальнейшие команды будут изменять выбранный документ.').pack(padx=12,pady=10)
        rows=tk.Listbox(win,width=70,height=min(10,max(3,len(documents))))
        for d in documents:rows.insert('end',str(d.get('title','Без имени'))+(' · активен' if d.get('active') else '')+' · '+str(d.get('path') or 'не сохранён'))
        rows.pack(padx=12,pady=6);rows.selection_set(0)
        def select():
            chosen=rows.curselection()
            if chosen:answer.append(documents[chosen[0]]['document_id']);win.destroy()
        ttk.Button(win,text='Закрепить',command=select).pack(pady=10);apply_theme(win,self.settings.get('theme','dark'))
        self.wait_window(win);return answer[0] if answer else None
    def select_document(self):
        def work():
            self.ensure_mcp();docs=self.mcp.list_documents();answer=[];ready=threading.Event()
            self.events.put(('choose_document',docs,answer,ready))
            while not ready.wait(.2):
                if self.closing:return
            if answer and answer[0]:self.mcp.bind_document(answer[0])
        self.background(work,'Выбираю документ…')

    def save_settings(self):
        data=dict(self.settings);key=data.pop('api_key','');data.pop('protected_key',None)
        data['protected_key']=secret(key) if key else ''
        (DATA/'settings.json').write_text(json.dumps(data,ensure_ascii=False,indent=2),'utf-8')

    def toggle_theme(self):
        self.settings['theme']='light' if self.settings.get('theme','dark')=='dark' else 'dark'
        apply_theme(self,self.settings['theme'])
        for window,_ in self.detail_windows.values():
            if window.winfo_exists():apply_theme(window,self.settings['theme'])
        try:self.save_settings()
        except Exception as e:self.status.set('Тема изменена; сохранить не удалось: '+str(e))

    def reset(self):
        def work():
            if self.agent:self.agent.close();self.agent=None
            if self.codex and not self.codex.dead:self.codex.new_chat()
            elif self.settings['mode']=='Codex':self.ensure_codex()
            self.events.put(('clear',))
        self.background(work,'Создаю новый чат…')

    def release(self):
        self.background(self.release_resources,'Освобождаю подключение…')

    def release_resources(self):
        if self.codex:self.codex.close();self.codex=None
        if self.agent:self.agent.close();self.agent=None
        if self.mcp:self.mcp.wait_idle();self.mcp.close();self.mcp=None

    def apply_connection_settings(self,values):
        before=dict(self.settings);self.settings.update(values);self.settings['mode']=self.mode.get()
        def change():
            transport=any(before.get(k)!=self.settings.get(k) for k in ('codex','node','tflex_pid'))
            if transport:self.release_resources()
            elif any(before.get(k)!=self.settings.get(k) for k in ('codex_model','drawing_text_only')):
                if self.mcp:self.mcp.drawing_text_only=self.settings['drawing_text_only']
                if self.codex:
                    self.codex.settings=dict(self.settings);self.codex.new_chat()
            if any(before.get(k)!=self.settings.get(k) for k in ('url','model','api_key','drawing_text_only')) and self.agent:
                self.agent.close();self.agent=None
            if self.settings['mode']=='Codex':self.ensure_codex()
        self.background(change,'Применяю настройки…')

    def send(self):
        if self.busy or self.closing:return
        text=self.entry.get('1.0','end').strip()
        if not text and not self.images:return
        if not text:text='Выполни задание по приложенному изображению. При неясных размерах сначала уточни их.'
        mode=self.mode.get();self.settings['mode']=mode
        if mode=='API' and not self.settings['model']:messagebox.showerror('Настройки','Укажите модель API',parent=self);return
        images=list(self.images);self.clear_images();self.entry.delete('1.0','end')
        task=Task(text+(' [картинок: '+str(len(images))+']' if images else ''))
        self.tasks[task.id]=task;self.active_task=task.id;self.cancelled.clear()
        if self.codex:self.codex.stop_requested.clear()
        def run():
            self.emit(event('task_started'))
            try:
                self.ensure_mcp()
                with TemporaryDirectory(prefix='drawing-input-', dir=DATA) as folder:
                    prompt, attachments=prepare_drawing_input(self.mcp,text,images,Path(folder),self.cancelled,
                        text_only=self.settings['drawing_text_only'])
                    if mode=='Codex':
                        self.ensure_codex();self.codex.send(prompt,attachments,task_id=task.id)
                    else:
                        if not self.agent:self.agent=ApiAgent(dict(self.settings),self.approve,self.log,mcp=self.mcp,emit=self.emit)
                        self.agent.run(prompt,attachments,self.cancelled)
                        self.emit(event('task_completed',interrupted=self.cancelled.is_set()))
            except Exception as e:self.emit(event('task_failed',text=str(e)+' Выполненные изменения не отменены; проверьте состояние модели.'))
            finally:
                if self.mcp:self.mcp.wait_idle()
        self.background(run,'Выполняется…')

    def stop(self):
        if not self.busy:return
        self.cancelled.set();self.status.set('Останавливаю; ожидаю завершения текущей операции…')
        def waiting():
            if self.busy and self.cancelled.is_set():
                self.emit(event('warning',text='Остановка ожидается больше 30 секунд. Текущая операция ещё может выполняться.'))
        self.after(30000,waiting)
        transport=self.mcp
        if transport:
            def cancel_operation():
                try:
                    result=transport.cancel_current()
                    if result:self.emit(event('warning',text='Остановка последовательности запрошена. Ожидаю текущую CAD-операцию.'))
                except Exception as e:self.emit(event('warning',text='Запрос остановки последовательности: '+str(e)))
            threading.Thread(target=cancel_operation,daemon=True).start()
        session=self.codex
        if session:
            session.stop_requested.set()
            def stop():
                try:session.interrupt()
                except Exception as e:self.emit(event('warning',text='Запрос остановки: '+str(e)))
            threading.Thread(target=stop,daemon=True).start()

    def shutdown(self):
        self.closing=True
        if self.busy:self.stop();return
        self.finish_shutdown()

    def finish_shutdown(self):
        if self.cleanup_running:return
        self.cleanup_running=True;self.set_busy(True)
        def cleanup():
            try:
                self.release_resources()
                if self.target:self.target.close()
                self.events.put(('closed',))
            except Exception as e:
                self.cleanup_running=False;self.closing=False
                self.events.put(('error','Не удалось отсоединиться: '+str(e)));self.events.put(('done',))
        threading.Thread(target=cleanup,daemon=True).start()

    def place_right(self):
        """Position the normal top-level window; never reparent into T-FLEX."""
        import ctypes
        from ctypes import wintypes as W
        user=ctypes.WinDLL('user32',use_last_error=True)
        callback=ctypes.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
        user.EnumWindows.argtypes=[callback,W.LPARAM]
        user.GetWindowThreadProcessId.argtypes=[W.HWND,ctypes.POINTER(W.DWORD)]
        user.GetWindowRect.argtypes=[W.HWND,ctypes.POINTER(W.RECT)]
        user.IsWindowVisible.argtypes=[W.HWND]
        user.MonitorFromWindow.argtypes=[W.HWND,W.DWORD]
        user.MonitorFromWindow.restype=W.HANDLE
        user.GetParent.argtypes=[W.HWND];user.GetParent.restype=W.HWND
        user.SetWindowPos.argtypes=[W.HWND,W.HWND,ctypes.c_int,ctypes.c_int,ctypes.c_int,ctypes.c_int,W.UINT]
        class MonitorInfo(ctypes.Structure):
            _fields_=[('size',W.DWORD),('monitor',W.RECT),('work',W.RECT),('flags',W.DWORD)]
        user.GetMonitorInfoW.argtypes=[W.HANDLE,ctypes.POINTER(MonitorInfo)]
        candidates=[]
        def collect(hwnd,_):
            pid=W.DWORD();user.GetWindowThreadProcessId(hwnd,ctypes.byref(pid))
            if pid.value==int(self.bound_pid) and user.IsWindowVisible(hwnd):
                rect=W.RECT();user.GetWindowRect(hwnd,ctypes.byref(rect))
                candidates.append(((rect.right-rect.left)*(rect.bottom-rect.top),int(hwnd)))
            return True
        user.EnumWindows(callback(collect),0)
        self.update_idletasks()
        hwnd=user.GetParent(self.winfo_id()) or self.winfo_id()
        monitor=user.MonitorFromWindow(max(candidates)[1] if candidates else hwnd,2)
        info=MonitorInfo();info.size=ctypes.sizeof(info)
        if not user.GetMonitorInfoW(monitor,ctypes.byref(info)):return
        rect=info.work
        width=min(560,rect.right-rect.left)
        user.SetWindowPos(hwnd,None,rect.right-width,rect.top,width,rect.bottom-rect.top,0x10|0x40)

    def open_settings(self):
        if self.busy: return
        win=tk.Toplevel(self);win.title('Подключение');win.geometry('1000x610');win.transient(self);win.grab_set()
        fields={}
        labels={'url':'Адрес API (до /v1)','model':'Имя модели API','api_key':'API-ключ',
            'codex':'Codex CLI, путь к exe','codex_model':'Модель Codex (пусто = из настроек)',
            'node':'Node.js, путь к node.exe',
            'tflex_pid':'PID T-FLEX (из библиотеки автоматически)'}
        for row,(key,label) in enumerate(labels.items()):
            ttk.Label(win,text=label).grid(row=row,column=0,sticky='w',padx=8,pady=6)
            value=tk.StringVar(value=self.settings[key]);fields[key]=value
            if key=='codex_model':
                model_row=ttk.Frame(win);model_row.grid(row=row,column=1,sticky='ew',padx=8)
                combo=ttk.Combobox(model_row,textvariable=value,values=[''],state='normal',width=38)
                combo.pack(side='left',fill='x',expand=True)
                note=tk.StringVar(value='Пустое значение — модель из настроек Codex.')
                def refresh_models():
                    button.configure(state='disabled');note.set('Загружаю модели из Codex…')
                    executable=fields['codex'].get().strip()
                    def fetch():
                        try:
                            if self.codex and not self.codex.dead and executable==self.codex.settings['codex']:
                                models=[m.get('model') or m['id'] for m in self.codex.list_models()]
                            else:
                                temporary=CodexSession({'codex':executable},None,self.approve,self.emit)
                                try:models=[m.get('model') or m['id'] for m in temporary.list_models()]
                                finally:temporary.close()
                            error='' 
                        except Exception as e:models=[];error=str(e)
                        self.events.put(('models',combo,button,note,models,error))
                    threading.Thread(target=fetch,daemon=True).start()
                button=ttk.Button(model_row,text='Загрузить модели',command=refresh_models);button.pack(side='right',padx=4)
            else:
                ttk.Entry(win,textvariable=value,show='•' if key=='api_key' else '',width=74,
                    state='readonly' if key=='tflex_pid' and self.bound_pid else 'normal').grid(row=row,column=1,sticky='ew',padx=8)
        ttk.Label(win,textvariable=note,wraplength=750).grid(row=9,columnspan=2,pady=4)
        ttk.Label(win,text='API: Chat Completions + tools. Для визуальной проверки чертежа нужна модель с поддержкой изображений.\nCodex использует свою авторизацию и MCP, закреплённый за этой панелью.\nУровень рассуждений Codex: medium. PID изменить нельзя.',wraplength=750).grid(row=10,columnspan=2,pady=10)
        text_only=tk.BooleanVar(value=self.settings['drawing_text_only'])
        ttk.Checkbutton(win,text='Текстовый паспорт (для модели без поддержки изображений)',
            variable=text_only).grid(row=11,columnspan=2,pady=4)
        def save():
            try:
                values={k:v.get().strip() for k,v in fields.items()}
                values['drawing_text_only']=text_only.get()
                if self.bound_pid:values['tflex_pid']=self.bound_pid
                data=dict(self.settings,**values);data['mode']=self.mode.get()
                key=data.pop('api_key');data['protected_key']=secret(key) if key else ''
                (DATA/'settings.json').write_text(json.dumps(data,ensure_ascii=False,indent=2),'utf-8')
                self.apply_connection_settings(values)
                win.destroy()
            except Exception as e:messagebox.showerror('Настройки не сохранены',str(e),parent=win)
        ttk.Button(win,text='Сохранить',command=save).grid(row=12,columnspan=2,pady=8)
        win.columnconfigure(1,weight=1)
        apply_theme(win,self.settings.get('theme','dark'))


def measurement_text(data):
    measurement=data.get('measurement') or data.get('result') or {}
    document=data.get('document') or data.get('context',{}).get('document') or {}
    lines=['Проверка геометрии закреплённого документа',
        'Документ: '+str(document.get('title',document.get('document_id','?'))),
        'Ревизия: '+str(document.get('revision','?')),
        'Число тел: '+str(measurement.get('body_count','не получено')),
        'Объём, мм³: '+str(measurement.get('volume_mm3','не получен')),
        'Габариты X × Y × Z, мм: '+str(measurement.get('size_mm','не получены')),
        'Минимум, мм: '+str(measurement.get('min_mm','не получен')),
        'Максимум, мм: '+str(measurement.get('max_mm','не получен')),
        'Геометрия: '+('подтверждена' if measurement.get('valid') is True else 'не подтверждена'),
        '', 'Полный результат:',json.dumps(safe(data),ensure_ascii=False,indent=2)]
    return '\n'.join(lines)


def read_journal_text(registry_path):
    from collections import deque
    registry=json.loads(Path(registry_path).read_text('utf-8-sig'))
    journal_path=Path(registry['journal'])
    if not journal_path.is_file():return 'Журнал ещё пуст. Изменения через Assistant не выполнялись.\nФайл: '+str(journal_path)
    rows=deque(maxlen=200);malformed=0
    with journal_path.open(encoding='utf-8-sig') as stream:
        for line in stream:
            if not line.strip():continue
            try:
                value=json.loads(line)
                if not isinstance(value,dict):raise ValueError('Not an object')
                rows.append(value)
            except ValueError:malformed+=1
    names={'running':'выполняется','accepted':'принято','succeeded':'успешно','failed':'ошибка',
        'verification_failed':'проверка не пройдена','committed_unverified':'изменено, проверка не подтверждена',
        'outcome_unknown':'исход неизвестен','cancelled':'отменено','cancel_requested':'остановка запрошена'}
    lines=['Журнал изменений T-FLEX Assistant','Файл: '+str(journal_path),
        'Последние записи: '+str(len(rows))+' (максимум 200)',
        'Каждая операция имеет UUID; одна операция может иметь несколько записей состояния.','']
    for row in rows:
        stamp=row.get('finished') or row.get('time') or row.get('timestamp') or ''
        status=row.get('status','?');operation=row.get('id') or row.get('operation') or '?'
        label=stage_label('tflex_run',{'id':operation})
        lines.extend([str(stamp)+' · '+names.get(status,status),label+' ['+str(operation)+']',
            'UUID: '+str(row.get('operation_id','?')),json.dumps(safe(row),ensure_ascii=False,indent=2),''])
    if malformed:lines.append('Пропущено неполных/повреждённых строк: '+str(malformed))
    if not rows:lines.append('Изменений пока нет.')
    return '\n'.join(lines)


def single_instance(pid):
    """A duplicate launcher focuses the existing chat for the same CAD PID."""
    import ctypes
    from ctypes import wintypes as W
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    kernel.CreateMutexW.argtypes=[W.LPVOID,W.BOOL,W.LPCWSTR];kernel.CreateMutexW.restype=W.HANDLE
    handle=kernel.CreateMutexW(None,False,'Local\\TflexAssistantChat-'+str(pid))
    if not handle:raise ctypes.WinError(ctypes.get_last_error())
    if ctypes.get_last_error()==183:
        user=ctypes.WinDLL('user32',use_last_error=True)
        user.FindWindowW.argtypes=[W.LPCWSTR,W.LPCWSTR];user.FindWindowW.restype=W.HWND
        hwnd=user.FindWindowW(None,'T-FLEX · ИИ-чат · PID '+str(pid))
        user.ShowWindow.argtypes=[W.HWND,ctypes.c_int];user.SetForegroundWindow.argtypes=[W.HWND]
        if hwnd:user.ShowWindow(hwnd,9);user.SetForegroundWindow(hwnd)
        kernel.CloseHandle.argtypes=[W.HANDLE];kernel.CloseHandle(handle);return None
    return handle

if __name__=='__main__':
    import sys
    pid=sys.argv[sys.argv.index('--tflex-pid')+1] if '--tflex-pid' in sys.argv else 'manual'
    mutex=single_instance(pid)
    if mutex:App().mainloop()
