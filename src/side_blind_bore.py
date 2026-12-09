"""Bind an explicitly dimensioned side bore to a measured native face."""

import math
import re
from uuid import uuid4

TOOLS = {'tflex_get_context', 'tflex_measure', 'tflex_list_faces', 'tflex_run'}
_NUMBER = r'[+−-]?\d+(?:[.,]\d+)?'
_REQUEST = re.compile(
    rf'\s*на\s+(?:(?:длинной|короткой)\s+)?боковой\s+грани\s+([xy])\s*=\s*({_NUMBER})'
    rf'\s+(?:сделай|просверли)\s+глухое(?:\s+отверстие)?\s*[Ø⌀φ]\s*({_NUMBER})'
    rf'(?:\s*[×xх]\s*({_NUMBER})|\s*(?:мм\s*)?,?\s*(?:глубиной|на\s+глубину)\s+({_NUMBER}))'
    rf'\s*(?:мм\s+)?\s*с\s+центром\s+([xyz])\s*=\s*({_NUMBER})\s*,\s*([xyz])\s*=\s*({_NUMBER})'
    r'\s*,?\s*внутрь\s*([+−-])\s*([xy])[.!]?\s*', re.I,
)


def parse_side_blind_bore(prompt):
    match = _REQUEST.fullmatch(prompt)
    if not match:
        return None
    axis, face, diameter, compact_depth, written_depth, a, value_a, b, value_b, sign, direction = match.groups()
    axis, a, b, direction = (letter.upper() for letter in (axis, a, b, direction))
    if {axis, a, b} != set('XYZ') or axis != direction:
        raise RuntimeError('Укажите координату боковой грани, две координаты центра и направление вдоль оси грани.')

    def number(text):
        return float(text.replace('−', '-').replace(',', '.'))

    coordinates = {axis: number(face), a: number(value_a), b: number(value_b)}
    entry = [coordinates[k] for k in 'XYZ']
    diameter, depth = number(diameter), number(compact_depth or written_depth)
    if not all(math.isfinite(value) for value in (*entry, diameter, depth)) or diameter < .02 or depth < .01:
        raise RuntimeError('Укажите конечные координаты и положительные диаметр и глубину отверстия.')
    return axis, 1 if sign == '+' else -1, entry, diameter, depth


def _near_vector(actual, expected):
    return isinstance(actual, list) and len(actual) == len(expected) and all(
        isinstance(a, (int, float)) and abs(a-b) <= .001 for a, b in zip(actual, expected)
    )


def drill_side_blind_bore(spec, pinned, invoke):
    axis, sign, entry, diameter, depth = spec
    index = 'XYZ'.index(axis)
    state = invoke('tflex_get_context', {})
    document = state.get('document')
    operations = state.get('operations') or []
    if (not document or document != pinned or len(operations) != 1
            or operations[0].get('type') != 'Block' or operations[0].get('top_level') is not True):
        raise RuntimeError('Выберите принадлежащую задаче тестовую деталь с одним исходным прямоугольным блоком.')
    target = operations[0]['ref']
    stock = invoke('tflex_measure', {'target_ref': target})['measurement']
    if stock.get('valid') is not True or stock.get('body_count') != 1:
        raise RuntimeError('T-FLEX не подтвердил одно корректное исходное тело.')
    low, high = stock['min_mm'], stock['max_mm']
    face_coordinate = (low if sign > 0 else high)[index]
    radius = diameter / 2
    if abs(entry[index] - face_coordinate) > .001:
        raise RuntimeError('Координата указанной грани не совпала со стороной, для которой сверление направлено внутрь.')
    if depth >= high[index] - low[index] - .01 or any(
        not low[i] + radius + .01 < entry[i] < high[i] - radius - .01 for i in range(3) if i != index
    ):
        raise RuntimeError('Отверстие выходит за границы грани или не оставляет материал за дном.')
    face_low, face_high = low.copy(), high.copy()
    face_low[index] = face_high[index] = face_coordinate
    faces = invoke('tflex_list_faces', {'target_ref': target})['faces']
    matching = [face for face in faces if face.get('surface_type') == 'PlaneSurface'
                and _near_vector(face.get('min_mm'), face_low) and _near_vector(face.get('max_mm'), face_high)]
    if len(faces) != 6 or len(matching) != 1:
        raise RuntimeError('Мост не нашёл единственную подходящую наружную грань прямоугольного блока.')

    operation_id = str(uuid4())
    result = invoke('tflex_run', {'id': 'drill_side_blind_bore', 'operation_id': operation_id,
        'document_id': document['document_id'], 'expected_revision': document['revision'],
        'args': {'target_ref': target, 'face_ref': matching[0]['ref'],
                 'entry_center_mm': entry, 'diameter_mm': diameter, 'depth_mm': depth}})
    verified = (result.get('result_evidence') or {}).get('side_blind_bore') or {}
    floor = entry.copy()
    floor[index] = face_coordinate + sign * depth
    measured = verified.get('after_commit') or {}
    after = (result.get('context') or {}).get('document') or {}
    if (after.get('document_id') != document['document_id']
            or type(after.get('revision')) is not int or after['revision'] <= document['revision']
            or verified.get('verified') is not True or verified.get('axis') != axis
            or verified.get('inward_sign') != sign or not _near_vector(verified.get('floor_center_mm'), floor)
            or not all(measured.get(key) is True for key in ('open_entry', 'void_inside_bore', 'material_behind_floor'))
            or not _near_vector([verified.get('diameter_mm'), verified.get('depth_mm')], [diameter, depth])):
        raise RuntimeError('Мост не подтвердил ось, диаметр и глухое дно. Проверьте фактическое состояние перед повтором. UUID '+operation_id+'.')
    return f'Построил глухое отверстие Ø{diameter:g} глубиной {depth:g} мм. Дно на {axis}={floor[index]:g} мм, материал за дном подтверждён.'


