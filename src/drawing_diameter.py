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


def pinned_layout(pinned, document, invoke):
    result = invoke(LAYOUT_TOOL,{'include_contours':True,'include_rendered_annotations':True})
    if (result.get('document_id')!=pinned['document_id'] or
            result.get('revision_read_start')!=pinned['revision'] or
            result.get('revision_read_end')!=pinned['revision'] or document()!=pinned):
        raise RuntimeError('Чертёж изменился. Проверьте текущий лист перед правкой.')
    return result


def add_end_diameter(diameter, document, invoke):
    pinned=dict(document())
    before=pinned_layout(pinned,document,invoke)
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
    after=pinned_layout(dict(current),document,invoke)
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


_RESIZE_REQUEST = re.compile(
    r'\s*измени\s+(?:диаметр\s+канала\s+)?[Ø⌀]\s*(\d+(?:[.,]\d+)?)\s+на\s+'
    r'[Ø⌀]\s*(\d+(?:[.,]\d+)?)\s+и\s+обнови\s+(?:тот\s+же|текущий)\s+(?:лист|черт[её]ж)\s*[.!]?\s*',
    re.I,
)


def requested_bushing_resize(prompt):
    match = _RESIZE_REQUEST.fullmatch(prompt)
    if match:
        old,new=(float(value.replace(',','.')) for value in match.groups())
        if 0<old<40 and 0<new<40 and abs(old-new)>.001:
            return old,new


def edit_bushing_and_update_sheet(diameters, document, invoke):
    old,new=diameters
    pinned=dict(document())
    before=pinned_layout(pinned,document,invoke)
    original=dimensions_by_id(before)
    view_ids=lambda layout:{(v['object_id'],v.get('role'),v.get('scale')) for v in layout['views']}
    trace_ids=lambda layout:{(m['object_id'],str(m.get('points_mm'))) for m in layout.get('section_marks',[])}
    circles=[contour['outline_id'] for view in before['views']
             if view.get('role')=='end_view' and view.get('scale',0)>0
             for contour in view.get('contours',[]) if contour.get('geometry_type')=='Circle'
             and contour.get('from_model_operation') and not contour.get('service')
             and contour.get('circle_in_projection_page_mm')
             and abs(contour['circle_in_projection_page_mm']['diameter_mm']/view['scale']-old)<.001]
    if len(circles)!=1:
        raise RuntimeError('На торцевом виде нет единственной окружности исходного диаметра.')
    support=circles[0]
    matching=[key for key,row in original.items() if row[1:] == ('CircularDimension',(support,)) and abs(row[0]-old)<.001]
    if len(matching)!=1 or len(before['views'])!=2 or len(before.get('section_marks',[]))!=1:
        raise RuntimeError('Для правки нужен лист втулки с одним размером канала, торцевым видом и осевым разрезом.')

    ctx=invoke('tflex_get_context',{})
    if ctx.get('document')!=pinned or document()!=pinned:
        raise RuntimeError('Модель изменилась перед правкой.')
    top=[row for row in ctx['operations'] if row.get('top_level') and row.get('type')=='BooleanOperation']
    if len(top)!=1:
        raise RuntimeError('Мост не подтвердил единственную итоговую операцию вычитания.')
    target=top[0]
    cutters=[row for row in ctx['operations'] if not row.get('top_level') and row.get('type')=='Cylinder'
             and row.get('name')==target['name']+'_tool']
    if len(cutters)!=1:
        raise RuntimeError('Мост не подтвердил исходный цилиндрический резец.')

    volume=lambda diameter:math.pi*(20**2-(diameter/2)**2)*20
    def mutate(identifier,args,previous):
        result=invoke('tflex_run',{
            'id':identifier,'args':args,'document_id':previous['document_id'],
            'expected_revision':previous['revision'],'operation_id':str(uuid4()),
        })
        updated=dict(document())
        if updated['document_id']!=previous['document_id'] or updated['revision']<=previous['revision']:
            raise RuntimeError('MCP не подтвердил новую ревизию того же документа.')
        return result,updated

    resized,current=mutate('test_resize_through_bore',{
        'target_ref':target['ref'],'tool_ref':cutters[0]['ref'],'diameter_mm':new,
        'expected':{'body_count':1,'size_mm':[40,40,20],'volume_mm3':volume(new),
                    'volume_delta_mm3':volume(new)-volume(old)},
    },pinned)
    if (resized.get('created_ref') or {}).get('id')!=target['ref']['id']:
        raise RuntimeError('MCP не подтвердил исходную операцию после изменения канала.')
    try:
        evidence,current=mutate('regenerate_flange_drawing',{},current)
        after=pinned_layout(current,document,invoke)
    except RuntimeError as error:
        raise RuntimeError('Канал изменён, но обновление листа не подтверждено. '+str(error)) from error
    after_dims=dimensions_by_id(after)
    diameter_row=after_dims.pop(matching[0],None)
    original.pop(matching[0])
    if (after['page_name']!=before['page_name'] or view_ids(after)!=view_ids(before)
            or trace_ids(after)!=trace_ids(before) or after.get('leader_bindings')!=before.get('leader_bindings')
            or after_dims!=original or not diameter_row
            or diameter_row[1:]!=('CircularDimension',(support,)) or abs(diameter_row[0]-new)>=.001
            or (evidence.get('drawing_evidence') or {}).get('regenerated') is not True):
        raise RuntimeError('Канал изменён, но проверка того же листа или опор размеров не прошла.')
    change='увеличен' if new>old else 'уменьшен'
    return f'Канал {change} до Ø{new:g} мм. Тот же лист обновлён, виды и нативные опоры размеров сохранились.'
