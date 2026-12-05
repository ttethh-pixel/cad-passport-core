"""Bind an explicitly dimensioned side bore to a measured native face."""

import math
import re
from uuid import uuid4

TOOLS = {'tflex_get_context', 'tflex_measure', 'tflex_list_faces', 'tflex_run'}
_NUMBER = r'[+−-]?\d+(?:[.,]\d+)?'
_REQUEST = re.compile(
    rf'\s*на\s+(?:(?:длинной|короткой)\s+)?боковой\s+грани\s+([xy])\s*=\s*({_NUMBER})'
    rf'\s+(?:сделай|просверли)\s+глухое(?:\s+отверстие)?\s*[Ø⌀φ]\s*({_NUMBER})\s*[×xх]\s*({_NUMBER})'
    rf'\s*(?:мм\s+)?\s*с\s+центром\s+([xyz])\s*=\s*({_NUMBER})\s*,\s*([xyz])\s*=\s*({_NUMBER})'
    r'\s*,?\s*внутрь\s*([+−-])\s*([xy])[.!]?\s*', re.I,
)


def parse_side_blind_bore(prompt):
    match = _REQUEST.fullmatch(prompt)
    if not match:
        return None
    axis, face, diameter, depth, a, value_a, b, value_b, sign, direction = match.groups()
    axis, a, b, direction = (letter.upper() for letter in (axis, a, b, direction))
    if {axis, a, b} != set('XYZ') or axis != direction:
        raise RuntimeError('Укажите координату боковой грани, две координаты центра и направление вдоль оси грани.')

    def number(text):
        return float(text.replace('−', '-').replace(',', '.'))

    coordinates = {axis: number(face), a: number(value_a), b: number(value_b)}
    entry = [coordinates[k] for k in 'XYZ']
    diameter, depth = number(diameter), number(depth)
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
