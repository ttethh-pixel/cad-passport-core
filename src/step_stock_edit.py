"""Inspect STEP stock, reconstruct native rectangular stock, and support drilling."""

import hashlib
import math
from pathlib import Path
import re
from uuid import uuid4

from recovery import cad_reports_missing_geometry

_NUMBER = r'[+-]?\d+(?:[.,]\d+)?'
_REQUEST = re.compile(
    r'\s*(?:(?:импортируй|открой)\s+STEP(?:\s+из)?\s+[«"](?P<path>[^»"\r\n]+)[»"]\s+и\s+'
    r'|в\s+открытой\s+копии\s+STEP\s+)'
    rf'добавь\s+сквозное(?:\s+отверстие)?\s*[Ø⌀]\s*(?P<diameter>{_NUMBER})'
    rf'\s*(?:мм\s*)?по\s+(?:оси\s+)?Z\s+в\s+точке\s*\(\s*(?P<x>{_NUMBER})\s*,'
    rf'\s*(?P<y>{_NUMBER})\s*\)\s+от\s+угла\s+заготовки[.!]?\s*',
    re.I,
)
TOOLS = {'tflex_get_context','tflex_run','tflex_measure','tflex_list_faces','tflex_verify_model_features'}


def parse_imported_stock_hole(prompt):
    match = _REQUEST.fullmatch(prompt.replace('−', '-'))
    if not match:
        return
    diameter,x,y = (float(match[key].replace(',','.')) for key in ('diameter','x','y'))
    if diameter>0 and all(map(math.isfinite,(diameter,x,y))):
        return match['path'],diameter,x,y


def is_step(path):
    return Path(path).suffix.lower() in ('.step','.stp')


def step_attachment(prompt, attachments):
    if not any(is_step(path) for path in attachments):
        return None
    if len(attachments)!=1:
        raise ValueError('Приложите один STEP или STP без других вложений.')
    source=r'(?:(?:этого|этот|приложенн\w+)\s+)?(?:файл\w*\s+)?(?:step|stp|файл\w*|него)'
    part=r'(?:(?:новую|новый|связанный|ассоциативный)\s+)?(?:3d[- ]?)?(?:модель|деталь|черт[её]ж)'
    part=rf'{part}(?:\s+и\s+черт[её]ж)?'
    command=rf'(?:(?:открой|импортируй|загрузи)(?:\s+{source})?(?:\s+(?:как|в)\s+{part})?|' \
            rf'(?:построй|создай|сделай)\s+(?:{part}(?:\s+(?:из|по)\s+{source})?|(?:из|по)\s+{source}\s+{part}))'
    if prompt.strip() and not re.fullmatch(rf'{command}[.!]?',prompt.strip(),re.I):
        raise ValueError('Для импорта напишите «Сделай деталь из STEP». Правки задайте следующим сообщением.')
    return Path(attachments[0])


def step_action(prompt):
    if not prompt.strip() or re.match(r'\s*(?:открой|импортируй|загрузи)\b',prompt,re.I):
        return 'import'
    return 'drawing' if re.search(r'\bчерт[её]ж\b',prompt,re.I) else 'model'


def cache_step(path, journal):
    if not path.is_file() or not is_step(path):
        raise ValueError('Файл STEP не найден. Приложите его заново.')
    limit=20*1024*1024
    with path.open('rb') as stream:
        data=stream.read(limit+1)
    if len(data)>limit or not data.lstrip().startswith(b'ISO-10303-21;'):
        raise ValueError('Нужен текстовый файл STEP размером до 20 МБ.')
    asset=journal.store_asset(data,'.step')
    journal.record('step_attachment',path=str(path),**asset)
    return journal.path/asset['file'],asset['sha256']


def _sha256(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle,'sha256').hexdigest()


def _plane_checks(low, high):
    for axis in range(3):
        for side in (low,high):
            minimum,maximum = low.copy(),high.copy()
            minimum[axis] = maximum[axis] = side[axis]
            yield {'kind':'face','expected':{'surface_type':'PlaneSurface','min_mm':minimum,'max_mm':maximum}}


def drill_imported_stock(spec, document, invoke):
    return _import_stock(spec, document, invoke)


def import_single_body(path, document, invoke):
    return _import_stock((str(path),None,None,None),document,invoke)


