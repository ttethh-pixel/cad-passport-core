"""Unverified scale evidence from orthogonal dimension bars on one raster view."""

from itertools import product
from math import ceil, floor, isfinite
from statistics import median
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
                       **({'kind':'center_spacing'} if len(chosen['center_endpoints'])==2 else {}),
                       **({'focused_read':True} if chosen['focused_read'] else {}),
                       **({'conflicting_nominals_mm':alternatives} if alternatives else {})})
    return {'px_per_mm':round(scale,4),'source_spans':labels,'reviewed':False,
            'circles':[{'center_px':row['center_px'],'diameters_mm_estimated':[
                round(2*radius/scale,1) for radius in row['radii_px']]} for row in circles]}



_SECTION_NOMINAL = re.compile(r'(\d{1,4}(?:[.,]\d{1,3})?)(?:\s*[A-Za-zА-Яа-яћ]{1,2}\d{1,2})?\Z')


def section_dimension_chain(section, regions, candidates):
    """Corroborate candidate readings on a longitudinal section by independent bars."""
    x,y,width,height = section
    horizontal,vertical = [_runs(regions,axis) for axis in (0,1)]
    labels = []
    for row in candidates:
        raw,box = row.get('text'),row.get('box')
        if (row.get('angle')!=0 or not isinstance(raw,str) or not isinstance(box,list) or len(box)!=4
                or not all(type(n) in (int,float) and isfinite(n) for n in box)
                or min(box[2:])<=0 or not isinstance(row.get('id'),str)):
            continue
        match = _SECTION_NOMINAL.fullmatch(raw.strip())
        if match:
            nominal = float(match[1].replace(',','.'))
            if nominal>0:
                labels.append((row,nominal,box[0]+box[2]/2,box[1]+box[3]/2))
    bars = []
    for left,level,right,_ in sorted(horizontal,key=lambda line:(line[1],line[0],line[2])):
        span = right-left
        if span<_LINE_MIN or not (x-4<=left<right<=x+width+4 and y-5<=level<=y+.30*height):
            continue
        if any(abs(level-bar[1])<=3 and abs(left-bar[0])<=4 and abs(right-bar[2])<=4 for bar,_ in bars):
            continue
        if not all(any(abs(line[0]-endpoint)<=4 and line[1]<=level+7 and line[3]>=level+40
                       for line in vertical) for endpoint in (left,right)):
            continue
        choices = {}
        for row,nominal,cx,cy in labels:
            if 8<=level-cy<=32 and abs(cx-(left+right)/2)<=max(12,.22*span) and .15<=span/nominal<=18:
                choices.setdefault(nominal,row)
        if choices:
            bars.append(([left,level,right],choices))
    # Do not let annotations with similar-looking OCR choose one of two plausible scales.
    # A scale needs three distinct spans and three different printed lengths.
    hypotheses = sorted({(bar[2]-bar[0])/nominal for bar,choices in bars for nominal in choices})
    compatible = []
    for scale in hypotheses:
        readings = []
        for bar,choices in bars:
            options = [nominal for nominal in choices
                       if abs((bar[2]-bar[0])/nominal-scale)<=scale*_SCALE_TOLERANCE]
            if len(options)==1:
                readings.append((bar,options[0],choices[options[0]]))
        if len({nominal for _,nominal,_ in readings})>=3:
            compatible.append((scale,readings))
    if not compatible or compatible[-1][0]-compatible[0][0]>compatible[0][0]*_SCALE_TOLERANCE:
        return None
    scale, readings = max(compatible,key=lambda item:len(item[1]))
    supported = []
    for bar,nominal,row in readings:
        if len({other for bar2,other,_ in readings if bar2!=bar and other!=nominal})<2:
            continue
        if any(any(other_bar==bar and other!=nominal for other_bar,other,_ in alternative)
               for _,alternative in compatible):
            continue
        supported.append({'bar_px':bar,'nominal_mm_candidate':nominal,'candidate_id':row['id'],
                          'literal':row['text'],'source_box':row['box']})
    if len({row['nominal_mm_candidate'] for row in supported})<3:
        return None
    scale = median((bar[2]-bar[0])/nominal for bar,nominal,_ in readings)
    return {'section_box':section,'px_per_mm_estimated':round(scale,4),'reviewed':False,'dimensions':supported[:8]}


