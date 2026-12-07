"""Recognize and rebuild coaxial through-bored STEP solids from measured faces."""
import math
import re
from uuid import uuid4


TOLERANCE = .001
BOX_MARGIN = .12


def axial_stock(faces, measurement, sample):
    """Infer a section only when every native face and a material sample agree."""
    cylinders = []
    planes = []
    holes = []
    center = None
    model_center = [(a+b)/2 for a,b in zip(measurement['min_mm'][:2],measurement['max_mm'][:2])]
    for face in faces:
        low, high = face.get('min_mm'), face.get('max_mm')
        if not face.get('bounds_valid') or not low or not high:
            return None
        if face.get('surface_type') == 'PlaneSurface':
            normal = face.get('plane_normal')
            origin = face.get('plane_origin_mm')
            if not normal or not origin or abs(normal[2]) < .999999:
                return None
            planes.append((origin[2], low, high))
        elif face.get('surface_type') == 'CylinderSurface':
            axis = face.get('cylinder_axis')
            origin = face.get('cylinder_axis_origin_mm')
            diameter = face.get('cylinder_diameter_mm')
            if not axis or not origin or abs(axis[2]) < .999999 or not diameter or diameter <= .2:
                return None
            wall_center = origin[:2]
            radius = diameter / 2
            if any(abs(low[i] - wall_center[i] + radius) > BOX_MARGIN or
                   abs(high[i] - wall_center[i] - radius) > BOX_MARGIN for i in range(2)):
                return None
            if math.dist(model_center,wall_center) > BOX_MARGIN:
                if (face.get('bore_axial_axis')!='Z' or face.get('bore_axis_void_below') is not True or
                        face.get('bore_axis_void_above') is not True or not face.get('bore_axial_span_mm')):
                    return None
                holes.append((wall_center,radius,face['bore_axial_span_mm']))
                continue
            if center is None:
                center = wall_center
            if math.dist(center,wall_center)>TOLERANCE:
                return None
            cylinders.append((radius, low[2], high[2], face.get('bore_axial_span_mm')))
        else:
            return None
    if not cylinders or len(faces) > 50:
        return None
    levels = []
    for z, *_ in sorted(planes):
        if not levels or abs(z-levels[-1]) > TOLERANCE:
            levels.append(z)
    if not 2 <= len(levels) <= 9 or any(b-a <= 2*BOX_MARGIN for a,b in zip(levels,levels[1:])):
        return None

    spans = []
    for radius, low, high, bore in cylinders:
        starts = [z for z in levels if abs(z-low) <= BOX_MARGIN]
        ends = [z for z in levels if abs(z-high) <= BOX_MARGIN]
        if len(starts) != 1 or len(ends) != 1 or starts[0] >= ends[0]:
            return None
        spans.append((radius, starts[0], ends[0], bore is not None))

    slabs = []
    points = []
    for a,b in zip(levels,levels[1:]):
        z = (a+b)/2
        matched = sorted(span for span in spans if span[1] < z < span[2])
        if len(matched) != 2:
            return None
        (inner,_,_,bore),(outer,_,_,outside) = matched
        if not bore or outside or outer-inner <= .2:
            return None
        points.append(([center[0],center[1],z],'outside'))
        for angle in (0,math.tau/3,2*math.tau/3):
            for radius,state in (((inner+outer)/2,'inside'),(outer+.15,'outside')):
                location=[center[0]+radius*math.cos(angle),center[1]+radius*math.sin(angle)]
                distances = [math.dist(location,xy)-r for xy,r,(lo,hi) in holes if lo<z<hi]
                if any(abs(dist)<TOLERANCE for dist in distances):
                    continue
                points.append(([*location,z],'outside' if any(dist<0 for dist in distances) else state))
        slabs.append((a,b,inner,outer))

    pattern=mounting_ring(holes,center,levels,slabs) if holes else None
    independent=independent_mounting_holes(holes,center,levels,slabs) if holes and not pattern else None
    if holes and not (pattern or independent):
        return None
    points.extend(([*location,(low+high)/2],'outside') for location,_,(low,high) in holes)

    # For every axial transition require a face for each changed ring or end cap.
    rings = []
    lower = slabs[0]
    rings.append((lower[0],lower[3]))
    for before, after in zip(slabs, slabs[1:]):
        if min(before[3],after[3])-max(before[2],after[2]) <= TOLERANCE:
            return None
        changes = [max(before[i],after[i]) for i in (2,3)
                   if abs(before[i]-after[i]) > TOLERANCE]
        if not changes:
            return None
        rings.extend((before[1],radius) for radius in changes)
    rings.append((slabs[-1][1],slabs[-1][3]))
    if len(planes) != len(rings):
        return None
    unmatched = planes.copy()
    for z, radius in rings:
        candidates = [i for i,(level,lo,hi) in enumerate(unmatched)
                      if abs(z-level) <= TOLERANCE and all(
                      abs(lo[axis]-center[axis]+radius) <= BOX_MARGIN and
                      abs(hi[axis]-center[axis]-radius) <= BOX_MARGIN for axis in (0,1))]
        if len(candidates) != 1:
            return None
        unmatched.pop(candidates[0])

    volume = sum(math.pi*(outer*outer-inner*inner)*(end-start) for start,end,inner,outer in slabs)
    if pattern:
        lo,hi=pattern['span_mm']
        volume-=pattern['count']*math.pi*(pattern['diameter_mm']/2)**2*(hi-lo)
    if independent:
        lo,hi=independent['span_mm']
        volume-=sum(math.pi*(bore['diameter_mm']/2)**2*(hi-lo) for bore in independent['bores'])
    if not math.isclose(measurement.get('volume_mm3') or 0, volume, rel_tol=1e-7, abs_tol=.001):
        return None
    if sample([point for point,_ in points]) != [state for _,state in points]:
        return None

    radius = max(slab[3] for slab in slabs)
    return {'geometry_family':'axial_section','center_xy_mm':center,'slabs_mm':slabs,'volume_mm3':volume,
            'size_mm':[2*radius,2*radius,levels[-1]-levels[0]],
            'min_mm':[center[0]-radius,center[1]-radius,levels[0]],
            'max_mm':[center[0]+radius,center[1]+radius,levels[-1]],
            **({'mounting_ring':pattern} if pattern else {}),
            **({'mounting_bores':independent} if independent else {})}


