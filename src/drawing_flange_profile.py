"""Construct a nominal trial profile from an already measured flange layout."""

from math import acos, atan2, cos, degrees, hypot, isfinite, pi, radians, sin, sqrt
from statistics import median


def _polar(radius, angle):
    return (radius*cos(angle), radius*sin(angle))


def _from_center(center, point, radius):
    length=hypot(point[0]-center[0],point[1]-center[1])
    return tuple(a+(b-a)*radius/length for a,b in zip(center,point))


def _arc(start, end, center, radius, direction):
    a,b=(atan2(p[1]-center[1],p[0]-center[0]) for p in (start,end))
    sweep=direction*((direction*(b-a))%(2*pi))
    if not 1e-6<abs(sweep)<pi:
        raise ValueError('Arc sweep does not fit the flange layout.')
    return start,end,center,radius,a,sweep


def build_flange_profile(angles_deg, links, *, pitch_mm, base_radius_mm, ear_radius_mm,
                         blend_radius_mm, flat_x_mm=None):
    """Return a closed arc/line profile. Links refer to consecutive ears in increasing polar order."""
    dimensions = (pitch_mm,base_radius_mm,ear_radius_mm,blend_radius_mm)
    if not all(type(value) in (int,float) and isfinite(value) and value>0 for value in dimensions):
        raise ValueError('Positive flange dimensions are required.')
    if (len(angles_deg)<3 or len(links)!=len(angles_deg)
            or any(kind not in ('cap','base','flat') for kind in links)
            or not all(type(angle) in (int,float) and isfinite(angle) for angle in angles_deg)):
        raise ValueError('A connection is required for every adjacent ear pair.')
    angles=[radians(angle) for angle in angles_deg]
    angles.append(angles[0]+2*pi)
    gaps=[b-a for a,b in zip(angles,angles[1:])]
    if any(not 0<gap<pi for gap in gaps):
        raise ValueError('Ear centers must follow one complete turn without a repeated position.')
    if links.count('flat')!=int(flat_x_mm is not None):
        raise ValueError('A flat offset requires exactly one matching connection.')
    origin=(0,0)
    ears=[_polar(pitch_mm,angle) for angle in angles[:-1]]
    if any(hypot(ax-bx,ay-by)<=2*ear_radius_mm for i,(ax,ay) in enumerate(ears) for bx,by in ears[:i]):
        raise ValueError('Adjacent ear boundaries overlap.')
    connector=[]
    if any(kind in ('base','flat') for kind in links):
        main_distance = base_radius_mm+blend_radius_mm
        ear_distance = ear_radius_mm+blend_radius_mm
        if not abs(main_distance-ear_distance)<pitch_mm<main_distance+ear_distance:
            raise ValueError('The base and ears cannot be joined with the given blend radius.')
        along=(main_distance**2-ear_distance**2+pitch_mm**2)/(2*pitch_mm)
        beta=acos(along/main_distance)
    for index,kind in enumerate(links):
        a,b=angles[index:index+2]
        first,second=ears[index],ears[(index+1)%len(ears)]
        if kind=='cap':
            radius=pitch_mm+ear_radius_mm
            start,end=_polar(radius,a),_polar(radius,b)
            connector.append([_arc(start,end,origin,radius,1)])
            continue
        if b-a<=2*beta:
            raise ValueError('Transitions overlap between adjacent ears.')
        start_angle,end_angle=a+beta,b-beta
        first_blend,second_blend=_polar(main_distance,start_angle),_polar(main_distance,end_angle)
        start,end=_polar(base_radius_mm,start_angle),_polar(base_radius_mm,end_angle)
        first_contact=_from_center(first,first_blend,ear_radius_mm)
        second_contact=_from_center(second,second_blend,ear_radius_mm)
        spans=[_arc(first_contact,start,first_blend,blend_radius_mm,-1)]
        if kind=='flat':
            if not isinstance(flat_x_mm,(int,float)) or not 0<flat_x_mm<base_radius_mm:
                raise ValueError('The flat must intersect the outer base circle on the positive X side.')
            intersection=acos(flat_x_mm/base_radius_mm)
            # The flat replaces the short arc about +X without removing either blend.
            middle=round((start_angle+end_angle)/(4*pi))*2*pi
            if not start_angle<middle-intersection<middle+intersection<end_angle:
                raise ValueError('The flat overlaps an ear or a transition.')
            y=sqrt(base_radius_mm**2-flat_x_mm**2)
            lo,hi=(flat_x_mm,-y),(flat_x_mm,y)
            spans.extend((_arc(start,lo,origin,base_radius_mm,1),(lo,hi,None,0,0,0),
                          _arc(hi,end,origin,base_radius_mm,1)))
        else:
            spans.append(_arc(start,end,origin,base_radius_mm,1))
        spans.append(_arc(end,second_contact,second_blend,blend_radius_mm,-1))
        connector.append(spans)
    outline=[]
    for index,spans in enumerate(connector):
        start,end=connector[index-1][-1][1],spans[0][0]
        outline.append(_arc(start,end,ears[index],ear_radius_mm,1))
        outline.extend(spans)
    native=[]
    bounds=[]
    doubled_area=0
    for start,end,center,radius,a,sweep in outline:
        bounds.append(start)
        row={'start_mm':[start[0],-start[1]]}
        doubled_area+=start[0]*end[1]-start[1]*end[0]
        if center is not None:
            mid=_polar(radius,a+sweep/2)
            row['via_mm']=[center[0]+mid[0],-center[1]-mid[1]]
            doubled_area+=radius**2*(sweep-sin(sweep))
            direction=1 if sweep>0 else -1
            for angle in (0,pi/2,pi,3*pi/2):
                if (direction*(angle-a))%(2*pi)<abs(sweep):
                    point=_polar(radius,angle)
                    bounds.append(tuple(x+y for x,y in zip(center,point)))
        native.append(row)
    return {'segments':native,'area_mm2':abs(doubled_area)/2,
            'min_mm':[min(x for x,y in bounds),-max(y for x,y in bounds)],
            'max_mm':[max(x for x,y in bounds),-min(y for x,y in bounds)]}


