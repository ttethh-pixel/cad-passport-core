"""Observe a circular fastener pattern on a raster end view using section scale."""

from math import acos, atan2, ceil, cos, degrees, dist, floor, hypot, isfinite, pi, radians, sin, sqrt
from statistics import median


def end_view_hole_circle(circles, section):
    if not section or section.get('role_review',{}).get('geometry_role')!='axial_section':
        return None
    scale = section['px_per_mm_estimated']
    if not isinstance(scale,(int,float)) or not isfinite(scale) or scale<=0:
        return None
    diameters = {row['nominal_mm_candidate'] for row in section.get('paired_diameters',())}
    if len(diameters)!=1:
        return None
    diameter, = diameters
    ring_radius = scale*diameter/2
    anchors = [circle for circle in circles if len(circle['radii_px'])>=2 and
               sum(abs(radius-ring_radius)<=.025*ring_radius for radius in circle['radii_px'])==1]
    if len(anchors)!=1:
        return None
    anchor, = anchors
    center = anchor['center_px']
    largest_ring = max(anchor['radii_px'])
    holes = sorted((dist(center,circle['center_px']),circle['center_px'],circle['radii_px']) for circle in circles
                   if dist(center,circle['center_px'])>largest_ring+min(circle['radii_px'])
                   and ring_radius*.075<=min(circle['radii_px'])<=ring_radius*.3)
    clusters = []
    for radius,point,radii in holes:
        if not clusters or radius-clusters[-1][0][0]>max(3,.015*radius):
            clusters.append([])
        clusters[-1].append((radius,point,radii))
    candidates = [cluster for cluster in clusters if len(cluster)>=3]
    if len(candidates)!=1:
        return None
    cluster, = candidates
    supported = [{'center_px':point,'radii_px':radii,
                  'angle_deg_from_right':round(degrees(atan2(center[1]-point[1],point[0]-center[0]))%360,2)}
                 for _,point,radii in cluster]
    central_ring = next(radius for radius in anchor['radii_px'] if abs(radius-ring_radius)<=.025*ring_radius)
    return {'center_px':center,'section_diameter_mm':diameter,'central_ring_radius_px':central_ring,
            'pitch_diameter_mm_estimated':round(2*median(radius for radius,_,_ in cluster)/scale,2),
            'holes_observed':supported,'reviewed':False}


def symmetric_hole_search_windows(pattern, box):
    """Use reflections only to choose crops. A proposed center is never returned as a hole."""
    center_x,center_y = pattern['center_px']
    left,top,width,height = box
    right,bottom = left+width,top+height
    seen = [row['center_px'] for row in pattern['holes_observed']]
    windows = []
    for row in pattern['holes_observed']:
        x,y = row['center_px']
        margin = ceil(max(row['radii_px'])*1.65)
        for u,v in ((x,2*center_y-y),(2*center_x-x,y)):
            if any(dist((u,v),old)<=5 for old in seen):
                continue
            area = [floor(u)-margin,floor(v)-margin,2*margin+2,2*margin+2]
            a,b,w,h = area
            if a<left or a+w>right or b<top or b+h>bottom:
                continue
            windows.append(area)
            seen.append((u,v))
            if len(windows)==4:
                return windows
    return windows


def end_view_flat_bars(pattern, region):
    """Find dimension bars from the centerline to a possible outer flat."""
    if region.get('truncated'):
        return []
    cx,cy = pattern['center_px']
    radius = pattern['central_ring_radius_px']
    bars = {}
    for x0,y0,x1,y1 in region.get('horizontal',()):
        if abs(y1-y0)>1 or abs(y0-cy)<=radius:
            continue
        for center,edge in ((x0,x1),(x1,x0)):
            if abs(center-cx)>3 or abs(edge-cx)<1.10*radius:
                continue
            endpoints = (center,edge)
            if not all(any(abs(x-target)<=2 and abs(end_x-target)<=2 and start<=y0-5 and end>=y0+5
                           for x,start,end_x,end in region.get('vertical',())) for target in endpoints):
                continue
            bars[(center,y0,edge)] = [center,y0,edge]
    return list(bars.values())


def end_view_flat_offset(pattern, bar, region, scale):
    """Require the outer extension to continue along a straight contour at the view center."""
    if region.get('truncated') or not isinstance(scale,(int,float)) or not isfinite(scale) or scale<=0:
        return None
    center,y,edge = bar
    cx,cy = pattern['center_px']
    radius = pattern['central_ring_radius_px']
    if not any(abs(x-edge)<=2 and abs(end_x-edge)<=2 and end>=y+5 and
               (start<=cy-.2*radius if y>cy else start<=y-5 and end>=cy+.2*radius)
               for x,start,end_x,end in region.get('vertical',())):
        return None
    if abs(center-cx)>3 or abs(edge-center)<1.10*radius:
        return None
    length=abs(edge-center)/scale
    return {'dimension_bar_px':bar,'offset_mm_estimated':round(length,3),
            'side_in_pixels':'right' if edge>center else 'left'}


