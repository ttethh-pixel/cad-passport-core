"""Pick and run a reviewed workflow for a new model from an existing passport."""
from math import isclose
from time import monotonic
from uuid import uuid4
from bound_mcp import checked, payload, CODEMODE_EXECUTE
from plate_build import PlateSpec, execute_plate, execute_solid
from progress import stage_label

PASSPORT_GUIDANCE = """
Сначала заверши паспорт и верни краткий ответ без CAD-команд. Чат сам подберёт проверенный рецепт.
Проверь каждый геометрический вид. Независимо перечисли элементы на листе в source_requirements
и свяжи их с параметрами через requirement_ids. Сохрани ревизию того же паспорта и укажи все элементы, включая
те, которые не входят в типовой рецепт. Не подгоняй паспорт под рецепт. Если обязательный размер нельзя вывести из видов, учти разрешение пользователя на допущения. Для простой прямоугольной плиты используй элемент base с length, width,
thickness и shape="rectangle". Для соосной фланцевой втулки используй flange с diameter, thickness
и hub с diameter, exposed_height, у обоих shape="circle". Нумеруй отверстия hole_1, hole_2 и т. д.,
центральное отверстие втулки — center_bore.
У отверстия запиши axis, mode, x, y, diameter. Для этих двух типовых деталей X/Y отсчитываются от центра
заготовки, ось отверстий Z, значение сквозного режима through. Числовые значения с unit="mm".
Сохрани источник параметра с status="confirmed" и областью или ссылкой на OCR. Вычисленные значения
запиши со status="derived" и пояснением note. Передай дополнительные признаки отдельными элементами.
"""

def build_passport_stepwise(mcp, route, drawing_id, revision, cancelled, publish, metrics):
    if route.get('drawing_id')!=drawing_id or route.get('revision')!=revision:
        raise RuntimeError('Ревизия паспорта изменилась перед построением. Запустите задачу по проверенному паспорту.')
    def invoke(name,args):
        if cancelled.is_set():raise RuntimeError('Построение остановлено перед следующей операцией.')
        operation_id=args.get('operation_id') or str(uuid4())
        technical={'tool':name,'arguments':args}
        label=stage_label(name,args)
        publish('stage_started',operation_id=operation_id,text=label,technical=technical)
        try:
            response=mcp.call('tools/call', {'name':name,'arguments':args})
        except Exception as error:
            status='outcome_unknown' if name=='tflex_run' else 'failed'
            publish('stage_completed',operation_id=operation_id,text=label,success=False,
                    technical={**technical,'status':status,'error':str(error)})
            raise
        data=payload(response)
        ok=not response.get('isError') and data.get('status')=='succeeded'
        publish('stage_completed',operation_id=operation_id,text=label,success=ok,
                technical={**technical,'status':data.get('status'),'error':data.get('error')})
        return checked(response)

    metrics['execution_route']='passport_stepwise'
    document=lambda:mcp.document
    passport={'drawing_id':drawing_id,'passport_revision':revision}
    if route['kind']=='rectangular_plate_two_through_holes':
        dimension=route['args']
        length,width,thickness=(dimension[key] for key in ('l','w','t'))
        geometry={'stock_min_mm':[-length/2,-width/2,0], 'stock_max_mm':[length/2,width/2,thickness]}
        for hole,prefix in (('first','a'),('second','b')):
            geometry[hole+'_hole_center_xy_mm']=[dimension[prefix+'_x'],dimension[prefix+'_y']]
            geometry[hole+'_hole_diameter_mm']=dimension[prefix+'_d']
        execute_plate(PlateSpec(geometry,(),None),document,invoke,passport=passport)
        return (f'Плита {length:g} × {width:g} × {thickness:g} мм построена через MCP. '
                'Габариты, положения и диаметры двух сквозных отверстий проверены по паспорту.')
    execute_flanged_bushing(route,document,invoke,passport)
    return ('Фланцевая втулка построена через MCP. Подтверждены диаметры и высоты фланца и ступицы, '
            'центральный канал и четыре сквозных крепёжных отверстия.')


