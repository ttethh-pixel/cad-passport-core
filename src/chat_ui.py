"""Dependency-free Tk messenger widgets; no cross-process window parenting."""
import tkinter as tk
from tkinter import ttk

PALETTES={
    'dark':dict(bg='#181818',surface='#242424',user='#303846',fg='#ececec',muted='#a5a5a5',
        border='#383838',accent='#dce8ff',accent_fg='#182338',input='#242424'),
    'light':dict(bg='#f7f7f8',surface='#ffffff',user='#e5edfa',fg='#202124',muted='#62666c',
        border='#dddddf',accent='#233958',accent_fg='#ffffff',input='#ffffff'),
}

def rounded(canvas,x1,y1,x2,y2,r,**kw):
    return canvas.create_polygon(x1+r,y1,x2-r,y1,x2,y1,x2,y1+r,x2,y2-r,x2,y2,
        x2-r,y2,x1+r,y2,x1,y2,x1,y2-r,x1,y1+r,x1,y1,smooth=True,**kw)

class RoundButton(tk.Canvas):
    def __init__(self,parent,text,command,primary=False,**kwargs):
        self.text=text;self.command=command;self.primary=primary;self.state=kwargs.pop('state','normal')
        super().__init__(parent,height=34,width=max(65,len(text)*8+26),highlightthickness=0,takefocus=True,**kwargs)
        self.palette=PALETTES['dark'];self.bind('<Configure>',lambda e:self.paint())
        self.bind('<Button-1>',lambda e:self.invoke());self.bind('<Return>',lambda e:self.invoke())
        self.bind('<space>',lambda e:self.invoke());self.paint()
    def invoke(self):
        if self.state!='disabled':self.command()
    def configure(self,cnf=None,**kw):
        if 'state' in kw:self.state=kw.pop('state')
        if 'text' in kw:self.text=kw.pop('text')
        if cnf or kw:super().configure(cnf,**kw)
        if hasattr(self,'palette'):self.paint()
    config=configure
    def cget(self,key):return self.text if key=='text' else super().cget(key)
    def paint(self):
        p=self.palette;self.delete('all');super().configure(bg=p['bg'])
        fill=p['accent'] if self.primary else p['surface']
        rounded(self,1,1,max(2,self.winfo_width()-1),33,9,fill=fill,outline=p['border'])
        fg=p['muted'] if self.state=='disabled' else p['accent_fg'] if self.primary else p['fg']
        self.create_text(self.winfo_width()/2,17,text=self.text,fill=fg,font=('Segoe UI',10))

class Card(tk.Canvas):
    def __init__(self,parent,**kw):
        super().__init__(parent,highlightthickness=0,**kw)
        self.inner=tk.Frame(self);self.window=self.create_window(12,10,window=self.inner,anchor='nw')
        self.palette=PALETTES['dark'];self.fill_key='surface'
        self.bind('<Configure>',self.layout);self.inner.bind('<Configure>',self.layout)
    def layout(self,event=None):
        width=max(24,self.winfo_width());height=self.inner.winfo_reqheight()+20
        self.itemconfigure(self.window,width=max(1,width-24))
        if self.winfo_reqheight()!=height:self.configure(height=height)
        self.delete('shape');p=self.palette
        rounded(self,1,1,width-1,height-1,13,fill=p[self.fill_key],outline=p['border'],tags='shape')
        self.tag_lower('shape');self.configure(bg=p['bg']);self.inner.configure(bg=p[self.fill_key])

