"""Candidate coaxial bore steps supported by a second raster projection."""

from itertools import combinations
from math import ceil, floor, isfinite
import re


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


_DIAMETER_MARK = re.compile(r'([Øø⌀ФΦф#])(\d{1,4}(?:[.,]\d{1,3})?)')


def internal_bore_bar(step, region, width, height):
    """Bind an interior horizontal dimension bar to both walls of a vertical seat."""
    if step['depth_axis_px'] != 'Y':
        return None
    left, right, top, bottom = step['evidence_px']['seat']
    span = right - left
    if span < 35 or bottom - top < 28:
        return None
    lines = [line for line in region.get('horizontal', ())
             if top + 14 <= line[1] <= bottom - 9
             and left - 4 <= line[0] < line[2] <= right + 4]
    bars = []
    for y in sorted({line[1] for line in lines}):
        runs = sorted((max(left, a), min(right, b)) for a, h, b, _ in lines if abs(h - y) <= 1)
        if not runs or runs[0][0] > left + 4 or max(b for _, b in runs) < right - 4:
            continue
        coverage = 0
        end = left
        for a, b in runs:
            if a - end > max(9, span * .22):
                break
            coverage += max(0, b - max(a, end))
            end = max(b, end)
        if end >= right - 4 and coverage >= .70 * span:
            bars.append(y)
    if not bars or bars[-1] - bars[0] > 2:
        return None
    y = round(sum(bars) / len(bars))
    center = (left + right) / 2
    x0 = max(left + 4, floor(center - min(26, .30 * span)))
    x1 = min(width, right - 4, ceil(center + min(32, .36 * span)))
    y0 = max(0, y - min(30, round(span * .36)))
    y1 = min(height, y - 1)
    if x1 - x0 < 16 or y1 - y0 < 12:
        return None
    return {'bar_px': [left,y,right], 'label_box': [x0,y0,x1-x0,y1-y0]}


def bore_dimension_nominal(mark, candidates, estimated):
    """Keep the literal OCR and require agreement with the independently measured bore."""
    x, y, width, height = mark['label_box']
    readings = {}
    for row in candidates:
        literal, box = row.get('text'), row.get('box')
        if (row.get('angle') != 0 or not isinstance(literal,str)
                or not isinstance(box,list) or len(box) != 4
                or any(type(value) is not int for value in box)):
            continue
        a, b, w, h = box
        if (min(w,h) <= 0 or a < x or b < y or a+w > x+width or b+h > y+height
                or b+h < y+height-9):
            continue
        match = _DIAMETER_MARK.fullmatch(literal.strip())
        if match:
            nominal = float(match[2].replace(',','.'))
            if nominal > 0:
                readings[nominal] = (literal,box)
    if len(readings) != 1:
        return None
    nominal, (literal, box) = next(iter(readings.items()))
    if abs(nominal-estimated) > max(.4, estimated*.025):
        return None
    return {**mark,'literal':literal,'source_box':box,'nominal_mm_candidate':nominal,'reviewed':False}


def throat_dimension_window(step, region, width, height):
    """Locate the lower exit where both measured bore walls touch a common face."""
    if step['depth_axis_px']!='Y' or step['counterbore_side_in_pixels']!='at_min_pixel':
        return None
    left,right,_,end=step['evidence_px']['throat']
    span=right-left
    if not 38<=span<=160:
        return None
    faces=[]
    for a,y,b,_ in region.get('horizontal',()):
        if not (end-3<=y<=end+span and a<=left-7 and b>=right+7):
            continue
        if all(any(abs(x-wall)<=2 and top<=y-12 and bottom>=y-2
                   for x,top,_,bottom in region.get('vertical',())) for wall in (left,right)):
            faces.append(y)
    if not faces or max(faces)-min(faces)>2:
        return None
    face=round(sum(faces)/len(faces))
    x=max(0,left-5)
    y=face+max(14,round(span*.25))
    x1=min(width,right+6)
    y1=min(height,face+min(84,round(span*.80))+1)
    return {'face_y_px':face,'walls_px':[left,right],'box':[x,y,x1-x,y1-y]} if y1>y else None