def execute_flanged_bushing(route, document, invoke, passport):
    dimensions=route['args']
    flange_diameter,thickness,hub_diameter=(dimensions[key] for key in ('d','t','hd'))
    height=thickness+dimensions['hub_h']-1
    bores=route['bores']

    def cylinder(mutate,d,lo,hi,x=0,y=0):
        return mutate('create_cylinder',{'axis':'Z','diameter_mm':d,'height_mm':hi-lo,
                                        'center_mm':[x,y,(lo+hi)/2]})

    def construct(mutate,combine):
        flange=cylinder(mutate,flange_diameter,0,thickness)
        hub=cylinder(mutate,hub_diameter,thickness-1,height)
        solid=combine('Unite',flange,hub)
        for bore in bores:
            tool=cylinder(mutate,bore['d'],-1,bore['top']+1,bore['x'],bore['y'])
            solid=combine('Subtract',solid,tool)

    def cylinder_face(feature_id,diameter,lo,hi):
        radius=diameter/2
        return {'feature_id':feature_id,'checks':[{'kind':'face','expected':{
            'surface_type':'CylinderSurface','min_mm':[-radius,-radius,lo],'max_mm':[radius,radius,hi],
        }}]}

    checks=[cylinder_face('flange',flange_diameter,0,thickness),
            cylinder_face('hub',hub_diameter,thickness,height)]
    checks.extend({'feature_id':bore['feature_id'],'checks':[{'kind':'bore_z','expected':{
        'center_xy_mm':[bore['x'],bore['y']],'diameter_mm':bore['d'],'z_span_mm':[0,bore['top']],
        'void_below':True,'void_above':True,
    }}]} for bore in bores)
    return execute_solid(document,invoke,construct,checks,passport)


def recover_recipe_timeout(mcp, args, source_hash, cancelled):
    """Resume only after the bridge proves that the timed-out prefix committed."""
    if cancelled.is_set():
        return None,None
    parent_id=args['operation_id']
    envelope=mcp.call('tools/call',{'name':'tflex_operation_reconcile',
                                  'arguments':{'operation_id':parent_id}})
    record=payload(envelope)
    children=record.get('child_statuses')
    expected_ids=record.get('children')
    if (cancelled.is_set() or record.get('operation_id')!=parent_id
            or record.get('source_sha256')!=source_hash or record.get('status') not in ('partial','succeeded')
            or not isinstance(children,list) or not children
            or [child.get('operation_id') for child in children]!=expected_ids
            or any(child.get('status')!='succeeded' for child in children)):
        return None,None
    live=(record.get('context') or {}).get('document') or {}
    last=children[-1].get('document_after') or (children[-1].get('context') or {}).get('document') or {}
    if (live.get('document_id')!=args['document_id'] or type(live.get('revision')) is not int
            or live.get('revision')<=args['expected_revision']
            or last.get('document_id')!=live['document_id'] or last.get('revision')!=live['revision']
            or mcp.document!=live):
        return None,None
    count=record.get('step_count')
    if type(count) is not int:
        return None,None
    if record['status']=='succeeded' and not envelope.get('isError') and len(children)==count:
        return envelope,None
    if record['status']!='partial' or len(children)>=count:
        return None,None
    continuation={**args,'operation_id':str(uuid4()),'resume_from':parent_id,'expected_revision':live['revision']}
    return None,continuation


