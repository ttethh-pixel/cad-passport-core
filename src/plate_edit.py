"""Typed edits for an existing rectangular plate with a measured through bore."""
import json
import math
import re
from uuid import uuid4

from cad_modes import CODEMODE_MODES


_NUMBER = r'[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)'
_REQUEST = re.compile(
    rf'\s*(?:в открытой плите\s+)?углуби\s+(?:существующий\s+)?карман\s+до\s+(?P<depth>{_NUMBER})\s*мм'
    rf'(?:\s+и\s+|[.!]\s*(?:затем\s+)?)перенеси\s+(?:существующее\s+)?(?:сквозное\s+)?отверстие\s*'
    rf'[Ø⌀]\s*(?P<diameter>{_NUMBER})\s*(?:мм\s+)?в\s+X\s*=?\s*(?P<x>{_NUMBER})\s*[,;]?\s*'
    rf'Y\s*=?\s*(?P<y>{_NUMBER})(?:\s*мм)?[.!]?\s*',
    re.I,
)
_COORDINATES = rf'\(\s*({_NUMBER})\s*[,;]\s*({_NUMBER})\s*\)'
_MOVE_REQUEST = re.compile(
    rf'\s*(?:в открытой плите\s+)?перенеси\s+(?:(?:второе|существующее)\s+)?'
    rf'(?:сквозное\s+)?отверстие\s+из\s+{_COORDINATES}\s+в\s+{_COORDINATES}'
    r'\s*,?\s*оставь сквозным\s+и\s+сохрани\s+привязку\s+к нижней плоскости\s+'
    r'и\s+исходным базовым р[её]брам[.!]?\s*', re.I,
)
MOVE_TOOLS = {'tflex_get_context','tflex_list_documents','tflex_measure',
              'tflex_list_faces','tflex_run','tflex_verify_model_features'}
_TOOL = 'edit_plate_pocket_and_bore'
_FIELDS = ('depth_mm', 'diameter_mm', 'x_mm', 'y_mm')
_TOOL_DEFINITION = {'type': 'function', 'function': {
    'name': _TOOL,
    'description': 'Углубить существующий карман и перенести сквозное отверстие в открытой плите.',
    'parameters': {'type': 'object', 'additionalProperties': False,
                   'required': list(_FIELDS), 'properties': {
                       field: {'type': 'number', 'description': label} for field, label in zip(_FIELDS, (
                           'Новая глубина от верха плиты, мм', 'Диаметр выбранного отверстия, мм',
                           'Новая мировая координата X, мм', 'Новая мировая координата Y, мм',
                       ))}},
}}


def _near(first, second):
    return abs(first - second) < .002


def _current_plate(invoke, diameter=None, *, old_center=None, pinned_document=None):
    context = invoke('tflex_get_context', {})
    doc = context['document']
    if not doc.get('active') or (pinned_document is not None and doc!=pinned_document):
        return None
    documents = invoke('tflex_list_documents', {})['documents']
    matches = [item for item in documents if item['document_id']==doc['document_id']]
    if ((pinned_document is None and len(documents)!=1) or len(matches)!=1
            or matches[0]['revision'] != doc['revision'] or not matches[0].get('has_model')
            or matches[0].get('has_drawing')):
        return None
    operations = context['operations']
    top = [op for op in operations if op['top_level']]
    if len(top) != 1 or top[0]['type'] != 'BooleanOperation':
        return None
    target = top[0]['ref']
    measurement = invoke('tflex_measure', {'target_ref': target})['measurement']
    if not measurement['valid'] or measurement['body_count'] != 1:
        return None
    faces = invoke('tflex_list_faces', {'target_ref': target,
        'include_bore_evidence': True, 'include_channel_evidence': True})['faces']
    floors = [face for face in faces if face.get('planar_void_axis') == 2 and face.get('planar_void_side') == 1]
    bores = [face for face in faces if face.get('bore_axis_void_below') is True
             and face.get('bore_axis_void_above') is True
             and (diameter is None or _near(face['cylinder_diameter_mm'],diameter))
             and (old_center is None or (face.get('bore_axial_axis')=='Z'
                  and all(_near(a,b) for a,b in zip(face['cylinder_axis_origin_mm'][:2],old_center))))]
    if len(floors) != 1 or len(bores) != 1:
        return None
    center = bores[0]['cylinder_axis_origin_mm'][:2]
    diameter = bores[0]['cylinder_diameter_mm']
    anchored = []
    for op in operations:
        datum = op.get('datum_binding') or {}
        if op['type'] != 'Cylinder' or datum.get('verified') is not True:
            continue
        offsets = datum['offsets_mm'][:2]
        if all(_near(base + offset, axis) for base, offset, axis in zip(measurement['min_mm'], offsets, center)):
            anchored.append(op)
    if len(anchored) == 1:
        bore = anchored[0]
        stock = int(bore['datum_binding']['stock_id'], 16)
        pockets = [op['ref'] for op in operations if op['type'] == 'Block' and op['ref']['id'] != stock]
        if len(pockets) != 1:
            return None
        pocket, tool, has_datums = pockets[0], bore['ref'], True
    elif not anchored:
        chain = context.get('plate_cut_chain') or {}
        cutters = [entry['tool_ref'] for entry in chain.get('bores', [])
                   if _near(entry['diameter_mm'], diameter)]
        if chain.get('target_ref') != target or not chain.get('pocket_ref') or len(cutters) != 1:
            return None
        pocket, tool, has_datums = chain['pocket_ref'], cutters[0], False
    else:
        return None
    return doc, target, pocket, tool, floors[0]['min_mm'][2], center, measurement['max_mm'][2], has_datums, diameter


