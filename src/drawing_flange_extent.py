"""Cross-check a flange width on a raster section against its plan-view rim."""

from itertools import combinations
from math import ceil, floor
import re

from drawing_rounded_profile import rounded_end_rays, rounded_end_witness


def section_flange_window(step, source):
    if step['depth_axis_px']!='Y' or step['counterbore_side_in_pixels']!='at_min_pixel':
        return None
    left,right,top,shoulder=step['evidence_px']['seat']
    span=right-left
    if not 42<=span<=200:
        return None
    x=max(0,left-round(span*.52))
    y=max(0,top-round(span*.56))
    x1=min(source['width'],right+round(span*.52))
    y1=min(source['height'],shoulder-3)
    return [x,y,x1-x,y1-y]


def section_flange_mark(step, region):
    """Locate two outward walls, matching shoulders, and a spanning dimension bar."""
    if region.get('truncated'):
        return None
    inner_left,inner_right,top,_=step['evidence_px']['seat']
    seat_width=inner_right-inner_left
    horizontal=region.get('horizontal',())
    vertical=region.get('vertical',())
    marks=set()
    for l,r in combinations(sorted(vertical),2):
        left,y0,_,bottom=l
        right,y1,_,other_bottom=r
        span=right-left
        if (not left+7<=inner_left<inner_right<=right-7
                or abs(left+right-inner_left-inner_right)>5
                or max(y0,y1)>top+3 or abs(bottom-other_bottom)>3
                or not .20*seat_width<=bottom-top<=.90*seat_width):
            continue
        if not any(abs(y-top)<=3 and a<=left+2 and abs(b-right)<=4 for a,y,b,_ in horizontal):
            continue
        ledges=[]
        for wall,direction in ((left,1),(right,-1)):
            extent=[b if direction==1 else a for a,y,b,_ in horizontal
                    if abs(y-bottom)<=3 and abs((a if direction==1 else b)-wall)<=3
                    and 7<=(b-a)<=.30*seat_width]
            ledges.append(extent)
        if not all(ledges) or not any(abs(a+b-left-right)<=5 for a in ledges[0] for b in ledges[1]):
            continue
        bars=[line for line in horizontal if top-round(seat_width*.5)<=line[1]<=top-12
              and left-3<=line[0]<line[2]<=right+3]
        for y in sorted({line[1] for line in bars}):
            runs=sorted((a,b) for a,h,b,_ in bars if abs(h-y)<=1)
            end=left
            for a,b in runs:
                if a-end>max(4,span*.055):
                    break
                end=max(end,b)
            if end>=right-3:
                marks.add((left,right,y,bottom))
    if not marks:
        return None
    left,right,y,bottom=min(marks)
    if any(max(abs(a-left),abs(b-right),abs(h-y),abs(e-bottom))>3 for a,b,h,e in marks):
        return None
    center=(left+right)/2
    x0,x1=floor(center-26),ceil(center+26)
    return {'bar_px':[left,y,right],'section_top_y_px':top,'section_shoulder_y_px':bottom,
            'label_box':[x0,y-30,x1-x0,29]} if y>=30 and x0>=0 else None


def flange_width_reading(mark, readings, factor):
    x,y,w,h=mark['label_box']
    values={}
    for row in readings:
        text,box=row.get('text'),row.get('box')
        if not isinstance(text,str) or not isinstance(box,list) or len(box)!=4 or any(type(v) is not int for v in box):
            continue
        a,b,c,d=box
        if (row.get('angle')==0 and re.fullmatch(r'\d{1,4}(?:[.,]\d{1,3})?',text.strip())
                and x<=a<a+c<=x+w and y<=b<b+d<=y+h):
            values[float(text.replace(',','.'))]=row
    if len(values)!=1:
        return None
    nominal,row=next(iter(values.items()))
    left,_,right=mark['bar_px']
    if abs(nominal*factor-(right-left))>max(3,(right-left)*.025):
        return None
    return {**mark,'nominal_width_mm_candidate':nominal,'literal':row['text'],'source_box':row['box'],
            'thickness_mm_estimated':round((mark['section_shoulder_y_px']-mark['section_top_y_px'])/factor,2)}


def flange_rim_on_rounded_axis(step, rounded, width, factor, source):
    """Continue the axis from the rounded end through the measured flange bore."""
    center=[round(value) for value in step['center_in_round_view_px']]
    axis='XY'.index(rounded['axis'])
    first=rounded['center_px']
    direction=-rounded['outward']
    if (abs(first[1-axis]-center[1-axis])>4
            or direction*(center[axis]-first[axis])<width['nominal_width_mm_candidate']*factor/2):
        return None, []
    radius=width['nominal_width_mm_candidate']*factor/2
    rim={'center_px':center,'axis':rounded['axis'],'outward':direction,'radius_from_rails_px':radius}
    return rim,rounded_end_rays(rim,source,directions=((.970,-.230),(1,0),(.970,.230)),extension_px=7)


def flange_extent_result(width, rim, traces, rounded, factor):
    arc=rounded_end_witness(rim,traces,factor)
    if not arc:
        return None
    axis='XY'.index(rounded['axis'])
    endpoints=sorted((rounded['outside_extremum_px'][axis],arc['outside_extremum_px'][axis]))
    return {'flange_width':width,'axis':rounded['axis'],'rim_center_px':rim['center_px'],
            'rim_arc_samples_px':arc['arc_samples_px'],'extent_endpoints_px':endpoints,
            'extent_mm_estimated':round((endpoints[1]-endpoints[0])/factor,2),
            'rounded_end_px':rounded['outside_extremum_px'],'flange_end_px':arc['outside_extremum_px'],
            'reviewed':False}
