"""Apply and verify one explicit edge finish on an existing rectangular block."""

from itertools import product
import json
import math
from pathlib import Path
import re
from uuid import uuid4

TOOLS = {'tflex_get_context', 'tflex_list_edges', 'tflex_list_faces', 'tflex_measure', 'tflex_run'}
_NUMBER = r'\d+(?:[.,]\d+)?'
_FINISH = (
    rf'(?:(?:сними|сделай|добавь)\s+фаску\s*({_NUMBER})\s*(?:[×xх]\s*|мм\s+под\s+)45\s*(?:°|градус(?:а|ов)?)'
    rf'|(?:(?:добавь|сделай)\s+скругление|скругли)\s*R\s*({_NUMBER}))'
)
_REQUEST = re.compile(
    r'\s*'+_FINISH+
    r'\s+на\s+(?:одной\s+)?кромке\s+([XYZ])\s*=\s*(min|max)\s*,\s*([XYZ])\s*=\s*(min|max)[.!]?\s*', re.I,
)
_POINT = r'\[\s*'+r'\s*,\s*'.join([r'(-?\d+(?:\.\d+)?)']*3)+r'\s*\]'
_ENDPOINT_REQUEST = re.compile(
    r'\s*(?:на\s+открытой\s+(?:детали|модели)\s+)?'+_FINISH+
    r'\s+на\s+(?:ребре|кромке)\s+(?:между|от)\s*'+_POINT+r'\s+(?:и|до)\s*'+_POINT+r'[.!]?\s*', re.I,
)


_SELECTED_EDGE = (
    r'(?:\s+(?:на\s+(?:(?:одном\s+)?(?:выделенном|выбранном)\s+р[её]бре'
    r'|(?:одной\s+)?(?:выделенной|выбранной)\s+кромке|этом\s+р[её]бре|этой\s+кромке)'
    r'|здесь|тут))?'
)
_ONLY_SELECTED_EDGE = r'(?:\s*[,.;]\s*(?:обработай\s+)?только\s+(?:это\s+р[её]бро|эту\s+кромку))?'
_ROUND_SELECTED_EDGE = re.compile(
    rf'\s*скругли\s+(?:только\s+)?(?:(?:выделенное|выбранное|это)\s+р[её]бро'
    rf'|(?:выделенную|выбранную|эту)\s+кромку)\s+'
    rf'(?:R\s*|(?:с\s+)?радиусом\s+)({_NUMBER})\s*(?:мм)?'
    +_ONLY_SELECTED_EDGE+r'[.!]?\s*', re.I,
)
_SELECTED_FINISH = re.compile(
    rf'\s*(?:(?:сними|сделай|добавь|поставь)\s+фаску\s*({_NUMBER})'
    r'\s*(?:(?:[×xх]\s*|мм\s+под\s+)45\s*(?:°|градус(?:а|ов)?)|мм)?'
    rf'|(?:(?:добавь|сделай|поставь)\s+скругление|скругли)\s*(?:R\s*|(?:с\s+)?радиусом\s+)({_NUMBER})\s*(?:мм)?)'
    +_SELECTED_EDGE+_ONLY_SELECTED_EDGE+r'[.!]?\s*', re.I,
)
_CHAMFER_INTENT = json.loads((Path(__file__).resolve().parents[1] / 'catalog' / 'operation-intent.json')
                            .read_text(encoding='utf-8'))['chamfer_with_radius']
_AMBIGUOUS_EDGE_FINISH = re.compile(_CHAMFER_INTENT['pattern'], re.I)


def selected_edge_finish(prompt, snapshot):
    match=_SELECTED_FINISH.fullmatch(prompt)
    inverted=_ROUND_SELECTED_EDGE.fullmatch(prompt) if not match else None
    items=(snapshot or {}).get('items',[])
    if (not (match or inverted) or (snapshot or {}).get('total')!=1 or len(items)!=1
            or items[0].get('kind')!='edge'):
        return None
    ref=items[0].get('ref')
    if not ref:
        return None
    width,radius=match.groups() if match else (None,inverted[1])
    size=float((width or radius).replace(',','.'))
    if not math.isfinite(size) or size < .01:
        raise RuntimeError('Укажите положительный размер фаски или скругления.')
    return ('chamfer' if width else 'fillet',size,None),ref


def edge_finish_clarification(prompt, snapshot=None):
    match = _AMBIGUOUS_EDGE_FINISH.search(prompt)
    if not match:
        return None
    question=_CHAMFER_INTENT['question'].format(size=match[1])
    items=(snapshot or {}).get('items',[])
    if (snapshot or {}).get('total')==1 and len(items)==1 and items[0].get('kind')=='edge' and items[0].get('ref'):
        return question
    return question+' Какую кромку нужно обработать?'