def independent_mounting_holes(holes,center,levels,slabs):
    if not 1<=len(holes)<=16:
        return None
    _,_,(low,high)=holes[0]
    starts=[level for level in levels if abs(level-low)<=BOX_MARGIN]
    ends=[level for level in levels if abs(level-high)<=BOX_MARGIN]
    if len(starts)!=1 or len(ends)!=1 or starts[0]>=ends[0]:
        return None
    low,high=starts[0],ends[0]
    bands=[(inner,outer) for a,b,inner,outer in slabs if a<high and b>low]
    accepted=[]
    for xy,radius,span in sorted(holes):
        radial=math.dist(center,xy)
        if (abs(span[0]-low)>BOX_MARGIN or abs(span[1]-high)>BOX_MARGIN or not bands
                or not all(inner+TOLERANCE<radial-radius and radial+radius<outer-TOLERANCE for inner,outer in bands)
                or any(math.dist(xy,bore['center_mm'])<=radius+bore['diameter_mm']/2+TOLERANCE for bore in accepted)):
            return None
        accepted.append({'center_mm':xy,'diameter_mm':2*radius})
    return {'span_mm':[low,high],'bores':accepted}


def mounting_ring(holes, center, levels, slabs):
    if not 3<=len(holes)<=16:
        return None
    first,radius,(low,high)=holes[0]
    pitch_radius=math.dist(center,first)
    starts=[level for level in levels if abs(level-low)<=BOX_MARGIN]
    ends=[level for level in levels if abs(level-high)<=BOX_MARGIN]
    if len(starts)!=1 or len(ends)!=1 or starts[0]>=ends[0]:
        return None
    low,high=starts[0],ends[0]
    if any(abs(r-radius)>TOLERANCE or abs(math.dist(xy,center)-pitch_radius)>TOLERANCE
           or abs(span[0]-low)>BOX_MARGIN or abs(span[1]-high)>BOX_MARGIN for xy,r,span in holes):
        return None
    if 2*pitch_radius*math.sin(math.pi/len(holes))<=2*radius+TOLERANCE:
        return None
    if any(not (inner+TOLERANCE<pitch_radius-radius and pitch_radius+radius<outer-TOLERANCE)
           for a,b,inner,outer in slabs if a<high and b>low):
        return None

    def phase(point):
        angle=math.atan2(point[1]-center[1],point[0]-center[0])%math.tau
        return 0 if math.tau-angle<TOLERANCE/max(pitch_radius,1) else angle

    ordered=sorted((xy for xy,_,_ in holes),key=phase)
    start=phase(ordered[0])
    for index,actual in enumerate(ordered):
        angle=start+index*math.tau/len(ordered)
        ideal=[center[0]+pitch_radius*math.cos(angle),center[1]+pitch_radius*math.sin(angle)]
        if math.dist(actual,ideal)>TOLERANCE:
            return None
    return {'count':len(ordered),'diameter_mm':2*radius,'pitch_diameter_mm':2*pitch_radius,
            'first_center_mm':ordered[0],'centers_mm':ordered,'span_mm':[low,high]}


def read_axial_stock(faces, measurement, reference, invoke):
    def sample(points):
        states=[]
        for index in range(0,len(points),48):
            result=invoke('tflex_sample_material',{'target_ref':reference,'points_mm':points[index:index+48]})
            states.extend(item['enclosure'] for item in result['samples'])
        return states
    return axial_stock(faces,measurement,sample)


