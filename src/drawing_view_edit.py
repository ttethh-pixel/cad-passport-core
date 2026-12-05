"""Move and reflow the linked views on the verified bushing sheet."""

import math
import re
from uuid import uuid4

from drawing_diameter import dimensions_by_id, pinned_layout
from drawing_layout_review import LAYOUT_TOOL

TOOLS = {LAYOUT_TOOL, 'tflex_get_context', 'tflex_run'}
_NUMBER = r'[+−-]?\d+(?:[.,]\d+)?'
_REQUEST = re.compile(
    rf'\s*(?:смести|перенеси)\s+торцевой\s+вид\s+на\s*\[\s*({_NUMBER})\s*[,;]\s*({_NUMBER})\s*\]'
    r'\s*(?:мм(?:\s+листа)?)?\s*,\s*(?:задай|установи)\s+масштаб\s*(?:вида\s+и\s+разреза\s*)?1\s*:\s*2'
    r'\s+и\s+размести\s*[Ø⌀]\s*40\s+без\s+пересечения\s+контура[.!]?\s*', re.I,
)


def parse_view_edit(prompt):
    match = _REQUEST.fullmatch(prompt)
    if not match:
        return None
    delta = [float(v.replace('−','-').replace(',','.')) for v in match.groups()]
    if not all(math.isfinite(v) and abs(v) <= 100 for v in delta) or max(map(abs,delta)) <= .001:
        raise RuntimeError('Укажите ненулевое смещение торцевого вида в пределах 100 мм по каждой оси.')
    return delta


def _near_vector(values, expected):
    return len(values)==len(expected) and all(abs(a-b)<=.001 for a,b in zip(values,expected))


def _target(before):
    views = before['views']
    grouped = {view.get('role'):view for view in views}
    if len(views)!=2 or set(grouped)!={'end_view','section'} or any(view.get('scale')!=1 for view in views):
        raise RuntimeError('Нужен открытый тестовый лист втулки с торцевым видом и одним связанным разрезом в 1:1.')
    end,section = grouped['end_view'],grouped['section']
    captions = [label for label in before.get('labels',[]) if label.get('page')==section['name']]
    if len(captions)!=1 or captions[0].get('text') not in {'А-А','А–А','A-A','A–A'}:
        raise RuntimeError('На странице исходного разреза нужна одна связанная с ним подпись А–А.')
    circles = {}
    for contour in end.get('contours',[]):
        measured = contour.get('circle_in_projection_page_mm') or {}
        diameter = measured.get('diameter_mm')
        if (contour.get('from_model_operation') and not contour.get('service')
                and _near_vector(measured.get('center_mm',[]),[0,0]) and type(diameter) in (int,float)):
            circles.setdefault(round(diameter,3),[]).append(contour['outline_id'])
    dimensions = dimensions_by_id(before)
    if any(len(circles.get(d,[]))!=1 for d in (20,40)) or len(dimensions)!=3:
        raise RuntimeError('На листе не подтверждены две соосные окружности втулки и три исходных размера.')
    outer = [row for row in before['dimensions'] if dimensions[row['object_id']]==(40,'CircularDimension',(circles[40][0],))]
    if (len(outer)!=1 or outer[0].get('placement_node_ids')!=[]
            or (20,'CircularDimension',(circles[20][0],)) not in dimensions.values()
            or sum(value==20 and kind=='LinearDimension' and bool(ids) for value,kind,ids in dimensions.values())!=1):
        raise RuntimeError('На листе не подтверждены три штатные привязки или Ø40 уже закреплён отдельным узлом.')
    return end,section,outer[0],dimensions


def edit_drawing_views(delta, document, invoke):
    pinned = document()
    if not pinned:
        raise RuntimeError('Выберите открытый тестовый лист втулки.')
    snapshot = invoke('tflex_get_context', {})
    if snapshot.get('document')!=pinned or document()!=pinned:
        raise RuntimeError('Документ или ревизия изменились. Перечитайте лист перед переносом вида.')
    if snapshot.get('native_mass_properties') is False or snapshot.get('native_diameter_arrow_attachment') is False:
        raise RuntimeError('Правка остановлена до переноса вида. Нужны точный обмер объёма и привязка '
                           'положения диаметрального размера, доступные на проверенном T-FLEX 17.1.33.')
    before = pinned_layout(pinned,document,invoke)
    end,section,outer,dimensions = _target(before)
    view_id = end['object_id']
    completed = []

    def mutate(label, name, args, evidence_key):
        current = document()
        operation_id = str(uuid4())
        if not current or current['document_id']!=pinned['document_id']:
            raise RuntimeError('Документ сменился во время оформления.')
        try:
            result = invoke('tflex_run', {'id':name, 'operation_id':operation_id,
                'args':{'view_id':view_id,**args}, 'document_id':current['document_id'],
                'expected_revision':current['revision']})
            newer = document()
            data = result.get(evidence_key) or {}
            if (not newer or newer['document_id']!=current['document_id']
                    or newer['revision']<=current['revision'] or data.get('verified') is not True):
                raise RuntimeError('Мост не подтвердил результат. UUID '+operation_id+'.')
        except RuntimeError as exc:
            applied = ' Выполненные шаги — '+', '.join(completed)+'.' if completed else ''
            raise RuntimeError('Сбой на шаге «'+label+'».'+applied+' '+str(exc)) from exc
        completed.append(label)
        return data

    moved = mutate('перенос вида', 'move_drawing_view', {'delta_mm':delta}, 'drawing_view_move_evidence')
    scaled = mutate('масштаб двух видов', 'scale_drawing_view', {'scale':.5,'scale_linked_section':True},
                    'drawing_view_scale_evidence')
    reflow = mutate('обновление штампа и подписи А–А', 'reflow_scaled_drawing', {}, 'scaled_drawing_reflow_evidence')
    placed = mutate('размещение Ø40', 'adjust_drawing_outer_diameter',
                     {'object_id':outer['object_id'],'angle_deg':135,'offset_mm':36},
                     'drawing_diameter_placement_evidence')

    after = pinned_layout(document(),document,invoke)
    views = {view['object_id']:view for view in after['views']}
    updated = [row for row in after['dimensions'] if row['object_id']==outer['object_id']]
    if (after['page_name']!=before['page_name'] or set(views)!={view_id,section['object_id']}
            or any(view['scale']!=.5 for view in views.values()) or dimensions_by_id(after)!=dimensions
            or not _near_vector(scaled.get('after_position_mm',[]),moved.get('after_position_mm',[math.inf,math.inf]))
            or reflow.get('scale_label_after')!='1:2' or reflow.get('caption_ink_contacts')!=[]
            or placed.get('value_mm')!=40 or placed.get('contacts')!=[]
            or (placed.get('contour_ink_check') or {}).get('verified') is not True
            or len(updated)!=1 or updated[0].get('placement_node_ids')!=[placed.get('placement_anchor_id')]):
        raise RuntimeError('Перенос, масштаб или размещение Ø40 не подтверждены при итоговой проверке. Перечитайте лист перед повтором.')
    return ('Торцевой вид смещён. Вид и разрез в масштабе 1:2, штамп обновлён. '
            'Ø40 перенесён с прежней опорой, мост подтвердил отрисовку без лишних пересечений с контуром.')
