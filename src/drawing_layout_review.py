"""Report observable sheet-layout defects without treating a draft as a CAD failure."""
import math
import re
from uuid import uuid4

from bound_mcp import checked

LAYOUT_TOOL = 'tflex_inspect_flange_dimension_layout'


_DRAWING_ACTION = r'(?:сделай|создай|построй|выпусти)'
_DRAWING_SOURCE = r'(?:по\s+(?:(?:(?:открытой|этой|активной|текущей)\s+)?модели|ней|нему)|с\s+не[её])'
_DRAWING = r'черт[её]ж'
_MODEL_DRAWING = re.compile(
    rf'\s*(?:{_DRAWING_ACTION}\s+{_DRAWING}\s+{_DRAWING_SOURCE}|'
    rf'{_DRAWING_ACTION}\s+{_DRAWING_SOURCE}\s+{_DRAWING}|{_DRAWING_SOURCE}\s+{_DRAWING_ACTION}\s+{_DRAWING})'
    r'(?:\s+на\s+(?:листе\s+)?[аa]([34]))?'
    r'(?:\s+в\s+масштабе\s+(1\s*:\s*[12]|2\s*:\s*1))?[.!?]?\s*', re.I,
)
_LAYOUT_PREVIEW = re.compile(r'[.,; ]+(?:с предпросмотром|покажи (?:мне )?компоновку)[.!? ]*$', re.I)


def model_drawing_request(prompt):
    preview=_LAYOUT_PREVIEW.search(prompt)
    match=_MODEL_DRAWING.fullmatch(prompt[:preview.start()] if preview else prompt)
    if not match:
        return None, False
    sheet,scale=match.groups()
    options={'sheet_format':'A'+sheet} if sheet else {}
    if scale:
        numerator,denominator=map(int,scale.split(':'))
        options['view_scale']=numerator/denominator
    return options, bool(preview)


def requested_model_drawing(prompt):
    options,preview=model_drawing_request(prompt)
    return None if preview else options


def requested_drawing_projection_check(prompt):
    sheet = r'(?:на\s+(?:(?:открытом|текущем)\s+)?(?:чертеже|листе)|(?:(?:открытого|текущего)\s+)?(?:чертежа|листа))'
    prompt = prompt.lower().replace('ё','е')
    match = re.fullmatch(
        rf'\s*(?:проверь|сверь)\s+(?:'
        rf'габарит\s+по\s+(?:оси\s+)?(?P<axis>[xyz])\s+{sheet}|'
        rf'габарит\s+{sheet}\s+по\s+(?:оси\s+)?(?P<sheet_axis>[xyz])|'
        rf'(?:все\s+)?габариты\s+{sheet})(?:\s+с\s+моделью)?[.!?]?\s*', prompt,
    )
    if match:
        return (match['axis'] or match['sheet_axis'] or 'ALL').upper()
    return None


MODEL_SHEET_PLAN = 'tflex_plan_model_drawing'
SCALE_LABELS={.5:'1:2',1:'1:1',2:'2:1'}


def drawing_preview_options(source, options, invoke):
    results=[]
    for scale in ((options['view_scale'],) if 'view_scale' in options else (1,.5,2)):
        for sheet in ((options['sheet_format'],) if 'sheet_format' in options else ('A4','A3')):
            request={'document_id':source['document_id'],'expected_revision':source['revision'],
                     'sheet_format':sheet,'view_scale':scale,'phase':'views'}
            plan=invoke(MODEL_SHEET_PLAN,request)
            if plan.get('applicable') is not True:
                continue
            steps=plan.get('steps') or []
            if ((plan.get('document_id'),plan.get('revision'),plan.get('view_scale'))
                    != (source['document_id'],source['revision'],scale)
                    or [step.get('id') for step in steps]!=['create_flange_drawing']):
                raise RuntimeError('Мост не подтвердил компоновку для исходной ревизии модели.')
            args=steps[0]['args']
            positions=[args.get('end_position_mm'),args.get('section_position_mm'),
                       (args.get('additional_section') or {}).get('position_mm')]
            if any(not isinstance(point,list) or len(point)!=2 or
                   not all(type(value) in (int,float) and math.isfinite(value) for value in point)
                   for point in positions):
                raise RuntimeError('Мост вернул неполные позиции видов для предпросмотра.')
            results.append({'label':f'{sheet} · {SCALE_LABELS[scale]}','sheet_format':sheet,
                            'view_scale':scale,'positions':positions})
    return results