def tapered_stock(faces,measurement,sample):
    if not 4<=len(faces)<=34 or not any(face.get('surface_type')=='ConeSurface' for face in faces):
        return None
    planes=[]
    cylinders=[]
    cones=[]
    for face in faces:
        if face.get('bounds_valid') is not True:
            return None
        kind=face.get('surface_type')
        if kind=='PlaneSurface' and abs((face.get('plane_normal') or [0,0,0])[2])>.999999:
            planes.append((face['plane_origin_mm'][2],face['min_mm'],face['max_mm']))
        elif kind=='CylinderSurface' and abs((face.get('cylinder_axis') or [0,0,0])[2])>.999999:
            origin=face.get('cylinder_axis_origin_mm')
            radius=(face.get('cylinder_diameter_mm') or 0)/2
            if not origin or radius<=TOLERANCE:
                return None
            cylinders.append((origin[:2],face['min_mm'][2],face['max_mm'][2],radius))
        elif kind=='ConeSurface' and face.get('cone_end_rings_mm'):
            origin=face['cone_axial_center_mm']
            (low,start),(high,end)=face['cone_end_rings_mm']
            if low>=high or min(start,end)<=TOLERANCE:
                return None
            cones.append((origin,low,high,start,end))
        else:
            return None
    if not cones:
        return None
    center=cones[0][0]
    breaks=[]
    all_levels=[z for z,_,_ in planes]+[z for _,low,high,_,_ in cones for z in (low,high)]
    for z in sorted(all_levels):
        if not breaks or abs(breaks[-1]-z)>TOLERANCE:
            breaks.append(z)
    if not 2<=len(breaks)<=13 or any(high-low<=2*BOX_MARGIN for low,high in zip(breaks,breaks[1:])):
        return None
    spans=[]
    for origin,low,high,start,end in [*cones,*[(p,a,b,r,r) for p,a,b,r in cylinders]]:
        left=[z for z in breaks if abs(z-low)<BOX_MARGIN]
        right=[z for z in breaks if abs(z-high)<BOX_MARGIN]
        if math.dist(center,origin)>TOLERANCE or len(left)!=1 or len(right)!=1 or left[0]>=right[0]:
            return None
        spans.append((left[0],right[0],start,end))

    bands=[]
    probes=[]
    for low,high in zip(breaks,breaks[1:]):
        middle=(low+high)/2
        walls=sorted((
            (r0+(r1-r0)*(low-a)/(b-a),r0+(r1-r0)*(high-a)/(b-a))
            for a,b,r0,r1 in spans if a<middle<b),key=lambda edge:sum(edge))
        if len(walls) not in (1,2):
            return None
        inner,outer=walls if len(walls)==2 else ((0,0),walls[0])
        if min(b-a for a,b in zip(inner,outer))<=.2:
            return None
        bands.append((low,high,*inner,*outer))
        for fraction in (.22,.53,.81):
            z=low+(high-low)*fraction
            inside=inner[0]+(inner[1]-inner[0])*fraction
            outside=outer[0]+(outer[1]-outer[0])*fraction
            probes.append(([*center,z],'outside' if inside>0 else 'inside'))
            for angle in (0,math.tau/3,2*math.tau/3):
                for radius,state in (((inside+outside)/2,'inside'),(outside+.15,'outside')):
                    probes.append(([center[0]+radius*math.cos(angle),center[1]+radius*math.sin(angle),z],state))
    if any((band[2]>0)!=(bands[0][2]>0) for band in bands):
        return None
    rings=[(bands[0][0],bands[0][4]),(bands[-1][1],bands[-1][5])]
    for before,after in zip(bands,bands[1:]):
        if min(before[5],after[4])-max(before[3],after[2])<=.2:
            return None
        for left,right in ((before[3],after[2]),(before[5],after[4])):
            if abs(left-right)>TOLERANCE:
                rings.append((before[1],max(left,right)))
    if len(planes)!=len(rings):
        return None
    for level,radius in rings:
        matching=[i for i,(z,low,high) in enumerate(planes) if abs(z-level)<=TOLERANCE and
                  all(abs(low[axis]-center[axis]+radius)<=BOX_MARGIN and
                      abs(high[axis]-center[axis]-radius)<=BOX_MARGIN for axis in (0,1))]
        if len(matching)!=1:
            return None
        planes.pop(matching[0])
    integral=lambda first,last:first**2+first*last+last**2
    volume=sum(math.pi*(high-low)/3*(integral(r0,r1)-integral(i0,i1))
               for low,high,i0,i1,r0,r1 in bands)
    if not math.isclose(volume,measurement.get('volume_mm3') or 0,rel_tol=1e-6,abs_tol=.001):
        return None
    for index in range(0,len(probes),48):
        batch=probes[index:index+48]
        if sample([point for point,_ in batch])!=[state for _,state in batch]:
            return None
    radius=max(max(band[4:]) for band in bands)
    return {'geometry_family':'tapered_section','center_xy_mm':center,'bands_mm':bands,'volume_mm3':volume,
            'min_mm':[center[0]-radius,center[1]-radius,breaks[0]],'max_mm':[center[0]+radius,center[1]+radius,breaks[-1]],
            'size_mm':[2*radius,2*radius,breaks[-1]-breaks[0]]}


