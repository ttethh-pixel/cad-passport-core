"""Tk messenger widgets and styles without cross-process window parenting."""
import os
import re
import sys
import tkinter as tk
from pathlib import Path
import time
from functools import lru_cache
from math import pi, sin
from tkinter import font, ttk
from PIL import Image, ImageChops, ImageColor, ImageDraw, ImageOps, ImageTk
from scroll_fade import ScrollFade
from progress import PASSPORT_ASSUMPTIONS

PALETTES={
    'dark':dict(bg='#181818',surface='#242424',user='#303846',fg='#ececec',muted='#a5a5a5',
        border='#383838',button='#242424',button_hover='#31343b',accent='#dce8ff',accent_fg='#182338',input='#242424',
        hover='#31343b',pressed='#2c3747',focus='#697f9f',done='#81c49d',waiting='#9b9da1',
        document='#1c1f23',document_border='#4e596b',stop_border='#925b5e',close='#d88a88',reply='#e6c57d',reply_hover='#f1d69a',reply_fg='#2d2112',save='#345744',save_hover='#41674f',save_fg='#ebf6ee',nav='#2c3e56',reply_border='#657b9e'),
    'light':dict(bg='#f7f7f8',surface='#ffffff',user='#e5edfa',fg='#202124',muted='#62666c',
        border='#dddddf',button='#eaf0f6',button_hover='#dfe8f2',accent='#233958',accent_fg='#ffffff',input='#ffffff',
        hover='#edf0f4',pressed='#e0e7ef',focus='#6b82a1',done='#317352',waiting='#69717a',
        document='#edf0f4',document_border='#afbdd2',stop_border='#b47779',close='#a44d4a',reply='#f4db9e',reply_hover='#ecd090',reply_fg='#3c2c14',save='#d7ebdc',save_hover='#c4dfcc',save_fg='#244532',nav='#dce9fa',reply_border='#819dc5'),
}
PANEL_RADIUS=18
DOCUMENT_INSET=7

_DRIVE_PATH_START=re.compile(r'(?<![\w./\\:])[A-Za-z]:[\\/](?![\\/])')
_PATH_BREAK=re.compile(r'[\x00-\x1f"<>|?*:\x60»”]|[,;.!](?=\s|$)')
_PATH_QUOTES={'"':'"', "'":"'", chr(96):chr(96), '<':'>', '«':'»', '“':'”', '[':']'}
_PATH_BRACKETS={')':'(', ']':'[', '}':'{'}
_PATH_BRACKET=re.compile(r'[\[\](){}]')
_DIRECT_OPEN_PATH_EXTENSIONS={
    '.grb','.grs','.step','.stp','.dwg','.dxf','.igs','.iges','.sat','.x_t','.x_b','.stl','.3mf',
    '.pdf','.png','.jpg','.jpeg','.bmp','.gif','.webp','.tif','.tiff',
    '.txt','.md','.log','.csv','.tsv','.json','.docx','.xlsx','.pptx',
}
_FILE_SUFFIX=re.compile(r'\.(?:[A-Za-z][A-Za-z0-9_-]{0,15}|\d[A-Za-z][A-Za-z0-9_-]{0,14})(?=\s)')


def windows_path_ranges(text):
    """Find drive-qualified path spans in the plain-text transcript."""
    for line_number,line in enumerate(text.split('\n'),1):
        matches=list(_DRIVE_PATH_START.finditer(line))
        for index,match in enumerate(matches):
            start=match.start()
            token_prefix=re.split(r'\s',line[:start])[-1]
            if '://' in token_prefix:continue
            limit=matches[index+1].start() if index+1<len(matches) else len(line)
            closer=_PATH_QUOTES.get(line[start-1]) if start else None
            closing=line.find(closer,match.end(),limit) if closer else -1
            delimiter=_PATH_BREAK.search(line,match.end(),limit)
            if closing>=0:
                end=closing
            else:
                end=delimiter.start() if delimiter else limit
                brackets=[]
                for bracket in _PATH_BRACKET.finditer(line,match.end(),end):
                    symbol=bracket.group()
                    if symbol not in _PATH_BRACKETS:
                        brackets.append(symbol)
                    elif brackets and brackets[-1]==_PATH_BRACKETS[symbol]:
                        brackets.pop()
                    else:
                        end=bracket.start()
                        break
                candidate=line[start:end].rstrip()
                last_slash=max(candidate.rfind('\\'),candidate.rfind('/'))
                suffix=_FILE_SUFFIX.search(candidate,last_slash+1)
                end=start+(suffix.end() if suffix else len(candidate))
            if end>=match.end():
                yield line_number,start,end


def open_windows_path(value):
    if sys.platform!='win32' or not _DRIVE_PATH_START.match(value):return False
    if re.search(r'[\x00-\x1f:*?"<>|]',value[2:]):return False
    try:
        path=Path(value).resolve(strict=True)
        if not re.fullmatch(r'[A-Za-z]:',path.drive):return False
        if path.is_dir():
            os.startfile(path)
        elif path.is_file():
            # Unrecognized file types can dispatch scripts or shortcuts through the shell.
            os.startfile(path if path.suffix.lower() in _DIRECT_OPEN_PATH_EXTENSIONS else path.parent)
        else:
            return False
    except (OSError,RuntimeError,ValueError):
        return False
    return True


def save_grb_path(document):
    name=document.get('file_name')
    directory=document.get('path')
    if not name or not directory:return None
    path=Path(directory)/name
    return path if path.is_absolute() and path.suffix.lower()=='.grb' else None


ATTACHMENT_SIZE=(76,64)
ATTACHMENT_COLUMN=86


from dwg_exchange import is_dwg
from step_stock_edit import is_step


def attachment_image(path):
    if is_step(path) or is_dwg(path):return None
    try:
        with Image.open(path) as original:
            image=ImageOps.exif_transpose(original)
            image.thumbnail(ATTACHMENT_SIZE,Image.Resampling.LANCZOS)
            return image.convert('RGBA')
    except (OSError,ValueError,Image.DecompressionBombError):
        return None