def throat_dimension_marks(window, region, source):
    left,right=window['walls_px']
    face=window['face_y_px']
    span=right-left
    by_row=[]
    for start,y,end,_ in region.get('horizontal',()):
        if end-start>=.45*span and (
            abs(start-left)<=3 and left<end<=right+3 or abs(end-right)<=3 and left-3<=start<right
        ):
            by_row.append(y)
    if not by_row or max(by_row)-min(by_row)>2:
        return None
    y=round(sum(by_row)/len(by_row))
    # Each crop has at most 24 pixels per side, which enables native glyph masks.
    arrows=[[left-4,y-8,24,16],[right-19,y-8,24,16]]
    ext_height=min(24,y-face-9)
    extensions=[[x-5,face+5,11,ext_height] for x in (left,right)]
    center=(left+right)/2
    x0=max(left+4,floor(center-min(26,.36*span)))
    x1=min(right-4,ceil(center+min(32,.37*span)))
    label=[x0,y-min(29,y-face-3),x1-x0,min(29,y-face-3)-1]
    if ext_height<10 or any(a<0 or b<0 or a+w>source['width'] or b+h>source['height']
                            for a,b,w,h in [*arrows,*extensions,label]):
        return None
    return {'bar_px':[left,y,right],'exit_y_px':face,'label_box':label,
            'arrows':arrows,'extensions':extensions}


def horizontal_dimension_arrows(bar, boxes, regions, *, on_wall=False):
    masks={tuple(row['box']):row.get('glyph_rows',[]) for row in regions if not row.get('truncated')}
    left,y,right=bar
    if len(boxes)!=2:
        return False
    for wall,direction,arrow in zip((left,right),(1,-1),boxes):
        arrow_mask=masks.get(tuple(arrow),[])
        if len(arrow_mask)!=arrow[3]:
            return False
        widths=[]
        for dx in range(18):
            bit=1<<(wall+direction*dx-arrow[0])
            widths.append(sum(bool(row&bit) for row in arrow_mask[y-arrow[1]-4:y-arrow[1]+5]))
        narrow,shoulder=widths[3:8],widths[8:]
        tapered=(min(narrow)<=4 and max(narrow)<=6 and max(shoulder)>=min(narrow)+2
                 if on_wall else max(narrow)<=4)
        if min(widths[1:13])==0 or not tapered or sum(n>=5 for n in shoulder)<3:
            return False
    return True


def throat_dimension_arrows(mark, regions):
    """Check two tapering arrowheads and two separate extension lines."""
    if not horizontal_dimension_arrows(mark['bar_px'],mark['arrows'],regions):
        return False
    masks={tuple(row['box']):row.get('glyph_rows',[]) for row in regions if not row.get('truncated')}
    for extension in mark['extensions']:
        mask=masks.get(tuple(extension),[])
        if len(mask)!=extension[3] or sum(bool(row&0b1110000) for row in mask)<.80*len(mask):
            return False
    return len(mark['extensions'])==2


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