def read_tapered_stock(faces,measurement,reference,invoke):
    def sample(points):
        result=invoke('tflex_sample_material',{'target_ref':reference,'points_mm':points})
        return [item['enclosure'] for item in result['samples']]
    return tapered_stock(faces,measurement,sample)


def tapered_section_walls(stock):
    def wall(first,last):
        points=[]
        for band in stock['bands_mm']:
            next_points=[(band[first],band[0]),(band[last],band[1])]
            if points and math.dist(points[-1],next_points[0])<=TOLERANCE:
                points.extend(next_points[1:])
            else:
                points.extend(next_points)
        simplified=[]
        for point in points:
            if len(simplified)>=2:
                a,b=simplified[-2:]
                cross=(b[0]-a[0])*(point[1]-a[1])-(b[1]-a[1])*(point[0]-a[0])
                if abs(cross)<=TOLERANCE*math.dist(a,point):
                    simplified[-1]=point
                    continue
            simplified.append(point)
        return simplified

    return wall(2,3),wall(4,5)


def rebuild_tapered_stock(stock,document,invoke,*,source_type='STEP'):
    pinned=document()['document_id']

    def run(operation,args):
        current=document()
        if current['document_id']!=pinned:
            raise RuntimeError('Целевое тело вращения изменилось во время построения.')
        return invoke('tflex_run',{'id':operation,'args':args,'operation_id':str(uuid4()),
            'document_id':pinned,'expected_revision':current['revision']})['created_ref']

    inner,outer=tapered_section_walls(stock)
    profile_points=outer+inner[::-1]
    x,y=stock['center_xy_mm']
    profile=run('create_polygon_profile',{'name':f'Конический профиль {source_type}','plane':'Front',
        'points_mm':[list(point) for point in profile_points],'profile_translation_mm':[x,y,0],
        'bind_taper_coordinates':True})
    result=run('revolve_profile',{'profile_ref':profile,'name':f'Вращение конического профиля {source_type}','angle_deg':360,
        'axis_start_mm':[x,y,stock['min_mm'][2]],'axis_end_mm':[x,y,stock['max_mm'][2]]})
    measured=invoke('tflex_measure',{'target_ref':result})['measurement']
    faces=invoke('tflex_list_faces',{'target_ref':result,'include_bore_evidence':True})['faces']
    proof=read_tapered_stock(faces,measured,result,invoke)
    if (measured.get('valid') is not True or measured.get('body_count')!=1 or not proof or
            math.dist(stock['center_xy_mm'],proof['center_xy_mm'])>TOLERANCE or
            len(stock['bands_mm'])!=len(proof['bands_mm']) or any(math.dist(a,b)>TOLERANCE
            for a,b in zip(stock['bands_mm'],proof['bands_mm']))):
        raise RuntimeError(f'Размеры конусов и ступеней тела T-FLEX расходятся с исходным {source_type}.')
    return measured


def section_points(slabs):
    walls = []
    for index in (3,2):
        wall = [(slabs[0][index], slabs[0][0])]
        for left,right in zip(slabs,slabs[1:]):
            if abs(left[index]-right[index]) > TOLERANCE:
                wall.extend(((left[index],left[1]),(right[index],right[0])))
        wall.append((slabs[-1][index], slabs[-1][1]))
        walls.append(wall)
    return walls[0]+walls[1][::-1]