_SELECTED_CENTER_BORE=re.compile(
    r'\s*(?:просверли|сделай|добавь)\s+(?:здесь|тут|на\s+(?:выделенной|выбранной|этой)\s+грани)\s+'
    rf'глухое\s+отверстие\s*[Ø⌀φ]\s*({_NUMBER})\s*(?:мм\s*)?'
    rf'глубиной\s*({_NUMBER})\s*мм\s+по\s+центру[.!]?\s*', re.I,
)
_SELECTED_THROUGH_BORE=re.compile(
    r'\s*(?:просверли|сделай|добавь)\s+'
    r'(?:по\s+центру\s+(?:выделенной|выдленной|выбранной|этой)\s+грани\s+(?:сквозное\s+отверстие|отверстие\s+сквозное)'
    r'|(?:на\s+(?:выделенной|выдленной|выбранной|этой)\s+грани|здесь|тут)\s+по\s+центру\s+сквозное\s+отверстие)'
    rf'\s*(?:[Ø⌀φ]\s*|(?:диаметр(?:ом)?|диамтер)\s+)?({_NUMBER})\s*(?:мм)?[.!]?\s*', re.I,
)
SELECTED_BORE_TOOLS=TOOLS|{'tflex_verify_model_features'}


def selected_center_bore(prompt, snapshot):
    match=_SELECTED_CENTER_BORE.fullmatch(prompt)
    items=(snapshot or {}).get('items',[])
    through=_SELECTED_THROUGH_BORE.fullmatch(prompt) if not match else None
    if (not (match or through) or (snapshot or {}).get('total')!=1
            or len(items)!=1 or items[0].get('kind')!='face'):
        return None
    reference=items[0].get('ref')
    if not reference:
        return None
    values=[float(value.replace('−','-').replace(',','.')) for value in (match or through).groups()]
    diameter=values[0]
    depth=values[1] if match else None
    if diameter<.02 or (depth is not None and depth<.01) or not all(map(math.isfinite,values)):
        raise RuntimeError('Укажите положительный диаметр и, для глухого отверстия, глубину.')
    return reference,diameter,depth


def _through_center_material(invoke,target,center,low,high,axis,transverse,diameter):
    margin=min(.05,(high[axis]-low[axis])/4)
    if margin<=.001:
        return False
    points=[]
    for coordinate in (low[axis]+margin,(low[axis]+high[axis])/2,high[axis]-margin):
        point=center.copy()
        point[axis]=coordinate
        points.append(point)
        for index in transverse:
            for direction in (-1,1):
                rim=point.copy()
                rim[index]+=direction*(diameter/2+.01)
                points.append(rim)
    evidence=invoke('tflex_sample_material',{'target_ref':target,'points_mm':points}).get('samples',[])
    return len(evidence)==len(points) and all(sample.get('enclosure')=='inside' for sample in evidence)