def layout_attachments(panel,width):
    columns=max(1,width//ATTACHMENT_COLUMN)
    for index,tile in enumerate(panel.winfo_children()):
        row,column=divmod(index,columns)
        tile.grid(row=row,column=column,sticky='nw',padx=(0,4),pady=(0,3))


@lru_cache(maxsize=4)
def attachment_control_overlay(size,remove):
    scale=8
    pixels=size*scale
    inset=scale//2
    overlay=Image.new('RGBA',(pixels,pixels))
    pen=ImageDraw.Draw(overlay)
    pen.rounded_rectangle((inset,inset,pixels-1-inset,pixels-1-inset),
                          radius=6*scale,fill=(12,16,23,175))
    if remove:
        near=7*scale
        far=pixels-1-near
        stroke=6
        diagonal=Image.new('L',overlay.size)
        ImageDraw.Draw(diagonal).polygon(
            ((near-stroke,near+stroke),(near+stroke,near-stroke),
             (far+stroke,far-stroke),(far-stroke,far+stroke)),fill=255)
        cross=ImageChops.lighter(diagonal,ImageOps.mirror(diagonal))
        cross=ImageChops.lighter(cross,ImageOps.flip(cross))
        overlay.paste('white',mask=cross)
    else:
        center=(pixels-1)/2
        upper=[(center+7*scale*(2*t-1),center-4*scale*sin(pi*t))
               for t in (step/32 for step in range(33))]
        lower=[(x,2*center-y) for x,y in reversed(upper)]
        pen.line(upper+lower,fill='white',width=10,joint='curve')
        radius=2*scale
        pen.ellipse((center-radius,center-radius,center+radius,center+radius),fill='white')
    return overlay.resize((size,size),Image.Resampling.LANCZOS)


class AttachmentPreview(ttk.Frame):
    control_size=24
    control_gap=5

    def __init__(self,parent,path,open_image,palette,*,remove_image=None,backdrop='bg',details=False):
        super().__init__(parent,style=('ChatSurface.TFrame' if backdrop=='surface' else 'Attachment.TFrame') if details else 'TFrame')
        self.backdrop=backdrop
        self.image=attachment_image(path)
        exchange='STEP' if is_step(path) else 'DWG' if is_dwg(path) else 'PDF' if path.suffix.lower()=='.pdf' else ''
        filename=path.name[:10]
        label=(exchange if details else exchange+'\n'+filename) if exchange else filename
        self.thumbnail=tk.Button(self,text=label,compound='center',command=open_image,
                                 bd=0,relief='flat',highlightthickness=0,padx=0,pady=0)
        if details:self.thumbnail.pack(side='left',padx=(0,9))
        else:self.thumbnail.pack()
        self.caption=None
        if details:
            name=path.name
            try:
                with Image.open(path) as original:
                    info=f'{original.format} · {original.width} × {original.height}'
            except (OSError,ValueError,Image.DecompressionBombError):
                info=path.suffix.lstrip('.').upper()
            self.caption=tk.Label(self,text=name+'\n'+info,font=('Segoe UI',9),
                                  anchor='w',justify='left',wraplength=154,padx=0,pady=0)
            self.caption.pack(side='left',fill='x',expand=True)
            self.caption.bind('<Configure>',lambda event:self.caption.configure(wraplength=max(1,event.width)),add='+')
            with_hint(self.caption,path.name)
        self.controls=[]
        actions=[('Путь к файлу '+exchange if exchange in ('STEP','DWG') else 'Открыть вложение',open_image)]
        if remove_image is not None:actions.append(('Убрать вложение',remove_image))
        for hint,command in actions:
            button=tk.Button(self,text=hint,command=command,bd=0,relief='flat',highlightthickness=0,padx=0,pady=0,
                             cursor='hand2')
            self.controls.append(with_hint(button,hint))
        for widget in (self,self.thumbnail,*self.controls):
            widget.bind('<Enter>',self.show_controls,add='+')
            widget.bind('<Leave>',self.schedule_hide,add='+')
            widget.bind('<FocusIn>',self.show_controls,add='+')
            widget.bind('<FocusOut>',self.schedule_hide,add='+')
        self.apply_palette(palette)

    def destroy(self):
        super().destroy()
        for widget in (self.thumbnail,*self.controls):
            widget.photo=None

    def control_position(self,index):
        width,height=ATTACHMENT_SIZE
        size=self.control_size
        count=len(self.controls)
        x=(width-(count*size+(count-1)*self.control_gap))//2
        return x+index*(size+self.control_gap),(height-size)//2

    def apply_palette(self,palette):
        width,height=ATTACHMENT_SIZE
        backdrop=Image.new('RGBA',ATTACHMENT_SIZE,palette[self.backdrop])
        if self.image is not None:
            backdrop.alpha_composite(self.image,((width-self.image.width)//2,(height-self.image.height)//2))
        if self.caption is not None:
            self.caption.configure(bg=palette[self.backdrop],fg=palette['fg'])
        self.thumbnail.photo=ImageTk.PhotoImage(backdrop,master=self)
        self.thumbnail.configure(image=self.thumbnail.photo,foreground=palette['fg'],
                                 text=self.thumbnail.cget('text') if self.image is None else '')

        size=self.control_size
        for index,button in enumerate(self.controls):
            x,y=self.control_position(index)
            background=backdrop.crop((x,y,x+size,y+size))
            overlay=attachment_control_overlay(size,remove=index==1)
            button.photo=ImageTk.PhotoImage(Image.alpha_composite(background,overlay),master=self)
            button.configure(image=button.photo)

    def show_controls(self,_event):
        for index,button in enumerate(self.controls):
            x,y=self.control_position(index)
            button.place(x=x,y=y,width=self.control_size,height=self.control_size)

    def schedule_hide(self,_event):
        self.after_idle(self.hide_controls)

    def hide_controls(self):
        if not self.winfo_exists():return
        x,y=self.winfo_pointerxy()
        inside=(0<=x-self.winfo_rootx()<self.winfo_width() and
                0<=y-self.winfo_rooty()<self.winfo_height())
        if not inside and str(self.tk.call('focus')) not in tuple(map(str,(self.thumbnail,*self.controls))):
            for button in self.controls:button.place_forget()


def with_hint(widget,hint):
    root=widget.winfo_toplevel()
    pending=None

    def hide(_event=None):
        nonlocal pending
        if pending is not None:
            widget.after_cancel(pending)
            pending=None
        tooltip=getattr(root,'button_tooltip',None)
        if tooltip is not None and tooltip.winfo_exists() and tooltip.owner is widget:
            tooltip.place_forget()
            tooltip.owner=None

    def show():
        nonlocal pending
        pending=None
        if not widget.winfo_ismapped():return
        tooltip=getattr(root,'button_tooltip',None)
        if tooltip is None:
            tooltip=root.button_tooltip=ttk.Label(root,style='Tooltip.TLabel')
        tooltip.owner=widget
        tooltip.configure(text=hint() if callable(hint) else hint)
        width,height=tooltip.winfo_reqwidth(),tooltip.winfo_reqheight()
        x=widget.winfo_rootx()-root.winfo_rootx()+(widget.winfo_width()-width)//2
        top=widget.winfo_rooty()-root.winfo_rooty()
        y=top+widget.winfo_height()+5
        if y+height>root.winfo_height():y=top-height-5
        tooltip.place(x=max(4,min(x,root.winfo_width()-width-4)),y=max(0,y))
        tooltip.lift()

    def enter(_event):
        nonlocal pending
        hide()
        pending=widget.after(350,show)

    widget.bind('<Enter>',enter,add='+')
    for sequence in ('<Leave>','<Button-1>','<Unmap>','<Destroy>'):
        widget.bind(sequence,hide,add='+')
    return widget


def rounded_asset(master,width,height,radius,fill,outline=None,*,scale=4,background=None):
    padding=scale//2
    image=Image.new('RGBA',(width*scale,height*scale))
    ImageDraw.Draw(image).rounded_rectangle(
        (padding,padding,width*scale-padding-1,height*scale-padding-1),
        radius=max(0,min(radius,(width-1)/2,(height-1)/2))*scale,
        fill=fill,outline=outline,width=scale)
    image=image.resize((width,height),Image.Resampling.LANCZOS)
    if background:
        backdrop=Image.new('RGB',image.size,background)
        backdrop.paste(image,mask=image.getchannel('A'))
        image=backdrop
    return ImageTk.PhotoImage(image,master=master)


def draw_round_background(canvas,width,height,radius,fill,outline,background):
    if width<3 or height<3:return
    settings=(width,height,radius,fill,outline,background)
    if getattr(canvas,'round_settings',None)==settings:return
    previous=canvas.find_withtag('shape')
    canvas.round_settings=settings
    canvas.round_image=rounded_asset(canvas,width,height,radius,fill,outline,
                                    scale=4 if width*height<250000 else 2,background=background)
    if previous:canvas.itemconfigure(previous[0],image=canvas.round_image)
    else:
        canvas.create_image(0,0,image=canvas.round_image,anchor='nw',tags='shape')
        canvas.tag_lower('shape')


def button_icon(master,symbol,color):
    size=20 if symbol=="⚙" else 16
    scale=4
    image=Image.new('RGBA',(size*scale,size*scale))
    pen=ImageDraw.Draw(image)

    def line(*points):
        pen.line([(x*scale,y*scale) for x,y in points],fill=color,width=6,joint='curve')

    if symbol=='◐':
        pen.ellipse((12,12,52,52),outline=color,width=6)
        pen.pieslice((12,12,52,52),90,270,fill=color)
    elif symbol=='☀':
        pen.ellipse((21,21,43,43),outline=color,width=5)
        for start,end in (((8,1.5),(8,4)),((8,12),(8,14.5)),((1.5,8),(4,8)),((12,8),(14.5,8)),
                          ((3.25,3.25),(5,5)),((11,11),(12.75,12.75)),
                          ((3.25,12.75),(5,11)),((11,5),(12.75,3.25))):
            line(start,end)
    elif symbol=='☾':
        pen.ellipse((9,7,55,56),fill=color)
        pen.ellipse((24,0,60,39),fill=(0,0,0,0))
    elif symbol=='×':
        line((4,4),(12,12))
        line((12,4),(4,12))
    elif symbol in ('−','+'):
        line((3,8),(13,8))
        if symbol=='+':line((8,3),(8,13))
    elif symbol=='↑':
        line((4,7),(8,3),(12,7))
        line((8,3),(8,13))
    elif symbol=='⚙':
        from math import cos, pi, sin
        center=size*scale/2
        points=[]
        for tooth in range(8):
            angle=tooth*pi/4
            for shift,radius in ((-.38,6.5),(-.23,6.5),(-.20,9),(.20,9),(.23,6.5),(.38,6.5)):
                points.append((center+radius*scale*cos(angle+shift),center+radius*scale*sin(angle+shift)))
        pen.polygon(points,fill=color)
        hole=3*scale
        pen.ellipse((center-hole,center-hole,center+hole,center+hole),fill=0)
    elif symbol=='✓':
        line((3,8),(6,11),(13,4))
    else:
        pen.rounded_rectangle((24,10,52,42),radius=5,outline=color,width=5)
        pen.rounded_rectangle((12,21,40,53),radius=5,fill=0,outline=color,width=5)
    return ImageTk.PhotoImage(image.resize((size,size),Image.Resampling.LANCZOS),master=master)


class RoundButton(tk.Canvas):
    def __init__(self,parent,text,command,primary=False,color=None,*,hint=None,width=None,backdrop='bg',outline='border',**kwargs):
        self.text=text;self.command=command;self.primary=primary;self.state=kwargs.pop('state','normal')
        self.color=color
        self.fill_key='button';self.backdrop=backdrop;self.outline=outline
        super().__init__(parent,height=34,width=width or max(65,len(text)*8+26),highlightthickness=0,takefocus=True,**kwargs)
        self.label_font=font.Font(root=self,family='Segoe UI',size=10)
        self.icons={};self.hovered=False;self.focused=False
        self.palette=PALETTES['dark'];self.bind('<Configure>',lambda e:self.paint())
        for sequence,flag,value in (('<Enter>','hovered',True),('<Leave>','hovered',False),
                                    ('<FocusIn>','focused',True),('<FocusOut>','focused',False)):
            self.bind(sequence,lambda e,k=flag,v=value:self.set_visual_state(k,v),add='+')
        self.bind('<Button-1>',lambda e:self.invoke());self.bind('<Return>',lambda e:self.invoke())
        self.bind('<space>',lambda e:self.invoke());self.paint()
        if hint:with_hint(self,hint)
    def destroy(self):
        super().destroy()
        self.icons.clear()
        self.round_image=None
        self.label_font=None

    def set_visual_state(self,flag,value):
        setattr(self,flag,value)
        self.paint()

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
        p=self.palette;self.delete('label');super().configure(bg=p[self.backdrop])
        width,height=self.winfo_width(),self.winfo_height()
        save=self.color=='save' and self.state!='disabled'
        fill=p['accent'] if self.primary else p['save'] if save else p[self.fill_key]
        interactive=self.state!='disabled'
        if interactive and self.hovered and not self.primary:fill=p['save_hover'] if save else p['button_hover']
        outline=p['focus'] if interactive and (self.focused or self.hovered) else p[self.outline]
        draw_round_background(self,width,height,17,fill,outline,p[self.backdrop])
        fg=p['muted'] if self.state=='disabled' else p['accent_fg'] if self.primary else p['save_fg'] if save else p.get(self.color,p['fg'])
        text=self.text
        center=width/2
        symbol,_,label=text.partition(' ')
        if symbol in ('◐','☀','☾','📌','×','−','+','⚙','⏏','↻','↑'):
            label_width=self.label_font.measure(label)
            x=center-(label_width+6)/2 if label else center
            if symbol in ('📌','⏏','↻'):
                self.create_text(x,height/2-1,text=symbol,fill=fg,font=('Segoe UI Symbol',11),tags='label')
            else:
                key=(symbol,fg)
                if key not in self.icons:self.icons[key]=button_icon(self,*key)
                self.create_image(x,height/2,image=self.icons[key],tags='label')
            center+=11
            text=label
        if text:
            budget=max(0,2*min(center,width-center)-12)
            if self.label_font.measure(text)>budget:
                limit=budget-self.label_font.measure('…')
                end=len(text)
                while end and self.label_font.measure(text[:end])>limit:
                    end-=1
                text=text[:end].rstrip()+'…' if limit>=0 else ''
            self.create_text(center,height/2-1,text=text,fill=fg,font=self.label_font,tags='label')

class DocumentButton(RoundButton):
    def __init__(self,parent,command,*,hint):
        self.name_font=font.Font(root=parent,family='Segoe UI',size=10,weight='bold')
        self.detail_font=font.Font(root=parent,family='Segoe UI',size=8)
        super().__init__(parent,'Выбрать документ',command,width=125,backdrop='document',hint=hint)

    def paint(self):
        p=self.palette
        width,height=self.winfo_width(),self.winfo_height()
        self.delete('label')
        tk.Canvas.configure(self,bg=p['document'])
        enabled=self.state!='disabled'
        fill=p['hover'] if self.hovered and enabled else p['document']
        outline=p['focus'] if self.focused and enabled else p['document']
        draw_round_background(self,width,height,9,fill,outline,p['document'])
        title,_,detail=self.text.partition(' · ')

        def fit(text,typeface):
            available=width-40
            if typeface.measure(text)<=available:return text
            while text and typeface.measure(text+'…')>available:text=text[:-1]
            return text+'…' if text else ''

        self.create_text(15,height/2,text='◇',fill=p['muted'],font=('Segoe UI Symbol',12),tags='label')
        self.create_text(31,2 if detail else height/2,text=fit(title,self.name_font),
                         anchor='nw' if detail else 'w',fill=p['fg'] if enabled else p['muted'],
                         font=self.name_font,tags='label')
        if detail:
            self.create_text(31,height-16,text=fit(detail,self.detail_font),anchor='nw',
                             fill=p['muted'],font=self.detail_font,tags='label')


class Card(tk.Canvas):
    def __init__(self,parent,*,padding=(12,10),outline='border',radius=PANEL_RADIUS,backdrop='bg',stretch=False,**kw):
        super().__init__(parent,highlightthickness=0,**kw)
        self.padding=padding;self.outline=outline;self.radius=radius
        self.backdrop=backdrop;self.stretch=stretch
        self.inner=tk.Frame(self);self.window=self.create_window(*padding,window=self.inner,anchor='nw')
        self.palette=PALETTES['dark'];self.fill_key='surface'
        self.bind('<Configure>',self.layout);self.inner.bind('<Configure>',self.layout)
    def layout(self,event=None):
        padx,pady=self.padding
        width=max(2*padx+1,self.winfo_width())
        if self.stretch:
            height=max(2*pady+1,self.winfo_height())
            self.itemconfigure(self.window,width=width-2*padx,height=height-2*pady)
        else:
            height=self.inner.winfo_reqheight()+2*pady
            self.itemconfigure(self.window,width=width-2*padx)
            if self.winfo_reqheight()!=height:self.configure(height=height)
        p=self.palette
        if self.outline:
            draw_round_background(self,width,height,self.radius,p[self.fill_key],p[self.outline],p[self.backdrop])
        self.configure(bg=p[self.backdrop]);self.inner.configure(bg=p[self.fill_key])

    def destroy(self):
        super().destroy()
        self.round_image=None


class SentAttachment(Card):
    def __init__(self,parent,path,open_image,palette,backdrop):
        super().__init__(parent,padding=(8,6),radius=12,backdrop=backdrop)
        self.preview=AttachmentPreview(self.inner,path,open_image,palette,backdrop='surface',details=True)
        self.preview.pack(fill='x')
        self.apply_palette(palette)

    def apply_palette(self,palette):
        self.palette=palette
        self.preview.apply_palette(palette)
        self.layout()


class MessageText(tk.Text):
    def __init__(self,parent,transcript,*,height=None,link_paths=False):
        super().__init__(parent,wrap='word',height=height or 1,width=1,state='disabled',
                         font=('Consolas',9) if height else ('Segoe UI',10),bd=0,highlightthickness=0,
                         padx=0,pady=0,exportselection=False,takefocus=True,cursor='xterm')
        self.transcript=transcript
        self.auto_height=height is None
        self.last_width=None
        self.fit_job=None
        self.fit_lines=None
        self.attachment_paths=()
        self.link_paths=link_paths
        self.local_path_press=None
        if link_paths:
            self.tag_configure('local_path_dash',underline=True)
            self.tag_bind('local_path','<Enter>',lambda _event:self.configure(cursor='hand2'))
            self.tag_bind('local_path','<Leave>',lambda _event:self.configure(cursor='xterm'))
            self.tag_bind('local_path','<ButtonPress-1>',self.press_local_path)
            self.bind('<ButtonRelease-1>',self.release_local_path,add='+')
            self.tag_raise('sel')
        if self.auto_height:self.bind('<Configure>',self.width_changed)
        self.bind('<Button-1>',lambda e:self.focus_set(),add='+')
        self.bind('<<Copy>>',self.copy_selection)
        self.bind('<Control-Insert>',self.copy_selection)
        self.bind('<Control-KeyPress>',self.keyboard_shortcut)
        self.bind('<Button-3>',self.copy_menu)

    def value(self):
        return self.get('1.0','end-1c')

    def replace(self,value):
        old=self.value()
        if value==old:return
        selection=self.tag_ranges('sel')
        prefix_end=0
        if selection:
            prefix_end=len(self.get('1.0',selection[1]))
        position=self.yview()[0]
        self.configure(state='normal')
        if value.startswith(old):
            self.insert('end-1c',value[len(old):])
        else:
            self.delete('1.0','end')
            self.insert('1.0',value)
        if self.link_paths:self.mark_local_paths(value)
        self.configure(state='disabled')
        if selection and value[:prefix_end]==old[:prefix_end]:
            self.tag_remove('sel','1.0','end')
            self.tag_add('sel',*selection)
        if self.auto_height:self.schedule_resize()
        else:self.yview_moveto(position)

    def mark_local_paths(self,value):
        self.tag_remove('local_path','1.0','end')
        self.tag_remove('local_path_dash','1.0','end')
        lines=value.split('\n')
        for number,start,end in windows_path_ranges(value):
            line=lines[number-1]

            def at(column):
                return f'{number}.{self.tk.call("string","length",line[:column])}'

            self.tag_add('local_path',at(start),at(end))
            # Tk text tags have no dashed underline. Alternate two underlined glyphs with a gap.
            marks=[at(column) for offset in range(start,end,3) for column in (offset,min(offset+2,end))]
            self.tag_add('local_path_dash',*marks)

    def local_path_at(self,event):
        index=self.index(f'@{event.x},{event.y}')
        if 'local_path' in self.tag_names(index):
            span=self.tag_prevrange('local_path',f'{index} +1 chars')
            if span:return self.get(*span)
        return None

    def press_local_path(self,event):
        if value:=self.local_path_at(event):
            self.local_path_press=(event.x,event.y,value)

    def release_local_path(self,event):
        press=self.local_path_press
        self.local_path_press=None
        if press and abs(event.x-press[0])<=4 and abs(event.y-press[1])<=4 and self.local_path_at(event)==press[2]:
            if not open_windows_path(press[2]):self.bell()

    def width_changed(self,event):
        if event.width!=self.last_width:
            self.last_width=event.width
            self.schedule_resize()

    def schedule_resize(self):
        if self.fit_job is None:self.fit_job=self.winfo_toplevel().after_idle(self.fit_height)

    def fit_height(self):
        self.fit_job=None
        if not self.winfo_exists() or self.winfo_width()<=1:return
        lines=self.tk.call(self._w,'count','-update','-displaylines','1.0','end')
        height=max(1,int(lines))
        if self.fit_lines:self.fit_lines(height)
        elif int(self.cget('height'))!=height:self.configure(height=height)

    def destroy(self):
        if self.fit_job is not None:self.winfo_toplevel().after_cancel(self.fit_job)
        super().destroy()

    def copy_selection(self,event=None):
        if selection:=self.tag_ranges('sel'):
            self.transcript.copy(self.get(*selection))
        return 'break'

    def keyboard_shortcut(self,event):
        key=event.keysym.lower()
        if sys.platform=='win32':
            key={0x41:'a',0x43:'c'}.get(event.keycode,key)
        if key=='c':return self.copy_selection()
        if key=='a':
            self.tag_add('sel','1.0','end-1c')
            return 'break'

    def copy_menu(self,event):
        menu=tk.Menu(self,tearoff=False)
        menu.add_command(label='Копировать выделенное',command=self.copy_selection,
                         state='normal' if self.tag_ranges('sel') else 'disabled')
        menu.add_command(label='Копировать весь текст',command=lambda:self.transcript.copy(self.value()))
        try:menu.tk_popup(event.x_root,event.y_root)
        finally:menu.grab_release()


class Transcript(tk.Frame):
    MAX_DETAILS_HEIGHT=12000
    SCROLLBAR_WIDTH=13

    def __init__(self,parent,details,retry,clarify,setup_paste,approve,passport,open_attachment,choose_document,save_model):
        super().__init__(parent)
        self.palette=PALETTES['dark']
        self.viewport=tk.Frame(self);self.viewport.pack(fill='both',expand=True)
        self.canvas=tk.Canvas(self.viewport,highlightthickness=0,yscrollincrement=24);self.canvas.pack(side='left',fill='both',expand=True,padx=(0,self.SCROLLBAR_WIDTH))
        self.scroll=ttk.Scrollbar(self.viewport,orient='vertical',command=self.scroll_to)
        self.fade=ScrollFade(self.canvas)
        self.canvas.configure(yscrollcommand=self.update_scrollbar)
        self.canvas.bind('<Map>',self.refresh_fade)
        self.canvas.bind('<Unmap>',self.refresh_fade)
        self.content=tk.Frame(self.canvas);self.window=self.canvas.create_window(0,0,window=self.content,anchor='nw')
        self.canvas.bind('<Configure>',self.resize);self.content.bind('<Configure>',self.changed)
        self.rows={};self.details=details;self.retry=retry;self.follow=True
        self.clarify=clarify;self.setup_paste=setup_paste
        self.approve=approve
        self.passport=passport
        self.open_attachment=open_attachment
        self.choose_document=choose_document
        self.save_model=save_model
        self.stage_font=font.Font(root=self,font=('Segoe UI',9))
        self.message_font=font.Font(root=self,font=('Segoe UI',10))
        self.wheel_delta=0
        self.pinned_id=None
        self.pinned_card=None
        self.pinned_progress=None
        self.pinned_plan_expanded=False
        self.clipboard_icons={}
        self.virtual_details={}
        self.details_scroll_job=None
        self.bind_wheel(self)

    def destroy(self):
        if self.details_scroll_job is not None:
            self.after_cancel(self.details_scroll_job)
            self.details_scroll_job=None
        self.virtual_details.clear()
        super().destroy()
        self.clipboard_icons.clear()
        self.message_font=None
        self.stage_font=None

    def bind_wheel(self,widget):
        widget.bind('<MouseWheel>',self.wheel)
        for child in widget.winfo_children():self.bind_wheel(child)

    def scroll_to(self,*args):
        self.canvas.yview(*args)
        self.follow=self.canvas.yview()[1]>=1-1e-9

    def update_scrollbar(self,first,last):
        self.scroll.set(first,last)
        overflowing=float(first)>0 or float(last)<1
        if overflowing and not self.scroll.winfo_manager():
            self.scroll.place(relx=1,relheight=1,width=self.SCROLLBAR_WIDTH,anchor='ne')
        elif not overflowing and self.scroll.winfo_manager():
            self.scroll.place_forget()
        self.refresh_fade()
        self.schedule_details_scroll()

    def refresh_fade(self,_event=None):
        self.fade.show(self.canvas.yview()[0]>0,ImageColor.getrgb(self.palette['bg']))

    def wheel(self,e):
        self.wheel_delta+=e.delta
        steps=int(self.wheel_delta/120)
        if steps:
            self.wheel_delta-=120*steps
            self.scroll_to('scroll',-steps*3,'units')
        return 'break'
    def changed(self,e=None):
        bounds=self.canvas.bbox(self.window)
        if bounds is None:return
        _,_,width,bottom=bounds
        self.canvas.configure(scrollregion=(0,0,width,max(bottom,self.canvas.winfo_height())))
        if self.follow:
            self.canvas.yview_moveto(1)
    def resize(self,e=None):
        self.canvas.itemconfigure(self.window,width=self.canvas.winfo_width())
        self.changed()
        self.refresh_fade()
        self.schedule_details_scroll()
    def copy(self,text):
        if text:
            self.clipboard_clear()
            self.clipboard_append(text)

    def copy_icon(self,checked):
        color=self.palette['done' if checked else 'muted']
        key=(checked,color)
        if key not in self.clipboard_icons:
            self.clipboard_icons[key]=button_icon(self,'✓' if checked else 'copy',color)
        return self.clipboard_icons[key]

    def copy_button(self,parent,label,content,*,backdrop='surface'):
        style={'surface':'Copy.TButton','bg':'Plain.Copy.TButton'}[backdrop]
        button=ttk.Button(parent,text=label,image=self.copy_icon(False),
                          style=style)
        window=self.winfo_toplevel()
        reset=None
        def invoke():
            nonlocal reset
            self.copy(content())
            button.configure(text='Скопировано',image=self.copy_icon(True))
            if reset is not None:window.after_cancel(reset)
            reset=window.after(1400,restore)
        def restore():
            nonlocal reset
            reset=None
            if button.winfo_exists():button.configure(text=label,image=self.copy_icon(False))
        button.configure(command=invoke)
        return with_hint(button,label)

    def overlay_copy(self,button,anchor,watch=(),*,relx=1,rely=1,x=-2,y=1,button_anchor='ne'):
        # Place uses the message's geometry without contributing to its requested size.
        window=self.winfo_toplevel()
        hide_job=None
        def cancel_hide():
            nonlocal hide_job
            if hide_job is not None:
                window.after_cancel(hide_job)
                hide_job=None
        def hide():
            nonlocal hide_job
            hide_job=None
            if button.winfo_exists():
                button.place_forget()
        def leave(event):
            nonlocal hide_job
            cancel_hide()
            hide_job=window.after(180,hide)
        def show(event):
            cancel_hide()
            button.place(in_=anchor,relx=relx,rely=rely,x=x,y=y,anchor=button_anchor)
            button.lift()
        for widget in (anchor,*watch):
            widget.bind('<Enter>',show,add='+')
            widget.bind('<Leave>',leave,add='+')
        button.bind('<Enter>',lambda e:cancel_hide(),add='+')
        button.bind('<Leave>',leave,add='+')
        button.bind('<Destroy>',lambda e:cancel_hide(),add='+')

    def clear(self):
        self.virtual_details.clear()
        self.pin_task(None)
        for child in self.content.winfo_children():child.destroy()
        self.rows={};self.follow=True;self.wheel_delta=0

    def pin_task(self,task):
        key=task.id if task is not None and task.finished is None else None
        if key==self.pinned_id:return
        if self.pinned_card is not None:
            self.pinned_progress['progress'].stop()
            self.pinned_card.destroy()
        self.pinned_id=key
        self.pinned_card=self.pinned_progress=None
        self.pinned_plan_expanded=False
        if key is not None:
            card=self.pinned_card=Card(self,padding=(8,6),radius=15)
            card.palette=self.palette
            card.pack(fill='x',padx=(12,24),pady=(0,5),before=self.viewport)
            row=self.pinned_progress=self.create_progress(card.inner)
            row['toggle']=ttk.Button(row['progress_panel'],style='ProgressToggle.TButton',
                                     command=self.toggle_pinned_plan)
            row['toggle'].pack(fill='x',before=row['answer'])
            self.bind_wheel(row['toggle'])
            self.style_progress(self.pinned_progress,self.palette)
            self.bind_wheel(card)

    def create_progress(self,parent):
        panel=ttk.Frame(parent,style='ChatSurface.TFrame')
        panel.pack(fill='x')
        status=MessageText(panel,self,link_paths=True)
        status.pack(fill='x')
        plan=tk.Frame(panel);plan.pack(fill='x',pady=(6,2))
        title=tk.Label(plan,text='План работы',anchor='w',font=('Segoe UI',9,'bold'))
        title.pack(fill='x')
        bar=ttk.Progressbar(panel,style='Chat.Horizontal.TProgressbar',length=100)
        bar.pack(fill='x',pady=(5,2))
        caption=tk.Label(panel,anchor='w',font=('Segoe UI',9))
        return dict(progress_panel=panel,answer=status,text=None,plan=plan,plan_title=title,stages={},
                    progress=bar,progress_text=caption,progress_mode=None,passport_link=None)

    def toggle_pinned_plan(self):
        row=self.pinned_progress
        if row is None or 'last_render' not in row:return
        self.pinned_plan_expanded=not self.pinned_plan_expanded
        self.render_progress(row,*row['last_render'])

    def render_progress(self,row,task,busy):
        text=task.render(include_plan=False,include_reply=False,include_prompt=False).strip()
        if toggle:=row.get('toggle'):
            row['last_render']=(task,busy)
            stages=list(task.stage_rows())
            done=sum(state=='done' for _,_,state,_ in stages)
            current=next((label for _,label,state,_ in stages if state in ('active','failed')),None)
            headline,_,text=text.partition('\n')
            label=f'{headline} · {done}/{len(stages)}'
            activity=task.active_work()
            if activity:label+=f' · {activity}'
            elif current:label+=f' · {current}'
            toggle.configure(text=label+('  ▴' if self.pinned_plan_expanded else '  ▾'))
            show_details=bool(text) and (self.pinned_plan_expanded or task.warning or task.model_verification_warning)
            if show_details and not row['answer'].winfo_manager():
                row['answer'].pack(fill='x',after=toggle)
            elif not show_details:
                row['answer'].pack_forget()
            if self.pinned_plan_expanded and not row['plan'].winfo_manager():
                row['plan'].pack(fill='x',pady=(6,2),before=row['progress'])
            elif not self.pinned_plan_expanded:
                row['plan'].pack_forget()
        if row['text']!=text:row['answer'].replace(text);row['text']=text
        self.update_plan(row,task,busy)

    def message_card(self,parent,role,*,nested=False):
        if nested:
            card=(Card(parent,outline='reply_border',radius=PANEL_RADIUS) if role=='user' else
                  Card(parent,padding=(0,0),outline=None))
        else:
            card=Card(parent,radius=PANEL_RADIUS)
        card.fill_key='user' if role=='user' else 'bg'
        text=MessageText(card.inner,self,link_paths=True)
        text.pack(fill='x')
        if nested and role=='assistant':
            copy=self.copy_button(self.content,'Скопировать',text.value,backdrop='bg')
            self.overlay_copy(copy,card,watch=(card.inner,text),relx=0,x=-1,y=0,button_anchor='se')
        else:
            copy=self.copy_button(parent.master if nested else parent,'Скопировать',text.value,backdrop='bg')
            self.overlay_copy(copy,card,watch=(card.inner,text))
        self.style_message(card,text,self.palette)
        self.bind_wheel(card)
        self.bind_wheel(copy)
        return card,text,copy

    @staticmethod
    def place_message(card,role,**order):
        is_user=role=='user'
        card.pack(anchor='e' if is_user else 'w',fill='none' if is_user else 'x',padx=(52,0) if is_user else (0,24),
                  pady=(0,8),**order)

    def replace_message(self,card,label,body,role,attachments=()):
        if body==label.value() and attachments==label.attachment_paths:return
        if role=='user':
            natural=max((self.message_font.measure(line) for line in body.splitlines()),default=0)
            if attachments:natural=max(natural,275)
            card.configure(width=max(64,min(1200,natural+2*card.padding[0]+4)))
        label.replace(body)
        if attachments!=label.attachment_paths:
            label.attachment_paths=attachments
            self.update_attachment_previews(card,attachments)

    def update_attachment_previews(self,card,attachments):
        if hasattr(card,'attachment_previews'):
            card.attachment_previews.destroy()
            card.attachment_link.destroy()
        if not attachments:return
        link=card.attachment_link=ttk.Label(card.inner,text='[STEP]' if is_step(attachments[0]) else '[DWG]' if is_dwg(attachments[0])
                       else f'[картинок: {len(attachments)}]',
                                           style='AttachmentLink.TLabel',takefocus=True,cursor='hand2')
        def open_images(event):
            if len(attachments)==1:
                self.open_attachment(attachments[0])
            else:
                menu=tk.Menu(link,tearoff=False)
                for i,path in enumerate(attachments,1):
                    menu.add_command(label=f'{i}. {path.name}',
                                     command=lambda selected=path:self.open_attachment(selected))
                try:menu.tk_popup(link.winfo_rootx(),link.winfo_rooty()+link.winfo_height())
                finally:menu.grab_release()
            return 'break'
        for sequence in ('<Button-1>','<Return>','<space>'):
            link.bind(sequence,open_images)
        with_hint(link,'Открыть вложения')
        link.pack(anchor='w',pady=(4,0))
        self.bind_wheel(link)
        panel=card.attachment_previews=ttk.Frame(card.inner,style='Attachment.TFrame')
        for path in attachments:
            tile=SentAttachment(panel,path,lambda selected=path:self.open_attachment(selected),
                                self.palette,card.fill_key)
            tile.pack(fill='x',pady=(0,4))
            self.bind_wheel(tile)
        panel.pack(fill='x',pady=(4,0))
        self.bind_wheel(panel)

    def update_task(self,task,busy=False,approval=None):
        if task.id not in self.rows:
            frame=tk.Frame(self.content);frame.pack(fill='x',padx=12,pady=(8,12))
            user,ulabel,user_copy=self.message_card(frame,'user')
            self.replace_message(user,ulabel,task.prompt,'user',task.attachments.get(None,()))
            self.place_message(user,'user')
            progress_card=Card(frame,radius=26)
            tracker=self.create_progress(progress_card.inner)
            answer=Card(frame,outline=None);answer.fill_key='bg'
            answer.pack(anchor='w',fill='x',padx=(0,24))
            dialogue=tk.Frame(answer.inner);dialogue.pack(fill='x')
            retry=ttk.Button(answer.inner,text='Восстановить запрос',command=lambda k=task.id:self.retry(k))
            retry_hints={'Восстановить запрос':'Вернуть исходный текст и вложения в поле ввода',
                         'Продолжить в документе':'Сверить журнал и продолжить в исходном документе',
                         'Проверить документ':'Проверить модель в T-FLEX',
                         'Открыть отчёт повтора':'Открыть папку попытки',
                         'Выбрать пакет заново':'Указать исправный replay.json'}
            with_hint(retry,lambda:retry_hints[retry.cget('text')])
            footer=ttk.Frame(answer.inner);footer.pack(fill='x')
            link=tk.Label(footer,text='Подробнее',cursor='hand2',font=('Segoe UI',9),takefocus=True)
            link.pack(side='left');link.bind('<Button-1>',lambda e,k=task.id:self.details(k))
            link.bind('<Return>',lambda e,k=task.id:self.details(k))
            with_hint(link,lambda:'Показать журнал' if link.cget('text')=='Подробнее' else 'Свернуть журнал')
            answer_copy=self.copy_button(footer,'Скопировать',lambda:task.render(include_prompt=False).strip(),
                                         backdrop='bg')
            self.overlay_copy(answer_copy,footer,watch=(link,),rely=0,y=0)
            self.bind_wheel(frame)
            self.rows[task.id]=dict(tracker,frame=frame,usercard=user,answercard=answer,user=ulabel,
                                    progress_card=progress_card,dialogue=dialogue,messages={},link=link,
                                    retry=retry,footer=footer,user_copy=user_copy,answer_copy=answer_copy,
                                    details_frame=None,details_text=None,clarification=None,approval=None,
                                    approval_key=None,passport_preview=None,save_panel=None,save_key=None)
            row=self.rows[task.id]
            row['failure_toggle']=with_hint(ttk.Button(progress_card.inner,style='Failure.Surface.TButton',
                command=lambda:self.toggle_failed_progress(row,task)), 'Показать или свернуть причину сбоя')
            row['expanded_failure']=None
            self.apply_theme(self.palette);self.resize()
        row=self.rows[task.id]
        card=row['progress_card']
        if task.id==self.pinned_id:
            if card.winfo_manager():
                card.pack_forget()
                if row['progress_mode']=='indeterminate':row['progress'].stop();row['progress_mode']=None
            self.render_progress(self.pinned_progress,task,busy)
        else:
            if not card.winfo_manager():
                card.pack(fill='x',padx=(0,24),pady=(0,8),before=row['answercard'])
            self.render_progress(row,task,busy)
            self.layout_failed_progress(row,task)
        retry=row['retry']
        if task.failure or task.can_resume_build() or (task.replay and task.state=='Остановлено'):
            if task.replay:
                caption='Открыть отчёт повтора' if task.replay_report else 'Выбрать пакет заново'
            else:
                caption=('Досверить по чертежу' if task.can_resume_build()
                         and task.construction_checkpoint.get('prototype_pending_review') else
                         'Продолжить в документе' if task.can_resume_build() else
                         'Проверить документ' if task.cad_write_started else 'Восстановить запрос')
            retry.configure(text=caption,
                            state='disabled' if busy else 'normal')
            if not retry.winfo_manager():retry.pack(anchor='w',pady=(8,0),before=row['footer'])
        elif retry.winfo_manager():
            retry.pack_forget()
        self.update_dialogue(row,task)
        self.update_clarification(row,task)
        self.update_approval(row,approval)
        self.update_model_save(row,task,busy)
        if row['details_frame'] and row['details_frame'].winfo_manager():
            self.update_details(row,task)
        self.update_idletasks();self.changed()

    def toggle_failed_progress(self,row,task):
        row['expanded_failure']=None if row['expanded_failure']==task.finished else task.finished
        self.layout_failed_progress(row,task)
        self.update_idletasks()
        self.changed()

    def layout_failed_progress(self,row,task):
        toggle,body=row['failure_toggle'],row['progress_panel']
        failed=task.finished is not None and task.failure and task.state!='Остановлено'
        expanded=not failed or row['expanded_failure']==task.finished
        if failed:
            elapsed=int(task.elapsed(task.finished))
            toggle.configure(text=f'Неудачная попытка · {elapsed//60:02}:{elapsed%60:02}'+
                                  ('  ▴' if expanded else '  ▾'))
            if not toggle.winfo_manager():
                toggle.pack(fill='x',**({'before':body} if body.winfo_manager() else {}))
        else:
            toggle.pack_forget()
            row['expanded_failure']=None
        if expanded and not body.winfo_manager():
            body.pack(fill='x')
        elif not expanded:
            body.pack_forget()

    def update_dialogue(self,row,task):
        messages=row['messages']
        visible=[(key,role,text) for key,role,text in task.dialogue_messages() if text]
        current={key for key,_,_ in visible}
        for key in messages.keys()-current:
            card,_,copy=messages.pop(key)
            copy.destroy()
            card.destroy()
        panel=row['dialogue']
        for index,(key,role,text) in enumerate(visible):
            if key not in messages:messages[key]=self.message_card(panel,role,nested=True)
            card,label,_=messages[key]
            self.replace_message(card,label,text,role,task.attachments.get(key,()))
            if key==PASSPORT_ASSUMPTIONS:
                link=label.search('паспорте','1.0',stopindex='end',backwards=False)
                if link:
                    label.tag_add('passport_link',link,f'{link} +8 chars')
                    self.bind_passport_message_link(label,task.id)
            siblings=panel.pack_slaves()
            if index>=len(siblings) or siblings[index] is not card:
                card.pack_forget()
                siblings=panel.pack_slaves()
                self.place_message(card,role,**({'before':siblings[index]} if index<len(siblings) else {}))

    def bind_passport_message_link(self,label,task_id):
        if getattr(label,'passport_link_bound',False):return
        label.passport_link_bound=True

        def open_details(_event):
            self.passport(task_id,'assumptions')
            return 'break'
        label.tag_bind('passport_link','<Button-1>',open_details)
        label.tag_bind('passport_link','<Enter>',lambda _event:label.configure(cursor='hand2'))
        label.tag_bind('passport_link','<Leave>',lambda _event:label.configure(cursor='xterm'))
        label.bind('<Return>',open_details,add='+')

    def update_approval(self,row,approval):
        key,label,*options=approval if approval else (None,None)
        allow_all=bool(options and options[0])
        if row['approval_key']==key:return
        if row['approval'] is not None:
            row['approval'].destroy()
            row['approval']=None
        row['approval_key']=key
        if approval is None:return
        panel=ttk.Frame(row['answercard'].inner)
        question=ttk.Label(panel,text=label,wraplength=375)
        question.pack(fill='x',pady=(0,4))
        with_hint(ttk.Button(panel,text='Разрешить',command=lambda:self.approve(key,True)),
                  'Разрешить операцию').pack(side='left')
        if allow_all:
            with_hint(ttk.Button(panel,text='Разрешить все',command=lambda:self.approve(key,'all')),
                      'Разрешить операции этой задачи в закреплённой детали').pack(side='left',padx=(6,0))
        with_hint(ttk.Button(panel,text='Отмена',command=lambda:self.approve(key,False)),
                  'Отклонить операцию').pack(side='left',padx=(6,0))
        panel.pack(fill='x',pady=(8,0),before=row['footer'])
        self.bind_wheel(panel)
        row['approval']=panel

    def update_model_save(self,row,task,busy):
        key=(bool(task.save_offer),task.save_notice,busy)
        if row['save_key']==key:return
        row['save_key']=key
        if row['save_panel'] is not None:
            row['save_panel'].destroy()
            row['save_panel']=None
        if not (task.save_offer or task.save_notice):return
        panel=ttk.Frame(row['answercard'].inner)
        if task.save_notice:ttk.Label(panel,text=task.save_notice,wraplength=370).pack(fill='x',pady=(0,4))
        if task.save_offer:
            kind='чертёж' if task.requests_drawing() or task.save_offer.get('has_drawing') else 'модель'
            current=save_grb_path(task.save_offer)
            text=f'Сохранить {kind} в GRB?' if current is None else f'Сохранить изменения в «{current.name}»?'
            ttk.Label(panel,text=text,wraplength=280).pack(anchor='w',pady=(0,4))
            state='disabled' if busy else 'normal'
            if current:
                ttk.Button(panel,text='Сохранить изменения',state=state,
                           command=lambda:self.save_model(task.id,'current')).pack(anchor='w',pady=(0,4))
            ttk.Button(panel,text='Сохранить копию…' if current else 'Сохранить…',state=state,
                       command=lambda:self.save_model(task.id,'copy' if current else True)).pack(side='left')
            ttk.Button(panel,text='Позже',state=state,
                       command=lambda:self.save_model(task.id,False)).pack(side='left',padx=(6,0))
        panel.pack(fill='x',pady=(8,0),before=row['footer'])
        self.bind_wheel(panel)
        row['save_panel']=panel

    def update_clarification(self,row,task):
        form=row['clarification']
        if task.waiting_since is None:
            if form is not None:form.pack_forget()
            return
        mode='layout' if task.layout_choices else 'document' if task.needs_document else 'answer'
        proposal=task.proposed_reply() if mode=='answer' else ''
        key=(mode,task.question_id,proposal)
        if form is not None and form.key!=key:
            form.destroy()
            form=None
        if form is None:
            form=ttk.Frame(row['dialogue'])
            form.mode=mode
            form.key=key
            if mode=='layout':
                self.create_layout_choice(form,task)
            elif task.needs_document:
                form.select_button=with_hint(ttk.Button(form,text='Выбрать документ',
                                                        command=lambda:self.choose_document(task.id)),
                                             'Закрепить открытый документ за заданием')
                form.select_button.pack(anchor='w')
                form.error_label=ttk.Label(form,wraplength=370)
            else:
                manual=ttk.Frame(form) if proposal else form
                entry=ttk.Entry(manual)
                self.setup_paste(entry)
                def submit(event=None):
                    answer=entry.get().strip()
                    if answer and self.clarify(task.id,answer):entry.delete(0,'end')
                    return 'break'
                entry.bind('<Return>',submit)
                entry.pack(side='left',fill='x',expand=True)
                with_hint(ttk.Button(manual,text='Ответить',command=submit),
                          'Ответить на уточнение').pack(side='right',padx=(6,0))
                if proposal:
                    button=tk.Button(form,text=proposal,command=lambda:self.clarify(task.id,proposal),
                                     anchor='w',justify='left',relief='flat',bd=0,padx=10,pady=6,
                                     wraplength=260,cursor='hand2',takefocus=True)
                    form.reply_button=button
                    self.style_reply_button(button,self.palette)
                    button.bind('<Return>',lambda _event:button.invoke())
                    form.bind('<Configure>',lambda e:button.configure(wraplength=max(80,e.width-20)),add='+')
                    ttk.Label(form,text='Уточнение',font=('Segoe UI',9,'bold')).pack(anchor='w',pady=(0,3))
                    button.pack(fill='x')
                    ttk.Label(form,text='Или введите свой ответ').pack(anchor='w',pady=(6,2))
                    manual.pack(fill='x')
                form.entry=entry
            self.bind_wheel(form)
            row['clarification']=form
        if task.needs_document:
            form.select_button.configure(state='disabled' if task.selecting_document else 'normal')
            if task.document_error:
                form.error_label.configure(text=task.document_error)
                if not form.error_label.winfo_manager():form.error_label.pack(anchor='w',pady=(4,0))
            elif form.error_label.winfo_manager():form.error_label.pack_forget()
        if not form.winfo_manager():
            question=row['messages'].get(task.question_id)
            form.pack(fill='x',padx=(0,24),pady=(0,8),
                      **({'after':question[0]} if question else {}))
            (form.entry if mode=='answer' else form.winfo_children()[0]).focus_set()

    @staticmethod
    def style_reply_button(button,palette):
        button.configure(bg=palette['reply'],fg=palette['reply_fg'],activebackground=palette['reply_hover'],
                         activeforeground=palette['reply_fg'],highlightthickness=1,
                         highlightbackground=palette['border'],highlightcolor=palette['focus'])

    def create_layout_choice(self,form,task):
        choices={option['label']:option for option in task.layout_choices}
        selected=ttk.Combobox(form,state='readonly',values=tuple(choices),width=16)
        selected.current(0)
        selected.pack(anchor='w')
        with_hint(selected,'Формат листа и масштаб видов')
        sheet=tk.Canvas(form,height=136,highlightthickness=0)
        sheet.pack(fill='x',pady=4)

        def redraw(event=None):
            palette=self.palette
            option=choices[selected.get()]
            width=210 if option['sheet_format']=='A4' else 420
            scale=min(max(1,sheet.winfo_width()-10)/width,126/297)
            x0=(sheet.winfo_width()-width*scale)/2
            y0=5
            sheet.delete('all')
            sheet.configure(bg=palette['bg'])
            sheet.create_rectangle(x0,y0,x0+width*scale,y0+297*scale,
                                   fill=palette['surface'],outline=palette['muted'])
            for number,(x,y) in enumerate(option['positions'],1):
                cx,cy=x0+x*scale,y0+(297-y)*scale
                sheet.create_oval(cx-7,cy-7,cx+7,cy+7,fill=palette['accent'],outline='')
                sheet.create_text(cx,cy,text=str(number),fill=palette['accent_fg'],font=('Segoe UI',7,'bold'))

        sheet.bind('<Configure>',redraw)
        selected.bind('<<ComboboxSelected>>',redraw)
        form.layout_redraw=redraw
        ttk.Button(form,text='Применить',command=lambda:self.clarify(task.id,selected.get())).pack(side='left')
        ttk.Button(form,text='Отмена',command=lambda:self.clarify(task.id,'Отменить построение')).pack(side='left',padx=6)

    def update_plan(self,row,task,busy):
        p=self.palette
        panel=row['plan']
        stages=tuple(task.stage_rows())
        bar_state=task.progress()
        spinner=('◴' if task.waiting_since is not None else '◴◷◶◵'[int(time.monotonic()*6)%4]
                 if any(stage[2]=='active' for stage in stages) else '')
        passport_id=task.metrics.get('drawing_id') or task.metrics.get('drafting_id')
        appearance=(p,stages,bar_state,spinner,busy,passport_id,bool(task.model_passport))
        if row.get('plan_appearance')==appearance:return
        row['plan_appearance']=appearance
        for index,(key,label,state,duration) in enumerate(stages,1):
            if key not in row['stages']:
                stage=tk.Frame(panel,bg=p['surface'])
                icon=tk.Label(stage,width=2,font=('Segoe UI Symbol',10))
                title=tk.Label(stage,anchor='w',font=('Segoe UI',9))
                timer=tk.Label(stage,anchor='e',font=('Segoe UI',9))
                icon.pack(side='left');timer.pack(side='right');title.pack(side='left',fill='x',expand=True)
                self.bind_wheel(stage)
                row['stages'][key]=(stage,icon,title,timer)
            stage,icon,title,timer=row['stages'][key]
            sibling=panel.pack_slaves()
            if len(sibling)<=index or sibling[index] is not stage:
                stage.pack_forget()
                sibling=panel.pack_slaves()
                stage.pack(fill='x',**({'before':sibling[index]} if index<len(sibling) else {}))
            mark,color={'done':('✓',p['done']),'active':(spinner,p['accent']),
                        'waiting':('⏱',p['waiting']),'warning':('!',p['waiting']),
                        'failed':('!',p['close'])}[state]
            stage.configure(bg=p['surface'])
            icon.configure(text=mark,fg=color,bg=p['surface'])
            title.configure(text=label,fg=p['muted'] if state=='waiting' else p['fg'],bg=p['surface'])
            timer.configure(text=duration,fg=p['muted'],bg=p['surface'])
            if key=='passport':
                self.update_passport_link(row,task,stage,title,state=='done')
            elif key=='model_passport' and task.model_passport:
                button=row.get('model_passport_button')
                if button is None:
                    button=row['model_passport_button']=with_hint(ttk.Button(stage,text='Открыть паспорт модели',
                        style='Surface.TButton',command=lambda key=task.id:self.passport(key,'model')),
                        'Показать измерения и операции исходной ревизии')
                    self.bind_wheel(button)
                if not button.winfo_manager():
                    title.pack_forget()
                    button.pack(side='left')
        mode,maximum,value,caption=bar_state
        bar=row['progress']
        if mode!=row['progress_mode']:
            bar.stop()
            bar.configure(mode=mode)
            row['progress_mode']=mode
            if mode=='indeterminate':bar.start(16)
        if mode=='determinate':
            bar.configure(maximum=maximum,value=value)
        info=row['progress_text']
        if caption:
            info.configure(text=caption)
            if not info.winfo_manager():info.pack(fill='x',after=bar)
        elif info.winfo_manager():info.pack_forget()

    def update_passport_link(self,row,task,stage,title,done):
        link=row['passport_link']
        enabled=done and (task.metrics.get('drawing_id') or task.metrics.get('drafting_id'))
        if not enabled:
            if link is not None and link.winfo_manager():
                link.pack_forget()
                title.pack(side='left',fill='x',expand=True)
            return
        p=self.palette
        if link is None:
            first=self.stage_font.measure('Составление ')
            width=self.stage_font.measure('Составление паспорта')
            height=self.stage_font.metrics('linespace')
            link=tk.Canvas(stage,width=width+3,height=height+3,highlightthickness=0,
                           cursor='hand2',takefocus=True,bg=p['surface'])
            link.create_text(2,0,text='Составление ',font=self.stage_font,anchor='nw',tags='prefix')
            link.create_text(first+2,0,text='паспорта',font=self.stage_font,anchor='nw',tags='link')
            link.create_line(first+2,height,width+2,height,dash=(2,2),tags='link')
            def open_passport(event):
                self.passport(task.id)
                return 'break'
            for sequence in ('<Button-1>','<Return>','<space>'):
                link.bind(sequence,open_passport)
            with_hint(link,'Открыть паспорт чертежа')
            self.bind_wheel(link)
            row['passport_link']=link
        link.configure(bg=p['surface'])
        link.itemconfigure('prefix',fill=p['fg'])
        link.itemconfigure('link',fill=p['accent'])
        if not link.winfo_manager():
            title.pack_forget()
            link.pack(side='left')

    def toggle_passport(self,task,body,kind=None):
        row=self.rows[task.id]
        if row['passport_preview'] is not None:
            row['passport_preview'].destroy()
            row['passport_preview']=None
            if row.get('passport_kind')==kind:return
        frame=ttk.Frame(row['answercard'].inner,style='ChatSurface.TFrame')
        pane=ttk.Frame(frame,style='ChatSurface.TFrame');pane.pack(fill='x')
        text=MessageText(pane,self,height=12)
        text.configure(bg=self.palette['input'],fg=self.palette['fg'],selectbackground=self.palette['focus'])
        scroll=ttk.Scrollbar(pane,orient='vertical',command=text.yview,style='Surface.Vertical.TScrollbar')
        text.configure(yscrollcommand=scroll.set)
        text.replace(body)
        scroll.pack(side='right',fill='y');text.pack(side='left',fill='both',expand=True)
        with_hint(ttk.Button(frame,text='Скрыть паспорт',style='Surface.TButton',
                             command=lambda:self.toggle_passport(task,body,kind)),
                  'Свернуть паспорт').pack(anchor='e',pady=(6,0))
        frame.pack(fill='x',pady=(6,0))
        self.bind_wheel(frame)
        row['passport_preview']=frame
        row['passport_kind']=kind
        row['passport_text']=text
        self.update_idletasks();self.changed()
        top=frame.winfo_rooty()-self.content.winfo_rooty()
        self.scroll_to('moveto',top/max(1,self.content.winfo_height()))

    def toggle_details(self,task):
        row=self.rows[task.id]
        frame=row['details_frame']
        if frame and frame.winfo_manager():
            frame.pack_forget()
            self.virtual_details.pop(row['details_text'],None)
            row['link'].configure(text='Подробнее')
        else:
            if frame is None:
                frame=ttk.Frame(row['answercard'].inner,style='ChatSurface.TFrame')
                pane=ttk.Frame(frame,style='ChatSurface.TFrame')
                pane.pack(fill='x')
                text=MessageText(pane,self)
                text.configure(font=('Consolas',9))
                text.pack(fill='x')
                line_height=font.Font(root=self,font=text.cget('font')).metrics('linespace')
                text.fit_lines=lambda lines:self.fit_details(pane,text,lines,line_height)
                copy=self.copy_button(frame,'Скопировать подробности',text.value)
                self.overlay_copy(copy,pane,watch=(text,),rely=0,x=-2)
                self.bind_wheel(frame)
                row['details_frame']=frame
                row['details_text']=text
                row['details_copy']=copy
                row['details_content']=None
            frame.pack(fill='x',pady=(4,0))
            row['link'].configure(text='Скрыть подробности')
            self.style_details(row,self.palette)
            self.update_details(row,task)
            row['details_text'].schedule_resize()
        self.update_idletasks()
        self.changed()

    def fit_details(self,pane,text,lines,line_height):
        # On Windows a child window cannot be translated arbitrarily far offscreen.
        # Long logs share the chat scrollbar through a bounded space and a visible text slice.
        if lines*line_height<=self.MAX_DETAILS_HEIGHT:
            if text.winfo_manager()=='place':
                text.place_forget()
                pane.pack_propagate(True)
                text.pack(fill='x')
                text.yview_moveto(0)
            self.virtual_details.pop(text,None)
            if int(text.cget('height'))!=lines:text.configure(height=lines)
            return
        if text.winfo_manager()!='place':
            text.pack_forget()
            pane.configure(height=self.MAX_DETAILS_HEIGHT)
            pane.pack_propagate(False)
            text.place(x=0,y=0,relwidth=1,height=line_height)
        self.virtual_details[text]=(pane,lines,line_height)
        self.schedule_details_scroll()

    def schedule_details_scroll(self):
        if self.virtual_details and self.details_scroll_job is None:
            self.details_scroll_job=self.after_idle(self.scroll_details)

    def scroll_details(self):
        self.details_scroll_job=None
        viewport_top=self.canvas.winfo_rooty()
        viewport_bottom=viewport_top+self.canvas.winfo_height()
        for text,(pane,lines,line_height) in self.virtual_details.items():
            if not pane.winfo_ismapped():
                continue
            top=pane.winfo_rooty()
            height=pane.winfo_height()
            offset=max(0,viewport_top-top)
            visible=max(1,min(height-offset,viewport_bottom-top-offset))
            # Keep the final text line at the bottom when the chat reaches the end.
            travel=max(1,height-visible)
            progress=min(1,offset/travel)
            count=max(1,visible//line_height)
            first=round(progress*max(0,lines-count))
            text.place_configure(y=min(height-1,offset),height=visible)
            text.yview_moveto(first/lines)

    def update_details(self,row,task):
        content=task.detail_text()
        if content!=row['details_content']:
            row['details_text'].replace(content)
            row['details_content']=content

    @staticmethod
    def style_details(row,palette):
        if row['details_text'] is not None:
            row['details_text'].configure(bg=palette['input'],fg=palette['fg'],
                                          selectbackground=palette['pressed'])

    @staticmethod
    def style_progress(row,palette):
        row['answer'].configure(bg=palette['surface'],fg=palette['fg'],selectbackground=palette['focus'],
                                selectforeground=palette['fg'])
        row['answer'].tag_configure('local_path',foreground=palette['accent'])
        row['plan'].configure(bg=palette['surface'])
        for key in ('plan_title','progress_text'):
            row[key].configure(bg=palette['surface'],fg=palette['muted'])

    @staticmethod
    def style_message(card,text,palette):
        card.palette=palette;card.layout()
        text.configure(bg=palette[card.fill_key],fg=palette['fg'],selectbackground=palette['focus'],
                       selectforeground=palette['fg'])
        text.tag_configure('passport_link',foreground=palette['accent'],underline=True)
        text.tag_configure('local_path',foreground=palette['accent'])
        panel=getattr(card,'attachment_previews',None)
        if panel is not None and panel.winfo_exists():
            for preview in panel.winfo_children():preview.apply_palette(palette)

    def apply_theme(self,palette):
        self.palette=palette;self.configure(bg=palette['bg']);self.canvas.configure(bg=palette['bg']);self.content.configure(bg=palette['bg'])
        self.viewport.configure(bg=palette['bg'])
        self.refresh_fade()
        if self.pinned_card is not None:
            self.pinned_card.palette=palette;self.pinned_card.layout()
            self.style_progress(self.pinned_progress,palette)
        for row in self.rows.values():
            row['frame'].configure(bg=palette['bg'])
            row['dialogue'].configure(bg=palette['bg'])
            self.style_message(row['usercard'],row['user'],palette)
            copies=[row['user_copy'],row['answer_copy'],row.get('details_copy')]
            for card,text,copy in row['messages'].values():
                self.style_message(card,text,palette)
                copies.append(copy)
            for button in copies:
                if button is not None:button.configure(image=self.copy_icon(button.cget('text')=='Скопировано'))
            for key in ('progress_card','answercard'):
                card=row[key];card.palette=palette;card.layout()
            row['link'].configure(bg=palette['bg'],fg=palette['muted'])
            self.style_progress(row,palette)
            self.style_details(row,palette)
            form=row['clarification']
            if form is not None and hasattr(form,'reply_button'):
                self.style_reply_button(form.reply_button,palette)
            if form is not None and hasattr(form,'layout_redraw'):
                form.layout_redraw()
            if row['passport_preview'] is not None:
                row['passport_text'].configure(bg=palette['input'],fg=palette['fg'],selectbackground=palette['focus'])

def use_rounded_theme(root,name,p):
    style=ttk.Style(root)
    theme='kompas-'+name
    if theme in style.theme_names():
        if style.theme_use()!=theme:style.theme_use(theme)
        return style

    style.theme_create(theme,parent='clam')
    style.theme_use(theme)
    images=[]
    root._root().__dict__.setdefault('_kompas_theme_images',{})[theme]=images

    def picture(width,height,paint):
        image=Image.new('RGBA',(width*2,height*2))
        paint(ImageDraw.Draw(image))
        result=ImageTk.PhotoImage(image.resize((width,height),Image.Resampling.LANCZOS),master=root)
        images.append(result)
        return result

    def panel(radius,fill,outline=None,*,width=None,height=None):
        width=width or 64
        height=height or radius*2+5
        result=rounded_asset(root,width,height,radius,fill,outline)
        images.append(result)
        return result

    def arrow(up=False):
        points=((7,19),(21,19),(14,11)) if up else ((7,11),(21,11),(14,19))
        return picture(14,15,lambda pen:pen.polygon(points,fill=p['muted']))

    def element(element_name,base,*states,border=0,padding=0):
        style.element_create(element_name,'image',base,*states,border=border,padding=padding,sticky='nsew')

    def tinted_background(backdrop):
        base=ImageColor.getrgb(p[backdrop])
        hover=ImageColor.getrgb(p['hover'])
        tint=tuple(round(base_value*.55+hover_value*.45) for base_value,hover_value in zip(base,hover))
        return '#%02x%02x%02x'%tint

    button_content=[('Button.padding',{'sticky':'nsew','children':[('Button.label',{'sticky':'nsew'})]})]

    radius=12
    element('Kompas.Button.border',panel(radius,p['button'],p['border']),
            ('pressed',panel(radius,p['pressed'],p['focus'])),
            ('active',panel(radius,p['button_hover'],p['border'])),
            ('focus',panel(radius,p['button'],p['focus'])),border=radius+1)
    element('Kompas.Save.border',panel(radius,p['save'],p['border']),
            ('disabled',panel(radius,p['surface'],p['border'])),
            ('active',panel(radius,p['save_hover'],p['border'])),
            ('focus',panel(radius,p['save'],p['focus'])),border=radius+1)
    style.layout('TButton',[('Kompas.Button.border',{'sticky':'nsew','children':button_content})])
    style.layout('Save.TButton',[('Kompas.Save.border',{'sticky':'nsew','children':button_content})])
    for suffix,backdrop in (('Copy','surface'),('Plain.Copy','bg')):
        fill=tinted_background(backdrop)
        border=f'Kompas.{suffix}.border'
        element(border,panel(6,fill,width=18,height=18),
                ('focus',panel(6,fill,p['border'],width=18,height=18)),border=6)
        style.layout(suffix+'.TButton',[(border,{'sticky':'nsew','children':button_content})])

    element('Kompas.Tooltip.border',panel(6,tinted_background('bg'),height=18),border=6)
    style.layout('Tooltip.TLabel',[('Kompas.Tooltip.border',{'sticky':'nsew','children':[
        ('Label.padding',{'sticky':'nsew','children':[('Label.label',{'sticky':'nsew'})]})]})])

    element('Kompas.Input.field',panel(radius,p['input'],p['border']),
            ('disabled',panel(radius,p['bg'],p['border'])),
            ('focus',panel(radius,p['input'],p['focus'])),border=radius+1)
    style.element_create('Kompas.Combobox.downarrow','image',arrow(),sticky='')
    for kind in ('Entry','Combobox'):
        children=[(kind+'.padding',{'sticky':'nsew','children':[(kind+'.textarea',{'sticky':'nsew'})]})]
        if kind=='Combobox':
            children.insert(0,('Kompas.Combobox.downarrow',{'side':'right','sticky':'ns'}))
        style.layout('T'+kind,[('Kompas.Input.field',{'sticky':'nsew','children':children})])

    def indicator(checked,focused=False):
        def paint(pen):
            pen.rounded_rectangle((2,2,25,25),radius=6,fill=p['pressed'] if checked else p['input'],
                                  outline=p['focus'] if checked or focused else p['border'],width=2)
            if checked:pen.line(((7,13),(11,17),(20,8)),fill=p['fg'],width=2)
        return picture(14,14,paint)

    style.element_create('Kompas.Checkbutton.indicator','image',indicator(False),
                         ('selected',indicator(True)),('focus',indicator(False,focused=True)),sticky='')
    style.layout('TCheckbutton',[('Checkbutton.padding',{'sticky':'nsew','children':[
        ('Kompas.Checkbutton.indicator',{'side':'left','sticky':''}),
        ('Checkbutton.label',{'side':'left','sticky':'w'})]})])

    element('Kompas.Progressbar.trough',panel(5,p['pressed'],p['border'],height=12),border=5,padding=2)
    element('Kompas.Progressbar.pbar',panel(4,p['done'],height=8),border=4)
    style.layout('Chat.Horizontal.TProgressbar',[('Kompas.Progressbar.trough',{'sticky':'nsew','children':[
        ('Kompas.Progressbar.pbar',{'side':'left','sticky':'ns'})]})])

    element('Kompas.Scrollbar.trough',panel(5,p['surface'],width=14,height=64),border=5)
    element('Kompas.Scrollbar.thumb',panel(5,p['border'],width=12,height=64),
            ('active',panel(5,p['hover'],width=12,height=64)),border=5)
    for direction in ('up','down'):
        style.element_create('Kompas.Scrollbar.'+direction+'arrow','image',arrow(up=direction=='up'),sticky='')
    style.layout('Vertical.TScrollbar',[('Kompas.Scrollbar.trough',{'sticky':'ns','children':[
        ('Kompas.Scrollbar.uparrow',{'side':'top','sticky':''}),
        ('Kompas.Scrollbar.downarrow',{'side':'bottom','sticky':''}),
        ('Kompas.Scrollbar.thumb',{'sticky':'nsew'})]})])
    return style


def apply_theme(root,name):
    p=PALETTES[name];style=use_rounded_theme(root,name,p)
    style.configure('.',background=p['bg'],foreground=p['fg'],font=('Segoe UI',10))
    style.configure('ChatSurface.TFrame',background=p['surface'])
    style.configure('ChatSurface.TLabel',background=p['surface'],foreground=p['fg'])
    style.configure('SurfaceMeta.TLabel',background=p['surface'],foreground=p['muted'],font=('Segoe UI',9))
    style.configure('ComposerHint.TLabel',background=p['input'],foreground=p['muted'],font=('Segoe UI',11))
    style.configure('Tooltip.TLabel',background=p['bg'],foreground=p['fg'],font=('Segoe UI',9),padding=(6,3))
    for widget,backdrop in (('Copy.TButton','surface'),('Plain.Copy.TButton','bg')):
        style.configure(widget,background=p[backdrop],borderwidth=0,padding=2,relief='flat')
    style.configure('TCombobox',fieldbackground=p['surface'],background=p['bg'],foreground=p['fg'],
                    arrowcolor=p['fg'],padding=(8,3,5,5),selectbackground=p['pressed'],selectforeground=p['fg'])
    for widget in ('TEntry','TCombobox','TCheckbutton'):
        surface='Surface.'+widget
        style.configure(surface,background=p['surface'])
        # Match the parent card in every state, including native ttk hover and focus.
        style.map(surface,background=[('disabled',p['surface']),('!disabled',p['surface'])])
    style.map('TCombobox',fieldbackground=[('readonly',p['surface'])],foreground=[('readonly',p['fg'])],
              selectbackground=[('readonly',p['surface'])],selectforeground=[('readonly',p['fg'])])
    for widget in ('TEntry','TCombobox','TButton','TCheckbutton','Save.TButton'):
        style.configure(widget,bordercolor=p['border'],lightcolor=p['border'],darkcolor=p['border'],focuscolor=p['focus'])
        for key in ('bordercolor','lightcolor','darkcolor'):
            style.map(widget,**{key:[('focus',p['focus']),('!focus',p['border'])]})
    style.configure('TEntry',fieldbackground=p['surface'],background=p['bg'],foreground=p['fg'],
                    insertcolor=p['fg'],padding=(9,3,9,5))
    style.configure('Surface.TEntry',fieldbackground=p['input'])
    style.map('Surface.TEntry',fieldbackground=[('disabled',p['input']),('!disabled',p['input'])])
    for widget in ('TButton','TCheckbutton'):
        style.configure(widget,background=p['bg'],foreground=p['fg'],padding=(10,4,10,6))
        style.map(widget,foreground=[('disabled',p['muted']),('!disabled',p['fg'])])
    style.configure('Surface.TButton',background=p['surface'])
    style.configure('Failure.Surface.TButton',foreground=p['close'],anchor='w',font=('Segoe UI',10,'bold'))
    style.map('Failure.Surface.TButton',foreground=[('!disabled',p['close'])])
    style.configure('ProgressToggle.TButton',background=p['surface'],foreground=p['fg'],anchor='w',padding=(2,1))
    style.configure('Attachment.TFrame',background=p['user'])
    style.configure('AttachmentLink.TLabel',background=p['user'],foreground=p['fg'],font=('Segoe UI',9,'underline'))
    style.configure('TCheckbutton',indicatorbackground=p['input'],indicatorforeground=p['fg'],indicatorcolor=p['input'])
    style.map('TCheckbutton',indicatorbackground=[('selected',p['pressed']),('!selected',p['input'])],
              indicatorcolor=[('selected',p['focus']),('!selected',p['input'])])
    style.configure('Save.TButton',background=p['bg'],foreground=p['save_fg'])
    style.map('Save.TButton',foreground=[('disabled',p['muted']),('!disabled',p['save_fg'])])
    style.configure('RequiredField.TLabel',background=p['surface'],foreground=p['accent'],font=('Segoe UI',10,'bold'))
    style.configure('TNotebook',background=p['bg'],bordercolor=p['border'])
    style.configure('TNotebook.Tab',background=p['surface'],foreground=p['fg'],padding=(10,5))
    style.map('TNotebook.Tab',background=[('selected',p['pressed'])])
    style.configure('Treeview',background=p['input'],fieldbackground=p['input'],foreground=p['fg'])
    style.map('Treeview',background=[('selected',p['pressed'])],foreground=[('selected',p['fg'])])
    style.configure('Vertical.TScrollbar',background=p['bg'],troughcolor=p['surface'],
                    bordercolor=p['surface'],lightcolor=p['border'],darkcolor=p['border'],arrowcolor=p['muted'])
    style.configure('Surface.Vertical.TScrollbar',background=p['surface'])
    style.configure('Chat.Horizontal.TProgressbar',background=p['surface'],troughcolor=p['pressed'],
                    bordercolor=p['border'],lightcolor=p['done'],darkcolor=p['done'],thickness=7)
    root.option_add('*TCombobox*Listbox.background',p['surface'])
    root.option_add('*TCombobox*Listbox.foreground',p['fg'])
    root.option_add('*TCombobox*Listbox.selectBackground',p['pressed'])
    root.option_add('*TCombobox*Listbox.selectForeground',p['fg'])
    def visit(widget):
        if isinstance(widget,Transcript):widget.apply_theme(p);return
        if isinstance(widget,AttachmentPreview):widget.apply_palette(p)
        elif isinstance(widget,RoundButton):widget.palette=p;widget.paint()
        elif isinstance(widget,Card):widget.palette=p;widget.layout()
        elif isinstance(widget,(tk.Tk,tk.Toplevel,tk.Frame,tk.Canvas)):widget.configure(bg=p['bg'])
        elif isinstance(widget,tk.Text):widget.configure(bg=p['input'],fg=p['fg'],insertbackground=p['fg'],selectbackground=p['user'],relief='flat')
        elif isinstance(widget,tk.Label):widget.configure(bg=p['bg'],fg=p['fg'])
        for child in widget.winfo_children():visit(child)
        if isinstance(widget,Card):widget.inner.configure(bg=p[widget.fill_key])
    visit(root)
    return p
