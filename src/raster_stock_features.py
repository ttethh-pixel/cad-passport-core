"""Read independently supported extensions of centered raster stock."""
from itertools import combinations, groupby
from statistics import mean

from raster_stock_prototype import close, diameter_reading, slab
from support_build import SupportSpec

LABELS={'notches':'два торцевых выреза','ribs':'два ребра',
        'bores':'ступенчатый осевой канал','slot':'верхний паз'}


def _symmetric_spans(lines, cx, width, scale):
    for left,right in combinations(sorted(lines),2):
        if (close((left[0]+right[0])/2,cx) and close(left[1],right[1]) and close(left[2],right[2])
                and 8<(right[0]-left[0])*scale<width-2):
            yield left,right


def _ink_row(gray,left,right,y):
    if right-left<8:
        return False
    return sum(gray.getpixel((x,y))<185 for x in range(left,right))>=.75*(right-left)


def _notches(gray,plan,cx,cy,left,right,scale):
    walls=[(x,y0,y1) for x,y0,_,y1 in plan['vertical']
           if left+10<x<right-10 and y0<cy<y1 and abs(x-cx)>.23*(right-left)]
    matches=set()
    for l,r in combinations(sorted(walls),2):
        if not close((l[0]+r[0])/2,cx):
            continue
        levels=[]
        for (x,start,end),edge in ((l,left),(r,right)):
            levels.append({line_y for x0,line_y,x1,_ in plan['horizontal']
                           if start-3<=line_y<=end+3 and abs(line_y-cy)>10
                           and x0<=min(x,edge)+4 and x1>=max(x,edge)-4
                           and x1-x0<.4*(right-left)})
        common={y for y in levels[0] if r[1]-3<=y<=r[2]+3 and (
                any(close(y,yy,2) for yy in levels[1]) or
                any(_ink_row(gray,r[0]+2,right-2,yy) for yy in range(y-2,y+3)))}
        for upper,lower in combinations(sorted(common),2):
            if close((upper+lower)/2,cy) and upper<cy<lower and lower-upper>20:
                matches.add((round(mean((l[0]-left,right-r[0]))*scale),round((lower-upper)*scale),l[0],r[0]))
    return next(iter(matches)) if len(matches)==1 else None


def _ribs(gray,front,notches,cx,cy,radius,top,base_top,base_bottom,scale,candidates):
    _,_,left,right=notches
    ink=[y for y in range(round(cy-radius*.3),round(cy+radius*.3))
         if _ink_row(gray,left+2,cx-radius-2,y) and _ink_row(gray,cx+radius+2,right-2,y)]
    levels=[mean(row for _,row in group) for _,group in groupby(enumerate(ink),lambda pair:pair[1]-pair[0])]
    pairs={(a,b) for a,b in combinations(levels,2) if 7<=b-a<=radius*.45 and close((a+b)/2,cy)}
    if len(pairs)!=1:
        return None
    y0,y1=next(iter(pairs))
    tips=(min((row[0] for row in front['vertical'] if close(row[0],cx-radius) and close(row[1],top)),default=cx-radius),
          max((row[0] for row in front['vertical'] if close(row[0],cx+radius) and close(row[1],top)),default=cx+radius))
    fit=[]
    for foot,tip in zip((left,right),tips):
        scores=[(sum(255-gray.getpixel((round(foot+(tip-foot)*i/100),round(base_top+(y-base_top)*i/100)))
                     for i in range(18,91)),y) for y in range(top+3,base_top-11)]
        if not scores:
            return None
        score,point=max(scores)
        if score<73*130:
            return None
        fit.append(point)
    if not close(*fit,6):
        return None
    offset=(mean(fit)-top)*scale
    witnesses={n for group in candidates for row in group['readings'] if (n:=diameter_reading(row))
               and tips[1]+3<group['box'][0]<right+6 and top<=group['box'][1]<mean(fit)
               and close(n,offset,1.8)}
    offset=next(iter(witnesses)) if len(witnesses)==1 else round(offset)
    return round((y1-y0)*scale),round((base_bottom-top)*scale)-offset


