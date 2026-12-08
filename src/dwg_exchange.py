"""User intent and validated data for the DWG exchange tools."""

import math
from pathlib import Path
import re


def is_dwg(path):
    return Path(path).suffix.lower()=='.dwg'


DWG_PLAIN_IMPORT_GUIDANCE = (
    'В чате доступно восстановление по DWG. Для импорта исходных 2D-объектов откройте DWG в T-FLEX CAD. '
    'Затем, если нужно восстановить модель или чертёж, напишите «Сделай модель по открытому DWG» '
    'или «Сделай чертёж по открытому DWG».'
)

_DWG_IMPORT_START = r'\s*(?:пожалуйста,?\s+)?(?:просто\s+)?(?:импортируй|открой|загрузи)(?:те)?\b'
_DWG_RECONSTRUCTION = r'(?:сделай|построй|создай|оформи|восстанови)(?:те)?\b'


def dwg_plain_import(prompt):
    if not re.match(_DWG_IMPORT_START, prompt, re.I):
        return False
    return not re.search(rf'(?:[,.;]\s*|\s+(?:и|затем|потом)\s+){_DWG_RECONSTRUCTION}', prompt, re.I)


def dwg_attachment(prompt, attachments):
    if not any(is_dwg(path) for path in attachments):
        return None
    if len(attachments)!=1:
        raise ValueError('Приложите один DWG без других вложений.')
    if prompt.strip() and not re.match(rf'(?:{_DWG_IMPORT_START}|\s*{_DWG_RECONSTRUCTION})', prompt, re.I):
        raise ValueError('Напишите «Сделай модель» или «Сделай чертёж».')
    return Path(attachments[0])


def dwg_thickness(text):
    match = re.search(r'\b(?:толщин\w*|высот\w*)\s*(?:в\s+)?(\d+(?:[,.]\d+)?)\s*(?:мм)?\b',text,re.I)
    if not match:
        match = re.fullmatch(r'\s*(\d+(?:[,.]\d+)?)\s*(?:мм)?[.!]?\s*',text,re.I)
    if match:
        value = float(match[1].replace(',','.'))
        if math.isfinite(value) and value>0:
            return value


def dwg_bore_depth(text):
    """Return a user-confirmed common axial geometry for the visible circles."""
    if re.search(r'\bне\s+(?:все\s+)?(?:глух\w*|сквозн\w*|делай|нужн\w*)'
                 r'|\bотверсти\w*\s+не\b',text,re.I):
        return None
    through = re.search(r'\b(?:все\s+)?сквозн(?:ые|ыми|ое)\s+отверсти\w*\b'
                        r'|\b(?:все\s+)?отверсти\w*\s+(?:сделай\s+)?сквозн(?:ые|ыми|ое)\b'
                        r'|^\s*(?:все\s+)?сквозные[.!]?\s*$',text,re.I)
    blind = re.search(r'\b(?:глух(?:ие|ими)\s+отверсти\w*|отверсти\w*\s+глух(?:ие|ими)|глухие)'
                      r'\s+(?:отверстия\s+)?глубин\w*\s*(?:в\s+)?(\d+(?:[,.]\d+)?)\s*мм\b',text,re.I)
    if through and not re.search(r'\bглух\w*\b',text,re.I):
        return 'through',None
    if blind and not re.search(r'\bсквозн\w*\b',text,re.I):
        depth = float(blind[1].replace(',','.'))
        if math.isfinite(depth) and depth>0:
            return 'blind',depth


_BORE_SELECTOR = re.compile(
    r'(?P<diameter>[Ø⌀]\s*\d+(?:[,.]\d+)?)'
    r'|(?:\bотверсти\w*\s+)?№\s*(?P<index>\d+)\b',re.I)


