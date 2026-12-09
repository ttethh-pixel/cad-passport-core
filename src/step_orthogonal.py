"""Recover an orthogonal prism from the two native STEP cap wireframes."""
import math
import re
from uuid import uuid4

from dwg_axial import closed_line_loops, dwg_orthogonal_stock, _same_edges, _unique_levels
from step_axial import TOLERANCE


def _bore_faces(faces, levels):
    bores=[]
    for face in faces:
        center=face.get('cylinder_axis_origin_mm') or []
        span=face.get('bore_axial_span_mm') or []
        diameter=face.get('cylinder_diameter_mm') or 0
        if (len(center)!=3 or len(span)!=2 or not all(math.isfinite(n) for n in [*center,*span,diameter])
                or diameter<=TOLERANCE or face.get('bore_axial_axis')!='Z'
                or face.get('bore_axis_void_below') is not True or face.get('bore_axis_void_above') is not True
                or math.dist(span,levels)>TOLERANCE):
            return None
        center=center[:2]
        if any(math.dist(center,bore['center'])<=(diameter+bore['diameter'])/2+TOLERANCE for bore in bores):
            return None
        bores.append({'center':center,'diameter':diameter})
    return bores


def _bore_clearance(bore, points):
    x,y=bore['center']
    clearance=bore['diameter']/2+TOLERANCE
    edges=zip(points,points[1:]+points[:1])
    crossings=0
    for (ax,ay),(bx,by) in edges:
        crossings += ax==bx and ax>x and (ay>y)!=(by>y)
        dx=max(0,min(ax,bx)-x,x-max(ax,bx))
        dy=max(0,min(ay,by)-y,y-max(ay,by))
        if math.hypot(dx,dy)<=clearance:
            return False
    return bool(crossings%2)


def _closed_rim(pieces, center, radius, level):
    intervals=[]
    cx,cy=center
    for samples in pieces:
        if any(abs(z-level)>TOLERANCE or abs(math.hypot(x-cx,y-cy)-radius)>TOLERANCE
               for x,y,z in samples):
            return False
        angles=[math.atan2(y-cy,x-cx)%math.tau for x,y,_ in samples]
        for a,b in zip(angles,angles[1:]):
            turn=(b-a+math.pi)%math.tau-math.pi
            if abs(turn)<1e-10:
                continue
            start=a if turn>0 else b
            end=start+abs(turn)
            intervals.append((start,min(end,math.tau)))
            if end>math.tau:
                intervals.append((0,end-math.tau))
    end=0
    for start,stop in sorted(intervals):
        if abs(start-end)>.001:
            return False
        end=max(end,stop)
    return abs(end-math.tau)<=.001


def _check_material(points, expected, reference, invoke):
    for index in range(0,len(points),48):
        result=invoke('tflex_sample_material',{'target_ref':reference,'points_mm':points[index:index+48]})
        if [item['enclosure'] for item in result['samples']]!=expected[index:index+48]:
            return False
    return True


def _diagonal_stock(caps):
    first,second=caps
    if not _same_edges(first,second):
        return None
    stations=[_unique_levels(point[axis] for point in first) for axis in (0,1)]
    origin=[values[0] for values in stations]
    points=[[min(values,key=lambda level:abs(level-value))-base
             for value,values,base in zip(point,stations,origin)] for point in first]
    edges=list(zip(points,points[1:]+points[:1]))

    def cross(a,b,c):
        return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])

    for i,(a,b) in enumerate(edges):
        for j,(c,d) in enumerate(edges[:i-1] if i else []):
            if i==len(edges)-1 and j==0:
                continue
            if (all(max(min(a[k],b[k]),min(c[k],d[k]))<=min(max(a[k],b[k]),max(c[k],d[k])) for k in (0,1))
                    and cross(a,b,c)*cross(a,b,d)<=0 and cross(c,d,a)*cross(c,d,b)<=0):
                return None
    area=abs(sum(a[0]*b[1]-b[0]*a[1] for a,b in edges))/2
    width,height=[max(point[axis] for point in points) for axis in (0,1)]
    if area<=TOLERANCE or not (TOLERANCE<width<=100000 and TOLERANCE<height<=100000):
        return None
    levels=sorted({point[1] for point in points})
    samples=[]
    for low,high in zip(levels,levels[1:]):
        if high-low<=TOLERANCE:
            continue
        y=(low+high)/2
        crossings=sorted(a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1])
                         for a,b in edges if (a[1]>y)!=(b[1]>y))
        if len(crossings)%2:
            return None
        x_levels=[-1,*crossings,width+1]
        for i,(left,right) in enumerate(zip(x_levels,x_levels[1:])):
            if right-left>TOLERANCE:
                samples.append(([(left+right)/2,y],'inside' if i%2 else 'outside'))
    if {state for _,state in samples}!={'inside','outside'}:
        return None
    return {'geometry_family':'orthogonal_profile','diagonal_profile':True,'source_origin_mm':origin,
            'profile_points_mm':points,'profile_size_mm':[width,height],'profile_area_mm2':area,
            'sample_cells':samples}