MODEL_SHEET_TOOLS = {MODEL_SHEET_PLAN, LAYOUT_TOOL, 'tflex_open_drawing_view', 'tflex_run'}


def _nonlinear_pairs(layout):
    ink = layout.get('rendered_annotation_ink') or {}
    if ink.get('status') != 'checked':
        return {}
    return {tuple(sorted(row['object_ids'])):row['shared_pixels'] for row in ink.get('overlaps',[])
            if row.get('kind') == 'nonlinear_overlap' and row.get('object_ids')}


def reflow_new_sheet(layout, offsets, move, *, scale=1, restore_rejected=False):
    """Keep only measured improvements on natively linked linear dimensions."""
    attempted = set()
    for _ in range(6):
        before = _nonlinear_pairs(layout)
        pair = next((pair for pair in before if pair not in attempted), None)
        if not pair:
            break
        targets = sorted((row for row in layout['dimensions']
                          if row['object_id'] in pair and row['object_id'] in offsets),
                         key=lambda row:row['value'])
        for target in targets:
            identifier = target['object_id']
            anchors = sorted(target.get('linked_outline_ids') or [])
            if not anchors:
                continue
            original = offsets[identifier]
            direction = -1 if original < 0 else 1
            retract = abs(original)-3
            deltas = ([-min(6,retract),-retract] if retract>=4 else []) + [6,12,20]
            candidates = [original+direction*delta for delta in deltas]
            if scale<1:
                candidates.extend(-direction*distance for distance in (6,12,18))
            for candidate in dict.fromkeys(candidates):
                if abs(candidate)>200:
                    continue
                observed = move(target,candidate)
                placed = next((row for row in observed.get('dimensions',[]) if row['object_id']==identifier), {})
                remaining = _nonlinear_pairs(observed)
                if ((observed.get('rendered_annotation_ink') or {}).get('status')=='checked'
                        and placed.get('frame_placement')=='candidate_inside'
                        and placed.get('title_block_placement')=='candidate_clear'
                        and placed.get('value')==target['value']
                        and sorted(placed.get('linked_outline_ids') or [])==anchors
                        and remaining.keys()<=before.keys() and sum(remaining.values())<sum(before.values())):
                    offsets[identifier] = candidate
                    layout = observed
                    break
                if restore_rejected:
                    layout = move(target,original)
                    if _nonlinear_pairs(layout)!=before:
                        raise RuntimeError('Мост не подтвердил восстановление прежнего расположения.')
            else:
                if not restore_rejected:
                    layout = move(target,original)
                continue
            break
        else:
            attempted.add(pair)
    return layout


def outline_corner_angles(layout):
    views=[view for view in layout.get('views',[]) if view.get('role')=='end_view'
           and view.get('scale')==1 and view.get('name')=='base-view']
    if len(views)!=1:
        return []
    view=views[0]
    lines=[(row['outline_id'],line['start'],line['end']) for row in view.get('contours',[])
           if row.get('from_model_operation')
           and (line:=row.get('line_in_projection_page_mm')) and
           math.dist(line['start'],line['end'])>1]
    result=[]
    for slope_id,a,b in lines:
        if min(abs(a[0]-b[0]),abs(a[1]-b[1]))<=.001:
            continue
        candidates=[]
        for base_id,c,d in lines:
            if slope_id==base_id or abs(c[1]-d[1])>.001:
                continue
            for slope_end,corner in enumerate((a,b)):
                for base_end,anchor in enumerate((c,d)):
                    if math.dist(corner,anchor)>.001:
                        continue
                    other_slope=(b,a)[slope_end]
                    other_base=(d,c)[base_end]
                    base_vector=[value-other for value,other in zip(anchor,other_base)]
                    slope_vector=[other-value for other,value in zip(other_slope,corner)]
                    cross=base_vector[0]*slope_vector[1]-base_vector[1]*slope_vector[0]
                    dot=sum(x*y for x,y in zip(base_vector,slope_vector))
                    angle=math.degrees(math.atan2(abs(cross),dot))
                    if not 25<=angle<=85:
                        continue
                    def selector(first,last,end):
                        mx,my=[(x+y)/2 for x,y in zip(first,last)]
                        return {'mid_x_mm':mx,'mid_y_mm':my,'length_mm':math.dist(first,last),'end':bool(end)}
                    base=(selector(c,d,base_end),'Head' if base_end else 'Tail',base_id)
                    slope=(selector(a,b,slope_end),'Tail' if slope_end else 'Head',slope_id)
                    first,second=(base,slope) if cross>0 else (slope,base)
                    candidates.append(({'view':view['object_id'],'section_angular':{
                        'first':first[0],'second':second[0],'position':f'Between{first[1]}And{second[1]}',
                        'expected_deg':angle,'offset_mm':18,'verified_outline_corner':True}},
                        {first[2],second[2]}))
        if len(candidates)==1:
            result.extend(candidates)
    return result


