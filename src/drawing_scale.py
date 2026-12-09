"""Unverified scale evidence from orthogonal dimension bars on one raster view."""

from itertools import product
from math import isfinite
import re


_LINE_MIN = 45
_SCALE_TOLERANCE = .025
_NOMINAL = re.compile(r'\d{1,4}(?:[.,]\d{1,3})?\Z')


def _labels(candidates):
    for row in candidates:
        raw,angle,box = row.get('text'),row.get('angle'),row.get('box')
        if (not isinstance(raw,str) or not _NOMINAL.fullmatch(raw.strip()) or angle not in (0,90,270)
                or not isinstance(box,list) or len(box)!=4
                or not all(type(value) in (int,float) and isfinite(value) for value in box)
                or min(box[:2])<0 or min(box[2:])<=0):
            continue
        nominal=float(raw.replace(',','.'))
        if 8<=nominal<=2000:
            yield {'axis':0 if angle==0 else 1,'nominal_mm':nominal,
                   'box':box,'candidate_id':row.get('id'),'focused_read':row.get('focused_read') is True}


def _runs(regions, axis):
    key = 'horizontal' if axis==0 else 'vertical'
    return [line for row in regions for line in row.get(key,())
            if len(line)==4 and line[axis+2]-line[axis]>=18]


def _endpoints(other_runs, centers, axis, position, start, end):
    transverse=1-axis
    span=end-start
    tolerance=min(26,max(6,span*.15))
    lower = []
    upper = []
    center_points=[(point[axis],point[transverse]) for point in centers
                   if abs(point[transverse]-position)>=24]
    witnesses=[line[axis] for line in other_runs
               if line[transverse]-4<=position<=line[transverse+2]+4]
    for coord,perpendicular in center_points+[(value,None) for value in witnesses]:
        if start-tolerance<=coord<=start+4:
            lower.append((coord,perpendicular))
        if end-4<=coord<=end+tolerance:
            upper.append((coord,perpendicular))
    for a,b in product(lower,upper):
        if a[1] is None and b[1] is None:
            continue
        if a[1] is not None and b[1] is not None and abs(a[1]-b[1])>4:
            continue
        projected=b[0]-a[0]
        if not span-8<=projected<=span*1.28:
            continue
        yield a,b


def dimension_observations(circles, regions, candidates):
    """Find possible OCR-to-bar associations; only pixels and candidate readings."""
    found=[]
    centers=[row['center_px'] for row in circles]
    lines=[_runs(regions,axis) for axis in (0,1)]
    for label in _labels(candidates):
        x,y,w,h=label['box']
        midpoint=(x+w/2,y+h/2)
        axis=label['axis']
        transverse=1-axis
        for line in lines[axis]:
            start,end,position=line[axis],line[axis+2],line[transverse]
            span=end-start
            if (span<_LINE_MIN or abs(midpoint[axis]-(start+end)/2)>max(13,span*.13)
                    or not 4<=abs(midpoint[transverse]-position)<=26):
                continue
            for a,b in _endpoints(lines[transverse],centers,axis,position,start,end):
                # Horizontal labels sit above the bar; vertical labels sit to its left.
                if midpoint[transverse]>=position:
                    continue
                scale=(b[0]-a[0])/label['nominal_mm']
                if not .15<=scale<=18:
                    continue
                found.append({**label,'bar_px':line,'endpoints_px':[a[0],b[0]],'scale':scale,
                              'center_endpoints':[item for item in (a,b) if item[1] is not None]})
    return found


def _share_location(a,b):
    x,y,w,h=a
    u,v,k,l=b
    return max(0,min(x+w,u+k)-max(x,u))*max(0,min(y+h,v+l)-max(y,v))>=.5*min(w*h,k*l)


def _shares_centerline(horizontal, vertical):
    low,high=vertical['endpoints_px']
    return any(low-4<=y<=high+4 and abs(x-other_x)<=4
               for x,y in horizontal['center_endpoints'] for _,other_x in vertical['center_endpoints'])


def circular_scale_evidence(circles, observations, candidates, *, require_focused_read=False):
    horizontal=[row for row in observations if row['axis']==0]
    vertical=[row for row in observations if row['axis']==1]
    pairs=[]
    for first,last in product(horizontal,vertical):
        if (require_focused_read and not (first['focused_read'] or last['focused_read'])
                or _share_location(first['box'],last['box']) or not _shares_centerline(first,last)):
            continue
        a,b=first['scale'],last['scale']
        scale=(a+b)/2
        disagreement=abs(a-b)/scale
        if disagreement<=_SCALE_TOLERANCE:
            pairs.append((first,last,scale,disagreement))
    if not pairs:
        return None
    minimum=min(row[2] for row in pairs)
    maximum=max(row[2] for row in pairs)
    if maximum-minimum>minimum*_SCALE_TOLERANCE:
        return None
    first,last,scale,disagreement=min(pairs,key=lambda row:(
        -int(row[0]['focused_read'])-int(row[1]['focused_read']),
        row[3],-len(row[0]['center_endpoints'])-len(row[1]['center_endpoints'])))
    labels=[]
    for chosen in (first,last):
        alternatives=sorted({other['nominal_mm'] for other in _labels(candidates)
                             if _share_location(chosen['box'],other['box'])
                             and chosen['nominal_mm']!=other['nominal_mm']})
        labels.append({'axis':'XY'[chosen['axis']],'nominal_mm':chosen['nominal_mm'],
                       'box':chosen['box'],'span_px':chosen['endpoints_px'],
                       **({'candidate_id':chosen['candidate_id']} if chosen['candidate_id'] else {}),
                       **({'focused_read':True} if chosen['focused_read'] else {}),
                       **({'conflicting_nominals_mm':alternatives} if alternatives else {})})
    return {'px_per_mm':round(scale,4),'source_spans':labels,'reviewed':False,
            'circles':[{'center_px':row['center_px'],'diameters_mm_estimated':[
                round(2*radius/scale,1) for radius in row['radii_px']]} for row in circles]}
