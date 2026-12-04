"""Construct a two-stage coaxial bushing from explicit axial intervals."""
import re
from math import cos, hypot, pi, sin

from plate_build import execute_solid


_NUMBER = r'(\d+(?:[.,]\d+)?)'
_Z = r'(-?\d+(?:[.,]\d+)?)'
_INTERVAL = _Z+r'\s*(?:…|\.\.|–|—)\s*'+_Z
_OUTER = r'[Ø⌀]\s*'+_NUMBER+r'\s+на\s+Z\s*=\s*'+_INTERVAL
_REQUEST = re.compile(
    r'\s*(?:сделай|построй|создай)\s+(?:ступенчатую\s+)?втулку\s+высотой\s+'
    +_NUMBER+r'\s*мм\.\s*Наружн(?:ый|ые)\s+'+_OUTER+r'\s*,\s*'+_OUTER
    +r'\s*\.\s*Канал\s*[Ø⌀]\s*'+_NUMBER+r'\s+насквозь\s*,\s*расточка\s*[Ø⌀]\s*'
    +_NUMBER+r'\s+на\s+Z\s*=\s*'+_INTERVAL+r'\s*\.?\s*', re.I,
)


def parse_stepped_bushing(prompt):
    match = _REQUEST.fullmatch(prompt)
    if not match:
        return None
    height, lower_d, bottom, join, upper_d, start, top, bore_d, counter_d, floor, end = (
        float(value.replace(',','.')) for value in match.groups())
    if not (
        bottom < join < top and start == join and end == top and bottom < floor < top
        and abs(top-bottom-height) < 1e-6 and .1 < min(join-bottom,top-join,top-floor,floor-bottom)
        and height <= 1000 and .1 < bore_d < counter_d < min(lower_d,upper_d)-.02
        and abs(lower_d-upper_d) > .02 and max(lower_d,upper_d) <= 1000
    ):
        return None
    return (lower_d,upper_d,bottom,join,top,bore_d,counter_d,floor)


def cylinder(mutate,diameter,low,high,x=0,y=0):
    return mutate('create_cylinder', {
        'diameter_mm':diameter,'height_mm':high-low,'center_mm':[x,y,(low+high)/2],'axis':'Z',
    })


def stepped_blank(mutate,combine,lower,upper,bottom,join,top):
    overlap = min(1,(join-bottom)/4,(top-join)/4)
    blank = cylinder(mutate,lower,bottom,join+(overlap if lower<upper else 0))
    step = cylinder(mutate,upper,join-(overlap if upper<lower else 0),top)
    return combine('Unite',blank,step)


def axial_face(surface,diameter,low,high):
    r=diameter/2
    return {'kind':'face','expected':{
        'surface_type':surface,'min_mm':[-r,-r,low],'max_mm':[r,r,high],
    }}


def opening(diameter,low,high,x,y):
    return {'kind':'bore_z','expected':{
        'diameter_mm':diameter,'center_xy_mm':[x,y],'z_span_mm':[low,high],
        'void_below':True,'void_above':True,
    }}


def build_stepped_bushing(spec,document,invoke):
    lower,upper,bottom,join,top,bore,counter,floor = spec

    def construct(mutate,combine):
        blank = stepped_blank(mutate,combine,lower,upper,bottom,join,top)
        cutter = cylinder(mutate,bore,bottom-1,top+1)
        blank = combine('Subtract',blank,cutter)
        cutter = cylinder(mutate,counter,floor,top+1)
        combine('Subtract',blank,cutter)

    checks=[
        {'feature_id':'lower_outer','checks':[axial_face('CylinderSurface',lower,bottom,join)]},
        {'feature_id':'upper_outer','checks':[axial_face('CylinderSurface',upper,join,top)]},
        {'feature_id':'through_channel','checks':[opening(bore,bottom,floor,0,0)]},
        {'feature_id':'upper_recess','checks':[
            opening(counter,floor,top,0,0),axial_face('PlaneSurface',counter,floor,floor),
        ]},
    ]
    sources=[
        {'feature_id':'lower_outer','source':f'Наружный Ø{lower:g}, Z={bottom:g}…{join:g}'},
        {'feature_id':'upper_outer','source':f'Наружный Ø{upper:g}, Z={join:g}…{top:g}'},
        {'feature_id':'through_channel','source':f'Канал Ø{bore:g} насквозь'},
        {'feature_id':'upper_recess','source':f'Расточка Ø{counter:g}, Z={floor:g}…{top:g}'},
    ]
    return execute_solid(document,invoke,construct,checks,{'required_features':sources})