def add_outline_corner_angle(document, invoke):
    layout=invoke(LAYOUT_TOOL,{'include_contours':True,'include_rendered_annotations':True})
    pinned=document()
    if not pinned or (layout.get('document_id'),layout.get('revision_read_end'))!=(
            pinned['document_id'],pinned['revision']):
        raise RuntimeError('Чертёж изменился перед проверкой наклонных рёбер.')
    candidates=outline_corner_angles(layout)
    if len(candidates)!=1:
        return None
    args,supports=candidates[0]
    expected=args['section_angular']['expected_deg']
    invoke('tflex_run',{'id':'add_section_angular_dimension','document_id':pinned['document_id'],
        'expected_revision':pinned['revision'],'operation_id':str(uuid4()),'args':args})
    after=invoke(LAYOUT_TOOL,{'include_rendered_annotations':True})
    current=document()
    if not current or current['document_id']!=pinned['document_id'] or current['revision']<=pinned['revision']:
        raise RuntimeError('После нанесения угла T-FLEX не подтвердил новую редакцию листа.')
    matches=[row for row in after['dimensions'] if row['native_type']=='AngularDimension' and
             set(row['linked_outline_ids'])==supports and abs(row['value']-expected)<.001]
    if len(matches)!=1 or after.get('revision_read_end')!=current['revision']:
        raise RuntimeError('После записи не подтверждены величина угла и обе привязки.')
    return expected


