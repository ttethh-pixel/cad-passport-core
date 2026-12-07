"""Recover an extrusion bounded by tangent lines and two analytic semicircles."""
import math

from dwg_axial import dwg_capsule_stock
from step_axial import TOLERANCE


def read_capsule_step(faces, measured, reference, invoke, *, check_material=True):
    if len(faces)!=6:
        return None
    planes=[face for face in faces if face.get('surface_type')=='PlaneSurface']
    cylinders=[face for face in faces if face.get('surface_type')=='CylinderSurface']
    if len(planes)!=4 or len(cylinders)!=2:
        return None
    cap_planes=[face for face in planes if abs(face['plane_normal'][2])>1-1e-8]
    if len(cap_planes)!=2:
        return None
    low,high=sorted(face['plane_origin_mm'][2] for face in cap_planes)
    height=high-low
    if height<=TOLERANCE:
        return None

    edges=invoke('tflex_list_edges',{'target_ref':reference,'include_curve_evidence':True})['edges']
    if len(edges)!=12:
        return None
    layers=([],[])
    vertical=[]
    for edge in edges:
        samples=edge.get('curve_samples_mm') or []
        if len(samples)<3 or any(len(point)!=3 for point in samples):
            return None
        start,mid,end=samples[0],samples[len(samples)//2],samples[-1]
        linear=edge.get('curve_type') in ('LineCurve','BaseLineCurve')
        if linear and math.dist(start[:2],end[:2])<=TOLERANCE:
            if math.dist(sorted((start[2],end[2])),(low,high))>TOLERANCE:
                return None
            vertical.append(start[:2])
            continue
        matches=[layer for layer,z in enumerate((low,high))
                 if all(abs(point[2]-z)<=TOLERANCE for point in samples)]
        if len(matches)!=1:
            return None
        outline={'object_id':edge['ref']['edge_index']}
        if linear:
            outline.update(start=start[:2],end=end[:2])
        else:
            center=edge.get('circle_center_mm')
            radius=edge.get('circle_radius_mm')
            if not center or len(center)!=3 or not radius or abs(center[2]-start[2])>TOLERANCE:
                return None
            outline['arc']={'center':center[:2],'radius':radius,'start':start[:2],'mid':mid[:2],'end':end[:2]}
        layers[matches[0]].append(outline)
    if [len(layer) for layer in layers]!=[4,4] or len(vertical)!=4:
        return None

    first,last=(dwg_capsule_stock({'outlines':layer,'curved_vector_basis':True}) for layer in layers)
    if not first or not last or first['axis']!=last['axis']:
        return None
    if (math.dist(first['source_center_mm'],last['source_center_mm'])>TOLERANCE
            or math.dist(first['profile_size_mm'],last['profile_size_mm'])>TOLERANCE):
        return None
    junctions=[edge[key] for edge in layers[0] if 'start' in edge for key in ('start','end')]
    if not all(sum(math.dist(vertex,point)<=TOLERANCE for vertex in vertical)==1 for point in junctions):
        return None
    expected_centers=[edge['arc']['center'] for edge in layers[0] if 'arc' in edge]
    radius=first['radius_mm']
    width_axis=1-'XY'.index(first['axis'])
    walls=[face for face in planes if face not in cap_planes]
    transverse=first['source_center_mm'][width_axis]
    wall_levels=sorted(face['plane_origin_mm'][width_axis] for face in walls)
    if (any(abs(face['plane_normal'][width_axis])<1-1e-8 for face in walls)
            or math.dist(wall_levels,[transverse-radius,transverse+radius])>TOLERANCE):
        return None
    for face in cylinders:
        if abs(face['cylinder_axis'][2])<1-1e-8 or abs(face['cylinder_diameter_mm']-2*radius)>TOLERANCE:
            return None
    if not all(sum(math.dist(face['cylinder_axis_origin_mm'][:2],center)<=TOLERANCE
                   for face in cylinders)==1 for center in expected_centers):
        return None
    size=[*first['profile_size_mm'],height]
    volume=first['profile_area_mm2']*height
    if (math.dist(measured['size_mm'],size)>TOLERANCE
            or not math.isclose(measured['volume_mm3'],volume,rel_tol=1e-6,abs_tol=.001)):
        return None

    center=first['source_center_mm']
    outline_ids=first.pop('source_outline_ids')
    first.update(size_mm=size,volume_mm3=volume,bores=[],source_origin_mm=[*center,low],
                 source_cap_levels_mm=[low,high],source_cap_edge_indices=[outline_ids,last['source_outline_ids']])
    if not check_material:
        return first
    points,states=capsule_samples(first)
    source_points=[[local+offset for local,offset in zip(point,first['source_origin_mm'])] for point in points]
    evidence=invoke('tflex_sample_material',{'target_ref':reference,'points_mm':source_points})['samples']
    if [sample['enclosure'] for sample in evidence]!=states:
        return None
    first['source_sample_points_mm']=source_points
    first['source_sample_states']=states
    return first


def capsule_samples(stock):
    axis='XY'.index(stock['axis'])
    half=stock['straight_length_mm']/2
    radius=stock['radius_mm']
    z=stock['size_mm'][2]/2
    pairs=[(0,0,'inside'),(0,.9*radius,'inside'),(0,1.1*radius,'outside')]
    for side in (-1,1):
        pairs.extend(((side*(half+.9*radius),0,'inside'),(side*(half+1.1*radius),0,'outside'),
                      (side*(half+.85*radius),.85*radius,'outside')))
    return [[x,y,z] if axis==0 else [y,x,z] for x,y,_ in pairs],[state for _,_,state in pairs]

def verify_rebuilt_capsule(stock, measured, invoke):
    reference=measured['ref']
    faces=invoke('tflex_list_faces',{'target_ref':reference,'include_bore_evidence':True})['faces']
    actual=read_capsule_step(faces,measured,reference,invoke,check_material=False)
    if (not actual or actual['axis']!=stock['axis']
            or abs(actual['radius_mm']-stock['radius_mm'])>TOLERANCE
            or abs(actual['straight_length_mm']-stock['straight_length_mm'])>TOLERANCE
            or math.dist(actual['size_mm'],stock['size_mm'])>TOLERANCE):
        raise RuntimeError('Точные контуры построенной детали не совпали с исходным STEP.')