def read_orthogonal_step(faces, measured, reference, invoke):
    planar=[face for face in faces if face.get('surface_type')=='PlaneSurface']
    cylinders=[face for face in faces if face.get('surface_type')=='CylinderSurface']
    if not 8<=len(planar)<=34 or len(cylinders)>16 or len(planar)+len(cylinders)!=len(faces):
        return None
    cap_levels=[]
    diagonal=False
    for face in planar:
        normal=face.get('plane_normal')
        point=face.get('plane_origin_mm')
        if not face.get('bounds_valid') or not normal or not point:
            return None
        if abs(normal[2])>1-1e-8:
            cap_levels.append(point[2])
        elif abs(normal[2])>1e-8:
            return None
        elif max(abs(normal[0]),abs(normal[1]))<1-1e-8:
            diagonal=True
    if diagonal and cylinders:
        return None
    if len(cap_levels)!=2:
        return None
    z0,z1=sorted(cap_levels)
    height=z1-z0
    if height<=TOLERANCE:
        return None
    bores=_bore_faces(cylinders,[z0,z1])
    if bores is None:
        return None
    rims={(index,level):[] for index in range(len(bores)) for level in (z0,z1)}
    observations=invoke('tflex_list_edges',{'target_ref':reference,'include_curve_evidence':True})['edges']
    layers=([],[])
    vertical=[]
    for edge in observations:
        samples=edge.get('curve_samples_mm') or []
        if len(samples)<2:
            return None
        if edge.get('curve_type') not in ('LineCurve','BaseLineCurve'):
            center=edge.get('circle_center_mm') or []
            radius=edge.get('circle_radius_mm') or 0
            matches=[key for key in rims if len(center)==3 and
                     math.dist(center,[*bores[key[0]]['center'],key[1]])<=TOLERANCE
                     and abs(radius-bores[key[0]]['diameter']/2)<=TOLERANCE]
            if len(matches)!=1:
                return None
            rims[matches[0]].append(samples)
            continue
        start,end=samples[0],samples[-1]
        delta=[abs(a-b) for a,b in zip(start,end)]
        varying=[i for i,length in enumerate(delta) if length>TOLERANCE]
        if len(varying)!=1 and not (diagonal and varying==[0,1]):
            return None
        if varying==[2]:
            if not all(abs(a-b)<=TOLERANCE for a,b in zip(sorted((start[2],end[2])),(z0,z1))):
                return None
            if not any(abs(math.dist(start[:2],bore['center'])-bore['diameter']/2)<=TOLERANCE
                       for bore in bores):
                vertical.append(start[:2])
        else:
            matches=[i for i,level in enumerate((z0,z1)) if max(abs(start[2]-level),abs(end[2]-level))<=TOLERANCE]
            if len(matches)!=1:
                return None
            layers[matches[0]].append({'start':start[:2],'end':end[:2],
                                      'object_id':edge['ref']['edge_index']})
    if len(layers[0])+2!=len(planar) or len(layers[0])!=len(layers[1]) or len(vertical)!=len(layers[0]):
        return None
    caps=[closed_line_loops([(edge['start'],edge['end']) for edge in layer],allow_diagonal=diagonal)
          for layer in layers]
    if (any(len(cap)!=1 for cap in caps) or not _same_edges(caps[0][0],caps[1][0]) or
            not all(sum(math.dist(point,vertex)<=TOLERANCE for point in vertical)==1 for vertex in caps[0][0])):
        return None
    stock=(_diagonal_stock([cap[0] for cap in caps]) if diagonal else
           dwg_orthogonal_stock({'solid_vectors_only':True,'outlines':layers[0]}))
    if not stock:
        return None
    origin=stock['source_origin_mm']
    points=stock['profile_points_mm']
    if not all(_closed_rim(pieces,bores[index]['center'],bores[index]['diameter']/2,level)
               for (index,level),pieces in rims.items()):
        return None
    bores=[{**bore,'center':[value-offset for value,offset in zip(bore['center'],origin)],
                   'span':[0,height],'open_below':True,'open_above':True} for bore in bores]
    if not all(_bore_clearance(bore,points) for bore in bores):
        return None
    volume=(stock['profile_area_mm2']-sum(math.pi*(bore['diameter']/2)**2 for bore in bores))*height
    if not math.isclose(measured['volume_mm3'],volume,rel_tol=1e-6,abs_tol=.001):
        return None
    cells=[(xy,state) for xy,state in stock['sample_cells'] if all(
           math.dist(xy,bore['center'])>bore['diameter']/2+TOLERANCE for bore in bores)]
    check=[([*xy,height/2],state) for xy,state in cells]
    check.extend(([*bore['center'],z],'outside') for bore in bores for z in (height/4,3*height/4))
    xyz=[[value+offset for value,offset in zip(point,[*origin,z0])] for point,_ in check]
    if not _check_material(xyz,[state for _,state in check],reference,invoke):
        return None
    stock.pop('source_outline_ids',None)
    return {**stock,'size_mm':[*stock['profile_size_mm'],height],'volume_mm3':volume,
            'bores':sorted(bores,key=lambda bore:bore['center']),'source_origin_mm':[*origin,z0],
            'source_cap_edge_indices':[[edge['object_id'] for edge in layer] for layer in layers],
            'source_cap_levels_mm':[z0,z1]}


