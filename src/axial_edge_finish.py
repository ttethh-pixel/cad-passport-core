from dataclasses import dataclass
from math import hypot, isfinite
from uuid import uuid4

from edge_finish import _box, _near, _vector


@dataclass(frozen=True)
class AxialFinish:
    feature_id: str
    operation: str
    z: float
    radius: float
    size: float
    sense: int
    center: tuple[float, float] = (0,0)
    internal: bool = False

    @property
    def fillet(self):
        return self.operation == 'fillet_edges'


def _parameter(parameters, key, unit, allow_assumptions):
    field=parameters.get(key,{})
    value=field.get('value')
    status=field.get('status')
    note=field.get('note')
    evidenced=(status=='confirmed' and (field.get('source_box') or field.get('candidate_ids'))
        or (status=='derived' or allow_assumptions and status=='assumed') and isinstance(note,str) and note.strip())
    if evidenced and field.get('unit')==unit and type(value) in (int,float) and isfinite(value):
        return value
    return None


def read_axial_finishes(body, stations):
    allow=body.get('allow_assumptions') is True
    finishes=[]
    features={feature['id']:feature for feature in body.get('features',[])}
    for feature in features.values():
        p=feature['parameters']
        shape=p.get('shape',{})
        if (shape.get('status')!='confirmed'
                or not (shape.get('source_box') or shape.get('candidate_ids'))):
            continue
        kind=shape.get('value')
        if kind=='axial_outer_end_chamfer':
            end=p.get('side',{})
            width=_parameter(p,'width','mm',allow)
            diameter=_parameter(p,'diameter','mm',allow)
            angle=_parameter(p,'angle','deg',allow)
            side=end.get('value')
            if (side not in ('min','max') or end.get('status')!='confirmed'
                    or not (end.get('source_box') or end.get('candidate_ids'))
                    or width is None or width<.05 or diameter is None or angle!=45):
                continue
            first,second=stations[:2] if side=='min' else stations[-1:-3:-1]
            z,outer,inner=first
            if (not _near(outer,diameter) or not _vector(first[1:],second[1:])
                    or min(abs(second[0]-z),(outer-inner)/2)<=width+.01):
                continue
            finishes.append(AxialFinish(feature['id'],'chamfer_edges',z,outer/2,width,1 if side=='min' else -1))
        elif kind=='mounting_entry_chamfer':
            position=p.get('side',{})
            hole=p.get('hole_id',{})
            hole_p=features.get(hole.get('value'),{}).get('parameters',{})
            if (not all(field.get('status')=='confirmed' and (field.get('source_box') or field.get('candidate_ids'))
                        for field in (position,hole))
                    or not set(p)<=set(feature.get('required',[]))
                    or set(p)!={'shape','hole_id','side','width','angle','diameter'}
                    or set(hole_p)!={'shape','axis','x','y','lower_z','upper_z','diameter'}
                    or hole_p['shape'].get('value')!='mounting_bore' or hole_p['axis'].get('value')!='Z'):
                continue
            side=position.get('value')
            width,diameter=(_parameter(p,key,'mm',allow) for key in ('width','diameter'))
            angle=_parameter(p,'angle','deg',allow)
            x,y,lo,hi,bore_diameter=(_parameter(hole_p,key,'mm',allow)
                                    for key in ('x','y','lower_z','upper_z','diameter'))
            if (side not in ('low','high') or angle!=45 or None in (width,diameter,x,y,lo,hi,bore_diameter)
                    or width<.05 or not _near(bore_diameter,diameter) or hi-lo<=width+.01):
                continue
            low=side=='low'
            finishes.append(AxialFinish(feature['id'],'chamfer_edges',lo if low else hi,diameter/2,width,
                                       1 if low else -1,(x,y),True))
        elif kind=='axial_shoulder_fillet':
            z=_parameter(p,'z','mm',allow)
            diameter=_parameter(p,'diameter','mm',allow)
            size=_parameter(p,'radius','mm',allow)
            if z is None or diameter is None or size is None or size<.05:
                continue
            shoulders=[]
            for i in range(1,len(stations)-2):
                before,first,second,after=stations[i-1:i+3]
                if (not _near(first[0],z) or not _near(second[0],z) or _near(first[1],second[1])
                        or not _vector(before[1:],first[1:]) or not _vector(after[1:],second[1:])
                        or not _near(first[2],second[2])):
                    continue
                small=min(first[1],second[1])
                if (_near(small,diameter) and min((abs(first[1]-second[1]))/2,
                        z-before[0],after[0]-z)>size+.01):
                    shoulders.append(AxialFinish(feature['id'],'fillet_edges',z,small/2,size,
                                                   1 if second[1]<first[1] else -1))
            if len(shoulders)==1:
                finishes.extend(shoulders)
    return [finish for finish in finishes if sum(
        _near(other.z,finish.z) and _near(other.radius,finish.radius) and _vector(other.center,finish.center)
        for other in finishes)==1 and (not finish.internal or all(
            abs(other.z-finish.z)>other.size+finish.size+.01 for other in finishes
            if other.internal and _vector(other.center,finish.center) and not _near(other.z,finish.z)))]


