"""Sweep an existing closed section along its unique straight Z guide."""

import math
import re
from uuid import uuid4

_REQUEST = re.compile(
    r'\s*(?:проведи|протяни)\s+(?:заданный\s+)?замкнутый\s+профиль\s+по\s+'
    r'прямой\s+(?:траектории|направляющей)(?:\s+эталона)?[.!]?\s*', re.I,
)
TOOLS = {'tflex_get_context','tflex_measure','tflex_list_faces','tflex_run'}


def requests_straight_sweep(prompt):
    return _REQUEST.fullmatch(prompt) is not None


def _near(a,b,abs_tol=.001):
    return type(a) in (int,float) and math.isclose(a,b,abs_tol=abs_tol,rel_tol=1e-7)


def _vector_near(a,b):
    return len(a)==len(b) and all(_near(x,y) for x,y in zip(a,b))


def sweep_existing_profile(pinned, invoke):
    state = invoke('tflex_get_context',{})
    document = state.get('document')
    profiles,paths = state.get('profiles',[]),state.get('paths',[])
    if (not document or _stamp(document)!=_stamp(pinned) or state.get('operations')
            or len(profiles)!=1 or len(paths)!=1 or profiles[0].get('type')!='AreaProfile'):
        raise RuntimeError('Выберите деталь с одним замкнутым профилем и одной направляющей.')
    profile,path = profiles[0]['ref'],paths[0]['ref']
    section = invoke('tflex_measure',{'target_ref':profile})['measurement']
    guide = invoke('tflex_measure',{'target_ref':path})['measurement']
    if not section.get('valid') or not guide.get('valid') or guide.get('wire_count')!=1:
        raise RuntimeError('MCP не подтвердил корректный профиль и одну направляющую.')
    low,high = section['min_mm'], section['max_mm']
    first,last = guide['min_mm'],guide['max_mm']
    length = last[2]-first[2]
    if (min(high[0]-low[0],high[1]-low[1],length)<=.001
            or not _vector_near(first[:2],last[:2]) or not _near(guide.get('length_mm'),length)
            or not _near(low[2],high[2]) or not _near(low[2],first[2])
            or not _vector_near([(a+b)/2 for a,b in zip(low[:2],high[:2])],first[:2])):
        raise RuntimeError('Нужна прямая направляющая вдоль Z из центра плоского профиля.')

    operation_id = str(uuid4())
    written = invoke('tflex_run',{'id':'sweep_profile','args':{'profile_ref':profile,'path_ref':path},
        'document_id':document['document_id'],'expected_revision':document['revision'],'operation_id':operation_id})
    after = (written.get('context') or {}).get('document') or {}
    target = written.get('created_ref') or {}
    expected_max = [*high[:2],last[2]]
    if (not after or after.get('document_id')!=document['document_id']
            or type(after.get('revision')) is not int or after['revision']<=document['revision']
            or target.get('kind')!='operation' or _stamp(target)!=_stamp(after)):
        raise RuntimeError('T-FLEX не подтвердил ссылку на протяжку. UUID '+operation_id+'.')
    final = invoke('tflex_measure',{'target_ref':target})['measurement']
    faces = invoke('tflex_list_faces',{'target_ref':target})['faces']
    caps = []
    for z in (first[2],last[2]):
        caps_at_z = [face for face in faces if face.get('surface_type')=='PlaneSurface'
                     and _vector_near(face.get('min_mm',[]),[*low[:2],z])
                     and _vector_near(face.get('max_mm',[]),[*high[:2],z])]
        if len(caps_at_z)==1:
            caps.append(caps_at_z[0]['ref'])
    if (final.get('valid') is not True or final.get('body_count')!=1 or len(caps)!=2
            or not _vector_near(final.get('min_mm',[]),low)
            or not _vector_near(final.get('max_mm',[]),expected_max)):
        raise RuntimeError('T-FLEX не подтвердил два торца и габариты протяжки. UUID '+operation_id+'.')
    radius = (high[0]-low[0])/2
    circular = len(faces)==3 and _near(high[1]-low[1],2*radius) and sum(
        face.get('surface_type')=='CylinderSurface' and _near(face.get('cylinder_diameter_mm'),2*radius)
        and _vector_near(face.get('min_mm',[]),low) and _vector_near(face.get('max_mm',[]),expected_max)
        for face in faces
    )==1
    volume = final.get('volume_mm3')
    if not circular:
        return length,'section_unmeasured'
    if state.get('native_mass_properties') is False and volume is None:
        return length,'volume_unavailable'
    if not _near(volume,math.pi*radius**2*length,abs_tol=.01):
        raise RuntimeError('Объём протяжки не совпал с расчётом по круглым торцам. UUID '+operation_id+'.')
    return length,'verified'


def _stamp(document):
    return document.get('document_id'),document.get('revision')
