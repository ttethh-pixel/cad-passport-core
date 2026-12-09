"""Conservative rough stock for a slab and a centered circular boss on a raster drawing."""
from hashlib import sha256
from io import BytesIO
from itertools import combinations
from math import isfinite

from PIL import Image

from drawing_input import drawing_numeric_candidates, read_drawing_stroke_boxes
from plate_build import block_from_bounds, execute_solid


def close(a, b, tolerance=4):
    return abs(a-b)<=tolerance


def slab(view):
    """Find bottom edge and two outer vertical sides of a raised base in elevation."""
    edges=sorted(view['horizontal'],key=lambda line:line[1],reverse=True)
    for x0,y,x1,_ in edges:
        if x1-x0<40:
            continue
        walls=[(x,top) for x,top,_,bottom in view['vertical']
               if close(bottom,y) and 16<=y-top<.65*(x1-x0)]
        pairs=[(left,right) for left,right in combinations(sorted(walls),2)
               if close(left[1],right[1]) and left[0]>=x0-4 and right[0]<=x1+4
               and (right[0]-left[0])>=.73*(x1-x0)
               and any(close(edge[1],top) and edge[0]-4<=x<=edge[2]+4
                       for edge in view['horizontal'] for x,top in (left,right))]
        if pairs:
            left,right=max(pairs,key=lambda pair:pair[1][0]-pair[0][0])
            return left[0],right[0],round((left[1]+right[1])/2),y
    return None


def plan_bounds(view,front,center_y):
    left,right,_,_=front
    edges=[line for line in view['horizontal']
           if line[0]<=left+4 and close(line[2],right) and line[2]-line[0]>=right-left-4]
    pairs=[]
    for upper,lower in combinations(sorted(edges,key=lambda line:line[1]),2):
        y0,y1=upper[1],lower[1]
        if y1-y0<40 or not close((y0+y1)/2,center_y) or not close(lower[0],left):
            continue
        if all(any(close(x,line[0]) and line[1]-4<=y<=line[3]+4
                   for line in view['vertical']) for x in (left,right) for y in (y0,y1)):
            pairs.append((lower[0],y0,lower[2],y1))
    return pairs[0] if len(pairs)==1 else None

def dimension_anchor(gray,bounds,candidates):
    left,upper,_,lower=bounds
    mid=(upper+lower)/2
    matched=[]
    for group in candidates:
        reading=group['readings'][0]
        label=reading['text']
        if group['ambiguous'] or not label.isascii() or not label.isdecimal():
            continue
        nominal=int(label)
        x,y,w,h=group['box']
        if not 5<=nominal<=3000 or h<w or not 2<=left-x-w<=.5*(lower-upper):
            continue
        if abs(y+h/2-mid)>.18*(lower-upper):
            continue
        for col in range(round(x+w),left-4):
            # Check the two extension lines and the near-continuous thin dimension line.
            ink=lambda a,b:gray.getpixel((a,b))<=225
            run=range(upper+4,lower-4)
            if sum(ink(col,row) for row in run)<.8*len(run):
                continue
            if all(sum(any(ink(a,b) for b in range(row-2,row+3))
                       for a in range(col+2,left))>=.7*(left-col-2) for row in (upper,lower)):
                matched.append((nominal,group['box']))
                break
    return matched[0] if len(matched)==1 else None


def diameter_reading(row):
    digits=row['text'].lstrip('Øø⌀')
    return int(digits) if digits.isascii() and digits.isdecimal() else None


def boss_diameter_label(view, circle, plan_lower, diameter, candidates):
    cx,cy=circle['center_px']
    radius=circle['radius_px']
    spans=[y for left,y,right,_ in view['horizontal'] if y>plan_lower
           and close(left,cx-radius) and close(right,cx+radius)
           and all(any(close(x,boundary) and upper<=y-10 and lower>=y-3
                       for x,upper,_,lower in view['vertical']) for boundary in (left,right))]
    matched=[]
    for group in candidates:
        x,y,w,h=group['box']
        if w<h or abs(x+w/2-cx)>.22*radius or y<cy+radius:
            continue
        if not any(0<=line-y-h<=max(8,h) for line in spans):
            continue
        readings={diameter_reading(row) for row in group['readings']}
        consistent={value for value in readings if value is not None
                    and close(value,diameter,max(1,diameter*.025))}
        if len(consistent)==1:
            matched.append({'box':group['box'],'nominal_mm':consistent.pop()})
    return matched[0] if len(matched)==1 else None


