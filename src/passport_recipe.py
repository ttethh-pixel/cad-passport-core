"""Pick and run a reviewed workflow for a new model from an existing passport."""
from math import isclose
from time import monotonic
from uuid import uuid4
from bound_mcp import checked, payload, CODEMODE_EXECUTE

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

def run_passport_recipe(mcp, drawing_id, document_id, cancelled, publish, metrics):
    def call(name, args):
        return checked(mcp.call('tools/call', {'name':name, 'arguments':args}))

    start=monotonic()
    match=call('tflex_match_passport_recipe',{'drawing_id':drawing_id})
    metrics['recipe_lookup_s']=monotonic()-start
    recipe=match.get('match')
    if not recipe:
        metrics['recipe_fallback']=match.get('reason')
        publish('recipe_selection', reason=match.get('reason'))
        return None
    if cancelled.is_set():
        return None
    document=dict(mcp.document or {})
    if not document or document['document_id']!=document_id:
        raise RuntimeError('Целевой документ изменился перед запуском рецепта.')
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
        result=checked(envelope)
        if result.get('source_sha256')!=recipe['source_sha256']:
            raise RuntimeError('Не совпал хеш исполненного рецепта.')
    except Exception as error:
        publish('stage_completed',operation_id=operation_id,text=label,success=False,
                technical={**technical,'error':str(error)})
        raise RuntimeError(f'Рецепт остановлен. Проверьте исход операции {operation_id}. {error}') from error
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