def _verification_features(before, diameter, old_center, new_center, new_floor):
    bounds = before['bounds_mm']
    features = [{'feature_id': 'stock', 'checks': [
        {'kind': 'bounds', 'expected': {'min_mm': bounds[:3], 'max_mm': bounds[3:]}}]}]
    for index, bore in enumerate(before['neighbor_bores']):
        center = bore['cylinder_axis_origin_mm'][:2]
        size = bore['cylinder_diameter_mm']
        if _near(size, diameter) and all(_near(a, b) for a, b in zip(center, old_center)):
            center = new_center
        features.append({'feature_id': f'bore_{index}', 'checks': [
            {'kind': 'bore_z', 'expected': {'center_xy_mm': center, 'diameter_mm': size,
                'z_span_mm': bore['bore_axial_span_mm'], 'void_below': True, 'void_above': True}}]})
    old_floor = before['floor_z_mm']
    pocket_checks = []
    for face in before['pocket_faces']:
        limits = {key: [*face[key][:2], new_floor if _near(face[key][2], old_floor) else face[key][2]]
                  for key in ('min_mm', 'max_mm')}
        pocket_checks.append({'kind': 'face', 'expected': {
            'surface_type': 'PlaneSurface', **limits,
            'void_axis': face['planar_void_axis'], 'void_side': face['planar_void_side']}})
    features.append({'feature_id': 'pocket', 'checks': pocket_checks})
    return features

def parse_datum_bore_move(prompt):
    match = _MOVE_REQUEST.fullmatch(prompt.replace('−','-'))
    if match:
        coords = [float(value.replace(',','.')) for value in match.groups()]
        if all(map(math.isfinite,coords)) and any(not _near(a,b) for a,b in zip(coords,coords[2:])):
            return coords[:2],coords[2:]


def move_datum_plate_bore(spec, pinned, invoke):
    if not pinned:
        raise RuntimeError('Выберите открытую плиту с исходными базовыми привязками.')
    old, new = spec
    selected = _current_plate(invoke,old_center=old,pinned_document=pinned)
    if not selected:
        raise RuntimeError('Мост не подтвердил одно сквозное отверстие в исходной точке.')
    doc,target,_,tool,floor,center,_,has_datums,diameter = selected
    if not has_datums:
        raise RuntimeError('Мост не подтвердил три исходные базовые опоры отверстия.')
    result = invoke('tflex_run', {
        'id':'test_move_plate_bore','operation_id':str(uuid4()),
        'document_id':doc['document_id'],'expected_revision':doc['revision'],
        'args':{'target_ref':target,'tool_ref':tool,'require_stock_datums':True,
                'expected_center_xy_mm':center,'center_xy_mm':new},
    })
    proof = result.get('bore_move_evidence') or {}
    after = result.get('context',{}).get('document') or {}
    if (proof.get('verified') is not True or (proof.get('datum_binding') or {}).get('verified') is not True
            or after.get('document_id')!=doc['document_id']
            or type(after.get('revision')) is not int or after['revision']<=doc['revision']):
        raise RuntimeError('Мост не подтвердил перенос отверстия и сохранение трёх базовых опор.')
    features = _verification_features(proof['before'],diameter,center,new,floor)
    invoke('tflex_verify_model_features',{
        'document_id':after['document_id'],'expected_revision':after['revision'],'features':features,
        'required_features':[{'feature_id':row['feature_id'],'source':'Перенос отверстия'}
                             for row in features],
    })
    return f'Сквозное отверстие Ø{diameter:g} мм перенесено в X={new[0]:g}, Y={new[1]:g} мм. Три исходные опоры сохранены.'