def section_length_labels(candidates):
    labels = []
    for row in candidates:
        raw,box = row.get('text'),row.get('box')
        if (row.get('angle')!=0 or not isinstance(raw,str) or not isinstance(box,list) or len(box)!=4
                or not all(type(n) in (int,float) and isfinite(n) for n in box)
                or min(box[2:])<=0 or not isinstance(row.get('id'),str)):
            continue
        match = _SECTION_NOMINAL.fullmatch(raw.strip())
        if match:
            labels.append((row,float(match[1].replace(',','.')),box[0]+box[2]/2,box[1]+box[3]/2))
    return labels


def lower_section_length_bars(chain, regions, candidates):
    """Match labels to individual lower bars using the previously established scale."""
    datum = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])
    domain_left,_,domain_right = datum['bar_px']
    scale = chain['px_per_mm_estimated']
    horizontal,vertical = [_runs(regions,axis) for axis in (0,1)]
    labels = section_length_labels(candidates)
    located = []
    for left,level,right,_ in sorted(horizontal,key=lambda line:(line[1],line[0],line[2])):
        span = right-left
        if span<22 or left<domain_left-4 or right>domain_right+4:
            continue
        if any(abs(level-bar[1])<=3 and abs(left-bar[0])<=4 and abs(right-bar[2])<=4 for bar,_ in located):
            continue
        anchors = []
        for endpoint in (left,right):
            witnesses = {line[0] for line in vertical if abs(line[0]-endpoint)<=4
                         and line[1]<=level-20 and line[3]>=level-5}
            if not witnesses:
                break
            nearest = min(abs(value-endpoint) for value in witnesses)
            matched = [value for value in witnesses if abs(value-endpoint)==nearest]
            if len(matched)!=1:
                break
            anchors.append(matched[0])
        if len(anchors)!=2 or anchors[0]>=anchors[1]:
            continue
        fits = [(row,nominal) for row,nominal,cx,cy in labels if 8<=level-cy<=32
                and abs(cx-(left+right)/2)<=max(12,.22*span)
                and abs(span-nominal*scale)<=max(2,span*_SCALE_TOLERANCE)]
        if len({nominal for _,nominal in fits})==1:
            row,nominal = fits[0]
            located.append(([anchors[0],level,anchors[1]],{'nominal_mm_candidate':nominal,'candidate_id':row['id'],
                           'literal':row['text'],'source_box':row['box'],'stroke_px':[left,level,right]}))
    # A label shared by distinct bars has no unique geometric binding.
    return [{'bar_px':bar,**row} for bar,row in located
            if sum(other['candidate_id']==row['candidate_id'] for _,other in located)==1]


def short_reference_bar(regions, endpoints, label_side):
    """Locate a shared dimension line whose short labelled span ends at its last two witnesses."""
    left,right = endpoints
    horizontal,vertical = [_runs(regions,axis) for axis in (0,1)]
    matches = {}
    for x,level,end,_ in horizontal:
        if x>left+3 or end<right-3:
            continue
        overhang = end-right if label_side=='right' else left-x
        if not 20<=overhang<=100:
            continue
        witness = sorted({line[0] for line in vertical
                          if x-3<=line[0]<=end+3 and line[1]<=level-10 and line[3]>=level+10})
        if len(witness)<2:
            continue
        near = witness[-2:] if label_side=='right' else witness[:2]
        if any(abs(a-b)>4 for a,b in zip(near,endpoints)):
            continue
        position = near[1]+5 if label_side=='right' else x
        width = min(90,end-position+9) if label_side=='right' else min(90,near[0]-position-4)
        if width>=22 and level>=35 and position>=0:
            matches.setdefault((near[0],level,near[1]),[position,level-35,width,31])
    if len(matches)!=1:
        return None
    bar,box = next(iter(matches.items()))
    return {'bar_px':list(bar),'label_box':box}


def focused_short_reference(reading, candidates, scale):
    """Admit only a unique focused number consistent with its own short physical span."""
    bar,box = reading['bar_px'],reading['label_box']
    x,y,w,h = box
    span = bar[2]-bar[0]
    matched = []
    for row in candidates:
        raw,bounds = row.get('text'),row.get('box')
        if not isinstance(raw,str) or not _NOMINAL.fullmatch(raw.strip()) or row.get('angle')!=0:
            continue
        if (not isinstance(bounds,list) or len(bounds)!=4
                or not all(type(n) in (int,float) and isfinite(n) for n in bounds)):
            continue
        a,b,c,d = bounds
        nominal = float(raw.replace(',','.'))
        if (min(c,d)>0 and x<=a and a+c<=x+w and y<=b and b+d<=y+h
                and abs(span-nominal*scale)<=max(2,span*_SCALE_TOLERANCE)):
            matched.append((nominal,row,bounds))
    if len(matched)!=1:
        return None
    nominal,row,bounds = matched[0]
    return {'bar_px':bar,'candidate_id':'region:'+':'.join(map(str,box)),
            'nominal_mm_candidate':nominal,'source_box':bounds,'literal':row['text']}


