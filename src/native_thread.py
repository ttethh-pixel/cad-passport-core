"""Apply a bounded native thread to the uniquely verified blind bore on a test part."""

import math
import re
from uuid import uuid4

_NUMBER = r'[+-]?\d+(?:[.,]\d+)?'
_REQUEST = re.compile(
    rf'\s*(?:добавь|задай|нанеси)\s+нативную\s+резьбу\s+[mм]({_NUMBER})\s*[×хx]\s*({_NUMBER})'
    rf'\s+длиной\s+({_NUMBER})\s*(?:мм\s*)?(?:в|к)\s+глух(?:ое|ому)\s+отверсти(?:е|ю)\s*[Ø⌀]({_NUMBER})'
    rf'\s+с\s+центром\s*\(\s*({_NUMBER})\s*,\s*({_NUMBER})\s*\)\s*[.!]?\s*',
    re.I,
)
STANDARD = 'Резьба метрическая ISO 261:1998'
TOOLS = {'tflex_get_context', 'tflex_list_faces', 'tflex_measure', 'tflex_run', 'tflex_verify_model_features', 'tflex_inspect_model_threads'}


def explicit_native_thread(prompt):
    match = _REQUEST.fullmatch(prompt.replace('−', '-'))
    if not match:
        return
    nominal,pitch,length,drill,x,y = (float(value.replace(',', '.')) for value in match.groups())
    if not all(map(math.isfinite, (nominal,pitch,length,drill,x,y))) or not (0 < drill < nominal and pitch>0 and length>0):
        return
    return nominal,pitch,length,drill,(x,y)


def apply_native_blind_thread(spec, document, invoke):
    nominal,pitch,length,drill,center = spec
    snapshot = invoke('tflex_get_context', {})
    current = snapshot.get('document')
    tops = [row['ref'] for row in snapshot.get('operations',[]) if row.get('top_level') is True]
    if current!=document or len(tops)!=1 or current.get('active') is not True:
        raise RuntimeError('Для нативной резьбы нужна активная тестовая деталь с одним итоговым телом.')
    target = tops[0]
    measurement = invoke('tflex_measure', {'target_ref':target})['measurement']
    if not measurement.get('valid') or measurement.get('body_count')!=1:
        raise RuntimeError('MCP не подтвердил одно корректное тело для резьбы.')
    faces = invoke('tflex_list_faces', {'target_ref':target,'include_bore_evidence':True})['faces']

    def matching(face):
        origin = face.get('cylinder_axis_origin_mm') or []
        span = face.get('bore_axial_span_mm') or []
        diameter = face.get('cylinder_diameter_mm')
        return (type(diameter) in (int,float) and math.isclose(diameter,drill,abs_tol=.001)
                and len(origin)==3 and all(math.isclose(a,b,abs_tol=.001) for a,b in zip(origin[:2],center))
                and len(span)==2 and math.isclose(span[1],measurement['max_mm'][2],abs_tol=.001)
                and span[1]-span[0]>length and face.get('bore_axial_axis','Z')=='Z'
                and face.get('bore_axis_void_below') is False and face.get('bore_axis_void_above') is True)

    candidates = [row for row in faces if matching(row)]
    if len(candidates)!=1:
        raise RuntimeError('MCP не подтвердил единственную верхнюю глухую стенку с заданными центром, диаметром и глубиной.')
    wall = candidates[0]
    bottom,top = wall['bore_axial_span_mm']
    existing = invoke('tflex_inspect_model_threads', {})['threads']
    already_threaded = any(
        target['id'] in thread.get('support_operation_ids',[])
        and any(len(wall.get('center_mm',[]))==3
                and all(math.isclose(a,b,abs_tol=.001) for a,b in zip(wall['center_mm'][:2],center))
                for wall in thread.get('walls',[]))
        for thread in existing
    )
    after = current
    operation_id = None
    if not already_threaded:
        operation_id = str(uuid4())
        changed = invoke('tflex_run', {'id':'test_add_native_metric_thread','operation_id':operation_id,
            'document_id':current['document_id'],'expected_revision':current['revision'],'args':{
                'target_ref':target,'face_ref':wall['ref'],'standard':STANDARD,
                'diameter_mm':nominal,'pitch_mm':pitch,'length_mm':length,
            }})
        after = (changed.get('context') or {}).get('document') or {}
        if after.get('document_id')!=current['document_id'] or type(after.get('revision')) is not int or after['revision']<=current['revision']:
            raise RuntimeError('Мост не подтвердил свежую ревизию после нативной резьбы. UUID '+operation_id+'.')
    verified = invoke('tflex_verify_model_features', {
        'document_id':after['document_id'],'expected_revision':after['revision'],
        'required_features':[{'feature_id':'blind_thread','source':'Нативная резьба в явно заданном глухом отверстии.'}],
        'features':[{'feature_id':'blind_thread','checks':[
            {'kind':'bore_z','expected':{'center_xy_mm':list(center),'diameter_mm':drill,
                'z_span_mm':[bottom,top],'void_below':False,'void_above':True}},
            {'kind':'thread_z','expected':{'center_xy_mm':list(center),'diameter_mm':nominal,
                'pitch_mm':pitch,'wall_diameter_mm':drill,'z_span_mm':[top-length,top],'side':'Inner'}},
        ]}],
    })
    if verified.get('all_checks_passed') is not True:
        suffix = ' UUID '+operation_id+'.' if operation_id else ' Проверьте параметры существующей резьбы.'
        raise RuntimeError('MCP не подтвердил нативное обозначение и длину.'+suffix)
    return verified