def edit_plate_pocket_and_bore(agent, prompt, cancelled):
    """Confirm the numeric request once and execute verified native edits on the pinned document."""
    from progress import event

    match = _REQUEST.fullmatch(prompt)
    if not match or cancelled.is_set():
        return None
    values = [float(value.replace(',', '.')) for value in match.groups()]
    depth, diameter, x, y = values
    if not all(map(math.isfinite, values)) or min(depth, diameter) <= 0:
        return None
    mode = agent.settings.get('mcp_mode')
    route = 'stepwise_fallback' if mode in CODEMODE_MODES else 'stepwise_native'
    invoke = agent.build_invoker(cancelled, route)
    pinned = _current_plate(invoke, diameter)
    if pinned is None:
        return None
    doc, target, pocket, bore, floor, center, top, has_datums, _ = pinned
    if depth <= top - floor or all(_near(before, new) for before, new in zip(center, [x, y])):
        raise RuntimeError('Новая глубина должна быть больше текущей, а центр отверстия должен измениться.')
    messages = [{'role': 'system', 'content':
        'Вызови edit_plate_pocket_and_bore один раз. Передай depth_mm, diameter_mm, x_mm и y_mm точно из задания.'},
        {'role': 'user', 'content': prompt}]
    for _ in range(2):
        item_id, message = agent.request_completion(messages, [_TOOL_DEFINITION], cancelled)
        calls = message.get('tool_calls') or []
        function = calls[0].get('function', {}) if len(calls) == 1 and calls[0].get('id') else {}
        try:
            parameters = json.loads(function.get('arguments', ''))
        except (TypeError, ValueError):
            parameters = None
        if (function.get('name') == _TOOL and isinstance(parameters, dict) and set(parameters) == set(_FIELDS)
                and all(type(parameters[key]) in (int, float) and parameters[key] == value
                        for key, value in zip(_FIELDS, values))):
            break
        messages.append({'role': 'user', 'content':
            'Повтори структурированный вызов. Передай четыре числа из исходного запроса без единиц и округления.'})
    else:
        raise RuntimeError('Модель не передала точные параметры обеих правок. Геометрия ещё не изменена.')
    if agent.mcp.document != doc:
        raise RuntimeError('Документ или ревизия изменились перед правкой плиты.')
    if agent.mcp.task_metrics is not None:
        agent.mcp.task_metrics['execution_route'] = route

    def mutate(name, state, **args):
        return invoke('tflex_run', {'id': name, 'args': args, 'operation_id': str(uuid4()),
                                  'document_id': state['document_id'], 'expected_revision': state['revision']})

    result = mutate('test_resize_pocket_depth', doc, target_ref=target, tool_ref=pocket,
                    expected_floor_z_mm=floor, depth_mm=depth)
    proof = result.get('pocket_depth_evidence') or {}
    updated = result.get('context', {}).get('document', {})
    if (not proof.get('verified') or updated.get('document_id') != doc['document_id'] or
            updated.get('revision', -1) <= doc['revision'] or not _near(proof['after_commit']['floor_z_mm'], top - depth)):
        raise RuntimeError('Мост не подтвердил дно кармана. Перенос отверстия остановлен.')
    before = proof['before']
    if not has_datums:
        refresh = mutate('test_regenerate_plate_for_bore_move', updated,
                         target_ref=dict(target, revision=updated['revision']))
        refreshed = refresh.get('context', {}).get('document', {})
        if (refreshed.get('document_id') != doc['document_id'] or refreshed.get('revision', -1) <= updated['revision']
                or not _near(refresh['plate_refresh_after']['floor_z_mm'], top - depth)):
            raise RuntimeError('Мост не подтвердил перестройку перед переносом отверстия.')
        updated = refreshed
    result = mutate('test_move_plate_bore', updated, target_ref=dict(target, revision=updated['revision']),
                    tool_ref=dict(bore, revision=updated['revision']), expected_center_xy_mm=center,
                    center_xy_mm=[x, y], require_stock_datums=has_datums)
    proof = result.get('bore_move_evidence') or {}
    final = result.get('context', {}).get('document', {})
    if (not proof.get('verified') or (has_datums and not (proof.get('datum_binding') or {}).get('verified'))
            or final.get('document_id') != doc['document_id'] or not _near(proof['after_commit']['floor_z_mm'], top - depth)):
        raise RuntimeError('Мост не подтвердил перенос, сохранение баз и глубину кармана.')
    features = _verification_features(before, diameter, center, [x, y], top - depth)
    invoke('tflex_verify_model_features', {
        'document_id': final['document_id'], 'expected_revision': final['revision'], 'features': features,
        'required_features': [{'feature_id': feature['feature_id'], 'source': 'Правка открытой плиты'}
                              for feature in features],
    })
    bases = ' с сохранением баз' if has_datums else ''
    summary = f'Карман углублён до {depth:g} мм. Отверстие Ø{diameter:g} перенесено в X{x:g} Y{y:g} мм{bases}. Модель открыта.'
    if mode in CODEMODE_MODES:
        summary += ' Правки выполнены пошагово через MCP.'
    agent.messages.append({'role': 'assistant', 'content': summary})
    agent.emit(event('message_completed', item_id=item_id, text=summary))
    return item_id, summary