def edge_finish_starter(prompt):
    text=prompt.strip()
    if _AMBIGUOUS_EDGE_FINISH.search(text):
        return None
    if re.match(r'(?:скругли|(?:добавь|сделай)\s+скругление)\b',text,re.I):
        return 'fillet_edges'
    if re.match(r'(?:сними|добавь|сделай|поставь)\s+фаску\b',text,re.I) and not re.search(r'\b(?:радиус\w*|r\s*\d)',text,re.I):
        return 'chamfer_edges'


def parse_edge_finish(prompt):
    match = _REQUEST.fullmatch(prompt)
    if match:
        width, radius, axis_a, side_a, axis_b, side_b = match.groups()
        dims = {'XYZ'.index(axis_a.upper()): side_a.lower(), 'XYZ'.index(axis_b.upper()): side_b.lower()}
        if len(dims) != 2:
            raise RuntimeError('Укажите две разные координатные стороны, пересечение которых задаёт одну кромку.')
    else:
        ends = _ENDPOINT_REQUEST.fullmatch(prompt)
        if not ends:
            return None
        width,radius,*coordinates = ends.groups()
        dims = (list(map(float,coordinates[:3])),list(map(float,coordinates[3:])))
        if not all(map(math.isfinite,(*dims[0],*dims[1]))) or sum(a!=b for a,b in zip(*dims))!=1:
            raise RuntimeError('Две точки должны задавать одну прямую координатную кромку.')
    size = float((width or radius).replace(',', '.'))
    if not math.isfinite(size) or size < .01:
        raise RuntimeError('Укажите положительный размер фаски или скругления.')
    return 'chamfer' if width else 'fillet', size, dims


def _near(a, b, tolerance=.001):
    return type(a) in (int,float) and abs(a-b) <= tolerance


def _vector(actual, wanted):
    return len(actual) == len(wanted) and all(_near(a,b) for a,b in zip(actual,wanted))


def _box(entity, low, high):
    return _vector(entity.get('min_mm', []), low) and _vector(entity.get('max_mm', []), high)


def _edge_box(low, high, fixed):
    lo, hi = low.copy(), high.copy()
    for axis, value in fixed.items():
        lo[axis] = hi[axis] = value
    return lo, hi


def outer_edge_sides(first, last, low, high):
    sides = {i:side for i in range(3) if _near(first[i],last[i])
             for side,point in (('min',low),('max',high)) if _near(first[i],point[i])}
    direction = [i for i in range(3) if not _near(first[i],last[i])]
    if len(sides) != 2 or len(direction) != 1:
        raise RuntimeError('Указанные точки не задают одну наружную кромку детали.')
    axis = direction[0]
    if not _vector(sorted((first[axis],last[axis])),[low[axis],high[axis]]):
        raise RuntimeError('Укажите оба конца наружной кромки детали.')
    return sides


def verify_finished_edge(spec, low, high, target, invoke, mass_available):
    measure = invoke('tflex_measure', {'target_ref':target})['measurement']
    faces = invoke('tflex_list_faces', {'target_ref':target,'include_bore_evidence':True})['faces']
    edges = invoke('tflex_list_edges', {'target_ref':target})['edges']
    _verify_finish(spec,low,high,measure,faces,edges,mass_available)


def _verify_finish(spec, low, high, measure, faces, edges, mass_available):
    kind, size, sides = spec
    fixed = {i:(high if side == 'max' else low)[i] for i,side in sides.items()}
    inward = {i:-1 if side == 'max' else 1 for i,side in sides.items()}
    inner = {i:fixed[i]+inward[i]*size for i in fixed}
    a,b = fixed
    longitudinal, = set(range(3))-fixed.keys()
    finish_low, finish_high = low.copy(), high.copy()
    for axis in fixed:
        finish_low[axis],finish_high[axis] = sorted((fixed[axis],inner[axis]))
    candidates = [face for face in faces if _box(face,finish_low,finish_high)]
    boundaries = [_edge_box(low, high, {a:fixed[a], b:inner[b]}),
                  _edge_box(low, high, {a:inner[a], b:fixed[b]})]
    sharp = _edge_box(low, high, fixed)
    if (measure.get('valid') is not True or measure.get('body_count') != 1 or not _box(measure,low,high)
            or len(faces) != 7 or len(edges) != 15 or len(candidates) != 1
            or any(_box(edge,*sharp) for edge in edges)
            or any(sum(_box(edge,*box) for edge in edges) != 1 for box in boundaries)):
        raise RuntimeError('Мост не подтвердил обработку ровно одной кромки и сохранение габаритов.')

    for axis in range(3):
        i,j = [index for index in range(3) if index != axis]
        for u,v in product((low[i],high[i]), (low[j],high[j])):
            coords = {i:u,j:v}
            if all(index not in coords or coords[index] == value for index,value in fixed.items()):
                continue
            box = _edge_box(low, high, coords)
            if sum(_box(edge,*box) for edge in edges) != 1:
                raise RuntimeError('Изменилась соседняя кромка за пределами обработанного угла.')

    face = candidates[0]
    if kind == 'chamfer':
        normal = face.get('plane_normal', [])
        inv_sqrt_2 = math.sqrt(.5)
        expected_normal = [inward.get(i,0)*inv_sqrt_2 for i in range(3)]
        if (face.get('surface_type') != 'PlaneSurface' or not
                (_vector(normal,expected_normal) or _vector(normal,[-v for v in expected_normal]))):
            raise RuntimeError('Мост не подтвердил плоскость фаски под 45°.')
        removed_area = size**2 / 2
    else:
        axis, origin = face.get('cylinder_axis', []),face.get('cylinder_axis_origin_mm', [])
        if (len(axis) != 3 or len(origin) != 3 or not _near(abs(axis[longitudinal]),1)
                or not _near(face.get('cylinder_diameter_mm'),2*size)
                or any(not _near(origin[i],inner[i]) for i in fixed)):
            raise RuntimeError('Мост не подтвердил центр, направление или радиус скругления.')
        removed_area = size**2 * (1-math.pi/4)
    expected = math.prod(b-a for a,b in zip(low,high))-removed_area*(high[longitudinal]-low[longitudinal])
    if (mass_available or measure.get('volume_mm3') is not None) and not _near(measure.get('volume_mm3'),expected,.01):
        raise RuntimeError('Объём после обработки кромки не совпал с расчётом.')