def _ring_target(entity, target, kind):
    ref=entity.get('ref') or {}
    return (ref.get('kind')==kind and type(ref.get(kind+'_index')) is int
            and all(ref.get(key)==target.get(key) for key in ('document_id','revision','id'))
            and ref.get('body_index',0)==target.get('body_index',0))


def _ring_bounds(center,r,lo,hi):
    x,y=center
    return {'min_mm':[x-r,y-r,lo],'max_mm':[x+r,y+r,hi]}


def _is_circle(edge,target,r,z,center=(0,0)):
    pts=edge.get('curve_samples_mm') or []
    x,y=center
    lo,hi=_ring_bounds(center,r,z,z).values()
    return (_ring_target(edge,target,'edge') and edge.get('curve_type')=='CircleCurve'
            and _vector(edge.get('circle_center_mm') or [],[x,y,z]) and _near(edge.get('circle_radius_mm'),r)
            and _box(edge,lo,hi) and len(pts)==65 and _vector(pts[0],pts[-1])
            and all(len(point)==3 and _near(point[2],z) and _near(hypot(point[0]-x,point[1]-y),r)
                    for point in pts))


def _rings(finish):
    z,r,s,t=finish.z,finish.radius,finish.size,finish.sense
    return sorted([[z,r+s if finish.fillet or finish.internal else r-s],[z+t*s,r]])


def _finished_face(finish,faces,target):
    rings=_rings(finish)
    low,high=rings[0][0],rings[1][0]
    radius=max(row[1] for row in rings)
    bounds=_ring_bounds(finish.center,radius,low,high)
    candidates=[]
    for face in faces:
        if not _ring_target(face,target,'face') or not _box(face,bounds['min_mm'],bounds['max_mm']):
            continue
        if finish.fillet:
            accepted=face.get('surface_type')=='TorusSurface'
        else:
            actual=face.get('cone_end_rings_mm') or []
            accepted=(face.get('surface_type')=='ConeSurface'
                and _vector(face.get('cone_axial_center_mm') or [],finish.center) and len(actual)==2
                and all(_vector(row,witness) for row,witness in zip(actual,rings)))
        if accepted and finish.internal:
            accepted=(_near(face.get('countersink_angle_deg'),90)
                and face.get('countersink_axis_void_below') is True and face.get('countersink_axis_void_above') is True)
        if accepted:
            candidates.append(face)
    return candidates[0] if len(candidates)==1 else None