def issue_model_sheet(options, document, invoke, emit_review):
    initial = document()
    if not initial:
        return None
    identifier = initial['document_id']

    def revision():
        current = document()
        if not current or current['document_id'] != identifier or type(current.get('revision')) is not int:
            raise RuntimeError('Закреплённая модель сменилась во время подготовки листа.')
        return current['revision']

    dimension_ids, offsets = set(), {}
    for phase in ('views', 'dimensions'):
        expected = revision()
        plan = invoke(MODEL_SHEET_PLAN, {
            **options, 'document_id':identifier, 'expected_revision':expected, 'phase':phase,
        })
        if plan.get('applicable') is False and phase == 'views':
            return None
        steps = plan.get('steps') or []
        if (plan.get('applicable') is not True
                or (plan.get('document_id'), plan.get('revision')) != (identifier, expected)
                or revision() != expected or not steps
                or (phase == 'views' and [step.get('id') for step in steps] != ['create_flange_drawing'])
                or (phase == 'dimensions' and any(not step.get('id','').startswith('add_') for step in steps))):
            raise RuntimeError('MCP не подтвердил план нового листа на текущей ревизии.')
        for step in steps:
            if revision() != expected:
                raise RuntimeError('Ревизия листа изменилась перед нанесением.')
            receipt = invoke('tflex_run', {'id':step['id'], 'args':step['args'], 'document_id':identifier,
                'expected_revision':expected, 'operation_id':str(uuid4())})
            dimensions = ((receipt or {}).get('drawing_evidence') or {}).get('dimensions') or []
            added = [row for row in dimensions if row['object_id'] not in dimension_ids]
            dimension_ids.update(row['object_id'] for row in dimensions)
            args = step['args']
            linear = args.get('section_linear') or args.get('section_between') or args.get('contour_extent')
            if linear and len(added)==1 and added[0].get('native_type')=='LinearDimension':
                offsets[added[0]['object_id']] = linear.get('offset_mm',0)
            observed = revision()
            if observed <= expected:
                raise RuntimeError('Новая ревизия листа не подтверждена. Сверьте исход операции в журнале.')
            expected = observed

    layout = invoke(LAYOUT_TOOL, {'include_contours':True, 'include_rendered_annotations':True})
    review = assess_layout(layout, document())
    if review.get('reason'):
        raise RuntimeError(review['reason'])
    dimensions = layout.get('dimensions') or []
    leaders = layout.get('leader_bindings') or []
    expected_leaders = [step['args']['end_leader']['text'] for step in steps if step['id'] == 'add_end_leader']
    views = layout.get('views') or []
    scale = plan['view_scale']
    sheet = options.get('sheet_format','A3')
    bounds = layout.get('sheet_bounds_mm') or []
    expected_width = 210 if sheet == 'A4' else 420
    if (len(dimensions) != len(steps)-len(expected_leaders)
            or any(not row.get('linked_outline_count') for row in dimensions)
            or sorted(row.get('text','') for row in leaders) != sorted(expected_leaders)
            or any(row.get('linked_outline_count')!=1 or row.get('arrow_type')!=3 for row in leaders)
            or sorted(view.get('role','') for view in views) != ['end_view']*(1+plan.get('side_view_count',0))+['section','section']
            or any(view.get('scale') != scale for view in views) or len(bounds) != 4
            or abs(bounds[2]-bounds[0]-expected_width) >= .001 or abs(bounds[3]-bounds[1]-297) >= .001):
        raise RuntimeError('Лист создан, но состав видов или нативные привязки аннотаций не подтверждены.')
    if offsets and review.get('nonlinear_overlaps'):
        def move(target, offset):
            expected = revision()
            invoke('tflex_run', {'id':'adjust_drawing_linear_offset', 'document_id':identifier,
                'expected_revision':expected, 'operation_id':str(uuid4()), 'args':{
                    'object_id':target['object_id'], 'expected_mm':target['value'], 'offset_mm':offset,
                }})
            observed = invoke(LAYOUT_TOOL, {'include_rendered_annotations':True})
            if (revision()<=expected or observed.get('document_id')!=identifier
                    or observed.get('revision_read_end')!=revision()):
                raise RuntimeError('Мост не подтвердил ревизию листа после разноса аннотаций.')
            return observed

        layout = reflow_new_sheet(layout, offsets, move, scale=scale)
        review = assess_layout(layout,document())
    invoke('tflex_open_drawing_view', {'page_name':layout['page_name']})
    if plan.get('omissions'):
        review.update(status='draft',omissions=plan['omissions'])
    layout_text = describe_layout(review)
    emit_review(review,layout_text)
    scale_label = {.5:'1:2', 1:'1:1', 2:'2:1'}[scale]
    return (f'Лист {sheet} в масштабе {scale_label}. Видов — {len(views)}, '
            f'размеров — {len(dimensions)}, выносок — {len(leaders)}. '
            +layout_text)


_AXIAL_BUSHING = re.compile(
    r'\s*(?:выпусти|сделай|построй)\s+(?:(?:лист|черт[её]ж)\s+)?[аa]([34])\s+'
    r'с\s+видом\s+с\s+торца\s+и\s+(?:одним\s+)?осевым\s+разрезом\s+'
    r'открытой\s+втулки\s*[Ø⌀]\s*(\d+(?:[.,]\d+)?)\s*/\s*[Ø⌀]\s*(\d+(?:[.,]\d+)?)'
    r'\s*[xх×]\s*(\d+(?:[.,]\d+)?)\s*(?:мм)?\s*[.!]?\s*', re.I,
)


def requested_axial_bushing(prompt):
    match = _AXIAL_BUSHING.fullmatch(prompt)
    if not match:
        return None
    outer,inner,height = (float(value.replace(',','.')) for value in match.groups()[1:])
    if all(map(math.isfinite,(outer,inner,height))) and 0<inner<outer and height>0:
        return 'A'+match[1],{'outer_diameter_mm':outer,'inner_diameter_mm':inner,'height_mm':height}