def measured_flange_profile(pattern):
    """Offer a trial outline only when the observations cover every junction."""
    ears=pattern.get('ear_arc_observations') or []
    caps=pattern.get('ear_cap_observations') or []
    transitions=pattern.get('ear_transition_observations') or []
    flat=pattern.get('flat_offset_evidence') or {}
    if (len(ears)!=len(pattern.get('holes_observed',())) or len(ears)<3
            or flat.get('side_in_pixels')!='right' or flat.get('joins',{}).get('supported_rays')!=4):
        return None
    x,y=pattern['center_px']
    ordered=sorted((degrees(atan2(ear['center_px'][1]-y,ear['center_px'][0]-x)),tuple(ear['center_px']))
                   for ear in ears)
    angles=[round(angle) for angle,_ in ordered]
    if any(abs(value-angle)>.75 for value,(angle,_) in zip(angles,ordered)):
        return None
    cap_pairs={frozenset(tuple(center) for center in row['ear_centers_px']) for row in caps}
    tangent_sides={(tuple(row['ear_center_px']),row['side']) for row in transitions}
    used_caps,used_sides=set(),set()
    links=[]
    for (a,first),(b,second) in zip(ordered,[*ordered[1:],(ordered[0][0]+360,ordered[0][1])]):
        pair=frozenset((first,second))
        if pair in cap_pairs:
            used_caps.add(pair)
            links.append('cap')
        elif {(first,1),(second,-1)}<=tangent_sides:
            used_sides.update(((first,1),(second,-1)))
            links.append('flat' if a<0<b or a<360<b else 'base')
        else:
            return None
    if used_caps!=cap_pairs or used_sides!=tangent_sides or links.count('flat')!=1:
        return None
    ear_radii=[ear['radius_mm_estimated'] for ear in ears]
    blend_radii=[row['radius_mm_estimated'] for row in transitions]
    ear_radius,blend_radius=(round(2*median(radii))/2 for radii in (ear_radii,blend_radii))
    if any(abs(value-nominal)>.4 for radii,nominal in ((ear_radii,ear_radius),(blend_radii,blend_radius)) for value in radii):
        return None
    pitch=pattern['diameter_label_evidence']['nominal_mm_candidate']/2
    base=pattern['outer_arc_label_evidence']['nominal_mm_candidate']/2
    flat_x=flat.get('nominal_mm_candidate',flat.get('nominal_mm_estimated'))
    if flat_x is None or any(abs(row['radius_mm_estimated']-(pitch+ear_radius))>.4 for row in caps):
        return None
    spec={'angles_deg':angles,'links':links,'pitch_mm':pitch,'base_radius_mm':base,
          'ear_radius_mm':ear_radius,'blend_radius_mm':blend_radius,'flat_x_mm':flat_x}
    try:
        profile=build_flange_profile(**spec)
    except ValueError:
        return None
    return {'status':'candidate','dimensions':spec,'segment_count':len(profile['segments']),
            'area_mm2':round(profile['area_mm2'],3),'min_mm':profile['min_mm'],'max_mm':profile['max_mm']}