def rebuild_axial_stock(stock, document, invoke, *, source_type="STEP"):
    expected = document()['document_id']
    x,y = stock['center_xy_mm']
    bottom,top = stock['min_mm'][2],stock['max_mm'][2]

    def run(operation, args):
        current = document()
        if current['document_id'] != expected:
            raise RuntimeError('Целевая втулка сменилась во время построения.')
        return invoke('tflex_run',{'id':operation,'args':args,'operation_id':str(uuid4()),
            'document_id':expected,'expected_revision':current['revision']})['created_ref']

    profile = run('create_polygon_profile',{'plane':'Front','name':'Осевой профиль '+source_type,
        'points_mm':[list(point) for point in section_points(stock['slabs_mm'])],
        'profile_translation_mm':[x,y,0],'bind_section_coordinates':True})
    result = run('revolve_profile',{'profile_ref':profile,'axis_start_mm':[x,y,bottom],
                                   'axis_end_mm':[x,y,top],'angle_deg':360,'name':'Вращение профиля '+source_type})
    pattern=stock.get('mounting_ring')
    if pattern:
        lo,hi=pattern['span_mm']
        seed=run('create_cylinder',{'center_mm':[*pattern['first_center_mm'],(lo+hi)/2],'axis':'Z',
                                   'diameter_mm':pattern['diameter_mm'],'height_mm':hi-lo+2,
                                   'name':'Резец крепёжного отверстия',
                                   'flange_ref':result,'flange_span_mm':[lo,hi]})
        array=run('circular_array',{'target_ref':seed,'axis_origin_mm':[x,y,lo],'count':pattern['count']})
        state=invoke('tflex_get_context',{})
        top={row['ref']['id']:row['ref'] for row in state['operations'] if row.get('top_level') is True}
        if set(top)!={result['id'],array['id']} or state.get('document')!=document():
            raise RuntimeError('Мост не подтвердил тело фланца и круговой массив резцов.')
        result=run('boolean',{'type':'Subtract','target_ref':top[result['id']],'tool_ref':top[array['id']],
                              'name':'Крепёжные отверстия фланца'})
    independent=stock.get('mounting_bores')
    if independent:
        lo,hi=independent['span_mm']
        rotation=result
        for index,bore in enumerate(independent['bores'],1):
            state=invoke('tflex_get_context',{})
            if state.get('document')!=document():
                raise RuntimeError('Ревизия фланца изменилась перед новым отверстием.')
            root,=(row['ref'] for row in state['operations'] if row['ref']['id']==rotation['id'])
            cutter=run('create_cylinder',{'center_mm':[*bore['center_mm'],(lo+hi)/2],'axis':'Z',
                'diameter_mm':bore['diameter_mm'],'height_mm':hi-lo+2,'name':f'Резец крепёжного отверстия {index}',
                'flange_ref':root,'flange_span_mm':[lo,hi],'flange_independent':True})
            state=invoke('tflex_get_context',{})
            latest={row['ref']['id']:row['ref'] for row in state['operations'] if row.get('top_level') is True}
            if state.get('document')!=document() or set(latest)!={result['id'],cutter['id']}:
                raise RuntimeError('Мост не подтвердил тело фланца и отдельный резец.')
            result=run('boolean',{'type':'Subtract','target_ref':latest[result['id']],'tool_ref':latest[cutter['id']],
                                  'name':f'Крепёжное отверстие фланца {index}'})
    measured = invoke('tflex_measure',{'target_ref':result})['measurement']
    if measured.get('valid') is not True or measured.get('body_count') != 1:
        raise RuntimeError('T-FLEX не подтвердил одно тело вращения.')
    faces = invoke('tflex_list_faces',{'target_ref':result,'include_bore_evidence':True})['faces']
    proof = read_axial_stock(faces,measured,result,invoke)
    if not proof or len(proof['slabs_mm']) != len(stock['slabs_mm']) or any(
            math.dist(a,b) > TOLERANCE for a,b in zip(proof['slabs_mm'],stock['slabs_mm'])) or (
            math.dist(proof['center_xy_mm'],stock['center_xy_mm']) > TOLERANCE):
        raise RuntimeError('Сечение нового тела отличается от обмера STEP.')
    actual=proof.get('mounting_ring')
    if bool(actual)!=bool(pattern) or (pattern and (actual['count']!=pattern['count'] or
            abs(actual['diameter_mm']-pattern['diameter_mm'])>TOLERANCE or
            math.dist(actual['span_mm'],pattern['span_mm'])>TOLERANCE or
            any(not any(math.dist(a,b)<=TOLERANCE for b in actual['centers_mm'])
                for a in pattern['centers_mm']))):
        raise RuntimeError('Массив на фланце не совпал с обмером STEP.')
    if not same_mounting_bores(independent,proof.get('mounting_bores')):
        raise RuntimeError('Отдельные крепёжные отверстия не совпали с обмером STEP.')
    return measured


def same_mounting_bores(expected,actual):
    if not expected or not actual:
        return not expected and not actual
    return (len(expected['bores'])==len(actual['bores'])
            and math.dist(expected['span_mm'],actual['span_mm'])<=TOLERANCE
            and all(any(math.dist(bore['center_mm'],item['center_mm'])<=TOLERANCE and
                        abs(bore['diameter_mm']-item['diameter_mm'])<=TOLERANCE for item in actual['bores'])
                    for bore in expected['bores']))

_AXIAL_DIMENSIONS = {
    'наружный диаметр втулки':'outer_diameter',
    'диаметр фланца':'outer_diameter',
    'диаметр ступицы':'hub_diameter',
    'диаметр канала':'bore_diameter',
    'диаметр расточки':'recess_diameter',
    'глубину расточки':'recess_depth',
    'высоту втулки':'height',
    'общую высоту':'height',
    'общую высоту втулки':'height',
    'толщину фланца':'flange_thickness',
    'диаметр наружного конического торца':'taper_outer_diameter',
    'диаметр конической расточки':'taper_inner_diameter',
}


def axial_dimension_request(prompt):
    match = re.fullmatch(r'\s*(?:измени|поменяй|увеличь|уменьши|сделай)\s+('+
        '|'.join(_AXIAL_DIMENSIONS)+r')\s+(?:до\s+)?(\d+(?:[,.]\d+)?)\s*(?:мм)?[.!]?\s*',prompt,re.I)
    if match:
        value = float(match[2].replace(',','.'))
        if math.isfinite(value) and value>0:
            return _AXIAL_DIMENSIONS[match[1].lower()],value