AXIAL_SHEET_PLAN = 'tflex_plan_axial_bushing_sheet'
AXIAL_SHEET_TOOLS = {AXIAL_SHEET_PLAN,LAYOUT_TOOL,'tflex_open_drawing_view','tflex_run'}


def issue_axial_bushing_sheet(spec, document, invoke, *, basis_check=None, publish_repair=None):
    initial = document()
    if not initial:
        raise RuntimeError('Выберите открытую 3D-модель втулки.')
    identifier = initial['document_id']
    sheet_format,bushing = spec

    def revision():
        current = document()
        if not current or current['document_id']!=identifier or type(current.get('revision')) is not int:
            raise RuntimeError('Закреплённая втулка сменилась во время подготовки листа.')
        return current['revision']

    expected_ids = {
        'views':['create_flange_drawing'],
        'dimensions':['add_end_diameter_dimension','add_end_diameter_dimension','add_section_linear_dimension'],
    }
    for phase,ids in expected_ids.items():
        if basis_check is not None:basis_check()
        expected = revision()
        plan = invoke(AXIAL_SHEET_PLAN,{'document_id':identifier,'expected_revision':expected,
            'sheet_format':sheet_format,'phase':phase,'axial_bushing':bushing})
        steps = plan.get('steps') or []
        if ((plan.get('document_id'),plan.get('revision'))!=(identifier,expected) or revision()!=expected
                or [row.get('id') for row in steps]!=ids):
            raise RuntimeError('Мост не подтвердил план оформления на текущей ревизии.')
        for step in steps:
            if revision()!=expected:
                raise RuntimeError('Ревизия листа изменилась перед нанесением.')
            invoke('tflex_run',{'id':step['id'],'args':step['args'],'document_id':identifier,
                'expected_revision':expected,'operation_id':str(uuid4())})
            observed = revision()
            if observed<=expected:
                raise RuntimeError('Новая ревизия листа не подтверждена. Сверьте исход операции в журнале.')
            expected = observed
    layout = invoke(LAYOUT_TOOL,{'include_contours':True,'include_rendered_annotations':True})
    dimensions = layout.get('dimensions') or []
    bounds = layout.get('sheet_bounds_mm') or []
    views = layout.get('views') or []
    sizes = sorted((row['native_type'],float(row['value'])) for row in dimensions)
    expected_sizes = [
        ('CircularDimension',bushing['inner_diameter_mm']),
        ('CircularDimension',bushing['outer_diameter_mm']),
        ('LinearDimension',bushing['height_mm']),
    ]
    width = 420 if sheet_format=='A3' else 210
    if (len(sizes)!=3 or any(a[0]!=b[0] or abs(a[1]-b[1])>.001 for a,b in zip(sizes,expected_sizes))
            or sorted(view['role'] for view in views)!=['end_view','section']
            or any(view.get('scale')!=1 for view in views) or len(bounds)!=4
            or abs(bounds[2]-bounds[0]-width)>.001 or abs(bounds[3]-bounds[1]-297)>.001
            or len(layout.get('section_marks') or [])!=1
            or not any(item['text']=='А–А' for item in layout.get('labels',[]))
            or any(row.get('linked_outline_count')!=1 for row in dimensions)):
        raise RuntimeError('Лист создан, но вид, разрез или нативные привязки трёх размеров не подтверждены.')
    if basis_check is not None:
        axial=next(row for row in dimensions if row['native_type']=='LinearDimension')
        section=next(view for view in views if view['role']=='section')
        outlines=[row for row in section.get('contours',[]) if row.get('outline_id') in axial['linked_outline_ids']
                  and row.get('from_model_operation') and row.get('line_in_projection_page_mm')]
        if len(outlines)!=1:
            raise RuntimeError('Проекционный отрезок, связанный с осевой длиной, не подтверждён.')
        line=outlines[0]['line_in_projection_page_mm']
        if abs(math.dist(line['start'],line['end'])-bushing['height_mm'])>.001:
            raise RuntimeError('Нативная опора размера не совпала с длиной втулки между торцами.')
    report = assess_layout(layout,document())
    if report.get('reason'):
        raise RuntimeError(report['reason'])
    if publish_repair is not None and report['nonlinear_overlaps']:
        report=repair_drawing_layout(document,invoke,publish_repair)
    invoke('tflex_open_drawing_view',{'page_name':layout['page_name']})
    return f'Лист {sheet_format} 1:1. Торцевой вид, разрез А–А и три ассоциативных размера. '+describe_layout(report)


