"""Extract bounded arrow-shape evidence from native raster width samples."""

import re
from math import ceil,dist,floor
from statistics import median


def outward_arrow_band(samples):
    """Find a single broad shoulder followed by a taper toward larger radii."""
    if not isinstance(samples,list) or not 16<=len(samples)<=201:
        return None
    if any(not isinstance(row,list) or len(row)!=3 or not all(type(value) is int for value in row)
           or not 0<=row[1]<=row[2]<=17 for row in samples):
        return None
    first = samples[0][0]
    if first<12 or any(row[0]!=first+i for i,row in enumerate(samples)):
        return None
    raw = [row[1] for row in samples]
    widths = [raw[0],*(median(raw[i-1:i+2]) for i in range(1,len(raw)-1)),raw[-1]]
    shoulders = []
    for start in range(5,len(widths)-14):
        if widths[start-1]>=4 or min(widths[start:start+4])<4:
            continue
        baseline = widths[start-5:start]
        if max(baseline)>3 or sum(0<width<=2 for width in baseline)<3:
            continue
        if sum(width>=5 for width in raw[start:start+5])<2:
            continue
        end = next((i for i in range(start+4,min(start+18,len(widths)-11)) if widths[i]<4),None)
        if end is None:
            continue
        narrow = next((i for i in range(end+2,min(end+10,len(widths)-8))
                       if max(widths[i:i+8])<=2),None)
        if narrow is None or sum(width==3 for width in widths[end:narrow])<2:
            continue
        if max(widths[end:narrow])>4 or sum(raw[i]>=4 for i in range(narrow,narrow+8))>1:
            continue
        shoulders.append({'shoulder_radius_px':[first+start,first+end-1],
                          'tip_band_px':[first+narrow,first+narrow+7]})
    return shoulders[0] if len(shoulders)==1 else None

def pitch_label_windows(pattern, ocr, source):
    """Return bounded shelf searches near explicit diameter annotations matching the pitch estimate."""
    x0,y0,view_width,view_height = pattern['view_box']
    pitch = pattern['pitch_diameter_mm_estimated']
    by_id = {row.get('id'):row for row in ocr.get('candidates',())}
    windows = []
    for row in ocr.get('annotations',()):
        match = re.fullmatch(r'[⌀Øø∅Фф]\s*(\d{1,5}(?:[.,]\d{1,3})?)',row.get('text','').strip())
        ids = row.get('candidate_ids',())
        if not match or len(ids)!=1:
            continue
        label = by_id.get(ids[0],{})
        nominal = float(match[1].replace(',','.'))
        number = label.get('text','').strip().replace(',','.')
        agrees = re.fullmatch(r'\d{1,5}(?:\.\d{1,3})?',number) and float(number)==nominal
        if (not agrees or label.get('angle')!=0 or abs(nominal-pitch)>max(.35,pitch*.012)):
            continue
        x,y,w,h = row['box']
        a,b = x+w/2,y+h/2
        if not (8<=w<=120 and 8<=h<=70 and x0-w<=a<=x0+view_width+w
                and y0<=b<=y0+view_height):
            continue
        left,top = max(0,floor(x-w)),max(0,floor(y+h*.4))
        right,bottom = min(source['width'],ceil(x+2*w)),min(source['height'],ceil(y+2*h))
        if right<=left or bottom<=top:
            continue
        window = {'box':[left,top,right-left,bottom-top],'label_box':row['box'],
                  'nominal_mm_candidate':nominal,'ocr_candidate_id':ids[0]}
        if window not in windows:
            windows.append(window)
    return windows if len(windows)<=4 else []


def pitch_arrow_request(region, mark, center, radius):
    """Choose the inner end of a unique narrow shelf under the label."""
    left,_,width,_ = mark['box']
    x,y,w,h = mark['label_box']
    center = [round(value) for value in center]
    ends = set()
    broad = min(75,max(28,round(radius*.17)))
    radii = [round(radius)-broad, round(radius)+broad]
    if region.get('truncated') or radii[0]<12:
        return None
    for row in region.get('strokes',()):
        if row.get('axis')!='horizontal' or not 1<=row.get('thickness_px',0)<=3:
            continue
        a,b = row['start_px'],row['end_px']
        support = min(b[0],x+w)-max(a[0],x)
        if (a[0]<=left+1 or b[0]>=left+width-2 or support<.55*w or
                not .7*w<=b[0]-a[0]<=3*w or not y+.65*h<=a[1]<=y+1.65*h):
            continue
        end = min((a,b),key=lambda point:dist(point,center))
        if dist(end,center)>radii[1]+3:
            ends.add(tuple(end))
    if len(ends)!=1:
        return None
    return {'center_px':center,'toward_px':list(next(iter(ends))),'radius_range_px':radii}


