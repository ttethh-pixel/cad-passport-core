"""Recognize and rebuild coaxial through-bored STEP solids from measured faces."""
import math
from uuid import uuid4


TOLERANCE = .001
BOX_MARGIN = .12


def axial_stock(faces, measurement, sample):
    """Infer a section only when every native face and a material sample agree."""
    cylinders = []
    planes = []
    center = None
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
            if center is None:
                center = origin[:2]
            if math.dist(center, origin[:2]) > TOLERANCE:
                return None
            radius = diameter / 2
            if any(abs(low[i] - center[i] + radius) > BOX_MARGIN or
                   abs(high[i] - center[i] - radius) > BOX_MARGIN for i in range(2)):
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
                points.append(([center[0]+radius*math.cos(angle),center[1]+radius*math.sin(angle),z],state))
        slabs.append((a,b,inner,outer))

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
    if not math.isclose(measurement.get('volume_mm3') or 0, volume, rel_tol=1e-7, abs_tol=.001):
        return None
    if sample([point for point,_ in points]) != [state for _,state in points]:
        return None

    radius = max(slab[3] for slab in slabs)
    return {'geometry_family':'axial_section','center_xy_mm':center,'slabs_mm':slabs,'volume_mm3':volume,
            'size_mm':[2*radius,2*radius,levels[-1]-levels[0]],
            'min_mm':[center[0]-radius,center[1]-radius,levels[0]],
            'max_mm':[center[0]+radius,center[1]+radius,levels[-1]]}


def read_axial_stock(faces, measurement, reference, invoke):
    def sample(points):
        samples = invoke('tflex_sample_material',{'target_ref':reference,'points_mm':points})
        return [item['enclosure'] for item in samples['samples']]
    return axial_stock(faces,measurement,sample)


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


def rebuild_axial_stock(stock, document, invoke):
    expected = document()['document_id']
    x,y = stock['center_xy_mm']
    bottom,top = stock['min_mm'][2],stock['max_mm'][2]

    def run(operation, args):
        current = document()
        if current['document_id'] != expected:
            raise RuntimeError('Целевая втулка сменилась во время построения.')
        return invoke('tflex_run',{'id':operation,'args':args,'operation_id':str(uuid4()),
            'document_id':expected,'expected_revision':current['revision']})['created_ref']

    profile = run('create_polygon_profile',{'plane':'Front','name':'Осевой профиль STEP',
        'points_mm':[list(point) for point in section_points(stock['slabs_mm'])],
        'profile_translation_mm':[x,y,0],'bind_section_coordinates':True})
    result = run('revolve_profile',{'profile_ref':profile,'axis_start_mm':[x,y,bottom],
                                   'axis_end_mm':[x,y,top],'angle_deg':360,'name':'Вращение профиля STEP'})
    measured = invoke('tflex_measure',{'target_ref':result})['measurement']
    if measured.get('valid') is not True or measured.get('body_count') != 1:
        raise RuntimeError('T-FLEX не подтвердил одно тело вращения.')
    faces = invoke('tflex_list_faces',{'target_ref':result,'include_bore_evidence':True})['faces']
    proof = read_axial_stock(faces,measured,result,invoke)
    if not proof or len(proof['slabs_mm']) != len(stock['slabs_mm']) or any(
            math.dist(a,b) > TOLERANCE for a,b in zip(proof['slabs_mm'],stock['slabs_mm'])) or (
            math.dist(proof['center_xy_mm'],stock['center_xy_mm']) > TOLERANCE):
        raise RuntimeError('Сечение нового тела отличается от обмера втулки STEP.')
    return measured