def _import_stock(spec, document, invoke):
    path_name,diameter,offset_x,offset_y = spec
    initial = document()
    state = invoke('tflex_get_context',{})
    current = state.get('document')
    if not current or not initial or current!=initial:
        raise RuntimeError('Для операции STEP нужен актуальный закреплённый документ.')
    document_id = current['document_id']
    revision = current['revision']

    def mutate(operation,args):
        nonlocal revision
        data = invoke('tflex_run',{'id':operation,'args':args,'operation_id':str(uuid4()),
            'document_id':document_id,'expected_revision':revision})
        after = (data.get('context') or {}).get('document') or data.get('document_after') or {}
        ref = data.get('created_ref') or {}
        if (after.get('document_id')!=document_id or type(after.get('revision')) is not int
                or after['revision']<=revision or after!=document()
                or ref.get('kind')!='operation' or ref.get('document_id')!=document_id
                or ref.get('revision')!=after['revision']):
            raise RuntimeError('MCP не подтвердил результат операции на закреплённом документе.')
        revision = after['revision']
        return ref

    path,source_hash = None,None
    if path_name:
        path = Path(path_name)
        if not path.is_absolute() or path.suffix.lower() not in ('.stp','.step') or not path.is_file():
            raise RuntimeError('Укажите существующий локальный файл STEP полным путём.')
        if any(state.get(key) for key in ('operations','profiles','sketches','nodes','paths','lcss')):
            raise RuntimeError('Для импорта STEP выберите новую пустую деталь.')
        source_hash = _sha256(path)
        mutate('import_step',{'path':str(path)})
        state = invoke('tflex_get_context',{})

    rows = state.get('operations') or []
    if (len(rows)!=1 or rows[0].get('top_level') is not True or rows[0].get('type')!='ImportedOperation'
            or (state.get('document') or {}).get('document_id')!=document_id
            or (state.get('document') or {}).get('revision')!=revision):
        raise RuntimeError('Нужна закреплённая копия STEP с одним импортированным телом без правок.')
    imported = rows[0]['ref']
    measured = invoke('tflex_measure',{'target_ref':imported})['measurement']
    if measured.get('valid') is not True or measured.get('body_count')!=1:
        raise RuntimeError('Импортированное тело не прошло проверку.')
    low,high = measured['min_mm'],measured['max_mm']
    if diameter is None:
        if (len(low)!=3 or len(high)!=3 or not all(math.isfinite(a) and math.isfinite(b) and a<b
                for a,b in zip(low,high)) or document()!=state['document'] or _sha256(path)!=source_hash):
            raise RuntimeError('Габариты, ревизия или источник STEP не подтверждены. Проверьте открытую деталь.')
        return source_hash,measured
    planes = list(_plane_checks(low,high))
    require_rectangular_faces(imported,planes,invoke)
    x,y = low[0]+offset_x,low[1]+offset_y
    radius = diameter/2
    if not (low[0]+radius<x<high[0]-radius and low[1]+radius<y<high[1]-radius):
        raise RuntimeError('Отверстие заданного диаметра не помещается в заготовке.')

    cutter = mutate('create_cylinder',{'axis':'Z','diameter_mm':diameter,
        'height_mm':high[2]-low[2]+2,'center_mm':[x,y,(high[2]+low[2])/2]})
    fresh = invoke('tflex_get_context',{})
    top = {row['ref']['id']:row['ref'] for row in fresh['operations'] if row.get('top_level') is True}
    if set(top)!={imported['id'],cutter['id']} or any(ref['revision']!=revision for ref in top.values()):
        raise RuntimeError('MCP не подтвердил свежие ссылки на исходное тело и резец.')
    mutate('boolean',{'type':'Subtract','target_ref':top[imported['id']],'tool_ref':top[cutter['id']]})
    proof = invoke('tflex_verify_model_features',{'document_id':document_id,'expected_revision':revision,
        'required_features':[{'feature_id':'stock','source':'Исходные габариты и шесть граней STEP.'},
                             {'feature_id':'hole','source':'Сквозное отверстие по заданным координатам.'}],
        'features':[
            {'feature_id':'stock','checks':[{'kind':'bounds','expected':{'min_mm':low,'max_mm':high}},*planes]},
            {'feature_id':'hole','checks':[{'kind':'bore_z','expected':{'center_xy_mm':[x,y],
              'diameter_mm':diameter,'z_span_mm':[low[2],high[2]],'void_below':True,'void_above':True}}]},
        ]})
    if (proof.get('all_checks_passed') is not True or proof.get('document_id')!=document_id
            or proof.get('revision')!=revision):
        raise RuntimeError('Мост не подтвердил отверстие и сохранение наружных граней.')
    if path and _sha256(path)!=source_hash:
        raise RuntimeError('Контрольная сумма исходного STEP изменилась. Проверьте исходный файл.')
    return source_hash