def drill_selected_center_bore(spec, pinned, invoke):
    reference,diameter,depth=spec
    state=invoke('tflex_get_context',{})
    document=state.get('document') or {}
    if (document!=pinned or reference.get('document_id')!=document.get('document_id')
            or reference.get('revision')!=document.get('revision')):
        raise RuntimeError('Деталь изменилась. Выделите входную грань заново.')
    operations=[row for row in state.get('operations',[]) if row.get('top_level') is True]
    if len(operations)!=1 or (depth is not None and operations[0].get('type')!='Block'):
        return None
    target=operations[0]['ref']
    before=invoke('tflex_measure',{'target_ref':target})['measurement']
    if before.get('valid') is not True or before.get('body_count')!=1:
        raise RuntimeError('T-FLEX не подтвердил одно валидное тело.')
    faces=invoke('tflex_list_faces',{'target_ref':target})['faces']
    matched=[face for face in faces if face.get('ref')==reference and face.get('surface_type')=='PlaneSurface']
    if len(matched)!=1 or (depth is not None and len(faces)!=6):
        return None
    face=matched[0]
    low,high=before['min_mm'],before['max_mm']
    face_low,face_high=face['min_mm'],face['max_mm']
    axes=[i for i in range(3) if abs(face_low[i]-face_high[i])<=.001]
    if len(axes)!=1:
        return None
    index=axes[0]
    entry=face_low[index]
    expect_low,expect_high=low.copy(),high.copy()
    expect_low[index]=expect_high[index]=entry
    if not any(abs(entry-limit)<=.001 for limit in (low[index],high[index])):
        return None
    transverse=[i for i in range(3) if i!=index]
    if depth is not None and (not _near_vector(face_low,expect_low) or not _near_vector(face_high,expect_high)):
        return None
    if depth is None and any(abs((face_low[i]+face_high[i])-(low[i]+high[i]))>.002
                             or face_high[i]-face_low[i]<=diameter+.02 for i in transverse):
        return None
    if any(diameter+.02>=high[i]-low[i] for i in transverse):
        raise RuntimeError('Диаметр отверстия выходит за границу выбранной грани.')
    if depth is not None and depth>=high[index]-low[index]-.01:
        raise RuntimeError('Глубина отверстия не оставляет материал за дном.')
    axis='XYZ'[index]
    from_low=abs(entry-low[index])<=.001
    floor=None if depth is None else entry + (depth if from_low else -depth)
    span=[low[index],high[index]] if floor is None else sorted((entry,floor))
    args={'target_ref':target,'axis':axis,'diameter_mm':diameter,'mode':'through' if floor is None else 'blind'}
    if floor is not None:
        args.update(entry_face_ref=reference,depth_mm=depth)
    else:
        center=[(a+b)/2 for a,b in zip(face_low,face_high)]
        # The plain through-hole operation uses the stock centre. Check that
        # the requested entry and the opposite exit contain solid material.
        if not _through_center_material(invoke,target,center,low,high,index,transverse,diameter):
            return None
    operation_id=str(uuid4())
    result=invoke('tflex_run',{'id':'hole','operation_id':operation_id,'document_id':document['document_id'],
        'expected_revision':document['revision'],'args':args})
    after=(result.get('context') or {}).get('document') or {}
    if (after.get('document_id')!=document['document_id'] or type(after.get('revision')) is not int
            or after['revision']<=document['revision']):
        raise RuntimeError('Поправку не подтвердила новая редакция детали. UUID '+operation_id+'.')
    proof=invoke('tflex_verify_model_features',{'document_id':after['document_id'],'expected_revision':after['revision'],
        'required_features':[{'feature_id':'bore','source':'Отверстие по центру выделенной грани'},
                             {'feature_id':'block','source':'Исходные габариты тела'}],
        'features':[
            {'feature_id':'bore','checks':[{'kind':'bore_axis','expected':{
                'axis':axis,'center_uv_mm':[(low[i]+high[i])/2 for i in transverse],
                'diameter_mm':diameter,'axial_span_mm':span,
                'void_below':floor is None or from_low,'void_above':floor is None or not from_low,
            }}]},
            {'feature_id':'block','checks':[{'kind':'bounds','expected':{'min_mm':low,'max_mm':high}}]},
        ],
    })
    if proof.get('all_checks_passed') is not True or proof.get('body_count')!=1:
        raise RuntimeError('T-FLEX не подтвердил отверстие на выделенной грани. Проверьте деталь перед повтором. UUID '+operation_id+'.')
    if floor is None:
        return f'Просверлил по центру выделенной грани сквозное отверстие Ø{diameter:g} мм.'
    return f'Просверлил по центру выделенной грани глухое отверстие Ø{diameter:g} глубиной {depth:g} мм. Дно на {axis}={floor:g} мм.'