def section_axial_reference_stations(chain, lower):
    """Combine only dimension bars that share an observed endpoint at the axial datum."""
    datum = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])
    left,_,right = datum['bar_px']
    all_bars = [*chain['dimensions'],*lower]
    pixels = sorted({position for row in all_bars for position in row['bar_px'][::2]})
    clusters = []
    for pixel in pixels:
        if clusters and pixel-clusters[-1][0]<=4:
            clusters[-1].append(pixel)
        else:
            clusters.append([pixel])
    node = {pixel:values[0] for values in clusters for pixel in values}
    graph = {head:[] for head in node.values()}
    for row in all_bars:
        start,_,end = row['bar_px']
        first,second = node[start],node[end]
        gap,reference = row['nominal_mm_candidate'],row['candidate_id']
        graph[first].append((second,gap,reference))
        graph[second].append((first,-gap,reference))
    unseen = set(graph)
    conflicts = set()
    anchored = []
    relative = []

    for root in (node[left],*sorted(graph)):
        if root not in unseen:
            continue
        positions = {root:(0.,[])}
        queue = [root]
        component_conflicts = set()
        for current in queue:
            value,references = positions[current]
            for target,delta,reference in graph[current]:
                proposed = value+delta
                if target in positions:
                    if abs(proposed-positions[target][0])>.015:
                        component_conflicts.add(reference)
                    continue
                positions[target] = (proposed,list(dict.fromkeys([*references,reference])))
                queue.append(target)
        unseen.difference_update(positions)
        conflicts.update(component_conflicts)
        if component_conflicts:
            continue
        stations = [{'x_candidates_px':values,'offset_mm':round(positions[values[0]][0],4),
                     'candidate_ids':positions[values[0]][1]}
                    for values in clusters if values[0] in positions]
        if root==node[left]:
            if abs(positions[node[right]][0]-datum['nominal_mm_candidate'])<=.015:
                for row in stations:
                    row['z_mm_from_left'] = row.pop('offset_mm')
                anchored = stations
        else:
            relative.append({'anchor_x_px':root,'stations':stations})
    return {'datum_candidate_id':datum['candidate_id'],'stations':anchored,
            'relative_chains':relative,'conflicts':sorted(conflicts),'reviewed':False}



def section_diameter_labels(candidates):
    labels = []
    for row in candidates:
        raw,box = row.get('text'),row.get('box')
        if (row.get('angle') not in (90,270) or not isinstance(raw,str) or not isinstance(box,list)
                or len(box)!=4 or not all(type(n) in (int,float) and isfinite(n) for n in box)
                or min(box[2:])<=0 or not isinstance(row.get('id'),str)):
            continue
        text = raw.strip()
        explicit = text.startswith(('Ø','ø','⌀','Ф','Φ','ф'))
        match = _SECTION_NOMINAL.fullmatch(text[1:].strip() if explicit else text)
        if match:
            nominal = float(match[1].replace(',','.'))
            if nominal>0:
                labels.append((row,nominal,explicit,box[0]+box[2]/2,box[1]+box[3]/2))
    return labels


def paired_section_diameters(chain, regions, candidates):
    """Find matching vertical diameters whose bars and endpoints agree with the section scale."""
    x,_,width,_ = chain['section_box']
    scale = chain['px_per_mm_estimated']
    horizontal,vertical = [_runs(regions,axis) for axis in (0,1)]
    labels = section_diameter_labels(candidates)
    bars = []
    for column,low,_,high in vertical:
        span = high-low
        if span<_LINE_MIN or not x<=column<=x+width:
            continue
        if not all(any(abs(line[1]-end)<=4 and line[0]-6<=column<=line[2]+6 for line in horizontal)
                   for end in (low,high)):
            continue
        found = {}
        for row,nominal,explicit,cx,cy in labels:
            if (8<=column-cx<=35 and abs(cy-(low+high)/2)<=max(13,.16*span)
                    and abs(span/nominal-scale)<=scale*_SCALE_TOLERANCE):
                old = found.get(nominal)
                if not old or explicit and not old[1]:
                    found[nominal] = (row,explicit)
        if len(found)==1:
            nominal,(row,explicit) = next(iter(found.items()))
            bars.append((column,low,high,nominal,row,explicit))
    pairs = []
    for left,right in product(bars,bars):
        a,lo,hi,nominal,row,explicit = left
        b,lo2,hi2,other,row2,explicit2 = right
        if b-a<width*.25 or other!=nominal or abs(lo-lo2)>4 or abs(hi-hi2)>4 or not (explicit or explicit2):
            continue
        pair = {'nominal_mm_candidate':nominal,'bars_px':[[a,lo,hi],[b,lo2,hi2]],
                'readings':[{'candidate_id':r['id'],'literal':r['text'],'source_box':r['box']} for r in (row,row2)]}
        if pair not in pairs:
            pairs.append(pair)
    return pairs[:4]

