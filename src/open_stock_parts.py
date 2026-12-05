"""Construct dimensioned housings and forks with shared solid verification."""

import math
import re

from plate_build import block_from_bounds, execute_solid

_NUMBER = r'[+−-]?\d+(?:[.,]\d+)?'
_POINT = rf'\(\s*({_NUMBER})\s*[,;]\s*({_NUMBER})\s*\)'
_SIZE = rf'({_NUMBER})\s*[×xх]\s*({_NUMBER})\s*[×xх]\s*({_NUMBER})\s*(?:мм\s*)?'
_VERB = r'\s*(?:сделай|построй|создай)\s+'
_HOUSING = re.compile(
    _VERB + rf'короб\s+{_SIZE},\s*низ\s+Z\s*=\s*({_NUMBER})\s*,\s*стенки\s+({_NUMBER})'
    rf'\s*,\s*дно\s+({_NUMBER})\s+и\s+(?:две|2)\s+бобышки\s*[Ø⌀]\s*({_NUMBER})'
    rf'\s+высотой\s+({_NUMBER})\s+от\s+дна\s+в\s+точках\s+{_POINT}\s+и\s+{_POINT}[.!]?\s*', re.I,
)
_FORK = re.compile(
    _VERB + rf'вилку\s+из\s+блока\s+{_SIZE}\s*с\s+низом\s+Z\s*=\s*({_NUMBER})'
    rf'\s+и\s+началом\s+XY\s*=\s*{_POINT}\s*[.;]\s*вырежи\s+зазор\s+Y\s*=\s*({_NUMBER})'
    rf'\s*(?:…|\.\.|–|-)\s*({_NUMBER})\s+от\s+X\s*=\s*({_NUMBER})\s+до\s+торца\s+X\s*=\s*({_NUMBER})'
    rf'\s+на\s+всю\s+высоту\s*[.;]\s*просверли\s+обе\s+губки\s*[Ø⌀]\s*({_NUMBER})'
    rf'\s+по\s+Y\s+при\s+X\s*=\s*({_NUMBER})\s*,\s*Z\s*=\s*({_NUMBER})[.!]?\s*', re.I,
)
_CLEARANCE = .01


def _dimensions(match):
    values = tuple(float(value.replace('−', '-').replace(',', '.')) for value in match.groups())
    if any(not math.isfinite(value) or abs(value) > 10000 for value in values):
        raise RuntimeError('Проверьте численные размеры и координаты детали.')
    return values


def parse_housing(prompt):
    match = _HOUSING.fullmatch(prompt)
    if not match:
        return None
    width, length, height, bottom, wall, floor, diameter, rise, ax, ay, bx, by = _dimensions(match)
    r = diameter / 2
    if (min(wall, floor, r, rise) <= _CLEARANCE or floor + rise >= height - _CLEARANCE
            or min(width, length) <= 2 * (wall + r + _CLEARANCE)
            or math.hypot(ax - bx, ay - by) <= diameter + _CLEARANCE
            or any(not wall+r+_CLEARANCE < c < size-wall-r-_CLEARANCE
                   for c, size in ((ax,width), (ay,length), (bx,width), (by,length)))):
        raise RuntimeError('Проверьте толщины короба, высоту и положение бобышек внутри полости.')
    return width, length, height, bottom, wall, floor, diameter, rise, ((ax, ay), (bx, by))


def parse_fork(prompt):
    match = _FORK.fullmatch(prompt)
    if not match:
        return None
    width, length, height, z0, x0, y0, y1, y2, slot, end, diameter, x, z = _dimensions(match)
    r = diameter / 2
    x1, y3, z1 = x0+width, y0+length, z0+height
    if (r <= _CLEARANCE or abs(x1-end) > .000001
            or min(slot-x0, y1-y0, y2-y1, y3-y2) <= _CLEARANCE
            or not slot+r+_CLEARANCE < x < x1-r-_CLEARANCE
            or not z0+r+_CLEARANCE < z < z1-r-_CLEARANCE):
        raise RuntimeError('Проверьте торец зазора, толщину губок и положение отверстия внутри обеих губок.')
    return (x0,y0,z0), (x1,y3,z1), (y1,y2,slot), (diameter,x,z)


