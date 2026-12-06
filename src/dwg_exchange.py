"""User intent and validated data for the DWG exchange tools."""

import math
from pathlib import Path
import re


def is_dwg(path):
    return Path(path).suffix.lower()=='.dwg'


def dwg_attachment(prompt, attachments):
    if not any(is_dwg(path) for path in attachments):
        return None
    if len(attachments)!=1:
        raise ValueError('Приложите один DWG без других вложений.')
    if prompt.strip() and not re.match(r'\s*(?:импортируй|открой|сделай|построй|создай|оформи|восстанови)\b',
                                        prompt,re.I):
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


def dwg_stock(low, high, thickness, circles, intent):
    if circles and intent is None:
        raise ValueError('Для отверстий нужна подтверждённая глубина.')
    dimensions = [high[0]-low[0],high[1]-low[1],thickness]
    bores = []
    for circle in circles:
        diameter = circle['diameter']
        x,y = circle['center']
        mode,depth = intent
        floor = 0 if mode=='through' else thickness-depth
        if (floor<0 or (mode=='blind' and floor<=.001) or
                not all(math.isfinite(v) for v in (diameter,x,y)) or diameter<=0):
            raise ValueError('Глубина глухих отверстий должна быть меньше толщины детали.')
        bores.append({'center':[x,y],'diameter':diameter,'span':[floor,thickness],
                      'open_below':mode=='through','open_above':True})
    removed = sum(math.pi*(item['diameter']/2)**2*(thickness-item['span'][0]) for item in bores)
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