def run_passport_recipe(mcp, drawing_id, document_id, cancelled, publish, metrics,
                        *, expected_passport_revision=None):
    def call(name, args):
        return checked(mcp.call('tools/call', {'name':name, 'arguments':args}))

    document=dict(mcp.document or {})
    if not document or document['document_id']!=document_id:
        raise RuntimeError('Целевой документ изменился перед запуском рецепта.')
    start=monotonic()
    match=call('tflex_match_passport_recipe',{'drawing_id':drawing_id})
    if mcp.document!=document:
        raise RuntimeError('Целевой документ или его ревизия изменились при подборе рецепта.')
    metrics['recipe_lookup_s']=monotonic()-start
    recipe=match.get('match')
    if not recipe:
        metrics['recipe_fallback']=match.get('reason')
        publish('recipe_selection', reason=match.get('reason'))
        route=match.get('stepwise') or {}
        if (route.get('kind') in ('rectangular_plate_two_through_holes','flanged_bushing_four_through_holes')
                and not cancelled.is_set()):
            return build_passport_stepwise(mcp,route,drawing_id,expected_passport_revision,cancelled,publish,metrics)
        return None
    if cancelled.is_set():
        return None
    if expected_passport_revision is not None and recipe['revision']!=expected_passport_revision:
        raise RuntimeError('Ревизия паспорта изменилась перед запуском рецепта.')
    operation_id=str(uuid4())
    args={'id':recipe['id'],'args':recipe['args'],'operation_id':operation_id,
          'document_id':document_id,'expected_revision':document['revision'],
          'passport_source':{'drawing_id':drawing_id,'revision':recipe['revision']}}
    technical={'tool':CODEMODE_EXECUTE,'arguments':args}
    label='Построение по рецепту «'+recipe['title']+'»'
    publish('stage_started',operation_id=operation_id,text=label,technical=technical)
    start=monotonic()
    try:
        envelope=mcp.call('tools/call', {'name':CODEMODE_EXECUTE, 'arguments':args})
        result=payload(envelope)
        if (result.get('status')=='failed' and result.get('mutation_started') is False
                and (result.get('error') or {}).get('code')=='CAD_API_MASS_PROPERTIES_UNAVAILABLE'
                and mcp.document==document):
            reason='cad_api_mass_properties_unavailable'
            metrics['recipe_fallback']=reason
            publish('stage_completed',operation_id=operation_id,text=label,success=False,
                    technical={**technical,'status':'deferred','error':result['error']})
            publish('recipe_selection',reason=reason)
            return None
        if result.get('status')=='outcome_unknown':
            recovered,continuation=recover_recipe_timeout(mcp,args,recipe['source_sha256'],cancelled)
            if recovered is not None:
                envelope=recovered
                metrics['recipe_timeout_reconciled']=True
            elif continuation is not None and not cancelled.is_set():
                technical={**technical,'resumed_operation_id':continuation['operation_id']}
                metrics['recipe_timeout_reconciled']=True
                envelope=mcp.call('tools/call',{'name':CODEMODE_EXECUTE,'arguments':continuation})
        result=checked(envelope)
        if result.get('source_sha256')!=recipe['source_sha256']:
            raise RuntimeError('Не совпал хеш исполненного рецепта.')
    except Exception as error:
        failed_id=technical.get('resumed_operation_id',operation_id)
        publish('stage_completed',operation_id=operation_id,text=label,success=False,
                technical={**technical,'error':str(error)})
        raise RuntimeError(f'Рецепт остановлен. Проверьте исход операции {failed_id}. {error}') from error
    metrics['recipe_cad_s']=monotonic()-start
    metrics['selected_recipe']=recipe['id']
    publish('stage_completed',operation_id=operation_id,text=label,success=True,technical=technical)

    verify_id=operation_id+'-verify'
    verify={'tool':'tflex_measure'}
    publish('stage_started',operation_id=verify_id,text='Проверяю геометрию',technical=verify)
    start=monotonic()
    try:
        m=call('tflex_measure',{})['measurement']
        bounds=m['size_mm']
        if (not m.get('valid') or m.get('body_count')!=1 or len(bounds)!=3 or
            not all(isclose(a,b,rel_tol=0,abs_tol=.01) for a,b in zip(bounds,recipe['size'])) or
            not isclose(m['volume_mm3'],recipe['volume'],rel_tol=0,abs_tol=.02)):
            raise RuntimeError('Габариты, объём или количество тел расходятся с паспортом.')
        top=[o['ref'] for o in result.get('context',{}).get('operations',[]) if o.get('top_level')]
        if len(top)!=1:
            raise RuntimeError('Рецепт не подтвердил единственную итоговую операцию.')
        faces=call('tflex_list_faces',{'target_ref':top[0],'surface_type':'CylinderSurface'})['faces']
        def same_bounds(face,hole):
            return all(isinstance(face.get(k),list) and len(face[k])==3 and
                       all(isclose(a,b,rel_tol=0,abs_tol=.01) for a,b in zip(face[k],hole[k]))
                       for k in ('min_mm','max_mm'))
        if any(sum(same_bounds(face,hole) for face in faces)!=1 for hole in recipe['holes']):
            raise RuntimeError('Не подтверждены диаметры, положение или глубина сквозных отверстий.')
    except Exception as error:
        publish('stage_completed',operation_id=verify_id,success=False,technical={**verify,'error':str(error)})
        raise
    metrics['recipe_verify_s']=monotonic()-start
    publish('stage_completed',operation_id=verify_id,success=True,technical=verify)
    return 'Построена модель по рецепту «'+recipe['title']+'». Проверены одно тело, габариты '+(
        ' × '.join(f'{v:g}' for v in bounds))+f' мм, объём {m["volume_mm3"]:.2f} мм³ и сквозные отверстия.'