def _feature(feature_id, *checks):
    return {'feature_id':feature_id, 'checks':list(checks)}


def _bounds(low, high):
    return {'min_mm':list(low), 'max_mm':list(high)}


def _face(low, high, *, kind='PlaneSurface', void=None):
    expected = {'surface_type':kind, **_bounds(low, high)}
    if void is not None:
        expected.update(void_axis=void[0], void_side=void[1])
    return {'kind':'face', 'expected':expected}


def _execute(document, invoke, construct, features):
    required = [{'feature_id':feature['feature_id'], 'source':'Явные размеры и координаты из задания.'}
                for feature in features]
    return execute_solid(document, invoke, construct, features, {'required_features':required})


def build_housing(spec, document, invoke):
    width, length, height, z0, wall, floor, diameter, rise, centres = spec
    z_floor, z_top, r = z0+floor, z0+height, diameter/2
    left, right, front, back = wall, width-wall, wall, length-wall
    low, high = (0,0,z0), (width,length,z_top)

    def construct(mutate, combine):
        stock = mutate('create_block', block_from_bounds(low, high))
        cutter = mutate('create_block', block_from_bounds([left,front,z_floor], [right,back,z_top+1]))
        stock = combine('Subtract', stock, cutter)
        overlap = min(1, floor/2)
        for x, y in centres:
            boss = mutate('create_cylinder', {'axis':'Z', 'diameter_mm':diameter,
                'height_mm':rise+overlap, 'center_mm':[x,y,z_floor+(rise-overlap)/2]})
            stock = combine('Unite', stock, boss)

    features = [
        _feature('stock', {'kind':'bounds', 'expected':_bounds(low, high)}),
        _feature('cavity',
                 _face([left,front,z_floor], [right,back,z_floor]),
                 _face([left,front,z_floor], [left,back,z_top], void=(0,1)),
                 _face([right,front,z_floor], [right,back,z_top], void=(0,-1)),
                 _face([left,front,z_floor], [right,front,z_top], void=(1,1)),
                 _face([left,back,z_floor], [right,back,z_top], void=(1,-1))),
    ]
    for index, (x,y) in enumerate(centres, 1):
        upper = [x+r,y+r,z_floor+rise]
        features.append(_feature(f'boss_{index}',
            _face([x-r,y-r,z_floor], upper, kind='CylinderSurface'),
            _face([x-r,y-r,z_floor+rise], upper)))
    return _execute(document, invoke, construct, features)


def build_fork(spec, document, invoke):
    low, high, gap, bore = spec
    _,y0,z0 = low
    x1,y3,z1 = high
    y1,y2,slot = gap
    diameter,x,z = bore

    def construct(mutate, combine):
        stock = mutate('create_block', block_from_bounds(low, high))
        cutter = mutate('create_block', block_from_bounds([slot,y1,z0-1], [x1+1,y2,z1+1]))
        stock = combine('Subtract', stock, cutter)
        cutter = mutate('create_cylinder', {'axis':'Y', 'diameter_mm':diameter,
            'height_mm':y3-y0+2, 'center_mm':[x,(y0+y3)/2,z]})
        combine('Subtract', stock, cutter)

    features = [
        _feature('stock', {'kind':'bounds', 'expected':_bounds(low, high)}),
        _feature('slot',
                 _face([slot,y1,z0], [slot,y2,z1], void=(0,1)),
                 _face([slot,y1,z0], [x1,y1,z1], void=(1,1)),
                 _face([slot,y2,z0], [x1,y2,z1], void=(1,-1))),
    ]
    for index, (near, far) in enumerate(((y0,y1),(y2,y3)), 1):
        features.append(_feature(f'bore_{index}', {'kind':'bore_axis', 'expected':{
            'axis':'Y', 'center_uv_mm':[x,z], 'diameter_mm':diameter, 'axial_span_mm':[near,far],
            'void_below':True, 'void_above':True,
        }}))
    return _execute(document, invoke, construct, features)
