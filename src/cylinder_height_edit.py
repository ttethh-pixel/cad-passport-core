"""Resize an existing symmetric cylinder without replacing its native operation."""

import math
import re
from uuid import uuid4

TOOLS = {'tflex_get_context', 'tflex_list_faces', 'tflex_measure', 'tflex_run'}
_NUMBER = r'\d+(?:[.,]\d+)?'
_REQUEST = re.compile(
    rf'\s*(?:измени|увеличь|уменьши)\s+(?:высоту|длину)\s+существующего\s+(?:цилиндра\s+)?'
    rf'[Ø⌀]\s*({_NUMBER})\s*[×xх]\s*({_NUMBER})\s*(?:мм\s*)?'
    rf'(?:на|до)\s+({_NUMBER})\s*(?:мм\s*)?\s+по\s+той\s+же\s+оси[.!]?\s*', re.I,
)


def parse_cylinder_height(prompt):
    match = _REQUEST.fullmatch(prompt)
    if not match:
        return None
    values = tuple(float(value.replace(',', '.')) for value in match.groups())
    if not all(math.isfinite(value) and .01 <= value <= 10000 for value in values):
        raise RuntimeError('Проверьте диаметр и длину цилиндра.')
    return values


def _near(a, b, tolerance=.001):
    return type(a) in (int, float) and abs(a-b) <= tolerance


def _check_cylinder(target, diameter, length, mass_available, invoke):
    measurement = invoke('tflex_measure', {'target_ref':target})['measurement']
    faces = invoke('tflex_list_faces', {'target_ref':target, 'include_bore_evidence':True})['faces']
    walls = [face for face in faces if face.get('surface_type') == 'CylinderSurface']
    if (measurement.get('valid') is not True or measurement.get('body_count') != 1
            or len(faces) != 3 or len(walls) != 1):
        raise RuntimeError('T-FLEX не подтвердил одно цилиндрическое тело с двумя плоскими торцами.')
    wall = walls[0]
    axis = wall.get('cylinder_axis', [])
    dominant = [i for i,value in enumerate(axis) if _near(abs(value), 1)]
    if len(axis) != 3 or len(dominant) != 1 or not _near(wall.get('cylinder_diameter_mm'), diameter):
        raise RuntimeError('Диаметр или направление оси цилиндра не совпали с заданием.')
    axial = dominant[0]
    low, high = measurement['min_mm'], measurement['max_mm']
    sizes = [b-a for a,b in zip(low, high)]
    center = [(a+b)/2 for a,b in zip(low, high)]
    caps = [face for face in faces if face.get('surface_type') == 'PlaneSurface']
    for end in (low, high):
        found = [face for face in caps if _near(abs(face.get('plane_normal', [0,0,0])[axial]), 1)
                 and _near(face['min_mm'][axial], end[axial]) and _near(face['max_mm'][axial], end[axial])]
        if len(found) != 1:
            raise RuntimeError('Не подтверждено положение плоского торца цилиндра.')
    if any(not _near(size, length if index == axial else diameter) for index,size in enumerate(sizes)):
        raise RuntimeError('Измеренная длина или габариты цилиндра не совпали с заданием.')
    if (mass_available or measurement.get('volume_mm3') is not None) and not _near(
            measurement.get('volume_mm3'), math.pi*(diameter/2)**2*length, .01):
        raise RuntimeError('Измеренный объём цилиндра не совпал с расчётом.')
    return axial, center


def change_cylinder_height(spec, pinned, invoke):
    diameter, old_length, new_length = spec
    snapshot = invoke('tflex_get_context', {})
    document = snapshot.get('document')
    operations = snapshot.get('operations') or []
    if (not document or document != pinned or len(operations) != 1
            or operations[0].get('type') != 'Cylinder' or operations[0].get('top_level') is not True):
        raise RuntimeError('Выберите тестовую деталь с одним исходным цилиндром.')
    source = operations[0]['ref']
    mass_available = snapshot.get('native_mass_properties') is not False
    axis, center = _check_cylinder(source, diameter, old_length, mass_available, invoke)
    if _near(old_length, new_length):
        return f'Длина цилиндра уже {new_length:g} мм.'

    operation_id = str(uuid4())
    result = invoke('tflex_run', {'id':'test_resize_cylinder', 'operation_id':operation_id,
        'document_id':document['document_id'], 'expected_revision':document['revision'],
        'args':{'target_ref':source, 'diameter_mm':diameter, 'height_mm':new_length}})
    after = (result.get('context') or {}).get('document') or {}
    created = result.get('created_ref') or {}
    if (after.get('document_id') != document['document_id']
            or type(after.get('revision')) is not int or after['revision'] <= document['revision']
            or created.get('id') != source['id'] or created.get('kind') != 'operation'
            or created.get('revision') != after['revision'] or created.get('document_id') != after['document_id']):
        raise RuntimeError('Не подтверждена правка исходного цилиндра. UUID '+operation_id+'.')
    checked_axis, checked_center = _check_cylinder(created, diameter, new_length, mass_available, invoke)
    if axis != checked_axis or any(not _near(a,b) for a,b in zip(checked_center,center)):
        raise RuntimeError('Мост не подтвердил сохранение оси и центра цилиндра. UUID '+operation_id+'.')
    return f'Изменил длину цилиндра с {old_length:g} до {new_length:g} мм. Ø{diameter:g}, ось {"XYZ"[axis]} и центр сохранились.'