_COUNT_WORDS = {'два':2,'три':3,'четыре':4,'пять':5,'шесть':6,'семь':7,'восемь':8}
_FLANGE_REQUEST = re.compile(
    r'\s*(?:(?:сделай|построй|создай)\s+)?фланец\s*[Ø⌀]\s*'+_NUMBER+r'\s*[×xх]\s*'
    +_NUMBER+r'\s*(?:мм)?\s*,\s*ступица\s*[Ø⌀]\s*'+_NUMBER+r'\s+на\s+Z\s*=\s*'+_INTERVAL
    +r'\s*,\s*канал\s*[Ø⌀]\s*'+_NUMBER+r'\s+насквозь\s*;\s*(\d{1,2}|'
    +'|'.join(_COUNT_WORDS)+r')\s+сквозных\s*[Ø⌀]\s*'+_NUMBER+r'\s+на\s*[Ø⌀]\s*'+_NUMBER
    +r'\s*,\s*первый центр\s*\(\s*'+_Z+r'\s*[,;]\s*'+_Z+r'\s*\)\s*,\s*шаг\s*'
    +_NUMBER+r'\s*°\s*[.!]?\s*', re.I,
)


def parse_flange_pattern(prompt):
    match = _FLANGE_REQUEST.fullmatch(prompt)
    if not match:
        return None
    count_text = match[7].lower()
    count = int(count_text) if count_text.isdecimal() else _COUNT_WORDS[count_text]
    outer,join,hub,start,top,channel,mount,pitch,x,y,angle = (
        float(value.replace(',','.')) for value in (*match.groups()[:6],*match.groups()[7:]))
    radius = pitch/2
    if not (
        2 <= count <= 12 and .1 < join < top-.1 and start == join and top <= 1000
        and .1 < channel < hub-.02 < outer-.02 <= 1000 and abs(count*angle-360)<.001
        and .1 < mount and abs(hypot(x,y)-radius)<.005
        and hub/2+.01 < radius-mount/2 and radius+mount/2 < outer/2-.01
        and mount+.01 < 2*radius*sin(pi/count)
    ):
        return None
    # Derive all centres by rotating the documented first centre in the world XY plane.
    centres = [(x*cos(a)-y*sin(a),x*sin(a)+y*cos(a)) for a in (i*2*pi/count for i in range(count))]
    return outer,join,hub,top,channel,mount,centres


def build_flange_pattern(spec,document,invoke):
    outer,join,hub,top,channel,mount,centres=spec

    def construct(mutate,combine):
        blank=stepped_blank(mutate,combine,outer,hub,0,join,top)
        cutter=cylinder(mutate,channel,-1,top+1)
        blank=combine('Subtract',blank,cutter)
        for x,y in centres:
            cutter=cylinder(mutate,mount,-1,join+1,x,y)
            blank=combine('Subtract',blank,cutter)

    checks=[
        {'feature_id':'flange','checks':[axial_face('CylinderSurface',outer,0,join)]},
        {'feature_id':'hub','checks':[axial_face('CylinderSurface',hub,join,top)]},
        {'feature_id':'channel','checks':[opening(channel,0,top,0,0)]},
    ]
    sources=[
        {'feature_id':'flange','source':f'Фланец Ø{outer:g} × {join:g}'},
        {'feature_id':'hub','source':f'Ступица Ø{hub:g}, Z={join:g}…{top:g}'},
        {'feature_id':'channel','source':f'Канал Ø{channel:g} насквозь'},
    ]
    for index,(x,y) in enumerate(centres,1):
        feature_id=f'mount_{index}'
        checks.append({'feature_id':feature_id,'checks':[opening(mount,0,join,x,y)]})
        sources.append({'feature_id':feature_id,'source':f'Крепёжное Ø{mount:g}, центр ({x:.6g}; {y:.6g})'})
    return execute_solid(document,invoke,construct,checks,{'required_features':sources})
