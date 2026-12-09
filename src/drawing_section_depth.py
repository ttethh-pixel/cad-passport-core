"""Verify a rounded right-hand counterbore shoulder on an axial raster section."""

from collections import deque
from math import hypot

from drawing_scale import section_length_labels


def right_depth_crop(chain, source, bore):
    upper,lower = bore['walls_px']
    if bore.get('radial_hatch',{}).get('kind')!='bore_wall' or abs(upper[0]-lower[0])>3:
        return None
    sx,sy,sw,sh = chain['section_box']
    face = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])['bar_px'][2]
    if max(abs(upper[2]-face),abs(lower[2]-face))>4:
        return None
    start = max(sx,min(upper[0],lower[0])-round((lower[1]-upper[1])*.22))
    end = min(sx+sw,source['width'],face+10)
    top,bottom = max(sy,upper[1]-8),min(sy+sh,source['height'],lower[1]+8)
    return [start,top,end-start,bottom-top] if end>start and bottom>top else None


def rounded_right_depth_candidates(chain, bore, region, candidates):
    upper,lower = bore['walls_px']
    face = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])['bar_px'][2]
    tangent = min(upper[0],lower[0])
    scale = chain['px_per_mm_estimated']
    labels = section_length_labels(candidates)
    found = {}
    if region.get('truncated'):
        return []
    for x,y1,_,y2 in region.get('vertical',()):
        radius = tangent-x
        if not 7<=radius<=19 or max(abs(y1-upper[1]-radius),abs(lower[1]-y2-radius))>max(4,radius*.25):
            continue
        if y2-y1<.65*(lower[1]-upper[1]):
            continue
        for left,level,right,_ in region.get('horizontal',()):
            if abs(left-x)>2 or abs(right-face)>2 or not y1+15<=level<=y2-15:
                continue
            values = [(row,value) for row,value,cx,cy in labels
                      if 7<=level-cy<=31 and abs(cx-(x+face)/2)<=max(12,(face-x)*.18)
                      and abs(value*scale-(face-x))<=max(2.5,(face-x)*.025)]
            if len({value for _,value in values})!=1:
                continue
            row,value = values[0]
            found[(x,level,face,value)] = {'bar_px':[x,level,face], 'nominal_mm_candidate':value,
                'candidate_id':row['id'],'source_box':row['box'],'literal':row['text'],
                'shoulder_line_px':[x,y1,x,y2], 'tangent_x_px':tangent,
                'bore_wall_y_px':[upper[1],lower[1]]}
    return list(found.values())


def shoulder_corner_boxes(candidate, source):
    x = candidate['shoulder_line_px'][0]
    radius = candidate['tangent_x_px']-x
    upper,lower = candidate['bore_wall_y_px']
    size = radius+5
    boxes = [[x-2,upper-2,size,size],[x-2,lower-radius-2,size,size]]
    if any(a<0 or b<0 or a+w>source['width'] or b+h>source['height'] for a,b,w,h in boxes):
        return []
    return boxes


def rounded_corner_connected(mask, box, x, y, radius, inward):
    if len(mask)!=box[3] or any(type(row) is not int or not 0<=row<2**box[2] for row in mask):
        return False
    left,top,_,_ = box
    ink = set()
    for v,bits in enumerate(mask):
        for u in range(box[2]):
            if not bits&(1<<u):
                continue
            a,b = left+u-x, inward*(top+v-y)
            if -2<=a<=radius+2 and -2<=b<=radius+2 and abs(hypot(a-radius,b-radius)-radius)<=2.4:
                ink.add((a,b))
    start = {point for point in ink if hypot(point[0],point[1]-radius)<=2.6}
    targets = {point for point in ink if hypot(point[0]-radius,point[1])<=2.6}
    pending = deque(start)
    ink.difference_update(start)
    while pending:
        a,b = pending.popleft()
        if (a,b) in targets:
            return True
        for du in (-1,0,1):
            for dv in (-1,0,1):
                near = (a+du,b+dv)
                if near in ink:
                    ink.remove(near)
                    pending.append(near)
    return False


def verify_rounded_right_depth(candidate, source, boxes, regions):
    if len(boxes)!=2:
        return None
    masks = {tuple(region['box']):region.get('glyph_rows',[]) for region in regions if not region.get('truncated')}
    x = candidate['shoulder_line_px'][0]
    radius = candidate['tangent_x_px']-x
    y = candidate['bore_wall_y_px']
    if not all(rounded_corner_connected(masks.get(tuple(box),[]),box,x,level,radius,sign)
               for box,level,sign in zip(boxes,y,(1,-1))):
        return None
    return {**candidate,'corner_boxes':boxes,'source_sha256':source['sha256'],'reviewed':False}