def require_rectangular_faces(reference, planes, invoke):
    faces = invoke('tflex_list_faces',{'target_ref':reference})['faces']

    def match(face,check):
        return (face.get('surface_type')=='PlaneSurface'
                and all(len(face.get(key,[]))==3
                        and all(abs(a-b)<.001 for a,b in zip(face[key],check['expected'][key]))
                        for key in ('min_mm','max_mm')))

    if len(faces)!=6 or any(sum(match(face,check) for face in faces)!=1 for check in planes):
        raise RuntimeError('Импортированное тело не подтверждено как прямоугольная заготовка.')


def read_rectangular_stock(document, invoke):
    state = invoke('tflex_get_context',{})
    rows = state.get('operations') or []
    if (state.get('document')!=document() or len(rows)!=1 or rows[0].get('type')!='ImportedOperation'
            or rows[0].get('top_level') is not True):
        raise RuntimeError('Для восстановления нужно одно исходное тело STEP без родных операций.')
    reference = rows[0]['ref']
    measured = invoke('tflex_measure',{'target_ref':reference})['measurement']
    low,high = measured['min_mm'],measured['max_mm']
    dimensions = [b-a for a,b in zip(low,high)]
    if (measured.get('valid') is not True or measured.get('body_count')!=1
            or len(low)!=3 or len(high)!=3
            or not all(math.isfinite(length) and length>0 for length in dimensions)
            or not math.isclose(measured.get('volume_mm3') or 0,math.prod(dimensions),rel_tol=1e-6,abs_tol=1e-6)):
        raise RuntimeError('У тела STEP не подтверждены габариты и полный объём прямоугольника.')
    require_rectangular_faces(reference,list(_plane_checks(low,high)),invoke)
    return {'min_mm':low,'max_mm':high,'volume_mm3':measured['volume_mm3'],'size_mm':dimensions}


def reconstruct_rectangular_stock(stock, document, invoke, *, source_type="STEP"):
    snapshot = document()
    low,high = stock['min_mm'],stock['max_mm']
    x,y,z = stock['size_mm']
    result = invoke('tflex_run',{
        'id':'create_parametric_block','document_id':snapshot['document_id'],
        'expected_revision':snapshot['revision'],'operation_id':str(uuid4()),
        'args':{'x_mm':x,'y_mm':y,'z_mm':z,'center_mm':[(a+b)/2 for a,b in zip(low,high)],
                'name':'Основа из '+source_type},
    })
    state = invoke('tflex_get_context',{})
    operations = state.get('operations') or []
    if (state.get('document')!=document() or len(operations)!=1 or operations[0].get('type')!='Block'
            or operations[0].get('top_level') is not True
            or operations[0]['ref']['id']!=(result.get('created_ref') or {}).get('id')):
        raise RuntimeError('T-FLEX не подтвердил самостоятельную родную операцию в дереве.')
    def verify():
        current = invoke('tflex_get_context',{})
        reference = current['operations'][0]['ref']
        if (current['document']!=document() or reference['document_id']!=snapshot['document_id']
                or reference['id']!=operations[0]['ref']['id']):
            raise RuntimeError('Перед проверкой изменилась привязка к построенной заготовке.')
        proof = invoke('tflex_verify_model_features',{
            'document_id':snapshot['document_id'],'expected_revision':document()['revision'],
            'required_features':[{'feature_id':'stock','source':'Прямоугольная заготовка по исходному '+source_type+'.'}],
            'features':[{'feature_id':'stock','checks':[
                {'kind':'bounds','expected':{'min_mm':low,'max_mm':high}},*_plane_checks(low,high)
            ]}],
        })
        return proof,invoke('tflex_measure',{'target_ref':reference})['measurement']

    reference = operations[0]['ref']
    try:
        proof,measured = verify()
    except RuntimeError as error:
        if 'CAD_GEOMETRY_UNAVAILABLE' not in str(error) and 'Incorrect data' not in str(error):
            raise
        measured = invoke('tflex_measure',{'target_ref':reference})['measurement']
        if not cad_reports_missing_geometry(measured):
            raise error
        proof = {}
    if cad_reports_missing_geometry(measured):
        current = document()
        if (current['document_id']!=snapshot['document_id'] or current['revision']!=reference['revision']):
            raise RuntimeError('Перед восстановлением изменилась ревизия построенной заготовки.')
        invoke('tflex_run',{'id':'regenerate_document','document_id':current['document_id'],
            'expected_revision':current['revision'],'operation_id':str(uuid4()),
            'args':{'mode':'full','target_ref':reference}})
        proof,measured = verify()
    if (proof.get('all_checks_passed') is not True or measured.get('body_count')!=1
            or measured.get('valid') is not True
            or not math.isclose(measured.get('volume_mm3') or 0,stock['volume_mm3'],rel_tol=1e-6,abs_tol=1e-6)):
        raise RuntimeError('Габариты, грани или объём новой детали расходятся с паспортом '+source_type+'.')
    return measured