def end_view_flat_nominal(value, offset):
    """Distinguish a direct reading from an estimate of a lost decimal separator."""
    if value is None or value<=0 or not isfinite(value):
        return {}
    estimate = offset['offset_mm_estimated']
    tolerance = max(.15,estimate*.008)
    if abs(value-estimate)<=tolerance:
        return {'nominal_mm_candidate':value,'reading_mode':'direct'}
    if value != int(value):
        return {}
    digits=str(int(value))
    candidates=[float(digits[:index]+'.'+digits[index:]) for index in range(1,len(digits))]
    matching=[candidate for candidate in candidates if abs(candidate-estimate)<=tolerance]
    return {'nominal_mm_estimated':matching[0],'reading_mode':'possible_lost_decimal'} if len(matching)==1 else {}


def end_view_ear_rays(pattern, hole, source, *, offsets=(-30,0,30)):
    """Sample the outside of an ear, clear of its measured fastener bore."""
    x,y = center = [round(value) for value in hole['center_px']]
    bx,by = pattern['center_px']
    radius = pattern['central_ring_radius_px']
    lower = max(12,ceil(max(hole['radii_px'])*1.5))
    upper = min(lower+75,floor(radius*.46))
    if upper-lower<12:
        return []
    angle = atan2(y-by,x-bx)
    rays = []
    for offset in offsets:
        theta = angle+radians(offset)
        point = [round(x+(upper+8)*cos(theta)),round(y+(upper+8)*sin(theta))]
        if 0<=point[0]<source['width'] and 0<=point[1]<source['height']:
            rays.append({'center_px':center,'toward_px':point,'radius_range_px':[lower,upper]})
    return rays if len(rays)==len(offsets) else []


def end_view_ear_arc(traces, scale):
    """Require two nearby circular bands from distinct sampling directions."""
    if len(traces)<3 or not isinstance(scale,(int,float)) or not isfinite(scale) or scale<=0:
        return None
    centers = {tuple(trace['center_px']) for trace in traces}
    directions = {tuple(trace['toward_px']) for trace in traces}
    if len(centers)!=1 or len(directions)!=len(traces):
        return None
    radii = []
    for trace in traces:
        samples = [row['ink_radii_px'] for row in trace.get('off_axis_ink',())]
        if len(samples)!=12:
            return None
        start,end = trace['radius_range_px']
        matches = []
        for seed in range(start+2,end-1):
            fit = [[radius for radius in row if abs(radius-seed)<=2] for row in samples]
            if sum(bool(row) for row in fit[:6])>=4 and sum(bool(row) for row in fit[6:])>=4:
                matches.append(median(median(row) for row in fit if row))
        if matches and max(matches)-min(matches)<=3:
            radii.append((median(matches),trace['toward_px']))
    bands = [[(radius,toward) for radius,toward in radii if abs(radius-seed)<=2] for seed,_ in radii]
    supported = [band for band in bands if len(band)>=2]
    if not supported:
        return None
    band = max(supported,key=len)
    if any(other!=band and len(other)==len(band) for other in supported):
        return None
    fitted = median(radius for radius,_ in band)
    return {'center_px':traces[0]['center_px'],'radius_px_estimated':round(fitted,2),
            'radius_mm_estimated':round(fitted/scale,3),'sample_directions_px':[toward for _,toward in band]}