def peripheral_shelf_windows(pattern, source, radius):
    """Scan two narrow strips on the sides of the anchored circular view."""
    cx,cy = pattern['center_px']
    x,y,w,h = pattern['view_box']
    top = max(0,floor(max(y-.06*radius,cy-1.28*radius)))
    bottom = min(source['height'],ceil(min(y+h+.06*radius,cy+1.28*radius)))
    strips = ((cx-1.50*radius,cx-.35*radius),(cx+.35*radius,cx+1.50*radius))
    windows = []
    for a,b in strips:
        left = max(0,floor(max(a,x-.35*radius)))
        right = min(source['width'],ceil(min(b,x+w+.35*radius)))
        if right-left>=25 and bottom-top>=25:
            windows.append([left,top,right-left,bottom-top])
    return windows


def peripheral_shelf_rays(regions, pattern, pitch_radius):
    center = [round(value) for value in pattern['center_px']]
    band = min(75,max(28,round(pitch_radius*.17)))
    radii = [round(pitch_radius)-band,round(pitch_radius)+band]
    if radii[0]<12:
        return []
    shelves = {}
    for region in regions:
        if region.get('truncated'):
            continue
        left,top,width,height = region['box']
        for row in region.get('strokes',()):
            if row.get('axis')!='horizontal' or not 1<=row.get('thickness_px',0)<=3:
                continue
            a,b = row['start_px'],row['end_px']
            if not (left+2<=a[0]<b[0]<=left+width-3 and top+2<=a[1]<=top+height-3 and
                    max(22,pitch_radius*.10)<=b[0]-a[0]<=pitch_radius*.45):
                continue
            end = min((a,b),key=lambda point:dist(point,center))
            if dist(end,center)<=radii[1]+3:
                continue
            key = tuple(end)
            if key not in shelves or b[0]-a[0]>shelves[key][0][1][0]-shelves[key][0][0][0]:
                shelves[key] = ([a,b],{'center_px':center,'toward_px':end,'radius_range_px':radii})
    return list(shelves.values()) if len(shelves)<=12 else []


def radial_contour_witness(trace, pitch_radius):
    """Fit a short circular arc near one arrow tip, independently of its shaft."""
    band = outward_arrow_band(trace.get('samples'))
    rays = trace.get('off_axis_ink')
    if not band or not isinstance(rays,list) or len(rays)!=12:
        return None
    lo,hi = band['tip_band_px']
    matches = []
    for seed in range(lo-3,hi+4):
        if abs(seed-pitch_radius)<=max(5,pitch_radius*.018):
            continue
        near = [[r for r in row['ink_radii_px'] if abs(r-seed)<=2] for row in rays]
        if sum(bool(row) for row in near[:6])<5 or sum(bool(row) for row in near[6:])<5:
            continue
        radius = median(median(row) for row in near if row)
        if abs(radius-pitch_radius)>max(5,pitch_radius*.018):
            matches.append(radius)
    if not matches or max(matches)-min(matches)>3:
        return None
    return {'arc_radius_px_estimated':round(median(matches),2),'tip_band_px':band['tip_band_px']}


def shelf_label_boxes(shelf, source):
    (x,y),(right,_) = shelf
    width = right-x
    if not 34<=width<=70:
        return None
    glyph = [round(x+.15*width),round(y-.51*width),round(.255*width),round(.34*width)]
    digits = [round(x+.34*width),round(y-.59*width),round(.54*width),round(.525*width)]
    if any(a<0 or b<0 or a+w>source['width'] or b+h>source['height']
           for a,b,w,h in (glyph,digits)):
        return None
    return glyph,digits


def relative_glyph_similarity(first, second):
    """Compare compact source-raster masks with no more than two pixels of alignment."""
    if not (8<=len(first)<=24 and 8<=len(second)<=24 and abs(len(first)-len(second))<=2):
        return 0
    def points(rows):
        return {(x,y) for y,bits in enumerate(rows) for x in range(bits.bit_length()) if bits&(1<<x)}
    reference,target = points(first),points(second)
    if not (14<=len(reference)<=180 and 14<=len(target)<=180):
        return 0
    score = 0
    for dx in range(-2,3):
        for dy in range(-2,3):
            shifted = {(x+dx,y+dy) for x,y in target}
            score = max(score,len(reference&shifted)/len(reference|shifted))
    return round(score,3)
