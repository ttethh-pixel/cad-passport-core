"""Rounded plan-view ends supported by parallel rails and source-raster arcs."""

from itertools import combinations
from statistics import median


def rounded_end_candidates(scale, regions):
    for span in scale.get('source_spans', ()):
        if span.get('kind')!='center_spacing' or span.get('axis') not in ('X','Y'):
            continue
        axis='XY'.index(span['axis'])
        cross=1-axis
        start,end=span['span_px']
        for outer,inner in ((start,end),(end,start)):
            direction=1 if inner>outer else -1
            centers=[row['center_px'] for row in scale['circles'] if abs(row['center_px'][axis]-outer)<=4]
            for center in centers:
                if not any(abs(row['center_px'][axis]-inner)<=4 and abs(row['center_px'][cross]-center[cross])<=4
                           for row in scale['circles']):
                    continue
                for region in regions:
                    x,y,w,h=region['box']
                    if not (x<=center[0]<x+w and y<=center[1]<y+h):
                        continue
                    lines=region.get(('horizontal','vertical')[axis],())
                    directed=[(line,sorted(direction*(line[i]-center[axis]) for i in (axis,axis+2)))
                              for line in lines]
                    for (a,along_a),(b,along_b) in combinations(directed,2):
                        lo,hi=sorted((a[cross],b[cross]))
                        radius=(hi-lo)/2
                        if (not 22<=radius<=180 or abs((lo+hi)/2-center[cross])>3
                                or min(center[cross]-lo,hi-center[cross])<=0):
                            continue
                        if any(abs(begin)>.35*radius or stop<1.35*radius or stop>abs(inner-outer)+4
                               for begin,stop in (along_a,along_b)):
                            continue
                        if abs(along_a[1]-along_b[1])>.25*radius:
                            continue
                        yield {'center_px':[round(value) for value in center],'axis':span['axis'],
                               'outward':-direction,'radius_from_rails_px':radius,'rails_px':[a,b],
                               'view_box':region['box']}


def rounded_end_rays(candidate, source, *, directions=((.707,-.707),(1,0),(.707,.707)), extension_px=4):
    radius=round(candidate['radius_from_rails_px'])
    return profile_rays(candidate,source,[radius-8,radius+8],directions,extension_px)


def profile_rays(candidate,source,band,directions,extension_px):
    center=candidate['center_px']
    axis='XY'.index(candidate['axis'])
    length=band[1]+extension_px
    points=[]
    for along,across in directions:
        point=center.copy()
        point[axis]+=round(candidate['outward']*along*length)
        point[1-axis]+=round(across*length)
        if not (10<=point[0]<source['width']-10 and 10<=point[1]<source['height']-10):
            return []
        points.append({'center_px':center,'toward_px':point,'radius_range_px':band})
    return points


def coincident_arc_radii(traces):
    if len(traces)!=3:
        return None
    observations=[]
    for trace in traces:
        points=[r for r,width,_ in trace['samples'] if width>=10]
        if not 2<=len(points)<=6 or points[-1]-points[0]+1!=len(points):
            return None
        observations.append(median(points))
    return observations if max(observations)-min(observations)<=3 else None


def rounded_end_witness(candidate, traces, factor):
    radius=candidate['radius_from_rails_px']
    observations=coincident_arc_radii(traces)
    if not observations or any(abs(observed-radius)>3 for observed in observations):
        return None
    observed=median(observations)
    extremum=candidate['center_px'].copy()
    extremum['XY'.index(candidate['axis'])]+=candidate['outward']*observed
    return {**candidate,'outside_extremum_px':extremum,'radius_mm_estimated':round(observed/factor,2),
            'arc_samples_px':observations,'reviewed':False}
