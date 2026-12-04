"""Construct a two-stage coaxial bushing from explicit axial intervals."""
import re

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


def build_stepped_bushing(spec,document,invoke):
    lower,upper,bottom,join,top,bore,counter,floor = spec

    def cylinder(mutate,diameter,low,high):
        return mutate('create_cylinder', {
            'diameter_mm':diameter,'height_mm':high-low,'center_mm':[0,0,(low+high)/2],'axis':'Z',
        })

    def construct(mutate,combine):
        overlap = min(1,(join-bottom)/4,(top-join)/4)
        blank = cylinder(mutate,lower,bottom,join+(overlap if lower<upper else 0))
        step = cylinder(mutate,upper,join-(overlap if upper<lower else 0),top)
        blank = combine('Unite',blank,step)
        cutter = cylinder(mutate,bore,bottom-1,top+1)
        blank = combine('Subtract',blank,cutter)
        cutter = cylinder(mutate,counter,floor,top+1)
        combine('Subtract',blank,cutter)

    def axial_face(surface,diameter,low,high):
        r=diameter/2
        return {'kind':'face','expected':{
            'surface_type':surface,'min_mm':[-r,-r,low],'max_mm':[r,r,high],
        }}

    def opening(diameter,low,high):
        return {'kind':'bore_z','expected':{
            'diameter_mm':diameter,'center_xy_mm':[0,0],'z_span_mm':[low,high],
            'void_below':True,'void_above':True,
        }}

    checks=[
        {'feature_id':'lower_outer','checks':[axial_face('CylinderSurface',lower,bottom,join)]},
        {'feature_id':'upper_outer','checks':[axial_face('CylinderSurface',upper,join,top)]},
        {'feature_id':'through_channel','checks':[opening(bore,bottom,floor)]},
        {'feature_id':'upper_recess','checks':[
            opening(counter,floor,top),axial_face('PlaneSurface',counter,floor,floor),
        ]},
    ]
    sources=[
        {'feature_id':'lower_outer','source':f'Наружный Ø{lower:g}, Z={bottom:g}…{join:g}'},
        {'feature_id':'upper_outer','source':f'Наружный Ø{upper:g}, Z={join:g}…{top:g}'},
        {'feature_id':'through_channel','source':f'Канал Ø{bore:g} насквозь'},
        {'feature_id':'upper_recess','source':f'Расточка Ø{counter:g}, Z={floor:g}…{top:g}'},
    ]
    return execute_solid(document,invoke,construct,checks,{'required_features':sources})
