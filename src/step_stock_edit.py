"""Drill a vertical through hole in one imported rectangular STEP body."""

import hashlib
import math
from pathlib import Path
import re
from uuid import uuid4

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
    planes = list(_plane_checks(low,high))
    faces = invoke('tflex_list_faces',{'target_ref':imported})['faces']

    def match(face,check):
        return (face.get('surface_type')=='PlaneSurface'
                and all(len(face.get(key,[]))==3
                        and all(abs(a-b)<.001 for a,b in zip(face[key],check['expected'][key]))
                        for key in ('min_mm','max_mm')))

    if len(faces)!=6 or any(sum(match(face,check) for face in faces)!=1 for check in planes):
        raise RuntimeError('Импортированное тело не подтверждено как прямоугольная заготовка.')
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
