"""Add a diameter to an unambiguous native end-view circle."""
import math
import re
from uuid import uuid4

from drawing_layout_review import LAYOUT_TOOL


_REQUEST = re.compile(
    r'\s*(?:добавь|поставь|нанеси)\s+(?:размер\s+)?[Ø⌀]\s*(\d+(?:[.,]\d+)?)\s*(?:мм\s*)?'
    r'\s+(?:к\s+окружности\s+|на\s+окружность\s+)?(?:внутреннего\s+)?канала\s+торцевого\s+вида\s*[.!]?\s*',
    re.I,
)


def requested_end_diameter(prompt):
    match = _REQUEST.fullmatch(prompt)
    value = float(match[1].replace(',','.')) if match else None
    return value if value is not None and math.isfinite(value) and value>0 else None


def dimensions_by_id(layout):
    dimensions=layout['dimensions']
    if any(not isinstance(row.get('linked_outline_ids'),list) for row in dimensions):
        raise RuntimeError('Мост не вернул нативные привязки размеров. Обновите мост и повторите проверку листа.')
    return {row['object_id']:(row['value'],row.get('native_type'),tuple(sorted(row['linked_outline_ids'])))
            for row in dimensions}


def candidate_angle(layout, view, center, radius):
    frame = (layout.get('frame_bounds_candidate') or {}).get('bounds_mm')
    stamp = (layout.get('title_block_bounds_candidate') or {}).get('bounds_mm')
    bounds = (view.get('sheet_bounds_candidate') or {}).get('bounds_mm')
    if not frame or not bounds:
        return None
    x = (bounds[0]+bounds[2])/2+center[0]
    y = (bounds[1]+bounds[3])/2+center[1]
    obstacles = [stamp]+[(item.get('sheet_bounds_candidate') or {}).get('bounds_mm')
                         for item in [*layout['views'],*layout['dimensions']]
                         if item['object_id']!=view['object_id']]
    for angle in (45,315,135,225):
        radians = math.radians(angle)
        tx = x+(radius+20)*math.cos(radians)
        ty = y+(radius+20)*math.sin(radians)
        if not (frame[0]+8<tx<frame[2]-8 and frame[1]+5<ty<frame[3]-5):
            continue
        if not any(box and box[0]-8<tx<box[2]+8 and box[1]-5<ty<box[3]+5 for box in obstacles):
            return angle


def add_end_diameter(diameter, document, invoke):
    inspect = {'include_contours':True,'include_rendered_annotations':True}

    def layout_for(pinned):
        result = invoke(LAYOUT_TOOL,inspect)
        if (result.get('document_id')!=pinned['document_id'] or
                result.get('revision_read_start')!=pinned['revision'] or
                result.get('revision_read_end')!=pinned['revision'] or document()!=pinned):
            raise RuntimeError('Чертёж изменился. Проверьте текущий лист перед нанесением размера.')
        return result

    pinned=dict(document())
    before=layout_for(pinned)
    matches=[]
    for view in before['views']:
        if view.get('role')!='end_view' or not view.get('scale') or view['scale']<=0:
            continue
        for contour in view.get('contours',[]):
            circle=contour.get('circle_in_projection_page_mm')
            if (contour.get('geometry_type')=='Circle' and contour.get('from_model_operation')
                    and not contour.get('service') and circle and
                    abs(circle['diameter_mm']/view['scale']-diameter)<.001):
                matches.append((view,contour['outline_id'],circle['center_mm']))
    if len(matches)!=1:
        return ('[УТОЧНЕНИЕ] На торцевом виде не найден единственный контур для Ø'
                +format(diameter,'g')+'. Какую окружность нужно размерить?')

    view,support,center=matches[0]
    label='Ø'+format(diameter,'g')
    before_dimensions=dimensions_by_id(before)
    existing=[row for row in before_dimensions.values() if row[1]=='CircularDimension' and support in row[2]]
    if (len(existing)==1 and type(existing[0][0]) in (int,float)
            and abs(existing[0][0]-diameter)<.001 and existing[0][2]==(support,)):
        return f'Размер {label} уже есть на торцевом виде и связан с окружностью канала.'
    if existing:
        raise RuntimeError(f'На окружности есть другая привязка размера. Проверьте {label} на листе.')

    scale=view['scale']
    angle=candidate_angle(before,view,center,diameter*scale/2)
    if angle is None:
        raise RuntimeError(f'Для {label} не удалось подобрать свободное место на листе.')
    invoke('tflex_run',{
        'id':'add_end_diameter_dimension','args':{'view':view['object_id'],'end_diameter':{
            'diameter_mm':diameter,'center_x_mm':center[0]/scale,'center_y_mm':center[1]/scale,
            'offset_mm':20,'angle_deg':angle,
        }},'operation_id':str(uuid4()),'document_id':pinned['document_id'],'expected_revision':pinned['revision'],
    })
    current=document()
    if not current or current['document_id']!=pinned['document_id'] or current['revision']<=pinned['revision']:
        raise RuntimeError('Мост не подтвердил новую ревизию листа после нанесения размера.')
    after=layout_for(dict(current))
    new=[item for item in after['dimensions'] if item['object_id'] not in before_dimensions]
    after_dimensions=dimensions_by_id(after)
    if (after['page_name']!=before['page_name'] or len(new)!=1 or
            any(after_dimensions.get(key)!=value for key,value in before_dimensions.items()) or
            after_dimensions[new[0]['object_id']][1:]!=('CircularDimension',(support,)) or
            abs(new[0]['value']-diameter)>=.001):
        raise RuntimeError(f'После операции не подтверждена привязка {label} к исходной окружности.')

    item=new[0]
    ink=after.get('rendered_annotation_ink') or {}
    collides=any(pair.get('kind')=='nonlinear_overlap' and item['object_id'] in pair.get('object_ids',[])
                 for pair in ink.get('overlaps',[]))
    if (item.get('frame_placement') not in ('inside','candidate_inside') or
            item.get('title_block_placement')!='candidate_clear' or ink.get('status')!='checked' or collides):
        return f'Размер {label} добавлен и связан с окружностью канала. Проверьте его размещение на листе.'
    return f'Размер {label} добавлен на торцевой вид. T-FLEX подтвердил привязку и размещение.'