def dwg_bore_assignments(text,circles,previous=None):
    """Resolve only explicitly addressed circles or a common answer for all pending circles."""
    previous = dict(previous or {})
    if re.search(r"\bили\b", text, re.I):
        return previous
    selectors = list(_BORE_SELECTOR.finditer(text))
    if not selectors:
        shared = dwg_bore_depth(text)
        if shared is not None:
            return {index:previous.get(index,shared) for index in range(len(circles))}
        return previous

    updates = {}
    ambiguous = set()
    for i,selector in enumerate(selectors):
        if selector['index']:
            index = int(selector['index'])-1
            matches = [index] if 0<=index<len(circles) else []
        else:
            diameter = float(selector['diameter'][1:].strip().replace(',','.'))
            matches = [index for index,circle in enumerate(circles)
                       if math.isclose(circle['diameter'],diameter,rel_tol=0,abs_tol=.001)]
        if len(matches)!=1:
            continue
        index = matches[0]
        end = selectors[i+1].start() if i+1<len(selectors) else len(text)
        tail = text[selector.end():end].strip(' \t,.;:—-')
        tail = re.sub(r'^мм\b\s*', '', tail, flags=re.I)
        if re.fullmatch(r'сквозн(?:ое|ым|ая|ые)(?:\s+отверсти\w*)?(?:\s+и)?',tail,re.I):
            chosen = ('through',None)
        else:
            blind = re.fullmatch(r'глух(?:ое|им|ая|ие)(?:\s+отверсти\w*)?\s+глубин\w*\s*'
                                 r'(?:в\s+)?(\d+(?:[,.]\d+)?)\s*мм(?:\s+и)?',tail,re.I)
            depth = float(blind[1].replace(',','.')) if blind else 0
            chosen = ('blind',depth) if math.isfinite(depth) and depth>0 else None
        if chosen is None or (index in updates and updates[index]!=chosen):
            ambiguous.add(index)
        else:
            updates[index] = chosen
    for index in ambiguous:
        updates.pop(index,None)
        previous.pop(index,None)
    return {**previous,**updates}


def dwg_pending_bores(circles, assignments, thickness):
    return [i for i in range(len(circles)) if i not in assignments or
            (assignments[i][0]=='blind' and assignments[i][1]>=thickness-.001)]


def dwg_bores(circles, thickness, intent):
    if circles and intent is None:
        raise ValueError('Для отверстий нужна подтверждённая глубина.')
    bores = []
    for index,circle in enumerate(circles):
        diameter = circle['diameter']
        x,y = circle['center']
        mode,depth = intent[index] if isinstance(intent,dict) else intent
        floor = 0 if mode=='through' else thickness-depth
        if (floor<0 or (mode=='blind' and floor<=.001) or
                not all(math.isfinite(v) for v in (diameter,x,y)) or diameter<=0):
            raise ValueError('Глубина глухих отверстий должна быть меньше толщины детали.')
        bores.append({'center':[x,y],'diameter':diameter,'span':[floor,thickness],
                      'open_below':mode=='through','open_above':True})
    return bores


def dwg_removed_volume(bores):
    return sum(math.pi*(item['diameter']/2)**2*(item['span'][1]-item['span'][0]) for item in bores)


def dwg_stock(low, high, thickness, circles, intent):
    dimensions = [high[0]-low[0],high[1]-low[1],thickness]
    bores = dwg_bores(circles,thickness,intent)
    removed = dwg_removed_volume(bores)
    return {'min_mm':[*low,0.0],'max_mm':[*high,thickness],'size_mm':dimensions,
            'volume_mm3':math.prod(dimensions)-removed,'bores':bores}


def cache_dwg(path, journal):
    limit=20*1024*1024
    with path.open('rb') as stream:
        data=stream.read(limit+1)
    if len(data)>limit or not re.match(rb'AC10[0-9]{2}',data):
        raise ValueError('Нужен файл DWG размером до 20 МБ с заголовком AutoCAD.')
    asset=journal.store_asset(data,'.dwg')
    journal.record('dwg_attachment',path=str(path),**asset)
    return journal.path/asset['file'],asset['sha256']