def section_end_wall_crops(chain, width, height):
    """Read disjoint end windows around corroborated dimension bars of an axial section."""
    dimensions = chain.get('dimensions', ())
    pairs = chain.get('paired_diameters', ())
    # Competing diameters need distinct axial datums before they can be placed.
    if not dimensions or len(pairs) != 1:
        return []
    left, _, right = max(dimensions, key=lambda row: row['nominal_mm_candidate'])['bar_px']
    first, second = pairs[0]['bars_px']
    span = min(first[2]-first[1], second[2]-second[1])
    inset = min(round(span*.42), (right-left)//3)
    if inset < 20:
        return []
    margin = round(span*.17)
    windows = []
    for start, end, (_, top, bottom) in (
            (left-4, left+inset, first), (right-inset, right+4, second)):
        x, y = max(0, start), max(0, top-margin)
        a, b = min(width, end), min(height, bottom+margin)
        if a <= x or b <= y:
            return []
        windows.append([x, y, a-x, b-y])
    return windows


def section_end_wall_evidence(chain, windows, regions):
    """Associate one corroborated reading with each independently observed wall span."""
    if len(windows) != 2:
        return []
    pair, = chain['paired_diameters']
    result = []
    for side, window, (_, top, bottom), reading in zip(
            ('at_min_pixel', 'at_max_pixel'), windows, pair['bars_px'], pair['readings']):
        region = next((row for row in regions if row['box'] == window), None)
        if not region:
            continue
        rows = region.get('horizontal', ())
        minimum_overlap = max(12, min(window[2]//4, 35))
        walls = [(lo, hi) for lo in rows for hi in rows
                 if abs(lo[1]-top) <= 4 and abs(hi[1]-bottom) <= 4
                 and min(lo[2], hi[2])-max(lo[0], hi[0]) >= minimum_overlap]
        if not walls:
            continue
        exact = min(abs(lo[1]-top)+abs(hi[1]-bottom) for lo, hi in walls)
        best = [(lo, hi) for lo, hi in walls if abs(lo[1]-top)+abs(hi[1]-bottom) == exact]
        intervals = {(max(lo[0], hi[0]), min(lo[2], hi[2])) for lo, hi in best}
        if len(intervals) != 1:
            continue
        low, high = best[0]
        result.append({'side_in_pixels': side, 'box': window, 'walls_px': [low, high],
                       'nominal_mm_candidate': pair['nominal_mm_candidate'],
                       'reading': reading, 'reviewed': False})
    return result

def section_web_boundary_windows(chain, ends):
    """Find two stations between the observed end walls, with a common axial datum."""
    if [row['side_in_pixels'] for row in ends] != ['at_min_pixel', 'at_max_pixel']:
        return []
    after = min(line[2] for line in ends[0]['walls_px'])
    before = max(line[0] for line in ends[1]['walls_px'])
    top = max(end['walls_px'][0][1] for end in ends)
    bottom = min(end['walls_px'][1][1] for end in ends)
    candidates = [row['bar_px'] for row in chain['dimensions'] if after < row['bar_px'][0] < before]
    pairs = [(a,b) for a,b in combinations(sorted(candidates),2)
             if abs(a[2]-b[2]) <= 3 and b[0]-a[0] >= 20]
    if len(pairs) != 1 or bottom-top < 60:
        return []
    (a,b), = pairs
    radius = min(9, (b[0]-a[0])//3)
    if a[0]-radius <= after or b[0]+radius >= before:
        return []
    return [[x-radius,top+8,2*radius+1,bottom-top-16] for x in (a[0],b[0])]


def section_web_boundaries(windows, regions):
    boundaries = []
    for box in windows:
        region = next((row for row in regions if row['box']==box), {})
        midpoint = box[1]+box[3]/2
        candidates = [line for line in region.get('vertical', ())
                      if line[1] < midpoint < line[3] and line[3]-line[1] >= box[3]*.40]
        if len(candidates) != 1:
            return []
        boundaries.extend(candidates)
    return boundaries


def section_web_comparison_windows(boundaries):
    if len(boundaries) != 2:
        return []
    first,second = boundaries
    left,right = first[0],second[0]
    width = right-left-4
    top,bottom = max(first[1],second[1]),min(first[3],second[3])
    trim = max(5,(bottom-top)//16)
    if width < 12 or bottom-top-2*trim < 35 or left < width:
        return []
    return [[x,top+trim,width,bottom-top-2*trim]
            for x in (left-width-2,left+2,right+2)]


def section_web_evidence(chain, boundaries, windows, regions):
    """Witness material only with repeated hatch inside and quiet controls on both sides."""
    by_box = {tuple(region['box']):region.get('parallel_diagonal_runs') for region in regions}
    counts = [by_box.get(tuple(window)) for window in windows]
    if len(counts) != 3 or any(count is None for count in counts):
        return None
    outside_left,inside,outside_right = counts
    dominant,other = sorted(inside, reverse=True)
    if dominant < 6 or other > dominant/3 or max(outside_left+outside_right) > dominant/3:
        return None
    return {'boundary_lines_px':boundaries,'comparison_windows':windows,'diagonal_counts':counts,
            'spacing_mm_estimated':round((boundaries[1][0]-boundaries[0][0])/chain['px_per_mm_estimated'],2),
            'reviewed':False}

def radial_hatch_kind(counts):
    """Classify a wall only when opposing strips independently witness material."""
    if len(counts) != 4 or any(score is None for score in counts):
        return None
    upper_outer,upper_inner,lower_inner,lower_outer = counts
    for expected,(first,second),(control1,control2) in (
            ('bore_wall',(upper_outer,lower_outer),(upper_inner,lower_inner)),
            ('outer_wall',(upper_inner,lower_inner),(upper_outer,lower_outer))):
        for direction in (0,1):
            strength = min(first[direction],second[direction])
            if strength >= 4 and max(first[1-direction],second[1-direction],*control1,*control2) <= strength/3:
                return expected
    return None

def section_neck_candidate(wall, region, chain, candidates):
    """Separate a short inward step from the radial dimension line beside it."""
    from drawing_scale import section_diameter_labels

    wide_top,wide_bottom = wall['walls_px']
    ymin,ymax = wide_top[1],wide_bottom[1]
    first_side = wall['side_in_pixels']=='at_min_pixel'
    entry = max(wide_top[2],wide_bottom[2]) if first_side else min(wide_top[0],wide_bottom[0])
    scale = chain['px_per_mm_estimated']
    horizontal = region.get('horizontal', ())
    vertical = region.get('vertical', ())
    labels = section_diameter_labels(candidates)
    choices = {}
    for top,bottom,start,stop in _parallel_pairs(horizontal,0):
        if top-ymin < 6 or ymax-bottom < 6 or abs(top+bottom-ymin-ymax) > 5:
            continue
        tip = stop if first_side else start
        near = start if first_side else stop
        length = tip-entry if first_side else entry-tip
        if length < 12 or abs(near-entry) > 45:
            continue
        if not _shoulders(vertical,0,entry,(ymin,ymax),(top,bottom)):
            continue
        far = [line[0] for line in vertical
               if abs(line[0]-tip) <= 3 and line[1] <= top+3 and line[3] >= bottom-3]
        if len(far) != 1:
            continue
        for bar,bar_top,_,bar_bottom in vertical:
            if not start-4<=bar<=stop+4 or (bar>=entry if first_side else bar<=entry):
                continue
            if abs(bar_top-top)>4 or abs(bar_bottom-bottom)>4:
                continue
            for row,nominal,explicit,cx,cy in labels:
                if (explicit and 8<=bar-cx<=35 and abs(cy-(top+bottom)/2)<=max(13,.16*(bottom-top))
                        and abs((bottom-top)/scale-nominal)<=.025*nominal):
                    key = (entry,far[0],nominal,row['id'])
                    choices[key] = {'side_in_pixels':wall['side_in_pixels'],
                                    'axial_interval_px':sorted((entry,far[0])),
                                    'walls_y_px':[top,bottom],'bar_px':[bar,bar_top,bar_bottom],
                                    'nominal_mm_candidate':nominal,
                                    'reading':{'candidate_id':row['id'],'literal':row['text'],'source_box':row['box']},
                                    'reviewed':False}
    return next(iter(choices.values())) if len(choices)==1 else None

def axial_inner_intervals(chain, walls, web=None, measured=()):
    """Collect witnessed intervals from left to right without filling the unobserved spans."""
    datum = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])
    start,_,end = datum['bar_px']
    scale = chain['px_per_mm_estimated']
    if start >= end or not isfinite(scale) or scale <= 0:
        return None
    min_span = 6
    intervals = []

    def include(lo,hi,kind,reading=None,diameter=None):
        lo,hi = max(start,lo),min(end,hi)
        if hi-lo < min_span:
            return
        interval = {'kind':kind,'axial_interval_px':[lo,hi]}
        if reading is not None:
            interval.update(candidate_id=reading['candidate_id'],nominal_mm_candidate=diameter)
        intervals.append(interval)

    for wall in walls:
        if wall.get('radial_hatch',{}).get('kind')!='bore_wall':
            continue
        upper,lower = wall['walls_px']
        include(max(upper[0],lower[0]),min(upper[2],lower[2]),
                'bore_walls',wall['reading'],wall['nominal_mm_candidate'])
        neck = wall.get('adjacent_short_step')
        if neck:
            include(*neck['axial_interval_px'],'short_step',neck['reading'],neck['nominal_mm_candidate'])
    for wall in measured:
        if wall.get('radial_hatch',{}).get('kind')!='bore_wall':
            continue
        upper,lower = wall['walls_px']
        before = len(intervals)
        include(max(upper[0],lower[0]),min(upper[2],lower[2]),'raster_bore_walls')
        if len(intervals)>before:
            intervals[-1]['diameter_mm_estimated'] = round((lower[1]-upper[1])/scale,2)
    if web:
        left,right = (line[0] for line in web['boundary_lines_px'])
        include(left,right,'hatched_material')
    if not intervals:
        return None

    # Keep even thin unsampled gaps. Build validation cannot assume they share either diameter.
    ordered = sorted(intervals,key=lambda row:row['axial_interval_px'])
    gaps = []
    cursor = start
    for row in ordered:
        lo,hi = row['axial_interval_px']
        if lo < cursor:
            return None
        if lo > cursor:
            gaps.append([cursor,lo])
        cursor = hi
    if cursor < end:
        gaps.append([cursor,end])

    def convert(pixels):
        return [round((x-start)/scale,2) for x in pixels]

    for row in ordered:
        row['axial_interval_mm_estimated'] = convert(row['axial_interval_px'])
    return {'datum_candidate_id':datum['candidate_id'],'axial_domain_px':[start,end],
            'axial_domain_mm_estimated':convert([start,end]),'observations':ordered,
            'unsampled_axial_intervals_px':gaps,'unsampled_axial_intervals_mm_estimated':[convert(gap) for gap in gaps],
            'reviewed':False}

def bind_wall_endpoints(intervals, stations):
    """Attach dimensional station evidence without extending a measured interval."""
    if (not intervals or not stations or intervals['datum_candidate_id']!=stations['datum_candidate_id']
            or stations['conflicts']):
        return
    for wall in intervals['observations']:
        matches = {}
        for side,pixel in zip(('start','end'),wall['axial_interval_px']):
            candidates = [(station,anchor) for station in stations['stations']
                          for anchor in station['x_candidates_px'] if abs(pixel-anchor)<=4]
            if len(candidates)==1:
                station,anchor = candidates[0]
                matches[side] = {'witness_x_px':anchor,'delta_px':pixel-anchor,
                                 'z_mm_from_left':station['z_mm_from_left'],
                                 'candidate_ids':station['candidate_ids']}
        if matches and (len(matches)==1 or matches['start']['z_mm_from_left']<matches['end']['z_mm_from_left']):
            wall['axial_endpoint_witnesses'] = matches


def section_gap_wall_candidates(region, axis_y, *, minimum_span=0):
    """Offer long, coaxial pairs in the gap. An independent hatch read must classify them."""
    candidates = []
    for top,bottom,start,end in _parallel_pairs(region.get('horizontal',()),0):
        if abs((top+bottom)/2-axis_y)>3 or end-start < 36 or bottom-top<=minimum_span:
            continue
        candidates.append({'walls_px':[[start,top,end,top],[start,bottom,end,bottom]]})
    ranked = sorted(candidates,key=lambda row:row['walls_px'][0][0]-row['walls_px'][0][2])
    kept = []
    for proposal in ranked:
        upper,lower = proposal['walls_px']
        if any(abs(upper[1]-a[1])<=4 and abs(lower[1]-b[1])<=4 for a,b in kept):
            continue
        kept.append((upper,lower))
        if len(kept)==3:
            break
    return [{'walls_px':[a,b]} for a,b in kept]

def section_exterior_windows(chain, ends):
    """Cover the outside of the observed end bores without widening the axial domain."""
    if [row['side_in_pixels'] for row in ends]!=['at_min_pixel','at_max_pixel']:
        return []
    sx,sy,sw,sh = chain['section_box']
    left,_,right = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])['bar_px']
    top = min(row['walls_px'][0][1] for row in ends)
    bottom = max(row['walls_px'][1][1] for row in ends)
    margin = round((bottom-top)*.48)
    x0,x1 = max(sx,left-4),min(sx+sw,right+4)
    y0,y1 = max(sy,top-margin),min(sy+sh,bottom+margin)
    midpoint = (left+right)//2
    overlap = (right-left)//5
    return [[a,y0,b-a,y1-y0] for a,b in ((x0,midpoint+overlap),(midpoint-overlap,x1))
            if x0<=a<b<=x1 and y1>y0]


def axial_exterior_intervals(chain, confirmed):
    """Report locally witnessed exterior spans and leave other stations open."""
    datum = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])
    left,_,right = datum['bar_px']
    scale = chain['px_per_mm_estimated']
    spans = []
    for wall in confirmed:
        if wall.get('radial_hatch',{}).get('kind')!='outer_wall':
            continue
        top,bottom = wall['walls_px']
        start,end = max(left,top[0],bottom[0]),min(right,top[2],bottom[2])
        if end-start>=20:
            spans.append((top[1],bottom[1],start,end))
    if not spans:
        return None
    merged = []
    for top,bottom,start,end in sorted(spans):
        previous = merged[-1] if merged else None
        if previous and (top,bottom)==previous[:2] and start<=previous[3]:
            merged[-1] = (top,bottom,previous[2],max(end,previous[3]))
        else:
            merged.append((top,bottom,start,end))
    observed = [{'axial_interval_px':[start,end],
                 'axial_interval_mm_estimated':[round((point-left)/scale,2) for point in (start,end)],
                 'diameter_mm_estimated':round((bottom-top)/scale,2),
                 'walls_px':[[start,top,end,top],[start,bottom,end,bottom]]}
                for top,bottom,start,end in merged]
    observed.sort(key=lambda item:item['axial_interval_px'])
    pending = []
    cursor = left
    for span in observed:
        start,end = span['axial_interval_px']
        if start>cursor:
            pending.append([cursor,start])
        cursor = max(cursor,end)
    if cursor<right:
        pending.append([cursor,right])
    return {'datum_candidate_id':datum['candidate_id'],'observations':observed,
            'unsampled_axial_intervals_px':pending,'reviewed':False}


