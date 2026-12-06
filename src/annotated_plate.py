"""Read annotations for a single-view plate and confirm its topology against the raster."""
import math
import re
from PIL import Image
from passport_recipe import plate_dimensions_supported, plate_passport_update


_NUMBER=r'[+-]?\d+(?:[.,]\d+)?'
_MM=r'(?:mm|мм|тт)'
_STOCK=re.compile(rf'({_NUMBER})\s*[×xх]\s*({_NUMBER})\s*{_MM}\s+(?:thickness|толщина)\s+({_NUMBER})\s*{_MM}',re.I)
_HOLE=re.compile(
    rf'(?:thru|сквозное)\s+[Ø⌀∅]?\s*({_NUMBER})\s*{_MM}\s*,?\s*(?:at\s*)?[xх]\s*=?\s*({_NUMBER})\s*,\s*[yу]\s*=?\s*({_NUMBER}|[oо])',
    re.I,
)


def _hole_values(match):
    diameter,x,y=(float(value.replace(',','.')) if value.lower() not in ('o','о') else 0.0
                  for value in match.groups())
    return x,y,diameter


def _ink_matches(image, guide, dimensions, holes, annotations):
    """Demand a rectangular perimeter, two full circles and no other dark geometry."""
    with Image.open(image) as source:
        if source.width*source.height>4_000_000:
            return False
        gray=source.convert('L')
    x0,y0,w,h=(round(v) for v in guide)
    scrub=gray.crop((x0,y0,x0+w,y0+h)).point(lambda v:255 if v<115 else 0)
    extent=scrub.getbbox()
    if not extent:
        return False
    left,top,right,bottom=extent
    right-=1
    bottom-=1
    sx=(right-left)/dimensions[0]
    sy=(bottom-top)/dimensions[1]
    if min(sx,sy)<4 or abs(sx/sy-1)>.025:
        return False

    circles=[((left+right)/2+x*sx,(bottom+top)/2-y*sy,diameter*(sx+sy)/4)
             for x,y,diameter in holes]
    width,height=scrub.size
    inside=scrub.load()
    tolerance=3

    def near_ink(x,y):
        x,y=round(x),round(y)
        return any(inside[a,b] for b in range(max(0,y-tolerance),min(height,y+tolerance+1))
                   for a in range(max(0,x-tolerance),min(width,x+tolerance+1)))

    for i in range(17):
        x=left+(right-left)*i/16
        y=top+(bottom-top)*i/16
        if not all(near_ink(a,b) for a,b in ((x,top),(x,bottom),(left,y),(right,y))):
            return False
    for cx,cy,r in circles:
        if r<8 or not all(near_ink(cx+r*math.cos(angle),cy+r*math.sin(angle))
                          for angle in (i*math.tau/32 for i in range(32))):
            return False
    for y in range(top,bottom+1):
        for x in range(left,right+1):
            if not inside[x,y] or min(x-left,right-x,y-top,bottom-y)<=tolerance:
                continue
            if not any(abs(math.hypot(x-cx,y-cy)-r)<=tolerance for cx,cy,r in circles):
                return False

    # A second view, a leader or an extra note cannot silently be absorbed into the plate.
    label_boxes=[annotation['box'] for annotation in annotations]
    ink=gray.load()
    for y in range(gray.height):
        for x in range(gray.width):
            if x0<=x<x0+w and y0<=y<y0+h or ink[x,y]>=115:
                continue
            if not any(a-14<=x<=a+c+14 and b-8<=y<=b+d+8 for a,b,c,d in label_boxes):
                return False
    return True


def _plate_annotations(record):
    annotations=(record.get('ocr') or {}).get('annotations') or []
    boxes=record.get('source',{}).get('layout_candidates') or []
    if len(annotations) not in (2,3) or not boxes:
        return None
    body=record['body']
    passport=body['passport']
    if record['revision']!=1 or body['features'] or any(passport.get(key) for key in
            ('views','steps','gaps','source_requirements')):
        return None
    stock=None
    holes=[]
    sources={}
    for annotation in annotations:
        if not annotation.get('candidate_ids') or not set(annotation['candidate_ids'])<=set(body['candidate_ids']):
            return None
        text=annotation['text'].strip().replace('−','-')
        if match:=_STOCK.fullmatch(text):
            if stock is not None:
                return None
            stock=tuple(float(value.replace(',','.')) for value in match.groups())
            sources['base']=annotation
        elif match:=_HOLE.fullmatch(text):
            holes.append(_hole_values(match))
            sources[f'hole_{len(holes)}']=annotation
        else:
            return None
    if stock is None or len(holes)!=len(annotations)-1:
        return None
    guide=max(boxes,key=lambda box:box[2]*box[3])
    x,y,w,h=guide
    if not (w>0 and h>0 and min(stock)>0) or any(
            not (x<=a and y<=b and a+c<=x+w and b+d<=y+h) for a,b,c,d in boxes):
        return None
    return stock,holes,guide,sources,annotations


def annotated_plate_hole_question(record):
    parsed=_plate_annotations(record)
    if not parsed:
        return None
    stock,holes,guide,_,_=parsed
    boxes=record['source']['layout_candidates']
    width,height=guide[2:]
    if len(holes)!=1 or len(boxes)!=2 or abs(width/height*stock[1]/stock[0]-1)>.06:
        return None
    inner=next((box for box in boxes if box!=guide),None)
    if not inner or min(inner[2:])<=0 or abs(inner[2]/inner[3]-1)>.12:
        return None
    return (f'На чертеже прочитаны размеры плиты {stock[0]:g} × {stock[1]:g} мм, '
            f'толщина {stock[2]:g} мм и подпись одного отверстия. '
            'Если контур без подписи — второе сквозное отверстие, укажите его диаметр '
            'и координаты X и Y от центра плиты. Можно ответить «Сквозное Ø… мм, X=…, Y=…».')


def annotated_plate_update(record,image,*,answer=None):
    parsed=_plate_annotations(record)
    if not parsed:
        return None
    stock,holes,guide,sources,annotations=parsed
    source='Размеры и сквозной тип прочитаны из подписей. Прямоугольный контур и оба отверстия сверены по виду.'
    if answer is not None:
        if len(holes)!=1:
            return None
        match=_HOLE.fullmatch(answer.strip().rstrip('.').replace('−','-'))
        if not match:
            return None
        holes.append(_hole_values(match))
        source='Геометрия сверена по виду. Основание и первое отверстие прочитаны из подписей, параметры второго подтверждены ответом пользователя.'
    if len(holes)!=2 or not plate_dimensions_supported(stock,holes):
        return None
    try:
        matches=_ink_matches(image,guide,stock,holes,annotations)
    except (OSError,ValueError,Image.DecompressionBombError):
        return None
    if not matches:
        return None
    return plate_passport_update(record,stock,holes,guide,source,sources)