class Transcript(tk.Frame):
    def __init__(self,parent,details):
        super().__init__(parent)
        self.canvas=tk.Canvas(self,highlightthickness=0);self.canvas.pack(side='left',fill='both',expand=True)
        self.scroll=ttk.Scrollbar(self,orient='vertical',command=self.canvas.yview);self.scroll.pack(side='right',fill='y')
        self.canvas.configure(yscrollcommand=self.scroll.set)
        self.content=tk.Frame(self.canvas);self.window=self.canvas.create_window(0,0,window=self.content,anchor='nw')
        self.canvas.bind('<Configure>',self.resize);self.content.bind('<Configure>',self.changed)
        self.rows={};self.details=details;self.palette=PALETTES['dark'];self.follow=True
        self.canvas.bind('<MouseWheel>',self.wheel)
    def wheel(self,e):
        self.canvas.yview_scroll(-int(e.delta/120),'units');self.follow=self.canvas.yview()[1]>=.98
        return 'break'
    def changed(self,e=None):
        self.canvas.configure(scrollregion=self.canvas.bbox('all'))
    def resize(self,e=None):
        self.canvas.itemconfigure(self.window,width=self.canvas.winfo_width())
        width=max(120,int(self.canvas.winfo_width()*.85)-34)
        for row in self.rows.values():
            for label in (row['user'],row['answer']):label.configure(wraplength=width)
    def clear(self):
        for child in self.content.winfo_children():child.destroy()
        self.rows={}
    def update_task(self,task):
        follow=self.canvas.yview()[1]>=.98
        if task.id not in self.rows:
            frame=tk.Frame(self.content);frame.pack(fill='x',padx=12,pady=(8,12))
            user=Card(frame);user.fill_key='user';user.pack(anchor='e',fill='x',padx=(52,0),pady=(0,10))
            ulabel=tk.Label(user.inner,text=task.prompt,justify='left',anchor='w',font=('Segoe UI',10))
            ulabel.pack(fill='x')
            answer=Card(frame);answer.pack(anchor='w',fill='x',padx=(0,24))
            alabel=tk.Label(answer.inner,justify='left',anchor='w',font=('Segoe UI',10))
            alabel.pack(fill='x')
            link=tk.Label(answer.inner,text='Подробности ↗',cursor='hand2',font=('Segoe UI',9))
            link.pack(anchor='w',pady=(8,0));link.bind('<Button-1>',lambda e,k=task.id:self.details(k))
            for label in (ulabel,alabel):
                label.bind('<MouseWheel>',self.wheel)
                label.bind('<Button-3>',lambda e,l=label:self.copy_menu(e,l))
            self.rows[task.id]=dict(frame=frame,usercard=user,answercard=answer,user=ulabel,answer=alabel,link=link,text=None)
            self.apply_theme(self.palette);self.resize()
        row=self.rows[task.id];text=task.render().split('\n',1)[1]
        if row['text']!=text:row['answer'].configure(text=text);row['text']=text
        self.update_idletasks();self.changed()
        if follow:self.canvas.yview_moveto(1)
    def copy_menu(self,event,label):
        menu=tk.Menu(self,tearoff=False)
        def copy():self.clipboard_clear();self.clipboard_append(label.cget('text'))
        menu.add_command(label='Копировать сообщение',command=copy);menu.tk_popup(event.x_root,event.y_root)
    def apply_theme(self,palette):
        self.palette=palette;self.configure(bg=palette['bg']);self.canvas.configure(bg=palette['bg']);self.content.configure(bg=palette['bg'])
        for row in self.rows.values():
            row['frame'].configure(bg=palette['bg'])
            for key,label in (('usercard','user'),('answercard','answer')):
                card=row[key];card.palette=palette;card.layout()
                row[label].configure(bg=palette[card.fill_key],fg=palette['fg'])
            row['link'].configure(bg=palette['surface'],fg=palette['muted'])

def apply_theme(root,name):
    p=PALETTES[name];style=ttk.Style(root);style.theme_use('clam')
    style.configure('.',background=p['bg'],foreground=p['fg'],font=('Segoe UI',10))
    style.configure('TCombobox',fieldbackground=p['surface'],background=p['surface'],foreground=p['fg'],arrowcolor=p['fg'])
    style.map('TCombobox',fieldbackground=[('readonly',p['surface'])],foreground=[('readonly',p['fg'])])
    style.configure('TEntry',fieldbackground=p['surface'],foreground=p['fg'])
    def visit(widget):
        if isinstance(widget,Transcript):widget.apply_theme(p);return
        if isinstance(widget,RoundButton):widget.palette=p;widget.paint()
        elif isinstance(widget,Card):widget.palette=p;widget.layout()
        elif isinstance(widget,(tk.Tk,tk.Toplevel,tk.Frame,tk.Canvas)):widget.configure(bg=p['bg'])
        elif isinstance(widget,tk.Text):widget.configure(bg=p['input'],fg=p['fg'],insertbackground=p['fg'],selectbackground=p['user'],relief='flat')
        elif isinstance(widget,tk.Label):widget.configure(bg=p['bg'],fg=p['fg'])
        for child in widget.winfo_children():visit(child)
        if isinstance(widget,Card):widget.inner.configure(bg=p[widget.fill_key])
    visit(root)
    return p