def stock_dimension_request(prompt):
    match = re.fullmatch(
        rf'\s*(?P<verb>измени|поменяй|увеличь|уменьши|сделай)\s+'
        rf'(?:габарит\s+по\s+(?:оси\s+)?(?P<axis>[XYZ])|'
        rf'(?P<dimension>ширину|длину|толщину)(?:\s+(?:заготовки|детали|блока))?)'
        rf'\s+(?P<relation>до|на|равн(?:ой|ым))?\s*(?P<value>{_NUMBER})\s*(?:мм)?[.!]?\s*',
        prompt,re.I)
    if match and not (match['relation'] and match['relation'].lower()=='на'
                      and match['verb'].lower() in ('увеличь','уменьши')):
        axis = match['axis'].upper() if match['axis'] else {
            'ширину':'X','длину':'Y','толщину':'Z',
        }[match['dimension'].lower()]
        value = float(match['value'].replace(',','.'))
        if math.isfinite(value) and value>0:
            return axis,value


def resize_stock(request, document, invoke):
    axis,value = request
    before = invoke('tflex_get_context',{})
    rows = before.get('operations') or []
    pinned = document()
    if (before.get('document')!=pinned or len(rows)!=1 or rows[0].get('type')!='Block'
            or rows[0].get('top_level') is not True):
        return None
    parameter = rows[0].get('stock_parameters',{}).get(axis)
    if not parameter:
        return None
    result = invoke('tflex_run',{
        'id':'resize_parametric_block','operation_id':str(uuid4()),
        'document_id':pinned['document_id'],'expected_revision':pinned['revision'],
        'args':{'target_ref':rows[0]['ref'],'axis':axis,'expected_mm':parameter['value_mm'],'value_mm':value},
    })
    evidence = result.get('parametric_block_evidence') or {}
    if evidence.get('verified') is not True or evidence.get('axis')!=axis:
        raise RuntimeError('Мост не подтвердил изменение параметра T-FLEX.')
    after = document()
    native = evidence.get('after') or {}
    measured = invoke('tflex_measure',{'target_ref':result['created_ref']})['measurement']
    if (measured.get('valid') is not True or measured.get('body_count')!=1
            or not math.isclose(measured['size_mm']['XYZ'.index(axis)],value,rel_tol=1e-6,abs_tol=.001)):
        raise RuntimeError('Мост не подтвердил новый габарит модели.')
    if native.get('projection_ids'):
        proof = invoke('tflex_verify_drawing_projection',{'document_id':after['document_id'],
            'expected_revision':after['revision'],'model_axis':axis})
        if (proof.get('verification')!='verified' or not proof.get('observations')
                or not all(math.isclose(row.get('nominal_mm',-1),value,rel_tol=1e-6,abs_tol=.001)
                           for row in proof['observations'])):
            raise RuntimeError('Модель изменена. Номинал связанного размера на листе пока не подтверждён.')
        evidence = {**evidence,'drawing_projection':proof}
    return evidence