def read_layout(mcp, *, rendered=True):
    return checked(mcp.call('tools/call', {'name':LAYOUT_TOOL, 'arguments':{
        'include_rendered_annotations':rendered,
    }}))


def assess_layout(layout, document, *, expected_page=None, rendered=None):
    if (not document or layout.get('document_id') != document.get('document_id') or
            type(document.get('revision')) is not int or
            layout.get('revision_read_end') != document['revision'] or
            layout.get('revision_read_start', document['revision']) != document['revision']):
        return unavailable('Лист или ревизия изменились во время проверки.')
    page = layout.get('page_name')
    if not page or (expected_page and page != expected_page):
        return unavailable('Мост вернул другой лист. Проверьте нужный лист в документе.')
    views, dimensions = layout.get('views'), layout.get('dimensions')
    if not isinstance(views,list) or not views or not isinstance(dimensions,list):
        return unavailable('Мост не вернул сведения для проверки размещения видов и размеров.')
    report = {'status':'checked', 'document_id':document['document_id'], 'revision':document['revision'],
              'page':page, 'outside_frame':[], 'title_block':[], 'unverified_placement':[]}
    for item in [*views, *dimensions]:
        object_id = str(item['object_id'])
        value = item.get('value')
        label = item.get('name') or (format(value,'.6g') if isinstance(value,(int,float)) else object_id)
        tag = {'object_id':object_id, 'label':label}
        frame = item.get('frame_placement')
        stamp = item.get('title_block_placement')
        if frame in ('outside','candidate_outside') or item.get('sheet_placement') in ('outside','candidate_outside'):
            report['outside_frame'].append(tag)
        if stamp == 'candidate_overlap':
            report['title_block'].append(tag)
        if frame not in ('inside','candidate_inside','outside','candidate_outside') or stamp not in (
                'candidate_clear','candidate_overlap'):
            report['unverified_placement'].append(tag)
    ink = (rendered if rendered is not None else layout.get('rendered_annotation_ink')) or {}
    report['ink_status'] = ink.get('status','unavailable')
    report['nonlinear_overlaps'] = [pair['object_ids'] for pair in ink.get('overlaps',[])
                                    if pair.get('kind')=='nonlinear_overlap' and pair.get('object_ids')]
    if (report['ink_status'] != 'checked' or any(report[key] for key in
            ('outside_frame','title_block','unverified_placement','nonlinear_overlaps'))):
        report['status']='draft'
    return report


def unavailable(reason):
    return {'status':'draft','reason':reason}


def describe_layout(report):
    if report['status']=='checked':
        return 'Виды и размеры укладываются в рамку, пересечений со штампом для них не выявлено. Проверка отрисовки аннотаций пройдена.'
    findings=[]
    for key,title in [('outside_frame','За пределами рамки'),('title_block','В области основной надписи'),
                      ('unverified_placement','Размещение не подтверждено')]:
        rows=report.get(key,[])
        if rows:
            names=', '.join(f'{item["label"]} [ID {item["object_id"]}]' for item in rows)
            findings.append(f'{title} — {names}.')
    if report.get('nonlinear_overlaps'):
        pairs=', '.join(' / '.join(map(str,pair)) for pair in report['nonlinear_overlaps'])
        findings.append(f'Пересечения аннотаций по ID — {pairs}.')
    if report.get('ink_status','checked')!='checked':
        findings.append('Проверка отрисовки аннотаций получена частично или недоступна.')
    if report.get('reason'):
        findings.append(report['reason'])
    if report.get('omissions'):
        findings.append('Осталось оформить — '+', '.join(report['omissions'])+'.')
    placement_issues = any(report.get(key) for key in
                           ('outside_frame', 'title_block', 'unverified_placement', 'nonlinear_overlaps'))
    if placement_issues:
        instruction = 'Исправьте размещение на текущем листе и запустите повторную проверку.'
    elif report.get('omissions'):
        instruction = 'Обмерьте указанные элементы и дополните текущий лист.'
    else:
        instruction = 'Запустите повторную проверку текущего листа.'
    return ' '.join(['Черновик.', *findings, instruction])

