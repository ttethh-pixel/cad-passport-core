"""Corroborate a decimal mounting-hole diameter between the end view and section."""

import re
from math import ceil,dist,floor


def decimal_mounting_marks(pattern, chain, axis, candidates):
    scale = chain['px_per_mm_estimated']
    pitch = pattern['pitch_diameter_mm_estimated']*scale/2
    center = pattern['center_px']
    sx,sy,sw,sh = chain['section_box']
    face = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])['bar_px'][2]
    marks = []
    for row in candidates:
        match = re.fullmatch(r'[Ø⌀Фф]\s*(\d{2,3})',row['text'].strip())
        if row.get('angle') not in (90,270) or not match:
            continue
        x,y,w,h = row['box']
        if not face+8<=x<=sx+sw or not sy<=y<=sy+sh:
            continue
        suspect = float(match[1])/10
        holes = [hole for hole in pattern['holes_observed'] if any(
                abs(2*radius/scale-suspect)<=max(.25,suspect*.04) for radius in hole['radii_px'])]
        if len(holes)<2 or len(holes)==len(pattern['holes_observed']) or any(
                abs(dist(center,hole['center_px'])-pitch)>max(4,.02*pitch) for hole in holes):
            continue
        v = min((axis-pitch,axis+pitch),key=lambda target:abs(y+h/2-target))
        if abs(y+h/2-v)>pitch*.4:
            continue
        r = suspect*scale/2
        left = max(sx,floor(x-.8*w))
        right = min(sx+sw,ceil(x+3.5*w))
        top = max(sy,floor(min(y-5,v-r-17)))
        bottom = min(sy+sh,ceil(max(y+h+r+1,v+r+17)))
        if not (0<right-left<=256 and 0<bottom-top<=256):
            continue
        marks.append({'candidate':row,'nominal_mm':suspect,'hole_count_observed':len(holes),
                      'centers_px':[hole['center_px'] for hole in holes],
                      'projection_center_y_px':v,'box':[left,top,right-left,bottom-top]})
    return marks if len(marks)<=3 else []


def mounting_diameter_bar(mark, region, scale):
    if region.get('truncated'):
        return None
    center = mark['projection_center_y_px']
    radius = mark['nominal_mm']*scale/2
    borders = [[row for row in region.get('horizontal',())
                if abs(row[1]-(center+sign*radius))<=4 and row[2]-row[0]>=20] for sign in (-1,1)]
    spans = {}
    for top in borders[0]:
        for bottom in borders[1]:
            if abs(top[2]-bottom[2])>4:
                continue
            measured = (bottom[1]-top[1])/scale
            if abs(measured-mark['nominal_mm'])>max(.28,.035*mark['nominal_mm']):
                continue
            for x,y0,_,y1 in region.get('vertical',()):
                if (abs(x-top[2])<=10 and abs(x-bottom[2])<=10 and
                        min(top[2],bottom[2])-x>=3 and y0<=top[1]+2 and y1>=bottom[1]-2):
                    spans[(x,top[1],bottom[1])] = measured
    if len(spans)!=1:
        return None
    bar,measured = next(iter(spans.items()))
    return {'bar_px':list(bar),'diameter_mm_estimated':round(measured,3)}


def match_focused_mounting_diameter(mark, candidates):
    raw = mark['candidate']
    reading = []
    for row in candidates:
        match = re.fullmatch(r'[Ø⌀Фф]\s*(\d{1,3}[.,]\d)',row['text'].strip())
        if (match and row.get('angle')==raw['angle'] and
                float(match[1].replace(',','.'))==mark['nominal_mm'] and
                all(abs(a-b)<=2 for a,b in zip(row['box'],raw['box']))):
            reading.append(row)
    return reading[0] if len(reading)==1 else None