def terminal_flange_span(chain, stations):
    """Locate a single dimensioned short interval ending at the axial datum face."""
    if (not stations or stations.get('conflicts') or
            chain.get('role_review',{}).get('geometry_role')!='axial_section'):
        return None
    datum = max(chain['dimensions'],key=lambda row:row['nominal_mm_candidate'])
    _,_,end = datum['bar_px']
    scale = chain['px_per_mm_estimated']
    connector = stations.get('short_connector')
    bars = [*chain['dimensions'],*stations.get('lower_bars',()),*([connector] if connector else [])]
    candidates = []
    for bar in bars:
        a,_,b = bar['bar_px']
        nominal = bar['nominal_mm_candidate']
        if abs(b-end)>3 or not 2<=nominal<=12 or abs((b-a)/scale-nominal)>max(.35,nominal*.04):
            continue
        matched = [[row for row in stations['stations'] if any(abs(anchor-pixel)<=3
                    for anchor in row['x_candidates_px'])] for pixel in (a,b)]
        if any(len(rows)!=1 for rows in matched):
            continue
        z0,z1 = (rows[0]['z_mm_from_left'] for rows in matched)
        if abs(z1-z0-nominal)<=.015 and abs(z1-datum['nominal_mm_candidate'])<=.015:
            witness = {'bar':bar,'axial_interval_px':[a,b],'axial_interval_mm':[z0,z1]}
            if witness not in candidates:
                candidates.append(witness)
    return candidates[0] if len(candidates)==1 else None