def _material(finish):
    if finish.fillet:
        samples=[(.15,.25,'outside','inside'),(.55,.25,'outside','outside'),
                 (.055,.5,'outside','inside'),(.25,.5,'outside','outside'),
                 (-.15,.5,'inside','inside'),(.42,.42,'outside','outside')]
    elif finish.internal:
        samples=[(.4,.25,'inside','outside'),(.4,.75,'inside','inside'),
                 (.85,.25,'inside','inside'),(-.2,.25,'outside','outside')]
    else:
        samples=[(-.4,.25,'inside','outside'),(-.4,.75,'inside','inside'),
                 (-.85,.25,'inside','inside'),(.2,.25,'outside','outside')]
    return [([finish.center[0]+x*radius,finish.center[1]+y*radius,z],before,after)
            for off,dz,before,after in samples
            for radius,z in [(finish.radius+finish.size*off,finish.z+finish.sense*finish.size*dz)]
            for x,y in ((1,0),(0,1),(-1,0),(0,-1))]


def apply_axial_finishes(finishes, document, invoke, check_revision):
    confirmed={}
    for finish in finishes:
        def context():
            current=dict(document())
            data=invoke('tflex_get_context',{})
            targets=[row['ref'] for row in data.get('operations',[]) if row.get('top_level')]
            if (data.get('document')!=current or document()!=current or len(targets)!=1
                    or targets[0].get('kind')!='operation'
                    or targets[0].get('document_id')!=current['document_id']
                    or targets[0].get('revision')!=current['revision']):
                raise RuntimeError('Для обработки осевой кромки нужно одно актуальное итоговое тело.')
            return current,targets[0]

        samples=_material(finish)
        points=[point for point,_,_ in samples]
        before=[value for _,value,_ in samples]
        after=[value for _,_,value in samples]
        current,target=context()
        for attempt in range(2):
            faces=invoke('tflex_list_faces',{'target_ref':target,'include_bore_evidence':True})['faces']
            face=_finished_face(finish,faces,target)
            receipt=invoke('tflex_sample_material',{'target_ref':target,'points_mm':points})
            rows=receipt.get('samples',[])
            if (receipt.get('target_ref')!=target or len(rows)!=len(points) or document()!=current
                    or not all(_vector(row.get('point_mm') or [],point) for row,point in zip(rows,points))):
                raise RuntimeError('Пробы материала осевой кромки относятся к другой геометрии.')
            values=[row.get('enclosure') for row in rows]
            if face and values==after:
                if finish.fillet:
                    for z,r in _rings(finish):
                        edges=invoke('tflex_list_edges',{'target_ref':target,'include_curve_evidence':True,
                            'bounds':_ring_bounds(finish.center,r,z,z)})['edges']
                        if sum(_is_circle(edge,target,r,z,finish.center) for edge in edges)!=1:
                            raise RuntimeError('T-FLEX не подтвердил окружности касания осевого скругления.')
                confirmed[finish.feature_id]=(None if finish.internal else {'kind':'face','expected':{
                    'surface_type':face['surface_type'],'min_mm':face['min_mm'],'max_mm':face['max_mm']}})
                break
            if attempt or values!=before or face:
                raise RuntimeError(f'Текущее состояние осевой кромки {finish.feature_id} не подтверждено.')
            z,r=finish.z,finish.radius
            edges=invoke('tflex_list_edges',{'target_ref':target,'include_curve_evidence':True,
                'bounds':_ring_bounds(finish.center,r,z,z)})['edges']
            selected=[edge['ref'] for edge in edges if _is_circle(edge,target,r,z,finish.center)]
            if len(selected)!=1 or document()!=current:
                raise RuntimeError('MCP не подтвердил единственное замкнутое окружное ребро.')
            check_revision()
            args=({'radius_mm':finish.size} if finish.fillet else {'width_mm':finish.size,'angle_deg':45})
            invoke('tflex_run',{'document_id':current['document_id'],'expected_revision':current['revision'],
                'id':finish.operation,'operation_id':str(uuid4()),'args':{**args,'edge_refs':selected}})
            updated,target=context()
            if updated['document_id']!=current['document_id'] or updated['revision']<=current['revision']:
                raise RuntimeError('T-FLEX не подтвердил новую ревизию после обработки кромки.')
            current=updated
    return confirmed