def resolve_stock_dimension_candidates(candidates, stock):
    label=(stock or {}).get('diameter_label')
    if not label:
        return candidates
    resolved=[]
    for group in candidates:
        if group['box']==label['box']:
            reading=next(row for row in group['readings']
                         if diameter_reading(row)==label['nominal_mm'])
            group={**group,'ambiguous':False,'readings':[reading],
                   'geometry_binding':{'feature':'cylindrical_top_boss','parameter':'diameter_mm',
                                       'nominal_mm':label['nominal_mm']}}
        resolved.append(group)
    return resolved


def stock_dimensions(gray,views,candidates,*,include_extensions=False):
    matches=[]
    for plan in views:
        for front in views:
            if (plan is front or front['box'][0]+front['box'][2]<=plan['box'][0]
                    or plan['box'][0]+plan['box'][2]<=front['box'][0]):
                continue
            base=slab(front)
            if not base:
                continue
            circles=sorted((c for c in plan.get('circles',[]) if c.get('exact_samples',0)>=42),
                           key=lambda c:c['radius_px'],reverse=True)
            if not circles:
                continue
            circle=circles[0]
            bounds=plan_bounds(plan,base,circle['center_px'][1])
            if not bounds:
                continue
            left,upper,right,lower=bounds
            if not (close(circle['center_px'][0],(left+right)/2)
                    and 12<circle['radius_px']<.49*min(right-left,lower-upper)):
                continue
            _,_,base_top,base_bottom=base
            cx=circle['center_px'][0]
            radius=circle['radius_px']
            walls=[(x,y) for x,y,_,end in front['vertical'] if end>=base_top-3 and y<base_top-20]
            tops=[round((a[1]+b[1])/2) for a,b in combinations(sorted(walls),2)
                  if close(a[0],cx-radius) and close(b[0],cx+radius) and close(a[1],b[1])]
            if not tops:
                continue
            top=min(tops)
            sides=[(view,side) for view in views if view is not plan and view is not front
                   and (side:=slab(view)) and close(side[2],base_top) and close(side[3],base_bottom)
                   and close(side[1]-side[0],lower-upper)]
            if len(sides)!=1:
                continue
            anchor=dimension_anchor(gray,bounds,candidates)
            if not anchor:
                continue
            width,box=anchor
            scale=width/(lower-upper)
            if not isfinite(scale) or not .05<=scale<=3:
                continue
            length,thickness,diameter,height=(round(value*scale) for value in (
                right-left,base_bottom-base_top,2*radius,base_bottom-top))
            if not (0<thickness<height and 0<diameter<min(length,width)):
                continue
            diameter_label=boss_diameter_label(plan,circle,lower,diameter,candidates)
            spec={'length':length,'width':width,'thickness':thickness,
                  'diameter':diameter_label['nominal_mm'] if diameter_label else diameter,'height':height,
                  'width_label_box':box,'front_box':front['box'],'plan_box':plan['box'],
                  **({'diameter_label':diameter_label} if diameter_label else {})}
            if include_extensions:
                from raster_stock_features import stock_extensions

                side,side_stock=sides[0]
                spec['extensions']=stock_extensions(gray,plan,front,side,side_stock,bounds,circle,
                    top,base_top,base_bottom,scale,candidates,spec)
            matches.append(spec)
    return matches[0] if len(matches)==1 else None


def read_stock_prototype(mcp, record, path, *, candidates=None, include_extensions=False):
    source=record['source']
    layout=source.get('layout_candidates') or ()
    if len(layout)<3 or source['width']*source['height']>4000000:
        return None
    boxes=[]
    for x,y,w,h in layout[:3]:
        dx,dy=round(w*.13),round(h*.08)
        left,top=max(0,x-dx),max(0,y-dy)
        boxes.append([left,top,min(source['width'],x+w+dx)-left,min(source['height'],y+h+dy)-top])
    ids=(record['drawing_id'],record['revision'],source)
    if candidates is None:
        candidates=drawing_numeric_candidates(mcp,*ids)
    if not candidates:
        return None
    views=read_drawing_stroke_boxes(mcp,*ids[:2],boxes,include_circles=True,line_limit=24)
    try:
        raster=path.read_bytes()
        if sha256(raster).hexdigest()!=source.get('sha256'):
            return None
        with Image.open(BytesIO(raster)) as source_image:
            if source_image.size==(source['width'],source['height']):
                return stock_dimensions(source_image.convert('L'),views,candidates,include_extensions=include_extensions)
    except OSError:
        return None
    return None