def end_view_transition_rays(pattern, source, scale):
    """Propose tangencies. Nearby raster ink must corroborate each proposed arc."""
    ears = pattern.get('ear_arc_observations') or []
    if not ears:
        return []
    main_center = pattern['center_px']
    main_radius = pattern['outer_arc_label_evidence']['nominal_mm_candidate']*scale/2
    blend_radius = median(ear['radius_px_estimated'] for ear in ears)
    proposals = []
    for ear in ears:
        ear_center,ear_radius = ear['center_px'],ear['radius_px_estimated']
        dx,dy = (b-a for a,b in zip(main_center,ear_center))
        distance = hypot(dx,dy)
        main_distance,ear_distance = main_radius+blend_radius,ear_radius+blend_radius
        if not abs(main_distance-ear_distance)<distance<main_distance+ear_distance:
            continue
        along = (main_distance**2-ear_distance**2+distance**2)/(2*distance)
        cross = sqrt(max(0,main_distance**2-along**2))
        for side in (-1,1):
            base_x,base_y = main_center
            x = base_x+(along*dx-side*cross*dy)/distance
            y = base_y+(along*dy+side*cross*dx)/distance
            root = [x,y]
            tangencies = [[center+(value-center)*radius/length for center,value in zip(origin,root)]
                          for origin,radius,length in ((main_center,main_radius,main_distance),
                                                       (ear_center,ear_radius,ear_distance))]
            ((ax,ay),(bx,by)) = tangencies
            mx,my = (ax+bx)/2-x,(ay+by)/2-y
            distance_to_mid = hypot(mx,my)
            chord = dist(*tangencies)
            if not (0<distance_to_mid and chord>2*blend_radius*sin(radians(22))):
                continue
            span = round(blend_radius)+16
            toward = [round(x+span*mx/distance_to_mid),round(y+span*my/distance_to_mid)]
            center = [round(x),round(y)]
            if any(not 0<=point[0]<source['width'] or not 0<=point[1]<source['height']
                   for point in (center,toward)):
                continue
            lower=max(12,round(blend_radius)-8)
            upper=round(blend_radius)+8
            if upper<=lower:
                continue
            proposals.append({'ear_center_px':ear_center,'side':side,'proposed_radius_px':blend_radius,
                'tangency_points_px':[[round(coordinate,2) for coordinate in point] for point in tangencies],
                'trace':{'center_px':center,'toward_px':toward,'radius_range_px':[lower,upper]}})
    return proposals


def end_view_transition_observation(proposal, trace, scale):
    """Accept a candidate only when the arc has continuous ink on both sides."""
    pixels = trace.get('off_axis_ink',())
    if len(pixels)!=12:
        return None
    expected = proposal['proposed_radius_px']
    matches = []
    for row in pixels:
        band = [radius for radius in row['ink_radii_px'] if abs(radius-expected)<=3]
        matches.append(band if band and len(band)<=5 and band[-1]-band[0]+1==len(band) else [])
    if sum(bool(values) for values in matches[:6])<5 or sum(bool(values) for values in matches[6:])<5:
        return None
    radii = [median(values) for values in matches if values]
    if max(radii)-min(radii)>3:
        return None
    return {'ear_center_px':proposal['ear_center_px'],'side':proposal['side'],
            'center_px':trace['center_px'],'tangency_points_px_estimated':proposal['tangency_points_px'],
            'radius_mm_estimated':round(median(radii)/scale,3),'supported_samples':len(radii)}


def end_view_cap_rays(pattern, source):
    """Propose a common outer arc only between adjacent ears at matching radial distances."""
    cx,cy = center = [round(value) for value in pattern['center_px']]
    ears = []
    for ear in pattern.get('ear_arc_observations',()):
        x,y = ear['center_px']
        angle = atan2(y-cy,x-cx)
        ears.append((angle,hypot(x-cx,y-cy)+ear['radius_px_estimated'],ear['center_px']))
    if len(ears)<3:
        return []
    ears.sort()
    candidates = []
    for first,second in zip(ears,[*ears[1:],ears[0]]):
        a,ra,first_center = first
        b,rb,second_center = second
        sweep = (b-a)%(2*pi)
        if not radians(20)<=sweep<pi or abs(ra-rb)>max(3,.012*max(ra,rb)):
            continue
        radius=(ra+rb)/2
        sample_radius=round(radius)+12
        rays=[]
        for fraction in (.25,.50,.75):
            angle=a+sweep*fraction
            toward=[round(cx+sample_radius*cos(angle)),round(cy+sample_radius*sin(angle))]
            if all(0<=value<limit for value,limit in zip(toward,(source['width'],source['height']))):
                rays.append({'center_px':center,'toward_px':toward,
                             'radius_range_px':[round(radius)-7,round(radius)+7]})
        if len(rays)==3 and rays[0]['radius_range_px'][0]>=12:
            candidates.append({'ear_centers_px':[first_center,second_center],'center_px':center,
                               'radius_px_candidate':radius,'sweep_deg':round(degrees(sweep),2),'rays':rays})
    return candidates


def end_view_cap_observation(candidate, traces, scale):
    """Require a single continuous ink band in three sections between the ears."""
    if len(traces)!=3 or scale<=0:
        return None
    radius=candidate['radius_px_candidate']
    measured=[]
    for trace in traces:
        near=[row['ink_radii_px'] for row in trace.get('off_axis_ink',()) if abs(row['offset_deg'])<=5]
        if len(near)!=4:
            return None
        bands=[[pixel for pixel in row if abs(pixel-radius)<=3] for row in near]
        reliable=[band for band in bands if band and len(band)<=4 and band[-1]-band[0]+1==len(band)]
        if len(reliable)<3:
            return None
        measured.extend(median(band) for band in reliable)
    if max(measured)-min(measured)>3:
        return None
    return {key:candidate[key] for key in ('ear_centers_px','center_px','sweep_deg')} | {
        'radius_mm_estimated':round(median(measured)/scale,3),'supported_samples':len(measured)}


