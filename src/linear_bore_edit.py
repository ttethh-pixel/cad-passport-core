"""Change the pitch and count of an existing native through-bore pattern."""

import math
import re
from uuid import uuid4

TOOLS = {'tflex_get_context', 'tflex_list_faces', 'tflex_run'}
_NUMBER = r'[+−-]?\d+(?:[.,]\d+)?'
_REQUEST = re.compile(
    rf'\s*для\s+массива\s*[Ø⌀]\s*({_NUMBER})\s+по\s+X\s*,\s*первая\s+ось\s*'
    rf'\(\s*({_NUMBER})\s*[,;]\s*({_NUMBER})\s*\)\s*,\s*(\d{{1,2}})\s+позици(?:и|й)'
    rf'\s+с\s+шагом\s+({_NUMBER})\s*(?:мм\s*)?,\s*(?:задай|сделай)\s+(\d{{1,2}})'
    rf'\s+позици(?:и|й)\s+и\s+шаг\s+({_NUMBER})\s*(?:мм\s*)?[.!]?\s*', re.I,
)


def parse_linear_bore_edit(prompt):
    match = _REQUEST.fullmatch(prompt)
    if not match:
        return None
    diameter, x, y, old_count, old_step, count, step = (
        float(value.replace('−', '-').replace(',', '.')) for value in match.groups()
    )
    if (not all(map(math.isfinite, (diameter, x, y, old_step, step))) or diameter <= 0
            or not (2 <= old_count <= 32 and 2 <= count <= 32)
            or min(old_step, step) <= diameter+.01):
        raise RuntimeError('Проверьте параметры массива. Требуются 2–32 позиции без пересечения отверстий.')
    return diameter, x, y, int(old_count), old_step, int(count), step


def _near(actual, expected):
    return type(actual) in (int, float) and abs(actual-expected) <= .001


def _centres(faces, diameter):
    cylinders = [face for face in faces if 'cylinder_diameter_mm' in face]
    if any(face.get('bore_axial_axis') != 'Z' or face.get('bore_axis_void_below') is not True
           or face.get('bore_axis_void_above') is not True or not _near(face['cylinder_diameter_mm'], diameter)
           or len(face.get('cylinder_axis_origin_mm', [])) != 3 for face in cylinders):
        raise RuntimeError('Мост не подтвердил, что все отверстия исходного массива сквозные и имеют заданный диаметр.')
    return sorted(face['cylinder_axis_origin_mm'][:2] for face in cylinders)


def _matches(centres, x, y, count, step):
    return len(centres) == count and all(len(pair) == 2 and _near(pair[0], x+i*step) and _near(pair[1], y)
                                         for i,pair in enumerate(centres))


def edit_linear_bore_array(spec, pinned, invoke):
    diameter, x, y, old_count, old_step, count, step = spec
    state = invoke('tflex_get_context', {})
    document = state.get('document')
    if not document or document != pinned or state.get('native_mass_properties') is False:
        raise RuntimeError('Нужна закреплённая тестовая плита с доступным точным обмером объёма.')
    operations = state.get('operations', [])
    top = [row['ref'] for row in operations if row.get('top_level') is True and row.get('type') == 'BooleanOperation']
    arrays = [row['ref'] for row in operations if row.get('top_level') is False and row.get('type') == 'LinearArrayOperation']
    if len(operations) != 4 or len(top) != 1 or len(arrays) != 1:
        raise RuntimeError('Нужно одно вычитание нераздельного массива сквозных резцов из прямоугольной тестовой плиты.')
    faces = invoke('tflex_list_faces', {'target_ref':top[0], 'include_bore_evidence':True})['faces']
    if not _matches(_centres(faces, diameter), x, y, old_count, old_step):
        raise RuntimeError('Исходные оси, количество или шаг массива не совпали с заданием. Сначала перечитайте текущие размеры.')
    if count == old_count and _near(step, old_step):
        return f'В массиве уже {count} позиций с шагом {step:g} мм.'

    operation_id = str(uuid4())
    result = invoke('tflex_run', {'id':'test_edit_linear_bore_array', 'operation_id':operation_id,
        'document_id':document['document_id'], 'expected_revision':document['revision'],
        'args':{'target_ref':top[0], 'tool_ref':arrays[0], 'expected_count':old_count,
                'expected_step_mm':old_step, 'count':count, 'step_mm':step}})
    evidence = (result.get('result_evidence') or {}).get('linear_bore_array') or {}
    context = result.get('context') or {}
    expected_ids = sorted(row['ref']['id'] for row in operations)
    observed_ids = sorted(row['ref']['id'] for row in context.get('operations', []))
    after = evidence.get('after_commit') or {}
    newer = context.get('document') or {}
    if (evidence.get('verified') is not True or observed_ids != expected_ids
            or newer.get('document_id') != document['document_id']
            or type(newer.get('revision')) is not int or newer['revision'] <= document['revision']
            or not _near(after.get('diameter_mm'), diameter)
            or not _matches(after.get('centers_xy_mm', []), x, y, count, step)):
        raise RuntimeError('Правка массива или сохранение нативных связей не подтверждены. Сначала перечитайте состояние. UUID '+operation_id+'.')
    return f'Массив обновлён. Позиций {count}, шаг {step:g} мм. Исходный резец и сквозные отверстия Ø{diameter:g} подтверждены.'