def axial_edit_parameters(stock, variables, role, nominal):
    slabs = stock['slabs_mm']
    radial = role.endswith('diameter')
    if radial:
        inner = {slab[2] for slab in slabs}
        outer = {slab[3] for slab in slabs}
        if role in ('recess_diameter','hub_diameter') and len(inner if role=='recess_diameter' else outer)!=2:
            raise RuntimeError('Выберите конкретную ступень втулки по текущему диаметру.')
        previous = {'outer_diameter':max(outer),'hub_diameter':min(outer),
                    'bore_diameter':min(inner),'recess_diameter':max(inner)}[role]
        if previous in inner and previous in outer:
            raise RuntimeError('Этот радиус общий для внутренней и наружной ступеней втулки.')
        value = nominal/2
        old_nominal = 2*previous
    else:
        top = slabs[-1][1]
        if role=='flange_thickness':
            ring=stock.get('mounting_ring')
            independent=stock.get('mounting_bores')
            if not (ring or independent):
                raise RuntimeError('Для этой команды нужен фланец с подтверждёнными сквозными крепёжными отверстиями.')
            base,previous=(ring or independent)['span_mm']
            value = base+nominal
            old_nominal = previous-base
        elif role=='height':
            previous = top
            value = slabs[0][0]+nominal
            old_nominal = top-slabs[0][0]
        else:
            trailing = slabs[-1][2]
            previous = top
            for low,_,radius,_ in reversed(slabs):
                if radius!=trailing:
                    break
                previous=low
            if previous<=slabs[0][0] or trailing<=min(row[2] for row in slabs):
                raise RuntimeError('Верхняя ступень расточки не подтверждена.')
            ends = [slab for slab in slabs if abs(slab[1]-previous)<=TOLERANCE]
            starts = [slab for slab in slabs if abs(slab[0]-previous)<=TOLERANCE]
            if len(ends)!=1 or len(starts)!=1 or abs(ends[0][3]-starts[0][3])>TOLERANCE:
                raise RuntimeError('Граница расточки совпадает с наружной ступенью и связана с ней.')
            value = top-nominal
            old_nominal = top-previous
    prefix = 'SectionRadius' if radial else 'SectionZ'
    candidates = [(name,coordinate) for name,coordinate in variables.items()
                  if name.startswith(prefix) and abs(coordinate-previous)<=TOLERANCE]
    if len(candidates)!=1:
        raise RuntimeError('Мост не подтвердил именованный параметр этого размера.')
    parameter,coordinate = candidates[0]
    arguments = {'parameter':parameter,'expected_mm':coordinate,'value_mm':value,
                 'drawing_nominal':{'expected_mm':old_nominal,'value_mm':nominal}}
    if role=='flange_thickness':
        if ring:
            arguments['flange_band']={'expected_count':ring['count'],'span_mm':ring['span_mm'],
                'first_center_xyz_mm':[*ring['first_center_mm'],base],'diameter_mm':ring['diameter_mm']}
        else:
            arguments['flange_independent_bores']=independent
    checked_slabs = [
        tuple(value if column in ((2,3) if radial else (0,1)) and abs(v-previous)<=TOLERANCE else v
              for column,v in enumerate(slab)) for slab in slabs]
    return arguments,checked_slabs


def tapered_edit_parameters(stock,variables,role,nominal):
    inner,outer=tapered_section_walls(stock)
    if role=='height':
        column=1
        previous=stock['max_mm'][2]
        old_size=stock['size_mm'][2]
        value=stock['min_mm'][2]+nominal
    else:
        column=0
        wall,other=(inner,outer) if role=='taper_inner_diameter' else (outer,inner)
        if (len(wall)<2 or abs(wall[-1][0]-wall[-2][0])<=TOLERANCE or
                abs(wall[-1][1]-wall[-2][1])<=TOLERANCE):
            raise RuntimeError('У верхнего торца нет подтверждённой конической образующей.')
        previous=wall[-1][0]
        if any(abs(point[0]-previous)<=TOLERANCE for point in other):
            raise RuntimeError('Параметр радиуса связан с другой стенкой. Для этой правки нужен отдельный параметр.')
        old_size=previous*2
        value=nominal/2
    prefix='TaperZ' if column==1 else 'TaperRadius'
    parameters=[(name,coordinate) for name,coordinate in variables.items()
                if name.startswith(prefix) and abs(coordinate-previous)<=TOLERANCE]
    if len(parameters)!=1:
        raise RuntimeError('Именованный параметр конического профиля не подтверждён.')
    parameter,current=parameters[0]
    def reposition(wall):
        return [tuple(value if index==column and abs(item-previous)<=TOLERANCE else item
                      for index,item in enumerate(point)) for point in wall]
    inner,outer=reposition(inner),reposition(outer)
    levels=sorted({point[1] for point in inner+outer})
    def band_radii(wall,low,high):
        intervals=[(a,b) for a,b in zip(wall,wall[1:]) if a[1]<(low+high)/2<b[1]]
        if len(intervals)!=1:
            raise RuntimeError('Правка нарушает последовательность отметок конического профиля.')
        (r0,z0),(r1,z1)=intervals[0]
        return [r0+(r1-r0)*(z-z0)/(z1-z0) for z in (low,high)]
    bands=[]
    for low,high in zip(levels,levels[1:]):
        a=band_radii(inner,low,high)
        b=band_radii(outer,low,high)
        if any(outside-inside<=.2 for inside,outside in zip(a,b)):
            raise RuntimeError('Новый размер пересекает внутреннюю и наружную стенки.')
        bands.append((low,high,*a,*b))
    return {'parameter':parameter,'expected_mm':current,'value_mm':value,
            'drawing_nominal':{'expected_mm':old_size,'value_mm':nominal}},bands