_DRAWING_REPAIR = re.compile(
    r'\s*проверь\s+(?:открытый\s+|текущий\s+)?черт[её]ж\s*,?\s+и\s+'
    r'(?:исправь|убери|устрани)\s+пересечения(?:\s+(?:размеров|аннотаций))?[.!]?\s*',re.I)


def requested_drawing_repair(prompt):
    return _DRAWING_REPAIR.fullmatch(prompt) is not None


def repair_drawing_layout(document,invoke,publish):
    """Reflow linked dimensions using a measured before/after sheet layout."""
    start=document()
    arguments={'include_rendered_annotations':True}
    layout=invoke(LAYOUT_TOOL,arguments)
    before=assess_layout(layout,start)
    if before.get('reason'):
        return before
    page=before['page']
    publish('drawing_repair_before',review=before,text=describe_layout(before))
    if not before['nonlinear_overlaps']:
        return before
    offsets={}
    for row in layout['dimensions']:
        offset=row.get('linear_offset_mm')
        if (row.get('native_type')=='LinearDimension' and row.get('linked_outline_ids')
                and type(offset) in (int,float) and math.isfinite(offset) and abs(offset)<=200):
            offsets[row['object_id']]=offset
    involved={identifier for pair in before['nonlinear_overlaps'] for identifier in pair}
    if not involved.intersection(offsets):
        return before

    def dimension_bindings(source):
        return {row['object_id']:(row.get('value'),row.get('native_type'),row.get('page'),
                                  row.get('linear_prefix'),tuple(sorted(row.get('linked_outline_ids') or [])))
                for row in source['dimensions']}

    def static_objects(source):
        return tuple(source.get(field) for field in ('views','leader_bindings','labels','section_marks'))

    bindings=dimension_bindings(layout)
    unchanged=static_objects(layout)

    def move(target,offset):
        current=document()
        identifier=target['object_id']
        if not current or current['document_id']!=start['document_id']:
            raise RuntimeError('Закреплённый чертёж изменился перед разносом.')
        response=invoke('tflex_run',{'id':'adjust_drawing_linear_offset',
            'document_id':start['document_id'],'expected_revision':current['revision'],
            'operation_id':str(uuid4()),'args':{
                'object_id':identifier,'expected_mm':target['value'],'offset_mm':offset,
            }})
        evidence=response.get('drawing_offset_evidence') or {}
        after=document()
        if (not after or after['document_id']!=start['document_id']
                or after['revision']<=current['revision'] or evidence.get('object_id')!=identifier
                or not math.isclose(evidence.get('offset_after',math.inf),offset,abs_tol=.001)):
            raise RuntimeError('Мост не подтвердил новое положение нативного размера.')
        observed=invoke(LAYOUT_TOOL,arguments)
        measured=assess_layout(observed,document(),expected_page=page)
        if (measured.get('reason') or dimension_bindings(observed)!=bindings
                or static_objects(observed)!=unchanged):
            raise RuntimeError('После разноса не подтверждена сохранность видов и нативных привязок.')
        return observed

    original_offsets=offsets.copy()
    scales=[view['scale'] for view in layout['views']
            if type(view.get('scale')) in (float,int) and view['scale']>0]
    result=reflow_new_sheet(layout,offsets,move,scale=min(scales,default=1),restore_rejected=True)
    after=assess_layout(result,document(),expected_page=page)
    after['repair']={
        'pairs_before':len(before['nonlinear_overlaps']),
        'pairs_after':len(after.get('nonlinear_overlaps',[])),
        'shifted_dimensions':[identifier for identifier,value in offsets.items()
                              if value!=original_offsets[identifier]],
    }
    publish('drawing_repair_after',review=after,text=describe_layout(after))
    return after
