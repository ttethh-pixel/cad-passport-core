"""Recover an orthogonal prism from the two native STEP cap wireframes."""
import math
import re
from uuid import uuid4

from dwg_axial import closed_line_loops, dwg_orthogonal_stock, _same_edges
from step_axial import TOLERANCE


def read_orthogonal_step(faces, measured, reference, invoke):
    if not 8<=len(faces)<=34:
        return None
    cap_levels=[]
    for face in faces:
        normal=face.get('plane_normal')
        point=face.get('plane_origin_mm')
        if (face.get('surface_type')!='PlaneSurface' or not face.get('bounds_valid')
                or not normal or not point or sum(abs(value)>1-1e-8 for value in normal)!=1):
            return None
        if abs(normal[2])>1-1e-8:
            cap_levels.append(point[2])
    if len(cap_levels)!=2:
        return None
    z0,z1=sorted(cap_levels)
    height=z1-z0
    if height<=TOLERANCE:
        return None
    observations=invoke('tflex_list_edges',{'target_ref':reference,'include_curve_evidence':True})['edges']
    layers=([],[])
    vertical=[]
    for edge in observations:
        samples=edge.get('curve_samples_mm') or []
        if edge.get('curve_type') not in ('LineCurve','BaseLineCurve') or len(samples)<2:
            return None
        start,end=samples[0],samples[-1]
        delta=[abs(a-b) for a,b in zip(start,end)]
        varying=[i for i,length in enumerate(delta) if length>TOLERANCE]
        if len(varying)!=1:
            return None
        axis=varying[0]
        if axis==2:
            if not all(abs(a-b)<=TOLERANCE for a,b in zip(sorted((start[2],end[2])),(z0,z1))):
                return None
            vertical.append(start[:2])
        else:
            matches=[i for i,level in enumerate((z0,z1)) if max(abs(start[2]-level),abs(end[2]-level))<=TOLERANCE]
            if len(matches)!=1:
                return None
            layers[matches[0]].append({'start':start[:2],'end':end[:2],
                                      'object_id':edge['ref']['edge_index']})
    if len(layers[0])+2!=len(faces) or len(layers[0])!=len(layers[1]) or len(vertical)!=len(layers[0]):
        return None
    caps=[closed_line_loops([(edge['start'],edge['end']) for edge in layer]) for layer in layers]
    if (any(len(cap)!=1 for cap in caps) or not _same_edges(caps[0][0],caps[1][0]) or
            not all(sum(math.dist(point,vertex)<=TOLERANCE for point in vertical)==1 for vertex in caps[0][0])):
        return None
    stock=dwg_orthogonal_stock({'solid_vectors_only':True,'outlines':layers[0]})
    if not stock:
        return None
    volume=stock['profile_area_mm2']*height
    if not math.isclose(measured['volume_mm3'],volume,rel_tol=1e-6,abs_tol=.001):
        return None
    origin=stock['source_origin_mm']
    cells=stock['sample_cells']
    for index in range(0,len(cells),48):
        batch=cells[index:index+48]
        xyz=[[xy[0]+origin[0],xy[1]+origin[1],(z0+z1)/2] for xy,_ in batch]
        samples=invoke('tflex_sample_material',{'target_ref':reference,'points_mm':xyz})['samples']
        if [item['enclosure'] for item in samples]!=[label for _,label in batch]:
            return None
    stock.pop('source_outline_ids')
    return {**stock,'size_mm':[*stock['profile_size_mm'],height],'volume_mm3':volume,
            'source_origin_mm':[*origin,z0],
            'source_cap_edge_indices':[[edge['object_id'] for edge in layer] for layer in layers],
            'source_cap_levels_mm':[z0,z1]}



_EDIT_LABELS={
    'габарит ступенчатой детали по x':'extent_x',
    'габарит ступенчатой детали по y':'extent_y',
    'положение уступа по x':'ledge_x',
    'положение уступа по y':'ledge_y',
    'ширину выемки':'notch_width',
    'глубину выемки':'notch_depth',
    'толщину ступенчатой детали':'thickness',
}


def orthogonal_dimension_request(prompt):
    match=re.fullmatch(r'\s*(?:измени|поменяй|увеличь|уменьши|сделай)\s+('+
        '|'.join(_EDIT_LABELS)+r')\s+(?:до\s+)?(\d+(?:[,.]\d+)?)\s*(?:мм)?[.!]?\s*',prompt,re.I)
    if match:
        value=float(match[2].replace(',','.'))
        if math.isfinite(value) and value>0:
            return _EDIT_LABELS[match[1].lower()],value


def resize_orthogonal_profile(request,document,invoke):
    role,value=request
    context=invoke('tflex_get_context',{})
    current=document()
    operations=[row for row in context.get('operations') or [] if row.get('top_level') is True]
    if (context.get('document')!=current or len(operations)!=1 or
            not operations[0].get('orthogonal_parameters') or operations[0].get('top_level') is not True):
        return None
    receipt=invoke('tflex_run',{'id':'resize_orthogonal_profile','document_id':current['document_id'],
        'expected_revision':current['revision'],'operation_id':str(uuid4()),
        'args':{'target_ref':operations[0]['ref'],'parameter':role,'value_mm':value}})
    evidence=receipt.get('orthogonal_profile_edit') or {}
    if evidence.get('verified') is not True:
        raise RuntimeError('Мост не подтвердил перестроение. Сверьте текущую ревизию в журнале.')
    actual=invoke('tflex_measure',{'target_ref':receipt['created_ref']})['measurement']
    expected=evidence['after']
    if (actual.get('valid') is not True or actual.get('body_count')!=1 or
            math.dist(actual['size_mm'],expected['size_mm'])>TOLERANCE or not math.isclose(
                actual.get('volume_mm3') or 0,expected['volume_mm3'],rel_tol=1e-6)):
        raise RuntimeError('Правка выполнена, но повторный обмер T-FLEX не подтвердил новые размеры.')
    return evidence