def _slot(plan,front,side,cx,cy,radius,top,base_bottom,scale):
    walls=[(x,y0,y1) for x,y0,_,y1 in front['vertical'] if abs(x-cx)<radius*.65 and y0<=top+4 and y1>top+12]
    matches=set()
    for l,r in _symmetric_spans(walls,cx,radius*scale*2,scale):
        floor=round(mean((l[2],r[2])))
        if not any(close(y,floor) and close(x0,l[0]) and close(x1,r[0]) for x0,y,x1,_ in front['horizontal']):
            continue
        if not any(close(y,floor) for _,y,_,_ in side['horizontal']):
            continue
        if all(any(close(x,w[0]) and (w[3]<cy-7 if direction<0 else w[1]>cy+7)
                   for w in plan['vertical']) for x in (l[0],r[0]) for direction in (-1,1)):
            matches.add((round((r[0]-l[0])*scale),round((base_bottom-floor)*scale)))
    return next(iter(matches)) if len(matches)==1 else None


def _bores(circles,front,side,cx,cy,radius,top,base_top,base_bottom,scale,side_stock):
    inner=sorted({c['radius_px'] for c in circles if c['exact_samples']>=42 and close(c['center_px'][0],cx)
                  and close(c['center_px'][1],cy) and 7<=c['radius_px']<radius*.82})
    if len(inner)!=2:
        return None,None
    inner,outer=inner
    center=mean(side_stock[:2])
    if not any(close(x,center+sign*inner) and close(bottom,base_bottom) and upper<base_top-4
               for x,upper,_,bottom in side['vertical'] for sign in (-1,1)):
        return None,None
    shoulders={y for x0,y,x1,_ in side['horizontal']
               if top+12<y<base_top-6 and
               ((close(x0,center) and close(x1,center+outer)) or
                (close(x1,center) and close(x0,center-outer)))
               and any(close(x,center+sign*outer) and close(end,y) and upper<y-12
                       for x,upper,_,end in side['vertical'] for sign in (-1,1))}
    shoulders={y for y in shoulders if any(close(row[1],y) for row in front['horizontal'])}
    diameters=(round(2*inner*scale),round(2*outer*scale))
    return diameters,round((shoulders.pop()-top)*scale) if len(shoulders)==1 else None


def stock_extensions(gray,plan,front,side,side_stock,bounds,circle,top,base_top,base_bottom,scale,candidates,spec):
    cx,cy=circle['center_px']
    radius=circle['radius_px']
    left,_,right,_=bounds
    x,y,base,diameter,height=(spec[k] for k in ('length','width','thickness','diameter','height'))
    geometry={'base_xyz_mm':[x,y,base],'tower_diameter_mm':diameter,'tower_top_z_mm':height}
    stages=[]
    pending=None
    notches=_notches(gray,plan,cx,cy,left,right,scale)
    if notches:
        depth,width,*_=notches
        back=x/2-depth
        if 0<depth<x/2 and 0<width<y and back>diameter/2:
            geometry['notch_xy_mm']=[depth,width]
            stages.append('notches')
            ribs=_ribs(gray,front,notches,cx,cy,radius,top,base_top,base_bottom,scale,candidates)
            if ribs and 0<ribs[0]<width and base<ribs[1]<height:
                geometry.update(rib_thickness_mm=ribs[0],rib_outer_x_mm=back,
                                rib_upper_x_mm=diameter/2,rib_upper_z_mm=ribs[1])
                stages.append('ribs')
    slot=_slot(plan,front,side,cx,cy,radius,top,base_bottom,scale)
    if slot and 0<slot[0]<diameter and base<slot[1]<height:
        geometry.update(slot_width_mm=slot[0],slot_floor_z_mm=slot[1])
        stages.append('slot')
    bore,depth=_bores(plan['circles'],front,side,cx,cy,radius,top,base_top,base_bottom,scale,side_stock)
    if bore and 0<bore[0]<bore[1]<diameter and ('slot' not in stages or slot[0]<bore[1]):
        geometry.update(through_bore_mm=bore[0],counterbore_diameter_mm=bore[1])
        if depth and base<height-depth<geometry.get('slot_floor_z_mm',height):
            geometry['counterbore_depth_mm']=depth
            stages.append('bores')
        else:
            pending='counterbore_depth_mm'
    return {'geometry':geometry,'stages':stages,'pending':pending}


def extension_spec(extensions):
    geometry=extensions['geometry']
    sources={key:'Обмер согласованных проекций и разрезов исходного чертежа.'
             for key in ('bounds','base_end_notches','tower','two_ribs','through_bore','counterbore','slot')}
    return SupportSpec(geometry,sources)