def terminal_flange_crops(chain, source, span, right_bore):
    if not span or right_bore.get('radial_hatch',{}).get('kind')!='bore_wall':
        return []
    x,y,w,h = chain['section_box']
    a,b = span['axial_interval_px']
    upper,lower = right_bore['walls_px']
    if any(abs(edge[2]-b)>4 for edge in (upper,lower)):
        return []
    top,bottom = upper[1],lower[1]
    width = b-a
    left,right = max(0,x,a-width),min(source['width'],x+w,b+width)
    margin = round((bottom-top)*.64)
    radial = [(max(0,y,top-margin),top+2),
              (bottom-2,min(source['height'],y+h,bottom+margin))]
    return [[left,start,right-left,end-start] for start,end in radial
            if right-left>width and end-start>width]


def terminal_flange_caps(span, right_bore, crops, regions):
    """Confirm opposing shoulders at both sides of the same axial interval."""
    if len(crops)!=2:
        return None
    by_box = {tuple(region['box']):region for region in regions if not region.get('truncated')}
    a,b = span['axial_interval_px']
    top,bottom = (row[1] for row in right_bore['walls_px'])
    sides = []
    for index,box in enumerate(crops):
        region = by_box.get(tuple(box),{})
        cap_rows = []
        for cap in region.get('horizontal',()):
            if abs(cap[0]-a)>2 or abs(cap[2]-b)>2 or cap[1]!=cap[3]:
                continue
            if not (cap[1]>bottom+14 if index else cap[1]<top-14):
                continue
            # A dimension extension beside the contour cannot provide both links
            # back from a closed radial shoulder toward the section material.
            low,high = sorted((cap[1],cap[1]+(a-b if index else b-a)))
            if all(any(abs(edge[0]-x)<=2 and edge[1]<=low+2 and edge[3]>=high-2
                       for edge in region.get('vertical',())) for x in (a,b)):
                cap_rows.append(cap)
        if not cap_rows:
            return None
        sides.append((max if index else min)(cap_rows,key=lambda row:row[1]))
    if abs(sides[0][1]+sides[1][1]-top-bottom)>8:
        return None
    return {'thickness_mm_candidate':span['bar']['nominal_mm_candidate'],
            'axial_interval_mm':span['axial_interval_mm'],'dimension_bar_px':span['bar']['bar_px'],
            'ocr_candidate_id':span['bar']['candidate_id'],'source_box':span['bar']['source_box'],
            'opposing_shoulders_px':sides,'reviewed':False}