def end_view_flat_join_rays(pattern, source, scale):
    """Probe the flat and the main arc separately on both sides of their predicted joins."""
    flat = pattern.get('flat_offset_evidence')
    if not flat:
        return None
    cx,cy = center = [round(value) for value in pattern['center_px']]
    edge = flat['dimension_bar_px'][2]
    radius = pattern['outer_arc_label_evidence']['nominal_mm_candidate']*scale/2
    offset = abs(edge-cx)
    if not .35*radius<offset<.93*radius:
        return None
    theta = acos(offset/radius)
    span = sqrt(radius**2-offset**2)
    side = 1 if edge>cx else -1
    predicted_points = [[edge,round(cy-span,2)],[edge,round(cy+span,2)]]
    rays = []
    for vertical in (-1,1):
        for delta in (-1,1):
            angle = theta+delta*radians(4)
            predicted = offset/cos(angle) if delta<0 else radius
            pixel = round(predicted)
            toward = [round(cx+side*(pixel+15)*cos(angle)),round(cy+vertical*(pixel+15)*sin(angle))]
            if not all(0<=value<limit for value,limit in zip(toward,(source['width'],source['height']))):
                return None
            rays.append({'center_px':center,'toward_px':toward,'radius_range_px':[pixel-7,pixel+7]})
    return {'rays':rays,'join_points_px_estimated':predicted_points}


def end_view_flat_join_observation(candidate, traces):
    if not candidate or len(traces)!=4:
        return None
    for trace in traces:
        start,end = trace['radius_range_px']
        if not any(abs(pixel-(start+end)/2)<=3 and 0<width<=4 for pixel,width,_ in trace['samples']):
            return None
    return {'join_points_px_estimated':candidate['join_points_px_estimated'],'supported_rays':4}


def measured_end_view_id(record, draft, pattern):
    """Pick exactly the end view corroborated by both measured geometry and its labels."""
    if not pattern:
        return None
    source_hash = record.get('source',{}).get('sha256')
    section = record.get('section_evidence') or {}
    role = section.get('role_review') or {}
    pitch = pattern.get('diameter_label_evidence') or {}
    arc = pattern.get('outer_arc_label_evidence') or {}
    if (not isinstance(source_hash,str) or len(source_hash)!=64 or
            any(c not in '0123456789abcdef' for c in source_hash) or
            any(item.get('source_sha256')!=source_hash for item in (section,role,pitch,arc)) or
            role.get('geometry_role')!='axial_section' or role.get('box')!=section.get('section_box') or
            not pitch.get('ocr_candidate_id') or arc.get('reference_ocr_candidate_id')!=pitch['ocr_candidate_id']
            or not pitch.get('leader_elbow_px') or not arc.get('leader_elbow_px')
            or pitch['leader_elbow_px']==arc['leader_elbow_px']):
        return None
    views = draft['passport']['views']
    end_box, section_box = pattern['view_box'],role['box']
    matched = [view for view in views if view['kind']=='view' and view['box']==end_box]
    if (len(matched)!=1 or sum(view['box']==end_box for view in views)!=1 or
            sum(view['kind']=='section' and view['id']==role['view_id'] and view['box']==section_box
                for view in views)!=1):
        return None
    x,y,w,h = end_box
    sx,sy,sw,sh = section_box
    if min(x+w,sx+sw)>max(x,sx) and min(y+h,sy+sh)>max(y,sy):
        return None

    scale = section['px_per_mm_estimated']
    radius = pattern['central_ring_radius_px']
    cx,cy = pattern['center_px']
    if (not x<=cx-radius<cx+radius<=x+w or not y<=cy-radius<cy+radius<=y+h or
            abs(2*radius/scale-pattern['section_diameter_mm'])>.025*pattern['section_diameter_mm']):
        return None
    pitch_radius = pattern['pitch_diameter_mm_estimated']*scale/2
    if (abs(2*pitch_radius/scale-pitch['nominal_mm_candidate'])>max(.35,pitch['nominal_mm_candidate']*.012)
            or abs(arc['arc_radius_px_estimated']-pitch_radius)<=max(5,pitch_radius*.018)):
        return None
    centers = {tuple(row['center_px']) for row in pattern['holes_observed']}
    if (len(centers)<4 or len({int(degrees(atan2(cy-b,a-cx))%360//90) for a,b in centers})<3 or
            any(not x<=a<=x+w or not y<=b<=y+h or abs(dist((a,b),(cx,cy))-pitch_radius)>max(4,.02*pitch_radius)
                for a,b in centers)):
        return None
    return matched[0]['id']