def finish_edge(spec, pinned, invoke, *, selected_ref=None):
    kind,size,sides = spec
    state = invoke('tflex_get_context', {})
    document = state.get('document')
    operations = state.get('operations') or []
    if not document or document != pinned:
        raise RuntimeError('Закреплённый документ или его редакция изменились перед обработкой кромки.')
    if (len(operations) != 1 or operations[0].get('type') != 'Block'
            or operations[0].get('top_level') is not True):
        if selected_ref is not None:
            return None
        raise RuntimeError('Выберите открытую деталь с одним необработанным прямоугольным блоком.')
    stock = operations[0]['ref']
    if selected_ref is not None:
        edges=invoke('tflex_list_edges',{'target_ref':stock})['edges']
        matches=[edge for edge in edges if edge.get('ref')==selected_ref]
        if len(matches)!=1:
            raise RuntimeError('Не удалось подтвердить именно выделенную кромку. Выделите её повторно.')
        sides=matches[0]['min_mm'],matches[0]['max_mm']
    before = invoke('tflex_measure', {'target_ref':stock})['measurement']
    if before.get('valid') is not True or before.get('body_count') != 1:
        raise RuntimeError('Исходный блок не прошёл проверку геометрии.')
    low,high = before['min_mm'],before['max_mm']
    if isinstance(sides,tuple):
        first,last = sides
        sides = outer_edge_sides(first,last,low,high)
        spec = kind,size,sides
    if any(size >= high[i]-low[i]-.01 for i in sides):
        raise RuntimeError('Размер обработки превышает доступное место у кромки.')
    fixed = {i:(high if side == 'max' else low)[i] for i,side in sides.items()}
    edge_low,edge_high = _edge_box(low, high, fixed)
    edge_result = invoke('tflex_list_edges', {'target_ref':stock, 'include_curve_evidence':True,
                   'bounds':{'min_mm':edge_low, 'max_mm':edge_high}})
    matches = edge_result.get('edges', [])
    samples = matches[0].get('curve_samples_mm', []) if len(matches) == 1 else []
    if (edge_result.get('matched_count') != 1 or edge_result.get('total_edges') != 12 or len(samples) != 65
            or any(len(point) != 3 or any(not _near(point[i],value) for i,value in fixed.items()) for point in samples)):
        raise RuntimeError('По указанным координатам не подтверждена одна прямая угловая кромка блока.')

    if selected_ref is not None and matches[0]['ref']!=selected_ref:
        raise RuntimeError('Геометрия по координатам не совпала с выделенной кромкой.')

    operation_id = str(uuid4())
    dimensions = {'width_mm':size,'angle_deg':45} if kind == 'chamfer' else {'radius_mm':size}
    result = invoke('tflex_run', {'id':kind+'_edges', 'operation_id':operation_id,
        'document_id':document['document_id'], 'expected_revision':document['revision'],
        'args':{'edge_refs':[matches[0]['ref']], **dimensions}})
    after = (result.get('context') or {}).get('document') or {}
    target = result.get('created_ref') or {}
    if (after.get('document_id') != document['document_id'] or type(after.get('revision')) is not int
            or after['revision'] <= document['revision'] or target.get('kind') != 'operation'
            or target.get('document_id') != after['document_id'] or target.get('revision') != after['revision']):
        raise RuntimeError('Не подтверждён результат обработки кромки. UUID '+operation_id+'.')
    verify_finished_edge(spec,low,high,target,invoke,state.get('native_mass_properties') is not False)
    finish = f'фаску {size:g} × 45°' if kind == 'chamfer' else f'скругление R{size:g}'
    return f'Выполнил {finish} на одной кромке. Мост подтвердил размер обработки и прежние габариты блока.'