def flange_attachment_steps(profile, body_ref, *, start_mm, end_mm, body_radius_mm,
                            throat_diameter_mm, holes):
    """Compose native operations for a coaxial flange meeting a measured terminal land."""
    dimensions=(start_mm,end_mm,body_radius_mm,throat_diameter_mm)
    if (body_ref.get('kind')!='operation' or
            not all(type(value) in (int,float) and isfinite(value) for value in dimensions)
            or not (end_mm>start_mm and body_radius_mm>throat_diameter_mm/2>0)):
        raise ValueError('A measured hollow terminal land is required.')
    length=end_mm-start_mm
    if any(not all(isfinite(value) for value in (x,y,diameter))
           or not (diameter>0 and hypot(x,y)-diameter/2>body_radius_mm) for x,y,diameter in holes):
        raise ValueError('A mounting bore intersects the terminal land or is invalid.')
    if any(hypot(x-a,y-b)<=(diameter+d)/2 for i,(x,y,diameter) in enumerate(holes) for a,b,d in holes[:i]):
        raise ValueError('Mounting bores overlap.')
    steps=[]

    def add(key, operation, args):
        steps.append({'key':key,'id':operation,'args':args})
        return {'$step':key}

    mid=(start_mm+end_mm)/2
    cutter=add('terminal_trim','create_block',{
        'x_mm':2*body_radius_mm+2,'y_mm':2*body_radius_mm+2,'z_mm':length+1,
        'center_mm':[0,0,mid+.5],
    })
    base=add('trimmed_body','boolean',{'target_ref':body_ref,'tool_ref':cutter,'type':'Subtract'})
    outline=add('flange_outline','create_arc_line_profile',{'segments':profile['segments']})
    stock=add('flange_stock','extrude',{'profile_ref':outline,'start_mm':start_mm,'depth_mm':length})
    bores=[(0,0,throat_diameter_mm),*holes]
    cutters=[add('bore_tool_'+str(index),'create_cylinder',{'diameter_mm':diameter,'height_mm':length+2,
              'center_mm':[x,y,mid],'axis':'Z'}) for index,(x,y,diameter) in enumerate(bores)]
    flange=add('drilled_flange','boolean',{'target_ref':stock,'tool_refs':cutters,'type':'Subtract'})
    add('flanged_body','boolean',{'target_ref':base,'tool_ref':flange,'type':'Unite'})
    return steps
