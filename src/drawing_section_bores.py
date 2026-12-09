"""Candidate coaxial bore steps supported by a second raster projection."""

from itertools import combinations
from math import isfinite


def _parallel_pairs(lines, depth_axis):
    transverse=1-depth_axis
    for first,last in combinations(lines,2):
        a,b=sorted((first,last),key=lambda row:row[transverse])
        start=max(a[depth_axis],b[depth_axis])
        stop=min(a[depth_axis+2],b[depth_axis+2])
        left,right=a[transverse],b[transverse]
        if right-left<12 or stop-start<8:
            continue
        yield (left,right,start,stop)


def _shoulders(lines, depth_axis, position, outer, inner):
    p=1-depth_axis
    pairs=((outer[0],inner[0]),(inner[1],outer[1]))
    return all(any(abs(line[depth_axis]-position)<=4 and line[p]<=start+3 and line[p+2]>=end-3
                   for line in lines) for start,end in pairs)


def _join(outer, inner):
    if abs(outer[3]-inner[2])<=4 and outer[2]<inner[2]<inner[3]:
        return 'at_min_pixel', (outer[3]+inner[2])/2, outer[2]
    if abs(inner[3]-outer[2])<=4 and inner[2]<outer[2]<outer[3]:
        return 'at_max_pixel', (inner[3]+outer[2])/2, outer[3]
    return None


def axial_bore_observations(scale, sections):
    """Require concentric top-view rings, coaxial paired walls and two shoulder sides."""
    if not scale:
        return []
    factor=scale['px_per_mm']
    if not isinstance(factor,(int,float)) or not isfinite(factor) or factor<=0:
        return []
    rings=[(item['center_px'],a,b) for item in scale['circles']
           for a,b in combinations(sorted(item['diameters_mm_estimated']),2) if b-a>=3]
    if not rings:
        return []
    result=[]
    for region in sections:
        for axis,key in enumerate(('horizontal','vertical')):
            perpendicular=('vertical','horizontal')[axis]
            walls=list(_parallel_pairs(region.get(key,()),axis))
            for center,small,large in rings:
                tolerance=max(1.2,3/factor)
                inner=[row for row in walls if abs((row[1]-row[0])/factor-small)<=tolerance]
                outer=[row for row in walls if abs((row[1]-row[0])/factor-large)<=tolerance]
                for throat in inner:
                    for seat in outer:
                        if (not seat[0]<throat[0]<throat[1]<seat[1]
                                or abs(sum(throat[:2])-sum(seat[:2]))>6):
                            continue
                        joined=_join(seat,throat)
                        if not joined:
                            continue
                        side,shoulder,opening=joined
                        if not _shoulders(region.get(perpendicular,()),axis,shoulder,seat,throat):
                            continue
                        observation={'section_box_px':region['box'],'depth_axis_px':'XY'[axis],
                                     'center_in_round_view_px':center,'axis_in_section_px':round(sum(seat[:2])/2,1),
                                     'throat_diameter_mm_estimated':round((throat[1]-throat[0])/factor,1),
                                     'counterbore_diameter_mm_estimated':round((seat[1]-seat[0])/factor,1),
                                     'counterbore_depth_mm_estimated':round(abs(opening-shoulder)/factor,1),
                                     'counterbore_side_in_pixels':side,
                                     'evidence_px':{'throat':list(throat),'seat':list(seat),'shoulder':shoulder},
                                     'reviewed':False}
                        if not any(_same_step(prior,observation) for prior in result):
                            result.append(observation)
    return result[:6]


def _same_step(a,b):
    return (a['depth_axis_px']==b['depth_axis_px']
            and a['center_in_round_view_px']==b['center_in_round_view_px']
            and abs(a['axis_in_section_px']-b['axis_in_section_px'])<=3
            and abs(a['evidence_px']['shoulder']-b['evidence_px']['shoulder'])<=3
            and a['counterbore_side_in_pixels']==b['counterbore_side_in_pixels'])

