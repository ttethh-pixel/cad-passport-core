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
    match = re.search(r'\b(?:толщин\w*|глубин\w*|высот\w*)\s*(?:в\s+)?(\d+(?:[,.]\d+)?)\s*(?:мм)?\b',text,re.I)
    if not match:
        match = re.fullmatch(r'\s*(\d+(?:[,.]\d+)?)\s*(?:мм)?[.!]?\s*',text,re.I)
    if match:
        value = float(match[1].replace(',','.'))
        if math.isfinite(value) and value>0:
            return value


def cache_dwg(path, journal):
    limit=20*1024*1024
    with path.open('rb') as stream:
        data=stream.read(limit+1)
    if len(data)>limit or not re.match(rb'AC10[0-9]{2}',data):
        raise ValueError('Нужен файл DWG размером до 20 МБ с заголовком AutoCAD.')
    asset=journal.store_asset(data,'.dwg')
    journal.record('dwg_attachment',path=str(path),**asset)
    return journal.path/asset['file'],asset['sha256']