def exterior_section_dimension_mark(chain, observation, regions, candidates, source, side):
    """Locate a diameter bar by both extension lines of a hatched outer wall."""
    top,bottom = (row[1] for row in observation['walls_px'])
    anchor = observation['axial_interval_px'][side=='right']
    direction = 1 if side=='right' else -1
    horizontal,vertical = (_runs(regions,axis) for axis in (0,1))

    def linked(column, height):
        start,end = sorted((column,anchor))
        limit = start
        for left,_,right,_ in sorted(line for line in horizontal if abs(line[1]-height)<=2):
            if right < start-6:
                continue
            if left > limit+(12 if limit>start else 6):
                break
            limit = max(limit,right)
            if limit>=end-4:
                return True
        return False

    # Parallel dimension lines for the inside bore and other diameters have different endpoints.
    bars = {(column,low,high) for column,low,_,high in vertical
            if direction*(column-anchor)>=18 and abs(low-top)<=2 and abs(high-bottom)<=2
            and linked(column,low) and linked(column,high)}
    if len(bars)!=1:
        return None
    column,low,high = bars.pop()
    midpoint = (low+high)/2
    labels = []
    for row in candidates:
        box = row.get('box')
        if (row.get('angle') not in (90,270) or not isinstance(box,list) or len(box)!=4
                or not all(type(v) in (int,float) and isfinite(v) for v in box)):
            continue
        x,y,w,h = box
        if 8<=column-(x+w/2)<=35 and abs(y+h/2-midpoint)<=max(13,.10*(high-low)):
            labels.append(row)
    if not labels:
        return None
    hint = min(labels,key=lambda row:abs(row['box'][1]+row['box'][3]/2-midpoint))
    x,y,w,h = hint['box']
    if any(abs(row['box'][0]+row['box'][2]/2-x-w/2)>8 or
           abs(row['box'][1]+row['box'][3]/2-y-h/2)>8 for row in labels):
        return None
    # A local crop isolates the digits from long arrows and nearby tolerance text.
    left = max(0, floor(x)-4)
    first = max(0, floor(y)-8)
    right = min(column-4,ceil(x+w)+4,source['width'])
    last = min(ceil(y+h)+8,source['height'])
    if not (0<right-left<=256 and 0<last-first<=256):
        return None
    return {'bar_px':[column,low,high],'label_box':[left,first,right-left,last-first],
            'rotations':list(dict.fromkeys(90 if row['angle']==90 else -90 for row in labels)),
            'label_hint_id':hint.get('id'),
            'wall_endpoint_px':anchor,'px_per_mm_estimated':chain['px_per_mm_estimated']}


def focused_exterior_section_diameter(mark, candidates):
    """Read the nominal only when the local digits agree with the verified bar span."""
    _,low,high = mark['bar_px']
    scale = mark['px_per_mm_estimated']
    found = {}
    x,y,w,h = mark['label_box']
    for row in candidates:
        raw,box = row.get('text'),row.get('box')
        literal = raw.strip() if isinstance(raw,str) else ''
        if not _NOMINAL.fullmatch(literal) or not isinstance(box,list) or len(box)!=4:
            continue
        a,b,c,d = box
        if not all(type(n) in (int,float) and isfinite(n) for n in box) or min(c,d)<=0:
            continue
        if a<x-1 or b<y-1 or a+c>x+w+1 or b+d>y+h+1:
            continue
        nominal = float(literal.replace(',','.'))
        if nominal>0 and abs((high-low)/nominal-scale)<=scale*_SCALE_TOLERANCE:
            found[nominal] = {'literal':literal,'source_box':box}
    if len(found)!=1:
        return None
    nominal,reading = next(iter(found.items()))
    return {**{key:mark[key] for key in ('bar_px','label_hint_id','wall_endpoint_px','label_box','rotation_deg')},
            **reading,'nominal_mm_candidate':nominal,'reviewed':False}