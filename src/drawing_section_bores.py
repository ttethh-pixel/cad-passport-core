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
