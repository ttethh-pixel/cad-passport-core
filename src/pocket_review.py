"""Check and correct the depth of one unambiguous blind rectangular pocket."""
import math
import re
from dataclasses import dataclass
from uuid import uuid4

from plate_build import rectangular_cut_checks


_REQUEST = re.compile(
    r'\s*проверь\s+глубину\s+(?:прямоугольного\s+)?(?:глухого\s+)?кармана\s*,?\s*'
    r'и\s+(?:исправь|измени|доведи)\s+(?:е[её]\s+)?до\s*(\d+(?:[,.]\d+)?)\s*мм[.!]?\s*',re.I)
_TOLERANCE_MM = .002


def requested_pocket_review(prompt):
    match=_REQUEST.fullmatch(prompt)
    if match:
        depth=float(match[1].replace(',','.'))
        if not math.isfinite(depth) or depth<.01:
            raise ValueError('Задайте положительную глубину кармана в миллиметрах.')
        return depth


def _same_document(actual,expected):
    return (actual and expected and actual.get('document_id')==expected.get('document_id')
            and actual.get('revision')==expected.get('revision'))


@dataclass(frozen=True)
class PocketReview:
    message: str
    verification: dict | None = None


def review_pocket_depth(expected,pinned,invoke,publish,*,passport=None,pocket=None):
    def draft(reason):
        if passport is None:
            publish('model_review',outcome='draft',text=reason)
        return PocketReview(reason)

    context=invoke('tflex_get_context',{})
    current=context.get('document')
    if not _same_document(current,pinned):
        raise RuntimeError('Целевой документ или его ревизия изменились перед обмером кармана.')
    roots=[row for row in context.get('operations',[]) if row.get('top_level') is True]
    if len(roots)!=1:
        return draft('Обмер требует одно итоговое тело. Укажите модель с одним глухим карманом.')
    target=roots[0]['ref']
    measured=invoke('tflex_measure',{'target_ref':target})['measurement']
    if measured.get('valid') is not True or measured.get('body_count')!=1:
        return draft('T-FLEX не подтвердил одно валидное тело. Глубина кармана не определена.')
    low,high=measured['min_mm'],measured['max_mm']
    faces=invoke('tflex_list_faces',{'target_ref':target,'include_bore_evidence':True,
                                    'include_channel_evidence':True})['faces']
    floors=[face for face in faces if face.get('surface_type')=='PlaneSurface'
            and face.get('planar_void_axis')==2 and face.get('planar_void_side')==1
            and low[2]+_TOLERANCE_MM<face['min_mm'][2]<high[2]-_TOLERANCE_MM]
    if len(floors)!=1:
        return draft('Нативный обмер не выделил одно плоское дно кармана. Уточните, какой карман проверять.')
    floor=floors[0]
    if pocket is not None:
        def matches(actual, wanted):
            return len(actual)==len(wanted) and all(abs(a-b)<=_TOLERANCE_MM for a,b in zip(actual,wanted))

        if not (matches(floor['min_mm'][:2],pocket['min_xy_mm'])
                and matches(floor['max_mm'][:2],pocket['max_xy_mm'])
                and abs(high[2]-pocket['top_z_mm'])<=_TOLERANCE_MM):
            return draft('Положение кармана или верхняя плоскость расходятся с паспортом. Одной правки глубины недостаточно.')
    depth=high[2]-floor['min_mm'][2]
    if passport is not None and abs(depth-expected)<=_TOLERANCE_MM:
        return draft('Глубина уже соответствует паспорту. Расхождение относится к другой характеристике кармана.')
    wanted_floor=high[2]-expected
    bores=[face for face in faces if face.get('bore_axial_axis')=='Z'
           and face.get('bore_axis_void_below') is True and face.get('bore_axis_void_above') is True]
    features=[{'feature_id':'stock','checks':[{'kind':'bounds','expected':{'min_mm':low,'max_mm':high}}]},
              {'feature_id':'pocket','checks':rectangular_cut_checks(
                  floor['min_mm'][:2],floor['max_mm'][:2],wanted_floor,high[2])}]
    for index,bore in enumerate(bores,1):
        features.append({'feature_id':f'bore_{index}','checks':[{'kind':'bore_z','expected':{
            'center_xy_mm':bore['cylinder_axis_origin_mm'][:2],'diameter_mm':bore['cylinder_diameter_mm'],
            'z_span_mm':bore['bore_axial_span_mm'],'void_below':True,'void_above':True}}]})
    discrepancy=f'Требовалось {expected:g} мм. Нативный обмер показал {depth:g} мм.'
    publish('model_review',outcome='measured',text=discrepancy,expected_mm=expected,actual_mm=depth,
            document_id=current['document_id'],revision=current['revision'])
    updated=current
    operation_id=None
    if abs(depth-expected)>_TOLERANCE_MM:
        chain=context.get('plate_cut_chain') or {}
        if (chain.get('target_ref')!=target or not chain.get('pocket_ref')
                or not _same_document(chain['pocket_ref'],current) or len(chain.get('bores',[]))!=len(bores)):
            return draft(discrepancy+' Доступная правка рассчитана на одну закреплённую учебную плиту с проверенной цепочкой вычитаний.')
        if wanted_floor<=low[2]+_TOLERANCE_MM:
            return draft(discrepancy+' Запрошенная глубина не оставляет дно внутри плиты.')
        operation_id=str(uuid4())
        result=invoke('tflex_run',{'id':'test_resize_pocket_depth',
            'args':{'target_ref':target,'tool_ref':chain['pocket_ref'],
                    'expected_floor_z_mm':floor['min_mm'][2],'depth_mm':expected},
            'document_id':current['document_id'],'expected_revision':current['revision'],
            'operation_id':operation_id})
        updated=(result.get('context') or {}).get('document') or {}
        evidence=result.get('pocket_depth_evidence') or {}
        if (updated.get('document_id')!=current['document_id'] or type(updated.get('revision')) is not int
                or updated['revision']<=current['revision'] or evidence.get('verified') is not True):
            raise RuntimeError('T-FLEX не подтвердил правку глубины по UUID '+operation_id+'.')
        publish('model_review',outcome='changed',operation_id=operation_id,
                text=f'Изменил глубину кармана с {depth:g} до {expected:g} мм.')
    request=passport if passport is not None else {
        'features':features,
        'required_features':[{'feature_id':item['feature_id'],'source':'Проверка глубины кармана и соседних элементов'}
                             for item in features],
    }
    verification=invoke('tflex_verify_model_features',{
        **request,'document_id':updated['document_id'],'expected_revision':updated['revision'],
    })
    if verification.get('all_checks_passed') is not True:
        raise RuntimeError('После правки не подтверждены все требуемые признаки.')
    detail=f'Подтверждены глубина {expected:g} мм, дно, четыре стенки и габариты плиты.'
    if bores:detail+=f' Проверены диаметры, центры и сквозной проход отверстий ({len(bores)}).'
    publish('model_review',outcome='verified',operation_id=operation_id,text=detail,
            document_id=updated['document_id'],revision=updated['revision'],verified_depth_mm=expected)
    if operation_id:
        detail=discrepancy+' Исправлена глубина кармана. '+detail
    return PocketReview(detail,verification)


def repair_passport_pocket(pocket,request,initial,document,invoke,publish):
    current=document()
    feature=pocket['feature_id']
    checks=request['features']
    rows=initial.get('features') or []
    if (not _same_document(initial,current)
            or current.get('revision')!=request['expected_revision']
            or current.get('document_id')!=request['document_id']
            or initial.get('drawing_id')!=request['drawing_id']
            or initial.get('passport_revision')!=request['passport_revision']
            or initial.get('body_count')!=1 or initial.get('geometry_valid') is not True
            or {row['feature_id'] for row in rows}!={row['feature_id'] for row in checks}
            or len(rows)!=len(checks)
            or [(row['feature_id'],row['status']) for row in rows if row['status']!='checks_passed']!=[(feature,'mismatch')]):
        return None
    depth=pocket['top_z_mm']-pocket['floor_z_mm']
    result=review_pocket_depth(depth,current,invoke,publish,passport=request,pocket=pocket)
    if result.verification is None:
        publish('warning',text=result.message)
        return None
    publish('message_completed',item_id='passport-pocket-correction',text=result.message)
    return result.verification