def stock_prototype_passport(spec):
    """Persist only the geometry used for this prototype, with evidence for later review."""
    plan,front=spec['plan_box'],spec['front_box']
    diameter_label=spec.get('diameter_label')
    observations=(
        ('base','Основание',(
            ('length','Длина основания',plan,'Оценка по масштабу вида сверху.'),
            ('width','Ширина основания',spec['width_label_box'],'Надпись ширины связана с краями основания.'),
            ('thickness','Толщина основания',front,'Оценка по перепаду высот на двух видах.'),
        )),
        ('boss','Центральная бобышка',(
            ('diameter','Диаметр бобышки',diameter_label['box'] if diameter_label else plan,
             'Локальный OCR согласован с наружной окружностью.' if diameter_label else 'Оценка по наружной окружности.'),
            ('height','Общая высота от подошвы',front,'Оценка от подошвы до торца бобышки.'),
        )),
    )
    extensions=spec.get('extensions') or {}
    g=extensions.get('geometry',{})
    stages=extensions.get('stages',())
    if 'notches' in stages:
        depth,width=g['notch_xy_mm']
        observations+=(('notches','Два торцевых выреза',(
            ('notch_depth','Глубина выреза',plan,'По границе основания и задней стенке.',depth),
            ('notch_width','Ширина выреза',plan,'По симметричным поперечным линиям.',width),
        )),)
    if 'ribs' in stages:
        observations+=(('ribs','Два усилительных ребра',(
            ('rib_thickness','Толщина ребра',plan,'По парным линиям на виде сверху.',g['rib_thickness_mm']),
            ('rib_top','Высота верхнего конца ребра',front,'По наклонным линиям на фронтальном виде.',g['rib_upper_z_mm']),
        )),)
    if 'slot' in stages:
        observations+=(('slot','Верхний поперечный паз',(
            ('slot_width','Ширина верхнего паза',front,'По параллельным стенкам.',g['slot_width_mm']),
            ('slot_floor','Высота дна верхнего паза',front,'По средней горизонтальной границе.',g['slot_floor_z_mm']),
        )),)
    if 'bores' in stages or extensions.get('pending'):
        bores=(
            ('through_diameter','Диаметр нижнего прохода',plan,'По внутренней окружности и выходу на разрезе.',g['through_bore_mm']),
            ('counterbore_diameter','Диаметр расточки',plan,'По второй внутренней окружности.',g['counterbore_diameter_mm']),
        )
        if 'bores' in stages:
            bores+=(('counterbore_depth','Глубина расточки',front,'По ступени, видимой в двух проекциях.',
                     g['counterbore_depth_mm']),)
        observations+=(('channel','Ступенчатый осевой канал',bores),)
    features,requirements=[],[]
    for identifier,label,items in observations:
        parameters={}
        for key,description,box,note,*value in items:
            requirement=f'{identifier}_{key}'
            requirements.append({'id':requirement,'feature_id':identifier,
                                 'description':description,'box':box})
            parameters[key]={'status':'estimated','value':value[0] if value else spec[key],'unit':'mm','source_box':box,
                             'note':note,'requirement_ids':[requirement]}
        features.append({'id':identifier,'label':label,'view_ids':['top','front'],
                         'required':list(parameters),'parameters':parameters})
    return {'features':features,'passport':{
        'views':[{'id':key,'kind':'view','label':label,'reviewed':False,'box':box}
                 for key,label,box in (('top','Вид сверху',plan),('front','Фронтальная проекция',front))],
        'source_requirements':requirements,
        'steps':[{'id':'prototype','operation':'Основание и центральная бобышка',
                  'feature_ids':[row['id'] for row in features],'check':'Одно корректное тело, габариты и построенные признаки.'}],
        'gaps':[{'question':('Уточните глубину верхней расточки от верхнего торца бобышки.' if extensions.get('pending')
                             else 'Досверьте размеры, оценённые по масштабу исходных видов.'),'box':plan}],
    }}


def build_stock_prototype(spec, document, invoke):
    length,width,thickness,diameter,height=(spec[key] for key in ('length','width','thickness','diameter','height'))
    low=[-length/2,-width/2,0]
    high=[length/2,width/2,height]
    def construct(mutate,combine):
        base=mutate('create_block',block_from_bounds(low,[*high[:2],thickness]))
        boss=mutate('create_cylinder',{'diameter_mm':diameter,'height_mm':height-thickness+1,
                    'center_mm':[0,0,(height+thickness-1)/2],'axis':'Z'})
        combine('Unite',base,boss)
    checks=[{'feature_id':'base_and_boss','checks':[{'kind':'bounds','expected':{'min_mm':low,'max_mm':high}}]}]
    sources=[{'feature_id':'base_and_boss','source':'Ширина с размерной линии и обмер трёх видов.'}]
    return execute_solid(document,invoke,construct,checks,{'required_features':sources})
