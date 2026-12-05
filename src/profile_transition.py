"""Loft ordered, coaxial existing sections and verify the result through MCP."""

import math
import re
from uuid import uuid4

_REQUEST = re.compile(
    r'\s*(?:построй|сделай|создай)\s+переход\s+между\s+(?:заданными\s+)?кругами'
    r'(?:\s+исходника)?\s+в\s+порядке\s+(?:их\s+)?сечений[.!]?\s*', re.I,
)
TOOLS = {'tflex_get_context','tflex_measure','tflex_list_edges','tflex_list_faces','tflex_run'}


def requests_profile_transition(prompt):
    return _REQUEST.fullmatch(prompt) is not None


def _near(a,b,tol=.001):
    return type(a) in (int,float) and abs(a-b)<=tol


def _same(a,b,tol=.001):
    return len(a)==len(b) and all(_near(x,y,tol) for x,y in zip(a,b))


def _matches_rim(edge, center, radius):
    points = edge.get('curve_samples_mm') or []
    if len(points)<16 or not _same(points[0],points[-1]):
        return False
    cx,cy,z = center
    if not all(len(p)==3 and _near(p[2],z) and _near(math.hypot(p[0]-cx,p[1]-cy),radius)
               for p in points):
        return False
    angles = [math.atan2(p[1]-cy,p[0]-cx) for p in points]
    winding = sum(math.remainder(b-a,math.tau) for a,b in zip(angles,angles[1:]))
    return _near(abs(winding),math.tau)


def loft_existing_sections(pinned, invoke):
    snapshot = invoke('tflex_get_context',{})
    document = snapshot.get('document')
    profiles = snapshot.get('profiles',[])
    if (not document or document!=pinned or snapshot.get('operations') or len(profiles) not in (2,3)
            or any(profile.get('type')!='AreaProfile' for profile in profiles)):
        raise RuntimeError('Выберите деталь с двумя или тремя круговыми профилями без построенных тел.')
    sections = []
    for profile in profiles:
        ref = profile['ref']
        measure = invoke('tflex_measure',{'target_ref':ref})['measurement']
        low,high = measure['min_mm'],measure['max_mm']
        diameter = high[0]-low[0]
        if (measure.get('area_profile_outline') != 'circle' or measure.get('valid') is not True
                or diameter<=.001 or not _near(high[1]-low[1],diameter)
                or not _near(low[2],high[2])):
            raise RuntimeError('Мост не подтвердил один штатный круговой контур в плоскости XY.')
        center = [(a+b)/2 for a,b in zip(low,high)]
        sections.append((center,diameter/2,ref))
    sections.sort(key=lambda section:section[0][2])
    if (any(not _same(section[0][:2],sections[0][0][:2]) for section in sections)
            or any(b[0][2]-a[0][2]<=.001 for a,b in zip(sections,sections[1:]))):
        raise RuntimeError('Сечения должны быть соосными и находиться на разных отметках Z.')

    operation_id = str(uuid4())
    written = invoke('tflex_run',{'id':'loft_profiles',
        'args':{'profile_refs':[section[2] for section in sections]},'document_id':document['document_id'],
        'expected_revision':document['revision'],'operation_id':operation_id})
    after = (written.get('context') or {}).get('document') or {}
    target = written.get('created_ref') or {}
    if (after.get('document_id')!=document['document_id']
            or type(after.get('revision')) is not int or after['revision']<=document['revision']
            or target.get('kind')!='operation' or target.get('document_id')!=after.get('document_id')
            or target.get('revision')!=after['revision']):
        raise RuntimeError('MCP не подтвердил итоговую операцию перехода. UUID '+operation_id+'.')

    measured = invoke('tflex_measure',{'target_ref':target})['measurement']
    faces = invoke('tflex_list_faces',{'target_ref':target})['faces']
    edges = invoke('tflex_list_edges',{'target_ref':target,'include_curve_evidence':True})['edges']
    if measured.get('valid') is not True or measured.get('body_count')!=1:
        raise RuntimeError('T-FLEX не подтвердил одно корректное тело перехода. UUID '+operation_id+'.')
    for center,radius,_ in (sections[0],sections[-1]):
        low=[center[0]-radius,center[1]-radius,center[2]]
        high=[center[0]+radius,center[1]+radius,center[2]]
        caps = [face for face in faces if face.get('surface_type')=='PlaneSurface'
                and _same(face.get('min_mm',[]),low,.005) and _same(face.get('max_mm',[]),high,.005)]
        if len(caps)!=1:
            raise RuntimeError('Не подтверждены торцевые сечения перехода. UUID '+operation_id+'.')

    z_and_r = [(center[2],radius) for center,radius,_ in sections]
    expected = sum(math.pi*(z2-z1)*(r1*r1+r1*r2+r2*r2)/3
                   for (z1,r1),(z2,r2) in zip(z_and_r,z_and_r[1:]))
    volume = measured.get('volume_mm3')
    no_mass = snapshot.get('native_mass_properties') is False and volume is None
    if not no_mass and not _near(volume,expected,.01):
        raise RuntimeError('Объём перехода не совпал с расчётом по сечениям. UUID '+operation_id+'.')
    return len(sections),all(any(_matches_rim(edge,center,radius) for edge in edges)
                             for center,radius,_ in sections),not no_mass
