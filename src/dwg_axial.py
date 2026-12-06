"""Read matching orthographic vectors of a stepped, through-bored DWG part."""

import math
import re

from step_axial import TOLERANCE, section_points


def _near(a,b):
    return abs(a-b)<=TOLERANCE


def _point(value):
    return (isinstance(value,list) and len(value)==2 and
            all(type(coordinate) in (int,float) and math.isfinite(coordinate) for coordinate in value))


def closed_line_loops(lines):
    points = []
    neighbors = []
    edges = set()

    def vertex(point):
        matches = [i for i,other in enumerate(points) if math.dist(point,other)<=TOLERANCE]
        if len(matches)>1:
            raise ValueError('Неоднозначное соединение сегментов DWG.')
        if matches:
            return matches[0]
        points.append(point)
        neighbors.append([])
        return len(points)-1

    for start,end in lines:
        if (not _point(start) or not _point(end) or
                not (_near(start[0],end[0]) ^ _near(start[1],end[1]))):
            return []
        a,b = vertex(start),vertex(end)
        key = (min(a,b),max(a,b))
        if key in edges:
            return []
        edges.add(key)
        neighbors[a].append(b)
        neighbors[b].append(a)
    if not all(len(links)==2 for links in neighbors):
        return []
    unused = set(range(len(points)))
    loops = []
    while unused:
        start = min(unused)
        current = start
        previous = None
        loop = []
        while current in unused:
            unused.remove(current)
            loop.append(points[current])
            a,b = neighbors[current]
            previous,current = current,a if a!=previous else b
        if current!=start or len(loop)<4:
            return []
        loops.append(loop)
    return loops


def _unique_levels(values):
    result = []
    for value in sorted(values):
        if not result or not _near(result[-1],value):
            result.append(value)
    return result


def _edges(loop):
    return zip(loop,loop[1:]+loop[:1])


def _merge_straight(loop):
    # Both half-sections are compared as actual line geometry. A split
    # segment on one side does not create an extra profile station.
    return [point for before,point,after in zip(loop[-1:]+loop[:-1],loop,loop[1:]+loop[:1])
            if not any(_near(before[axis],point[axis]) and _near(point[axis],after[axis]) for axis in (0,1))]


def _same_edges(first,second):
    first,second=_merge_straight(first),_merge_straight(second)
    available=list(_edges(second))
    for a,b in _edges(first):
        matches=[i for i,(c,d) in enumerate(available) if (
            math.dist(a,c)<=TOLERANCE and math.dist(b,d)<=TOLERANCE or
            math.dist(a,d)<=TOLERANCE and math.dist(b,c)<=TOLERANCE)]
        if len(matches)!=1:
            return False
        available.pop(matches[0])
    return len(first)>=4 and not available


def _read_section(loops,axis):
    radial = 1-axis
    lo,hi = sorted(loops,key=lambda loop:min(p[radial] for p in loop))
    if max(p[radial] for p in lo)+TOLERANCE>=min(p[radial] for p in hi):
        return None
    center=(min(p[radial] for p in lo)+max(p[radial] for p in hi))/2
    base=min(point[axis] for point in hi)
    section=[(point[radial]-center,point[axis]-base) for point in hi]
    mirror=[(center-point[radial],point[axis]-base) for point in lo]
    if not _same_edges(section,mirror):
        return None
    levels=_unique_levels(point[1] for point in section)
    if not 2<=len(levels)<=9:
        return None
    slabs=[]
    for a,b in zip(levels,levels[1:]):
        z=(a+b)/2
        radii=sorted(first[0] for first,last in _edges(section)
                     if min(first[1],last[1])<z<max(first[1],last[1]))
        if len(radii)!=2 or radii[0]<=TOLERANCE or radii[1]-radii[0]<=TOLERANCE:
            return None
        if slabs and min(slabs[-1][3],radii[1])<=max(slabs[-1][2],radii[0])+TOLERANCE:
            return None
        slabs.append((a,b,*radii))
    if not _same_edges(section,section_points(slabs)):
        return None
    return center,base,slabs


def _consistent_dimensions(dimensions,slabs):
    radii={radius for slab in slabs for radius in slab[2:]}
    levels={level for slab in slabs for level in slab[:2]}
    possible=radii|{2*radius for radius in radii}|{abs(a-b) for a in levels for b in levels}
    for dimension in dimensions:
        value=dimension.get('value')
        if not isinstance(value,(int,float)) or not any(_near(value,n) for n in possible):
            return False
        shown=str(dimension.get('value_text') or '').strip()
        readable=re.search(r'\d+(?:[,.]\d+)?',shown)
        if readable and not _near(float(readable[0].replace(',','.')),value):
            return False
    return True


def dwg_axial_stock(source):
    if not source.get('solid_vectors_only') or source.get('coordinate_space')!='tflex_unscaled_model':
        return None
    outlines=source.get('outlines') or []
    if not 10<=len(outlines)<=82:
        return None
    lines, circles = [],[]
    for outline in outlines:
        if outline.get('start') is not None and outline.get('end') is not None:
            lines.append((outline['start'],outline['end']))
        elif _point(outline.get('center')) and type(outline.get('diameter')) in (int,float):
            circles.append((outline['center'],outline['diameter']/2))
        else:
            return None
    if not 2<=len(circles)<=18:
        return None
    loops=closed_line_loops(lines)
    if len(loops)!=2:
        return None
    end_center=circles[0][0]
    if any(math.dist(center,end_center)>TOLERANCE or not math.isfinite(radius) or radius<=TOLERANCE
           for center,radius in circles):
        return None
    circle_radii=_unique_levels(radius for _,radius in circles)
    if len(circle_radii)!=len(circles):
        return None

    matches=[]
    for axis in (0,1):
        result=_read_section(loops,axis)
        if not result:
            continue
        center,base,slabs=result
        radii={radius for slab in slabs for radius in slab[2:]}
        end_radius=max(circle_radii)
        outside=end_center[axis]+end_radius<base-TOLERANCE or end_center[axis]-end_radius>base+slabs[-1][1]+TOLERANCE
        if (not outside or not _near(end_center[1-axis],center) or not _near(end_radius,max(radii))
                or not _near(min(circle_radii),min(radii))
                or any(not any(_near(read,radius) for radius in radii) for read in circle_radii)):
            continue
        matches.append((axis,center,base,slabs))
    if len(matches)!=1:
        return None
    axis,center,base,slabs=matches[0]
    if not _consistent_dimensions(source.get('dimensions') or [],slabs):
        raise ValueError('Размерный объект DWG расходится с торцевым видом или разрезом. Исправьте размер на исходном листе.')
    radius=max(slab[3] for slab in slabs)
    height=slabs[-1][1]
    volume=sum(math.pi*(outer**2-inner**2)*(high-low) for low,high,inner,outer in slabs)
    return {'geometry_family':'axial_section','center_xy_mm':[0,0],'slabs_mm':slabs,
            'min_mm':[-radius,-radius,0],'max_mm':[radius,radius,height],
            'size_mm':[2*radius,2*radius,height],'volume_mm3':volume,
            'source_section_axis':'XY'[axis],'source_section_origin_mm':[base,center],
            'source_end_center_mm':end_center,
            'source_outline_ids':[item['object_id'] for item in outlines]}