def short_axial_step_witness(chain, stations, walls):
    """Bind both ends of a measured neck to already linked axial stations."""
    role = chain.get('role_review') or {}
    if (role.get('geometry_role')!='axial_section' or not role.get('source_sha256')
            or stations.get('conflicts')):
        return None
    necks = [(wall,wall['adjacent_short_step']) for wall in walls
             if wall.get('side_in_pixels')=='at_min_pixel' and wall.get('adjacent_short_step')
             and wall.get('radial_hatch',{}).get('kind')=='bore_wall']
    if len(necks)!=1:
        return None
    parent,neck = necks[0]
    start,end = neck['axial_interval_px']
    matched = [[row for row in stations['stations']
                if any(abs(anchor-pixel)<=2 for anchor in row['x_candidates_px'])]
               for pixel in (start,end)]
    if any(len(choices)!=1 for choices in matched):
        return None
    first,last = (choices[0] for choices in matched)
    a,b = first['z_mm_from_left'],last['z_mm_from_left']
    span = b-a
    if not (0<span<=12 and abs((end-start)/chain['px_per_mm_estimated']-span)<=.35):
        return None
    upper,lower = neck['walls_y_px']
    return {'source_sha256':role['source_sha256'],'view_id':role['view_id'],
            'mouth_ocr_candidate_id':parent['reading']['candidate_id'],
            'diameter_reading':neck['reading'],'diameter_mm':neck['nominal_mm_candidate'],
            'axial_interval_mm':[a,b],'depth_mm':round(span,4),'depth_box':[start,upper,end-start,lower-upper],
            'start_station_candidates':first['candidate_ids'],'end_station_candidates':last['candidate_ids']}
