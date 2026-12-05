"""Change one verified width dependency on a pinned parametric test plate."""

import math
import re
from uuid import uuid4


_NUMBER = r'\d+(?:[.,]\d+)?'
_REQUEST = re.compile(
    rf'\s*(?:измени|увеличь|уменьши)\s+ширину(?:\s+плиты)?\s+(?:с\s+)?({_NUMBER})\s*(?:мм\s*)?'
    rf'(?:на|до)\s+({_NUMBER})\s*(?:мм\s*)?[,;.]?\s*(?:и\s+)?сохрани\s+'
    r'(?:правую\s+привязку\s+отверстия|привязку\s+отверстия\s+к\s+правому\s+(?:торцу|краю))[.!]?\s*',
    re.I,
)
TOOLS = {'tflex_get_context','tflex_list_faces','tflex_measure','tflex_run','tflex_verify_model_features'}


def parse_parametric_plate_edit(prompt):
    match = _REQUEST.fullmatch(prompt)
    if not match:
        return
    old,new = (float(value.replace(',', '.')) for value in match.groups())
    if all(map(math.isfinite,(old,new))) and min(old,new)>0 and abs(new-old)>.001:
        return old,new


def change_parametric_width(spec, pinned, invoke):
    old,new = spec
    state = invoke('tflex_get_context',{})
    document = state.get('document') or {}
    document_id,revision = document.get('document_id'),document.get('revision')
    if (document_id!=pinned.get('document_id') or revision!=pinned.get('revision')
            or type(revision) is not int or state.get('native_mass_properties') is False):
        raise RuntimeError('Для этой правки нужен актуальный документ и точный обмер объёма.')
    bodies = state.get('operations') or []
    profiles = state.get('profiles') or []
    if len(bodies)!=1 or bodies[0].get('top_level') is not True or len(profiles)!=1:
        raise RuntimeError('Нужна тестовая плита с одним параметрическим профилем и выдавливанием.')
    target,profile = bodies[0]['ref'],profiles[0]['ref']
    measurement = invoke('tflex_measure',{'target_ref':target})['measurement']
    low,high = measurement['min_mm'],measurement['max_mm']
    def near(a,b):
        return type(a) in (int,float) and abs(a-b)<.001
    if (not measurement.get('valid') or measurement.get('body_count')!=1
            or not all(near(value,0) for value in low) or not near(high[0],old)):
        raise RuntimeError('Измеренная ширина исходной плиты не совпала с заданием.')
    faces = invoke('tflex_list_faces',{'target_ref':target,'include_bore_evidence':True})['faces']
    holes = [face for face in faces if face.get('bore_axis_void_below') is True
             and face.get('bore_axis_void_above') is True and face.get('bore_axial_axis','Z')=='Z']
    if len(holes)!=1:
        raise RuntimeError('MCP не подтвердил одно сквозное отверстие по оси Z.')
    hole = holes[0]
    x,y,_ = hole['cylinder_axis_origin_mm']
    diameter = hole['cylinder_diameter_mm']
    offset = high[0]-x
    if not diameter/2 < offset < new-diameter/2:
        raise RuntimeError('При заданной ширине отверстие выйдет за контур плиты.')

    operation_id = str(uuid4())
    result = invoke('tflex_run',{'id':'test_edit_parametric_plate_width','operation_id':operation_id,
        'document_id':document_id,'expected_revision':revision,'args':{
            'target_ref':target,'profile_ref':profile,'expected_width_mm':old,'width_mm':new,
        }})
    before,after = result.get('parametric_plate_before') or {},result.get('parametric_plate_after') or {}
    preserved = ('profile_id','extrusion_id','width_variable_id','center_variable_id','hole_center_expression')
    finished = result.get('document_after') or (result.get('context') or {}).get('document') or {}
    next_revision = finished.get('revision')
    if (finished.get('document_id')!=document_id or type(next_revision) is not int or next_revision<=revision
            or not all(before.get(key) and before[key]==after.get(key) for key in preserved)
            or not near(before.get('right_offset_mm'),offset) or not near(after.get('right_offset_mm'),offset)
            or not near(after.get('width_mm'),new) or not near(after.get('hole_center_x_mm'),new-offset)):
        raise RuntimeError('Нативная зависимость после правки не подтверждена. UUID '+operation_id+'.')

    proof = invoke('tflex_verify_model_features', {'document_id':document_id,'expected_revision':next_revision,
        'required_features':[{'feature_id':'stock','source':'Новая ширина, прежние длина и толщина.'},
                             {'feature_id':'bore','source':'Сохраняемый отступ от правого торца.'}],
        'features':[
            {'feature_id':'stock','checks':[{'kind':'bounds','expected':{'min_mm':low,'max_mm':[new,*high[1:]]}}]},
            {'feature_id':'bore','checks':[{'kind':'bore_z','expected':{
                'center_xy_mm':[new-offset,y],'diameter_mm':diameter,'z_span_mm':[low[2],high[2]],
                'void_below':True,'void_above':True}}]},
        ]})
    if (proof.get('document_id')!=document_id or proof.get('revision')!=next_revision
            or proof.get('all_checks_passed') is not True):
        raise RuntimeError('Геометрия плиты после изменения ширины не подтверждена. UUID '+operation_id+'.')
    return offset
