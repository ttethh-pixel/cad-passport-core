"""Place and verify an additional axial section on the existing bushing sheet."""

import math
import re
from uuid import uuid4

from drawing_diameter import dimensions_by_id, pinned_layout
from drawing_layout_review import LAYOUT_TOOL

TOOLS = {LAYOUT_TOOL, 'tflex_get_context', 'tflex_run'}
_REQUEST = re.compile(
    r'\s*добавь\s+второй\s+осевой\s+разрез\s+(?:через\s+плоскость\s+)?под\s+90\s*°\s+к\s+исходн(?:ому|ой)'
    r'\s*,?\s+и\s+сохрани\s+исходный\s+разрез\s+и\s+размеры[.!]?\s*', re.I,
)
_CLEARANCE = 5
_BOUNDS = (20,20,20,32)


def requests_second_section(prompt):
    return _REQUEST.fullmatch(prompt) is not None


def _bounds(item, key):
    box = (item.get(key) or {}).get('bounds_mm')
    if (isinstance(box, list) and len(box) == 4 and all(type(v) in (int,float) and math.isfinite(v) for v in box)
            and box[0] < box[2] and box[1] < box[3]):
        return box


def _overlaps(a,b):
    return a[0] < b[2]+_CLEARANCE and a[2] > b[0]-_CLEARANCE and a[1] < b[3]+_CLEARANCE and a[3] > b[1]-_CLEARANCE


def find_section_position(layout, end):
    frame = _bounds(layout,'frame_bounds_candidate')
    stamp = _bounds(layout,'title_block_bounds_candidate')
    existing = [_bounds(item,'sheet_bounds_candidate') for key in ('views','dimensions') for item in layout[key]]
    base = _bounds(end,'sheet_bounds_candidate')
    if not frame or not stamp or not base or any(box is None for box in existing):
        return None
    x,y = (base[0]+base[2])/2,(base[1]+base[3])/2
    left,bottom,right,top = _BOUNDS
    candidates = [(x,y+65),(x+65,y),(x,y-65),(x-65,y)]
    for dx in range(math.ceil(frame[0]+left+_CLEARANCE), math.floor(frame[2]-right-_CLEARANCE)+1, 5):
        for dy in range(math.ceil(frame[1]+bottom+_CLEARANCE), math.floor(frame[3]-top-_CLEARANCE)+1, 5):
            candidates.append((dx,dy))
    for cx,cy in candidates:
        candidate = [cx-left,cy-bottom,cx+right,cy+top]
        if (candidate[0] >= frame[0]+_CLEARANCE and candidate[1] >= frame[1]+_CLEARANCE
                and candidate[2] <= frame[2]-_CLEARANCE and candidate[3] <= frame[3]-_CLEARANCE
                and not any(_overlaps(candidate,box) for box in [stamp,*existing])):
            return [cx,cy]


def _angle(first, second):
    def vector(mark):
        p,q = mark['points_mm']
        return q[0]-p[0],q[1]-p[1]
    a,b = vector(first),vector(second)
    if min(math.hypot(*a),math.hypot(*b)) > .001:
        return math.degrees(math.atan2(abs(a[0]*b[1]-a[1]*b[0]),abs(a[0]*b[0]+a[1]*b[1])))


def _perpendicular(first,second):
    angle = _angle(first,second)
    return angle is not None and abs(angle-90) <= .001


def _view_signatures(layout):
    return {view['object_id']:(view['name'],view.get('role'),view.get('scale'),
                _bounds(view,'sheet_bounds_candidate'),
                sorted(c['outline_id'] for c in view.get('contours',[]) if c.get('from_model_operation')))
            for view in layout['views']}


def _ink_pairs(layout):
    ink = layout.get('rendered_annotation_ink') or {}
    if ink.get('status') != 'checked':
        raise RuntimeError('Мост не подтвердил отрисовку аннотаций листа.')
    return {tuple(sorted(pair['object_ids'])) for pair in ink.get('overlaps',[])
            if pair.get('kind') == 'nonlinear_overlap'}