def resize_axial_stock(request, document, invoke):
    role,nominal = request
    state = invoke('tflex_get_context',{})
    pinned = document()
    rows = state.get('operations') or []
    if state.get('document')!=pinned:
        raise RuntimeError('Исходный документ изменился перед правкой.')
    roots=[row for row in rows if row.get('top_level') is True]
    if len(roots)!=1:
        return None
    tapered=[row for row in roots if row.get('taper_parameters')]
    cone_roles={'taper_outer_diameter','taper_inner_diameter'}
    if tapered and role in (cone_roles|{'height'}):
        top,parameter_key,profile_key,reader,parameters=tapered,'taper_parameters','bands_mm',read_tapered_stock,tapered_edit_parameters
    elif role in cone_roles:
        return None
    else:
        top=[row for row in roots if row.get('axial_parameters')]
        parameter_key,profile_key,reader,parameters='axial_parameters','slabs_mm',read_axial_stock,axial_edit_parameters
    expected_type='BooleanOperation' if role=='flange_thickness' else 'Rotation'
    if len(top)!=1 or top[0].get('type')!=expected_type:
        return None
    reference = top[0]['ref']

    def read(reference):
        measured = invoke('tflex_measure',{'target_ref':reference})['measurement']
        faces = invoke('tflex_list_faces',{'target_ref':reference,'include_bore_evidence':True})['faces']
        if measured.get('valid') is True and measured.get('body_count')==1:
            return reader(faces,measured,reference,invoke)

    stock = read(reference)
    if not stock or document()!=pinned:
        raise RuntimeError('Осевое сечение или ревизия исходной втулки не подтверждены.')
    arguments,expected = parameters(stock,top[0][parameter_key],role,nominal)
    receipt = invoke('tflex_run',{'id':'resize_axial_section','operation_id':str(uuid4()),
        'document_id':pinned['document_id'],'expected_revision':pinned['revision'],
        'args':{**arguments,'target_ref':reference}})
    evidence = receipt.get('axial_section_edit')
    if not evidence or evidence.get('verified') is not True:
        raise RuntimeError('Мост не подтвердил правку осевого профиля.')
    after = read(receipt['created_ref'])
    if (not after or len(after[profile_key])!=len(expected) or
            any(math.dist(a,b)>TOLERANCE for a,b in zip(expected,after[profile_key]))):
        raise RuntimeError('Модель перестроена, но осевое сечение не совпало с ожидаемым.')
    if role=='flange_thickness':
        actual=after.get('mounting_ring')
        previous=stock.get('mounting_ring')
        if previous:
            start=previous['span_mm'][0]
            confirmed=actual and actual['count']==previous['count'] and (
                math.dist(actual['span_mm'],[start,start+nominal])<=TOLERANCE and
                all(abs(actual[key]-previous[key])<=TOLERANCE for key in ('diameter_mm','pitch_diameter_mm')) and
                all(any(math.dist(a,b)<=TOLERANCE for b in actual['centers_mm']) for a in previous['centers_mm']))
        else:
            previous=stock['mounting_bores']
            start=previous['span_mm'][0]
            confirmed=same_mounting_bores({**previous,'span_mm':[start,start+nominal]},after.get('mounting_bores'))
        if not confirmed:
            raise RuntimeError('Толщина изменилась, но сквозные отверстия на новой толщине не подтверждены.')
        if evidence.get('projection_ids'):
            layout = invoke('tflex_inspect_flange_dimension_layout',{'include_rendered_annotations':True})
            current = document()
            dimensions = {item['object_id']:item for item in layout.get('dimensions',[])}
            updated = [dimensions.get(item['id']) or {} for item in evidence.get('updated_dimensions',[])]
            if (layout.get('document_id')!=current['document_id'] or layout.get('revision_read_end')!=current['revision']
                    or {item['object_id'] for item in layout.get('views',[])}!=set(evidence['projection_ids'])
                    or not updated or any(item.get('linked_outline_count',0)==0 or
                                          abs(float(item.get('value',0))-nominal)>TOLERANCE for item in updated)
                    or (actual and not any(line.get('quantity_check',{}).get('holes_on_circle')==actual['count'] and
                               line.get('quantity_check',{}).get('status')=='matches'
                               for line in layout.get('pitch_centerlines',[])))):
                raise RuntimeError('Фланец перестроен, но размер толщины или выноска массива на листе не подтверждены.')
    return evidence