def rebuild_orthogonal_bores(stock, document, invoke, *, target, source_type):
    pinned=document()['document_id']
    for bore in stock['bores']:
        current=document()
        if (not current or current['document_id']!=pinned or target.get('document_id')!=pinned
                or target.get('revision')!=current['revision'] or target.get('kind')!='operation'):
            raise RuntimeError('Не подтверждена текущая заготовка перед сверлением.')
        result=invoke('tflex_run',{'id':'hole','document_id':pinned,'expected_revision':current['revision'],
            'operation_id':str(uuid4()),'args':{'target_ref':target,'axis':'Z','mode':'through',
            'center_xy_mm':bore['center'],'diameter_mm':bore['diameter']}})
        target=result.get('created_ref') or {}
    measurement=invoke('tflex_measure',{})['measurement']
    checks=[{'kind':'bounds','expected':{'min_mm':[0,0,0],'max_mm':stock['size_mm']}}]
    features=[{'feature_id':'stock','checks':checks}]
    for index,bore in enumerate(stock['bores'],1):
        features.append({'feature_id':f'bore_{index}','checks':[{'kind':'bore_axis','expected':{
            'axis':'Z','center_uv_mm':bore['center'],'diameter_mm':bore['diameter'],
            'axial_span_mm':bore['span'],'void_below':True,'void_above':True}}]})
    current=document()
    proof=invoke('tflex_verify_model_features',{'document_id':pinned,'expected_revision':current['revision'],
        'features':features,'required_features':[{'feature_id':row['feature_id'],
        'source':f'Обмер исходника {source_type}'} for row in features]})
    if (proof.get('all_checks_passed') is not True or measurement.get('valid') is not True
            or measurement.get('body_count')!=1 or not math.isclose(
                measurement.get('volume_mm3') or 0,stock['volume_mm3'],rel_tol=1e-6,abs_tol=.001)):
        raise RuntimeError(f'T-FLEX не подтвердил отверстия ступенчатой детали {source_type}.')
    return measurement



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