def add_second_section(document, invoke):
    pinned = document()
    if not pinned:
        raise RuntimeError('Выберите открытый тестовый лист втулки с исходным разрезом А–А.')
    snapshot = invoke('tflex_get_context', {})
    if snapshot.get('document')!=pinned or document()!=pinned:
        raise RuntimeError('Документ или ревизия изменились. Перечитайте лист перед добавлением разреза.')
    if snapshot.get('native_mass_properties') is False:
        raise RuntimeError('Для второго разреза этой втулки нужен точный обмер объёма. Он недоступен в этой версии API T-FLEX.')
    before = pinned_layout(pinned,document,invoke)
    marks = before.get('section_marks') or []
    views = before['views']
    ends = [view for view in views if view.get('role') == 'end_view']
    sections = [view for view in views if view.get('role') == 'section']
    captions = [label for label in before.get('labels',[]) if label.get('text') == 'Б–Б']
    if len(ends) == 1 and len(sections) == len(marks) == 2 and len(captions) == 1 and _perpendicular(*marks):
        return 'На этом листе уже два взаимно перпендикулярных разреза, включая Б–Б.'
    old_dimensions = dimensions_by_id(before)
    if (len(views) != 2 or len(ends) != 1 or len(sections) != 1 or len(marks) != 1 or captions
            or len(old_dimensions) != 3 or any(not row[2] for row in old_dimensions.values())
            or any(view.get('scale') != 1 for view in views)):
        raise RuntimeError('Нужен лист втулки в масштабе 1:1 с торцевым видом, одним исходным разрезом и тремя связанными размерами.')
    previous_views = _view_signatures(before)
    old_ink = _ink_pairs(before)
    position = find_section_position(before, ends[0])
    if position is None:
        raise RuntimeError('На листе не найдено место для второго разреза с учётом рамки, штампа, видов и размеров.')

    operation_id = str(uuid4())
    result = invoke('tflex_run', {'id':'test_add_perpendicular_drawing_section', 'operation_id':operation_id,
        'document_id':pinned['document_id'], 'expected_revision':pinned['revision'],
        'args':{'position_mm':position,'label':'Б'}})
    evidence = result.get('drawing_section_add_evidence') or {}
    current = document()
    if (not current or current['document_id'] != pinned['document_id'] or current['revision'] <= pinned['revision']
            or evidence.get('verified') is not True or abs(evidence.get('angle_between_traces_deg', 0)-90) > .001
            or not (evidence.get('checks') or {}).get('open_bore_in_hatch')
            or not (evidence.get('checks') or {}).get('same_native_source_projection')):
        raise RuntimeError('Мост не подтвердил результат второго осевого разреза. UUID '+operation_id+'.')
    after = pinned_layout(current,document,invoke)
    new_id = evidence.get('added_view_id')
    signatures = _view_signatures(after)
    new = signatures.pop(new_id,None)
    new_marks = {mark['object_id']:mark for mark in after.get('section_marks',[])}
    original = marks[0]
    added = new_marks.get(evidence.get('added_trace_id'))
    if (after['page_name'] != before['page_name'] or signatures != previous_views
            or dimensions_by_id(after) != old_dimensions or not new or new[1:3] != ('section',1)
            or len(new_marks) != 2 or new_marks.get(original['object_id']) != original
            or not added or not _perpendicular(original,added)
            or not any(row.get('object_id') == evidence.get('added_caption_id') and row.get('text') == 'Б–Б'
                       for row in after.get('labels',[]))
            or _ink_pairs(after)-old_ink):
        raise RuntimeError('После построения проверьте исходные привязки, подпись Б–Б и пересечения на листе. UUID '+operation_id+'.')
    return 'Добавил осевой разрез Б–Б под 90° к А–А. Сохранились старые виды и привязки трёх размеров. Штриховка оставляет канал открытым.'