def opposite_step_crop(step, width, height):
    """Limit a reread to the far end of the witnessed throat."""
    axis='XY'.index(step['depth_axis_px'])
    along,across=(width,height) if axis==0 else (height,width)
    first=step['counterbore_side_in_pixels']=='at_min_pixel'
    throat=step['evidence_px']['throat']
    seat=step['evidence_px']['seat']
    end=throat[3] if first else throat[2]
    center=step['axis_in_section_px']
    halfwidth=max(50,round((seat[1]-seat[0])*1.12))
    short=max(16,round((seat[3]-seat[2])*.35))
    long=max(36,min(70,2*(seat[3]-seat[2])))
    a,b=max(0,end-(short if first else long)),min(along,end+(long if first else short))
    c,d=max(0,round(center-halfwidth)),min(across,round(center+halfwidth))
    return [a,c,b-a,d-c] if axis==0 else [c,a,d-c,b-a]


def _termination(relief_pairs, seat, lines, axis, far_side):
    """A continuation can locate a bottom datum beyond the first visible walls."""
    p=1-axis
    for candidate in relief_pairs:
        if (not seat[0]+3<candidate[0]<candidate[1]<seat[1]-3
                or abs(sum(candidate[:2])-sum(seat[:2]))>6):
            continue
        if far_side=='at_max_pixel':
            contact,datum=candidate[2],candidate[3]
            meets=seat[3]
        else:
            contact,datum=candidate[3],candidate[2]
            meets=seat[2]
        if abs(contact-meets)>4 or abs(datum-meets)<5:
            continue
        if not _shoulders(lines,axis,(meets+contact)/2,seat,candidate):
            continue
        levels=[line[axis] for line in lines if line[p]<=candidate[0]-6 and
                line[p+2]>=candidate[1]+6 and abs(line[axis]-datum)<=3]
        if levels:
            yield (candidate,min(levels,key=lambda level:abs(level-datum)))


def opposed_bore_observation(scale, step, region):
    """Resolve the opposite diameter, keeping depth unknown without an exit datum."""
    axis='XY'.index(step['depth_axis_px'])
    primary=step['evidence_px']
    walls=list(_parallel_pairs(region.get(('horizontal','vertical')[axis],()),axis))
    cross_lines=region.get(('vertical','horizontal')[axis],())
    throat=primary['throat']
    choices=[]
    for seat in walls:
        if (not seat[0]+3<throat[0]<throat[1]<seat[1]-3
                or abs(sum(throat[:2])-sum(seat[:2]))>6):
            continue
        joined=_join(seat,throat)
        if not joined:
            continue
        side,shoulder,_=joined
        if side==step['counterbore_side_in_pixels']:
            continue
        if _shoulders(cross_lines,axis,shoulder,seat,throat):
            choices.append((seat,side,shoulder))
    if len(choices)!=1:
        return None
    seat,side,shoulder=choices[0]
    factor=scale['px_per_mm']
    result={'counterbore_side_in_pixels':side,
            'counterbore_diameter_mm_estimated':round((seat[1]-seat[0])/factor,1),
            'visible_wall_length_mm':round((seat[3]-seat[2])/factor,1),
            'section_box_px':region['box'],'reviewed':False,
            'evidence_px':{'seat':list(seat),'shoulder':shoulder}}
    datums=list(_termination(walls,seat,cross_lines,axis,side))
    if len(datums)==1:
        continuation,datum=datums[0]
        result['evidence_px'].update({'continuation':list(continuation),'end_datum':datum})
        result['entry_diameter_mm_estimated']=round((continuation[1]-continuation[0])/factor,1)
        transition=(seat[3]+continuation[2])/2 if side=='at_max_pixel' else (seat[2]+continuation[3])/2
        result['entry_depth_mm_estimated']=round(abs(datum-transition)/factor,1)
        result['total_depth_to_seat_shoulder_mm_estimated']=round(abs(datum-shoulder)/factor,1)
    return result
