"""Bind vertical raster dimension marks to measured section and silhouette stations."""

import re
from math import isfinite


def vertical_extent_windows(step, flange, source):
    bottom=step.get('throat_diameter_witness',{}).get('exit_y_px')
    top=flange['section_top_y_px']
    x,y,w,h=step['section_box_px']
    if bottom is None or not y-3<=top<bottom<=y+h or bottom-top<80:
        return []
    span=bottom-top
    start=max(0,x-min(130,round(span*.4)))
    windows=[('base_height',[start,max(0,top-12),x+min(w,round(span*.67))-start,bottom-max(0,top-12)+12])]
    side_boxes=[]
    for side in source.get('layout_candidates',()):
        if (not isinstance(side,list) or len(side)!=4 or any(type(n) is not int for n in side)):
            continue
        sx,sy,sw,sh=side
        if (sx>=x+w+24 and sy-16<=top<=sy+25 and sy+sh-35<=bottom<=sy+sh+5 and sw>=60
                and sx+sw<=source['width'] and bottom+12<=source['height']):
            side_boxes.append(side)
    if len(side_boxes)==1:
        sx,_,sw,_=side_boxes[0]
        start=max(x+w+3,sx-min(115,round(span*.35)))
        side_box=[start,max(0,top-12),sx+sw-start,bottom-max(0,top-12)+12]
        windows.append(('overall_height',side_box))
        if flange.get('section_shoulder_y_px', top)>top+29:
            windows.append(('flange_thickness',side_box))
    return [(kind,box) for kind,box in windows if box[0]+box[2]<=source['width'] and box[1]+box[3]<=source['height']]


def vertical_extent_marks(kind, region, step, flange):
    """Find x of a dimension line joined to the designated silhouette levels."""
    if region.get('truncated'):
        return []
    bottom=step['throat_diameter_witness']['exit_y_px']
    top=flange['section_top_y_px']
    if kind=='flange_thickness':
        bottom=flange['section_shoulder_y_px']
    section_left=step['section_box_px'][0]
    vertical=region.get('vertical',())
    horizontal=region.get('horizontal',())
    marks=[]
    for x,start,_,end in vertical:
        for left,high,right,_ in horizontal:
            if not (abs(left-x)<=5 and high<bottom-29 and right-x>=34):
                continue
            if kind!='base_height' and abs(high-top)>3:
                continue
            if kind=='base_height' and high<top+35:
                continue
            for a,low,b,_ in horizontal:
                if abs(a-x)>5 or abs(low-bottom)>2 or b-x<34:
                    continue
                if kind=='base_height':
                    anchored=any(section_left-3<=wall<=section_left+27 and x+28<=wall<=min(right,b)-4
                                 and abs(first-high)<=4 and abs(last-low)<=4
                                 for wall,first,_,last in vertical)
                else:
                    anchored=all(any(abs(wall-edge)<=4 and first-3<=level<=last+3 and last-first>=12
                                     for wall,first,_,last in vertical)
                                 for edge,level in ((right,high),(b,low)))
                if not anchored or min(end,low)-max(start,high)<min(30,(low-high)*.24):
                    continue
                if not any(max(abs(x-n),abs(high-a),abs(low-b))<=3 for n,a,b in marks):
                    marks.append((x,high,low))
    return marks[:4] if len(marks)<=4 else []


def vertical_arrow_boxes(bar,source):
    x,top,bottom=bar
    boxes=[[x-9,top-3,19,24],[x-9,bottom-20,19,24]]
    return boxes if all(a>=0 and b>=0 and a+w<=source['width'] and b+h<=source['height']
                        for a,b,w,h in boxes) else []


def vertical_extent_arrows(bar, boxes, regions):
    masks={tuple(region['box']):region.get('glyph_rows',[]) for region in regions if not region.get('truncated')}
    x,top,bottom=bar
    if len(boxes)!=2:
        return False
    for direction,tip,box in zip((1,-1),(top,bottom),boxes):
        mask=masks.get(tuple(box),[])
        if len(mask)!=box[3]:
            return False
        center=x-box[0]
        widths=[((mask[tip-box[1]+direction*delta]>>(center-5))&2047).bit_count()
                for delta in range(1,19)]
        if min(widths[2:11])==0 or sum(width<=4 for width in widths[:7])<5 or sum(width>=5 for width in widths[8:])<3:
            return False
    return True


def vertical_label_crops(bar):
    x,top,bottom=bar
    mid=round((top+bottom)/2)
    if x<30:
        return []
    return [([x-25,mid-9,17,18],None),([x-29,mid-16,29,32],90)]


def vertical_extent_nominal(bar, readings, factor):
    span=bar[2]-bar[1]
    found={}
    for box,rows in readings:
        x,y,w,h=box
        for row in rows:
            text,bounds=row.get('text'),row.get('box')
            if (row.get('angle') not in (90,270) or not isinstance(text,str)
                    or not re.fullmatch(r'\d{1,4}(?:[.,]\d{1,3})?',text.strip())
                    or not isinstance(bounds,list) or len(bounds)!=4
                    or any(type(n) not in (int,float) or not isfinite(n) for n in bounds)):
                continue
            a,b,c,d=bounds
            if not x-1<=a<a+c<=x+w+1 or not y-1<=b<b+d<=y+h+1:
                continue
            value=float(text.replace(',','.'))
            if abs(value*factor-span)<=max(2.5,span*.012):
                found[value]=row
    if len(found)!=1:
        return None
    nominal,row=next(iter(found.items()))
    return {'bar_px':list(bar),'nominal_mm_candidate':nominal,'source_box':row['box'],'literal':row['text'],'reviewed':False}