_COUNT_WORDS={
    'два':2,'двух':2,'три':3,'трёх':3,'четыре':4,'четырёх':4,'пять':5,'пяти':5,'шесть':6,'шести':6,
    'семь':7,'семи':7,'восемь':8,'восьми':8,'девять':9,'девяти':9,'десять':10,'десяти':10,
}
_COUNT_VALUE=r'(?:\d{1,3}|'+ '|'.join(_COUNT_WORDS)+r')'
_CIRCULAR_COUNT=re.compile(
    r'\s*(?:измени|поменяй|увеличь|уменьши|задай)\s+(?:число|количество)\s+'
    r'(?:креп[её]жных\s+)?отверстий(?:\s+(?:на\s+фланце|фланца|в\s+массиве|по\s+окружности))?'
    r'\s+(?:(?:с\s+(?P<old>'+_COUNT_VALUE+r')\s+на\s+)|(?:до|на)\s+)?'
    r'(?P<new>'+_COUNT_VALUE+r')[.!]?\s*',re.I)


def circular_bore_request(prompt):
    match = _CIRCULAR_COUNT.fullmatch(prompt.lower().replace('четырех','четырёх').replace('трех','трёх'))
    if match:
        def number(value):
            return int(value) if value.isdecimal() else _COUNT_WORDS[value]
        return number(match['old']) if match['old'] else None, number(match['new'])


def resize_circular_bores(request, document, invoke):
    expected,count = request
    state = invoke('tflex_get_context',{})
    pinned = document()
    rows = state.get('operations') or []
    if state.get('document')!=pinned:
        raise RuntimeError('Документ изменился перед проверкой кругового массива.')
    if not any(row.get('type')=='CircularArrayOperation' for row in rows):
        return None
    if not 3 <= count <= 16:
        raise RuntimeError('Для кругового массива задайте от 3 до 16 отверстий.')
    results = [row['ref'] for row in rows if row.get('top_level') is True and row.get('type')=='BooleanOperation']
    if len(results)!=1:
        raise RuntimeError('Выберите фланец с одним итоговым вычитанием кругового массива.')

    def read(reference):
        measured = invoke('tflex_measure',{'target_ref':reference})['measurement']
        faces = invoke('tflex_list_faces',{'target_ref':reference,'include_bore_evidence':True})['faces']
        if measured.get('valid') is True and measured.get('body_count')==1:
            stock = read_axial_stock(faces,measured,reference,invoke)
            if stock:
                return stock.get('mounting_ring')

    reference = results[0]
    ring = read(reference)
    if not ring or document()!=pinned:
        raise RuntimeError('Не удалось подтвердить расположение крепёжных отверстий на текущей ревизии.')
    previous = ring['count']
    if expected is not None and expected != previous:
        raise RuntimeError(f'На выбранном фланце сейчас {previous} отверстий. Уточните исходное количество.')
    if previous==count:
        raise RuntimeError(f'В массиве уже {count} отверстий.')
    receipt = invoke('tflex_run',{
        'id':'resize_circular_bore_array','operation_id':str(uuid4()),
        'document_id':pinned['document_id'],'expected_revision':pinned['revision'],
        'args':{'target_ref':reference,'expected_count':previous,'count':count,
                'first_center_xyz_mm':[*ring['first_center_mm'],ring['span_mm'][0]],
                'span_mm':ring['span_mm'],'diameter_mm':ring['diameter_mm']},
    })
    evidence = receipt.get('circular_bore_edit')
    actual = read(receipt['created_ref'])
    if (not evidence or evidence.get('verified') is not True or not actual or actual['count']!=count or
            math.dist(actual['span_mm'],ring['span_mm'])>TOLERANCE or
            any(abs(actual[key]-ring[key])>TOLERANCE for key in ('diameter_mm','pitch_diameter_mm'))):
        raise RuntimeError('Мост не подтвердил новый круговой массив и размеры отверстий.')
    drawing = evidence.get('drawing')
    if drawing:
        layout = invoke('tflex_inspect_flange_dimension_layout',{'include_rendered_annotations':True})
        current = document()
        dimensions = {row['object_id']:row for row in layout.get('dimensions',[])}
        notes = {row['object_id']:row for row in layout.get('leader_bindings',[])}
        pitch = dimensions.get(drawing['pitch_id']) or {}
        step = dimensions.get(drawing['angle_id']) or {}
        note = notes.get(drawing['leader_id']) or {}
        if (layout.get('document_id')!=current['document_id'] or layout.get('revision_read_end')!=current['revision']
                or {row['object_id'] for row in layout.get('views',[])}!=set(drawing['view_ids'])
                or pitch.get('linked_outline_count')!=3 or step.get('linked_outline_count')!=3
                or abs(float(pitch.get('value',0))-actual['pitch_diameter_mm'])>TOLERANCE
                or abs(float(step.get('value',0))-360/count)>TOLERANCE
                or note.get('text')!=drawing['quantity'] or note.get('linked_outline_count')!=1
                or not any(line.get('quantity_check',{}).get('holes_on_circle')==count and
                           line.get('quantity_check',{}).get('status')=='matches' for line in layout.get('pitch_centerlines',[]))):
            raise RuntimeError('Массив перестроен, но окончательная проверка выноски или угла не прошла.')
    return evidence
