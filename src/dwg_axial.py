"""Recover exact axial sections and curved profiles from recognized DWG vectors."""

import math
import re
from uuid import uuid4

from recovery import cad_reports_missing_geometry
from step_axial import TOLERANCE, section_points, tapered_section_walls


def _near(a,b):
    return abs(a-b)<=TOLERANCE


def _point(value):
    return (isinstance(value,list) and len(value)==2 and
            all(type(coordinate) in (int,float) and math.isfinite(coordinate) for coordinate in value))


def closed_line_loops(lines, *, allow_diagonal=False):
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
        if (not _point(start) or not _point(end) or math.dist(start,end)<=TOLERANCE or
                (not allow_diagonal and not (_near(start[0],end[0]) ^ _near(start[1],end[1])))):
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
    bands=[]
    for low,high in zip(levels,levels[1:]):
        middle=(low+high)/2
        walls=[]
        for (r0,z0),(r1,z1) in _edges(section):
            if min(z0,z1)<middle<max(z0,z1):
                walls.append(tuple(r0+(r1-r0)*(z-z0)/(z1-z0) for z in (low,high)))
        if len(walls)!=2:
            return None
        inner,outer=sorted(walls,key=sum)
        if min(inner)<=TOLERANCE or min(b-a for a,b in zip(inner,outer))<=TOLERANCE:
            return None
        if bands and min(bands[-1][5],outer[0])<=max(bands[-1][3],inner[0])+TOLERANCE:
            return None
        bands.append((low,high,*inner,*outer))
    tapered=any(not _near(b[2],b[3]) or not _near(b[4],b[5]) for b in bands)
    if tapered:
        inner,outer=tapered_section_walls({'bands_mm':bands})
        profile=outer+inner[::-1]
    else:
        profile=section_points([(lo,hi,i0,r0) for lo,hi,i0,_,r0,_ in bands])
    if not _same_edges(section,profile):
        return None
    return center,base,bands,tapered


def check_dwg_dimensions(dimensions, possible):
    for dimension in dimensions:
        value=dimension.get('value')
        shown=str(dimension.get('nominal_text') or dimension.get('value_text') or '').split('<<^>>',1)[0].strip()
        readable=re.match(r'^[Ø⌀R\s]*([+-]?\d+(?:[,.]\d+)?)',shown,re.I)
        if type(value) not in (int,float) or not any(_near(value,n) for n in possible):
            raise ValueError('Размерный объект DWG расходится с контуром. '
                             f'На листе указано «{shown or value}». Проверьте исходный лист.')
        if readable and not _near(float(readable[1].replace(',','.')),value):
            raise ValueError(f'Размерная надпись «{shown}» расходится с измерением {value:g} мм. '
                             'Проверьте исходный лист.')


_CENTER_PATTERN=re.compile(r'(?:DASHDOT|CENTER(?:2|X2)?)(?:_PER\d+_SCALE[0-9.]+)?',re.I)


def _same_line(first,second):
    a,b=first
    c,d=second
    return (math.dist(a,c)<=TOLERANCE and math.dist(b,d)<=TOLERANCE or
            math.dist(a,d)<=TOLERANCE and math.dist(b,c)<=TOLERANCE)


def _axial_vectors(outlines,areas):
    hatches=[]
    for item in areas:
        raw=item.get('line_boundary')
        if (item.get('fill_style') not in ('Hatch','Pattern') or not isinstance(raw,list)
                or not 4<=len(raw)<=72 or any(not isinstance(line,list) or len(line)!=4 for line in raw)):
            return None
        boundary=[(line[:2],line[2:]) for line in raw]
        loop=closed_line_loops(boundary,allow_diagonal=True)
        if len(loop)!=1:
            return None
        hatches.append((item,boundary,loop[0]))

    lines,circles,centers=[],[],[]
    for item in outlines:
        start,end=item.get('start'),item.get('end')
        center,diameter=item.get('center'),item.get('diameter')
        style=item.get('style')
        if _point(start) and _point(end):
            if style in (None,'Thick','Thin'):
                lines.append((item['object_id'],(start,end)))
            elif style=='Dashed' and _CENTER_PATTERN.fullmatch(item.get('line_pattern') or ''):
                centers.append((item['object_id'],(start,end)))
            else:
                return None
        elif style in (None,'Thick','Thin') and _point(center) and type(diameter) in (int,float):
            circles.append((item['object_id'],center,diameter/2))
        else:
            return None
    if len(centers)>4 or len(hatches)>2:
        return None

    grouped=[]
    for identity,line in lines:
        equivalent=[group for group in grouped if _same_line(group[0][1],line)]
        if len(equivalent)>1:
            return None
        if equivalent:
            equivalent[0].append((identity,line))
        else:
            grouped.append([(identity,line)])

    duplicates,material=[],[]
    for group in grouped:
        if len(group)==1:
            material.append(group[0])
            continue
        matches=[hatch for hatch,boundary,_ in hatches if any(_same_line(group[0][1],edge) for edge in boundary)]
        if len(group)!=2 or len(matches)!=1:
            return None
        known=set(matches[0].get('outline_ids') or [])
        linked=[row for row in group if row[0] in known]
        if known and len(linked)!=1:
            return None
        duplicate=linked[0] if linked else group[1]
        duplicates.append(duplicate[0])
        material.append(next(row for row in group if row[0]!=duplicate[0]))
    return material,circles,centers,hatches,duplicates


def _checked_axes(centers, axis, base, center, height, end_center, radius):
    accepted=[]
    radial=1-axis
    for identity,(a,b) in centers:
        if _near(a[radial],center) and _near(b[radial],center) and (
                min(a[axis],b[axis])<=base+TOLERANCE and max(a[axis],b[axis])>=base+height-TOLERANCE):
            accepted.append(identity)
        elif any(_near(a[1-i],end_center[1-i]) and _near(b[1-i],end_center[1-i]) and
                 min(a[i],b[i])<=end_center[i]-radius+TOLERANCE and
                 max(a[i],b[i])>=end_center[i]+radius-TOLERANCE for i in (0,1)):
            accepted.append(identity)
        else:
            return None
    return accepted


def _point_on_orthogonal_loop(point,loop):
    return any(
        any(_near(start[axis],end[axis]) and _near(point[axis],start[axis])
            and min(start[1-axis],end[1-axis])-TOLERANCE<=point[1-axis]<=max(start[1-axis],end[1-axis])+TOLERANCE
            for axis in (0,1))
        for start,end in _edges(loop))


def _dwg_view_scales(dimensions,views,bind_dimension):
    scales=dict.fromkeys(views,1.0)
    if all(row.get('scale_factor',1)==1 for row in dimensions):
        return scales,[]
    evidence=[]
    for row in dimensions:
        scale=row.get('scale_factor')
        if (row.get('value_type')!='AutoCount' or type(scale) not in (int,float)
                or not math.isfinite(scale) or scale<=0
                or row.get('scale_factor_type') not in ('Default','Custom','No')):
            raise ValueError('Для масштаба вида DWG нужен нативный автоматически рассчитанный размер.')
        view,span=bind_dimension(row)
        check_dwg_dimensions([row],{scale*span})
        if any(item['view']==view for item in evidence) and not _near(scales[view],scale):
            raise ValueError('Размеры одного вида DWG задают разные масштабы.')
        scales[view]=scale
        evidence.append({'view':view,'dimension_id':row.get('object_id'),'factor_to_model':scale,
                         'witness_span_mm':span,'nominal_mm':row['value']})
    return scales,evidence


def _linear_witness_span(row):
    points=row.get('witness_points') or []
    if len(points)!=2 or not all(_point(point) for point in points):
        raise ValueError('Не удалось прочитать две точки привязки размера для масштаба вида DWG.')
    first,last=points
    if not (_near(first[0],last[0]) ^ _near(first[1],last[1])):
        raise ValueError('Не удалось подтвердить направление размера для масштаба вида DWG.')
    span=math.dist(first,last)
    return first,last,span


def _axial_dimension_binding(row,loops,end_center,circles):
    circular_type=row.get('circular_type')
    if circular_type in ('Diametral','Radial'):
        linked=row.get('linked_circle_ids') or []
        matches=[radius for identity,_,radius in circles if identity in linked]
        if len(linked)==len(matches)==1:
            return 'end_view',matches[0]*(2 if circular_type=='Diametral' else 1)
        raise ValueError('Для масштаба торцевого вида DWG нужна однозначная привязка размера к окружности.')
    first,last,span=_linear_witness_span(row)
    on_section=all(any(_point_on_orthogonal_loop(point,loop) for loop in loops) for point in (first,last))
    midpoint=[(a+b)/2 for a,b in zip(first,last)]
    on_end=(math.dist(midpoint,end_center)<=TOLERANCE
            and any(_near(span/2,radius) for _,_,radius in circles))
    if on_section==on_end:
        raise ValueError('Размер DWG нельзя однозначно привязать к одному виду для определения масштаба.')
    return ('section' if on_section else 'end_view'),span


_HIDDEN_PATTERN=re.compile(r'(?:HIDDEN(?:2|X2)?|DASHED(?:2|X2)?|DASH)(?:_PER\d+_SCALE[0-9.]+)?',re.I)


def _confirm_plate_bore_depths(circles,hidden,shared,profile_bounds,profile_scale):
    """Match full-depth walls, or two partial walls joined by a unique floor."""
    depth=1-shared
    low,high=profile_bounds
    width=(high[shared]-low[shared])*profile_scale
    thickness=(high[depth]-low[depth])*profile_scale
    walls,floors=[],[]
    for row in hidden:
        first,last=row['start'],row['end']
        u0,u1=sorted((point[shared]-low[shared])*profile_scale for point in (first,last))
        z0,z1=sorted((point[depth]-low[depth])*profile_scale for point in (first,last))
        if not (TOLERANCE<u0<=u1<width-TOLERANCE and -TOLERANCE<=z0<=z1<=thickness+TOLERANCE):
            return {}
        if _near(u0,u1) and not _near(z0,z1):
            walls.append((row['object_id'],u0,z0,z1))
        elif _near(z0,z1) and not _near(u0,u1):
            floors.append((row['object_id'],z0,u0,u1))
        else:
            return {}
    confirmed={}
    entries=set()
    for circle in circles:
        center=circle['center'][shared]
        radius=circle['diameter']/2
        rim=(center-radius,center+radius)
        pair=[[wall for wall in walls if _near(wall[1],value)] for value in rim]
        if not all(len(candidates)==1 for candidates in pair):
            continue
        left,right=(candidates[0] for candidates in pair)
        z0,z1=left[2:]
        if not _near(z0,right[2]) or not _near(z1,right[3]):
            continue
        ids=[left[0],right[0]]
        at_low,at_high=_near(z0,0),_near(z1,thickness)
        if at_low and at_high:
            confirmed[circle['object_id']]={'mode':'through','depth_mm':None,'outline_ids':ids}
        elif at_low or at_high:
            floor_z=z1 if at_low else z0
            closing=[identity for identity,z,u0,u1 in floors if _near(z,floor_z)
                     and _near(u0,rim[0]) and _near(u1,rim[1])]
            if len(closing)==1:
                entries.add('low' if at_low else 'high')
                confirmed[circle['object_id']]={'mode':'blind','depth_mm':z1-z0,'outline_ids':ids+closing}
    all_ids=[identity for proof in confirmed.values() for identity in proof['outline_ids']]
    if len(entries)>1 or len(all_ids)!=len(hidden) or set(all_ids)!={row['object_id'] for row in hidden}:
        return {}
    return confirmed


def dwg_scaled_plate(source):
    """Normalize two rectangular views and confirm any paired hidden bore edges."""
    dimensions=source.get('dimensions') or []
    scaled=any(row.get('scale_factor',1)!=1 for row in dimensions)
    outlines=source.get('outlines') or []
    hidden=[row for row in outlines if row.get('style')=='Dashed'
            and _HIDDEN_PATTERN.fullmatch(row.get('line_pattern') or '')
            and _point(row.get('start')) and _point(row.get('end'))]
    if (source.get('coordinate_space')!='tflex_unscaled_model'
            or not (scaled and source.get('solid_vectors_only') is True or hidden
                    and source.get('axial_vector_basis') is True and not source.get('area_candidates'))):
        return None
    lines=[(row['start'],row['end']) for row in outlines if row.get('style') in (None,'Thick','Thin')
           and _point(row.get('start')) and _point(row.get('end'))]
    circles=[row for row in outlines if row.get('style') in (None,'Thick','Thin') and row.get('geometry_type')=='Circle']
    if len(lines)!=8 or len(lines)+len(circles)+len(hidden)!=len(outlines):
        return None
    loops=closed_line_loops(lines)
    if len(loops)!=2 or any(len(loop)!=4 for loop in loops):
        return None
    bounds=[([min(p[i] for p in loop) for i in (0,1)],[max(p[i] for p in loop) for i in (0,1)]) for loop in loops]
    for loop,(low,high) in zip(loops,bounds):
        corners=[(x,y) for x in (low[0],high[0]) for y in (low[1],high[1])]
        if any(sum(math.dist(corner,point)<=TOLERANCE for point in loop)!=1 for corner in corners):
            return None

    circle_views={}
    for circle in circles:
        center,diameter=circle.get('center'),circle.get('diameter')
        if not _point(center) or type(diameter) not in (int,float) or not math.isfinite(diameter) or diameter<=TOLERANCE:
            raise ValueError('Не подтверждены данные окружности DWG.')
        radius=diameter/2
        candidates=[i for i,(low,high) in enumerate(bounds)
                    if all(lo+radius+TOLERANCE<c<hi-radius-TOLERANCE for lo,c,hi in zip(low,center,high))]
        if len(candidates)!=1:
            raise ValueError('Окружность DWG выходит за границу вида или принадлежит двум видам.')
        circle_views[circle['object_id']]=candidates[0]

    def bind(row):
        circular_type=row.get('circular_type')
        if circular_type in ('Diametral','Radial'):
            ids=row.get('linked_circle_ids') or []
            linked=[circle for circle in circles if circle['object_id'] in ids]
            if len(ids)==len(linked)==1:
                circle=linked[0]
                return circle_views[circle['object_id']],circle['diameter']/(2 if circular_type=='Radial' else 1)
            raise ValueError('Масштаб вида DWG требует однозначной привязки размера к окружности.')
        first,last,span=_linear_witness_span(row)
        candidates=[i for i,loop in enumerate(loops)
                    if _point_on_orthogonal_loop(first,loop) and _point_on_orthogonal_loop(last,loop)]
        if len(candidates)!=1:
            raise ValueError('Точки размерного объекта DWG не привязаны к одному прямоугольному виду.')
        return candidates[0],span

    scales,evidence=_dwg_view_scales(dimensions,(0,1),bind)
    if scaled and {item['view'] for item in evidence}!={0,1}:
        raise ValueError('Для определения масштаба плиты DWG нужны нативные размеры на обоих видах.')
    sizes=[[scales[i]*(hi-lo) for lo,hi in zip(*box)] for i,box in enumerate(bounds)]
    shared_axes=[]
    for shared in (0,1):
        separate=1-shared
        (a,c),(b,d)=bounds
        separated=max(a[separate],b[separate])>min(c[separate],d[separate])+TOLERANCE
        aligned=any(_near(first,second) for first,second in (
            (a[shared],b[shared]),(c[shared],d[shared]),((a[shared]+c[shared])/2,(b[shared]+d[shared])/2)))
        if separated and aligned and _near(sizes[0][shared],sizes[1][shared]):
            shared_axes.append(shared)
    if len(shared_axes)!=1:
        if not scaled:
            return None
        raise ValueError('После применения масштабов общая сторона двух видов DWG не совпала.')
    shared=shared_axes[0]
    separate=1-shared
    if _near(sizes[0][separate],sizes[1][separate]):
        raise ValueError('По видам DWG нельзя однозначно определить толщину плиты.')
    face,profile=sorted((0,1),key=lambda i:-sizes[i][separate])
    normalized=[]
    for circle in circles:
        if circle_views[circle['object_id']]!=face:
            raise ValueError('Круглые контуры на боковом виде плиты требуют отдельного разбора.')
        center=[(value-lo)*scales[face] for value,lo in zip(circle['center'],bounds[face][0])]
        diameter=circle['diameter']*scales[face]
        if any(math.dist(center,item['center'])<=(diameter+item['diameter'])/2+TOLERANCE for item in normalized):
            raise ValueError('Нормализованные отверстия DWG пересекаются.')
        normalized.append({'object_id':circle['object_id'],'center':center,'diameter':diameter})
    confirmed=_confirm_plate_bore_depths(normalized,hidden,shared,bounds[profile],scales[profile]) if hidden else {}
    for circle in normalized:
        if circle['object_id'] in confirmed:
            circle['bore_depth_evidence']=confirmed[circle['object_id']]
    width,height=sizes[face]
    status='aligned_scaled_rectangular_views' if scaled else 'aligned_rectangular_views'
    plate={'status':status,'shared_axis':'XY'[shared],
           'face':{'min':[0,0],'max':[width,height],'width':width,'height':height},
           'thickness':sizes[profile][separate],
           'source_view_bounds_mm':{name:bounds[i] for name,i in [('face',face),('profile',profile)]},
           'source_view_scale_factors':{name:scales[i] for name,i in [('face',face),('profile',profile)]},
           'source_view_scale_evidence':[{**item,'view':'face' if item['view']==face else 'profile'} for item in evidence]}
    return {'orthographic_plate':plate,'circular_contours':normalized,
            'circular_contour_status':'qualified' if normalized else 'none'}


def dwg_axial_stock(source):
    if not (source.get('axial_vector_basis') or source.get('solid_vectors_only')) or (
            source.get('coordinate_space')!='tflex_unscaled_model'):
        return None
    outlines=source.get('outlines') or []
    if not 10<=len(outlines)<=170:
        return None
    vectors=_axial_vectors(outlines,source.get('area_candidates') or [])
    if vectors is None:
        return None
    material,circles,centers,hatches,duplicates=vectors
    if not 2<=len(circles)<=18:
        return None
    loops=closed_line_loops([line for _,line in material],allow_diagonal=True)
    if len(loops)!=2:
        return None
    covered=[]
    for item,_,loop in hatches:
        matches=[index for index,shape in enumerate(loops) if _same_edges(loop,shape)]
        if len(matches)!=1 or matches[0] in covered:
            return None
        covered.append(matches[0])
    end_center=circles[0][1]
    if any(math.dist(center,end_center)>TOLERANCE or not math.isfinite(radius) or radius<=TOLERANCE
           for _,center,radius in circles):
        return None
    circle_radii=_unique_levels(radius for _,_,radius in circles)
    if len(circle_radii)!=len(circles):
        return None

    dimensions=source.get('dimensions') or []
    scales,scale_evidence=_dwg_view_scales(dimensions,('section','end_view'),
        lambda row:_axial_dimension_binding(row,loops,end_center,circles))
    section_factor,end_factor=scales['section'],scales['end_view']
    matches=[]
    for axis in (0,1):
        result=_read_section(loops,axis)
        if not result:
            continue
        center,base,bands,tapered=result
        if tapered:
            inner,outer=tapered_section_walls({'bands_mm':bands})
            radii={radius for radius,_ in inner+outer}
        else:
            radii={radius for band in bands for radius in band[2:]}
        end_radius=max(circle_radii)
        outside=end_center[axis]+end_radius<base-TOLERANCE or end_center[axis]-end_radius>base+bands[-1][1]+TOLERANCE
        if (not outside or not _near(end_center[1-axis],center) or not _near(end_radius*end_factor,max(radii)*section_factor)
                or not _near(min(circle_radii)*end_factor,min(radii)*section_factor)
                or any(not any(_near(read*end_factor,radius*section_factor) for radius in radii) for read in circle_radii)):
            continue
        axes=_checked_axes(centers,axis,base,center,bands[-1][1],end_center,end_radius)
        if axes is not None:
            matches.append((axis,center,base,bands,tapered,axes,radii))
    if len(matches)!=1:
        if scale_evidence:
            raise ValueError('После применения подтверждённых масштабов торцевой вид и разрез DWG расходятся.')
        return None
    axis,center,base,bands,tapered,axes,radii=matches[0]
    bands=[tuple(value*section_factor for value in band) for band in bands]
    if tapered and any(min(i0,i1,r0-i0,r1-i1)<=.2 for _,_,i0,i1,r0,r1 in bands):
        return None
    radii={radius*section_factor for radius in radii}
    levels={level for band in bands for level in band[:2]}
    check_dwg_dimensions(dimensions,
                         radii|{2*radius for radius in radii}|{abs(a-b) for a in levels for b in levels})
    radius=max(radii)
    height=bands[-1][1]
    if tapered:
        volume=sum(math.pi*(hi-lo)/3*(r0*r0+r0*r1+r1*r1-i0*i0-i0*i1-i1*i1)
                   for lo,hi,i0,i1,r0,r1 in bands)
        geometry={'geometry_family':'tapered_section','bands_mm':bands}
    else:
        slabs=[(lo,hi,i0,r0) for lo,hi,i0,_,r0,_ in bands]
        volume=sum(math.pi*(outer**2-inner**2)*(high-low) for low,high,inner,outer in slabs)
        geometry={'geometry_family':'axial_section','slabs_mm':slabs}
    return {**geometry,'center_xy_mm':[0,0],
            'min_mm':[-radius,-radius,0],'max_mm':[radius,radius,height],
            'size_mm':[2*radius,2*radius,height],'volume_mm3':volume,
            'source_section_axis':'XY'[axis],'source_section_origin_mm':[base,center],
            'source_end_center_mm':end_center,
            'source_view_scale_factors':scales,'source_view_scale_evidence':scale_evidence,
            'source_outline_ids':[identity for identity,_ in material]+[identity for identity,_,_ in circles],
            'source_axis_outline_ids':axes,'source_hatch_ids':[item['object_id'] for item,_,_ in hatches],
            'source_duplicate_hatch_outlines':duplicates}

def dwg_capsule_stock(source):
    """Recognize a two-line, two-semicircle profile at native DWG coordinates."""
    outlines=source.get('outlines') or []
    if source.get('curved_vector_basis') is not True or not 4<=len(outlines)<=20:
        return None
    arcs=[outline['arc'] for outline in outlines if outline.get('arc')]
    lines=[(outline['start'],outline['end']) for outline in outlines
           if _point(outline.get('start')) and _point(outline.get('end'))]
    circular=[outline for outline in outlines if outline.get('geometry_type')=='Circle']
    if len(arcs)!=2 or len(lines)!=2 or len(circular)+4!=len(outlines) or any(not all(_point(arc.get(key))
            for key in ('start','mid','end','center')) for arc in arcs):
        return None
    radius=arcs[0].get('radius')
    if (type(radius) not in (int,float) or not math.isfinite(radius) or radius<=TOLERANCE
            or any(type(arc.get('radius')) not in (int,float) or not _near(arc['radius'],radius)
                   for arc in arcs)):
        return None
    for axis in (0,1):
        transverse=1-axis
        first,last=sorted(arcs,key=lambda arc:arc['center'][axis])
        start,end=first['center'][axis],last['center'][axis]
        middle=first['center'][transverse]
        spacing=end-start
        if spacing<=TOLERANCE or not _near(last['center'][transverse],middle):
            continue
        def on_sheet(longitudinal,lateral):
            return [longitudinal,lateral] if axis==0 else [lateral,longitudinal]
        left=[on_sheet(start,middle-radius),on_sheet(start,middle+radius)]
        right=[on_sheet(end,middle-radius),on_sheet(end,middle+radius)]
        if not all(_same_line((arc['start'],arc['end']),side) and math.dist(arc['mid'],tip)<=TOLERANCE
                   for arc,side,tip in ((first,left,on_sheet(start-radius,middle)),
                                        (last,right,on_sheet(end+radius,middle)))):
            continue
        if not all(sum(_same_line(line,guide) for line in lines)==1 for guide in zip(left,right)):
            continue
        length=spacing+2*radius
        center=on_sheet((start+end)/2,middle)
        circles=_capsule_circles(circular,axis,start,end,middle,radius)
        if circles is None:
            raise ValueError('Круглый контур DWG выходит к краю детали или пересекается с другим отверстием. Проверьте исходный лист.')
        expected={radius,2*radius,spacing,length,*(circle['diameter'] for circle in circles)}
        for i in (0,1):
            values=[point[i] for point in (center, *[circle['center'] for circle in circles])]
            expected.update(abs(a-b) for a in values for b in values)
        check_dwg_dimensions(source.get('dimensions') or [],expected)
        return {'geometry_family':'capsule_profile','axis':'XY'[axis],'radius_mm':radius,
                'straight_length_mm':spacing,'source_center_mm':center,
                'profile_area_mm2':spacing*2*radius+math.pi*radius**2,
                'profile_size_mm':on_sheet(length,2*radius),'circular_contours':circles,
                'source_outline_ids':[outline['object_id'] for outline in outlines]}
    return None


def _capsule_circles(outlines,axis,start,end,middle,radius):
    circles=[]
    for outline in outlines:
        center=outline.get('center')
        diameter=outline.get('diameter')
        if (not _point(center) or type(diameter) not in (int,float) or not math.isfinite(diameter)
                or diameter<=2*TOLERANCE):
            return None
        longitudinal=max(start,min(end,center[axis]))
        clearance=math.hypot(center[axis]-longitudinal,center[1-axis]-middle)+diameter/2
        if clearance>=radius-TOLERANCE or any(
                math.dist(center,other['center'])<=(diameter+other['diameter'])/2+TOLERANCE
                for other in circles):
            return None
        circles.append({'object_id':outline['object_id'],'center':center,'diameter':diameter})
    return sorted(circles,key=lambda item:(item['center'][axis],item['center'][1-axis]))


def rebuild_capsule_stock(stock, document, invoke, *, source_type="DWG", verify_profile=None):
    pinned=document()['document_id']

    def run(operation,args):
        current=document()
        if current['document_id']!=pinned:
            raise RuntimeError(f'Целевой документ изменился во время построения профиля {source_type}.')
        return invoke('tflex_run',{'id':operation,'args':args,'operation_id':str(uuid4()),
                                  'document_id':pinned,'expected_revision':current['revision']})

    profile=run('create_capsule_profile',{'axis':stock['axis'],'radius_mm':stock['radius_mm'],
        'straight_length_mm':stock['straight_length_mm'],'name':f'Профиль с полукруглыми торцами по {source_type}'})['created_ref']
    extrusion=run('extrude',{'profile_ref':profile,'depth_mm':stock['size_mm'][2],'bind_capsule_thickness':True,
        'name':f'Выдавливание профиля {source_type}'})['created_ref']

    def current_extrusion():
        context=invoke('tflex_get_context',{})
        operations=context.get('operations') or []
        if (context.get('document')!=document() or document()['document_id']!=pinned or len(operations)!=1
                or operations[0]['ref']['id']!=extrusion['id'] or operations[0].get('top_level') is not True
                or operations[0].get('type')!='ThickenExtrusion'):
            raise RuntimeError(f'T-FLEX не подтвердил родное выдавливание по {source_type}.')
        return operations[0]['ref']

    for recovered in (False,True):
        reference=current_extrusion()
        try:
            whole=invoke('tflex_measure',{})['measurement']
            measured=invoke('tflex_measure',{'target_ref':reference})['measurement']
            if cad_reports_missing_geometry(whole) or cad_reports_missing_geometry(measured):
                if recovered:
                    raise RuntimeError(f'Геометрия {source_type} недоступна после полного перестроения.')
            else:
                if whole.get('valid') is not True:
                    raise RuntimeError(f'T-FLEX не подтвердил геометрию {source_type}.')
                _verify_capsule_extrusion(stock,measured,reference,source_type,invoke)
                if verify_profile:
                    verify_profile(stock,measured,invoke)
                return measured
        except RuntimeError as error:
            if recovered or 'Incorrect data' not in str(error):
                raise
            whole=invoke('tflex_measure',{})['measurement']
            measured=invoke('tflex_measure',{'target_ref':reference})['measurement']
            if not cad_reports_missing_geometry(whole) and not cad_reports_missing_geometry(measured):
                raise
        run('regenerate_document',{'mode':'full','target_ref':reference,'recovery_family':'capsule'})


def _verify_capsule_extrusion(stock,measured,reference,source_type,invoke):
    faces=invoke('tflex_list_faces',{'target_ref':reference,'include_bore_evidence':True})['faces']
    cylinders=[face for face in faces if face.get('surface_type')=='CylinderSurface']
    axis='XY'.index(stock['axis'])
    half=stock['straight_length_mm']/2
    centers=[]
    for face in cylinders:
        direction=face.get('cylinder_axis')
        origin=face.get('cylinder_axis_origin_mm')
        diameter=face.get('cylinder_diameter_mm')
        if direction and origin and diameter and _near(abs(direction[2]),1) and (
                _near(diameter,2*stock['radius_mm']) and _near(origin[1-axis],0)):
            centers.append(origin[axis])
    if (measured.get('bounds_valid') is not True or measured.get('valid') is not True
            or measured.get('body_count')!=1 or math.dist(measured['size_mm'],stock['size_mm'])>TOLERANCE
            or not math.isclose(measured.get('volume_mm3') or 0,stock['profile_area_mm2']*stock['size_mm'][2],rel_tol=1e-6)
            or len(cylinders)!=2 or len(centers)!=2 or math.dist(sorted(centers),[-half,half])>TOLERANCE):
        raise RuntimeError(f'Тело {source_type} не прошло сверку размеров, объёма или цилиндрических торцов.')


_CAPSULE_EDIT_LABELS={
    'радиус полукругов':'radius',
    'радиус полукруглых торцов':'radius',
    'расстояние между центрами дуг':'straight_length',
    'толщину детали с полукруглыми торцами':'thickness',
}


def capsule_dimension_request(prompt):
    match=re.fullmatch(r'\s*(?:измени|поменяй|увеличь|уменьши|сделай)\s+('+
        '|'.join(_CAPSULE_EDIT_LABELS)+r')\s+(?:до\s+)?(\d+(?:[,.]\d+)?)\s*(?:мм)?[.!]?\s*',prompt,re.I)
    if match:
        value=float(match[2].replace(',','.'))
        if math.isfinite(value) and value>0:
            return _CAPSULE_EDIT_LABELS[match[1].lower()],value


def resize_capsule_stock(request,document,invoke):
    role,nominal=request
    context=invoke('tflex_get_context',{})
    current=document()
    operations=context.get('operations') or []
    results=[item for item in operations if item.get('top_level') is True]
    if (context.get('document')!=current or len(results)!=1 or
            results[0].get('type') not in ('ThickenExtrusion','BooleanOperation') or
            sum(item.get('type')=='ThickenExtrusion' for item in operations)!=1):
        raise RuntimeError('Для этой правки нужна деталь из одного выдавливания профиля с полукруглыми торцами.')
    reference=results[0]['ref']
    measured=invoke('tflex_measure',{'target_ref':reference})['measurement']
    if (measured.get('bounds_valid') is not True or measured.get('valid') is not True
            or current!=document()):
        raise RuntimeError('Не удалось подтвердить геометрию текущей детали перед правкой.')
    x,y,z=measured['size_mm']
    dimensions={'radius':min(x,y)/2,'straight_length':abs(x-y),'thickness':z}
    receipt=invoke('tflex_run',{'id':'resize_capsule_stock','document_id':current['document_id'],
        'expected_revision':current['revision'],'operation_id':str(uuid4()),
        'args':{'target_ref':reference,'parameter':role,'expected_mm':dimensions[role],'value_mm':nominal}})
    evidence=receipt.get('capsule_stock_edit') or {}
    if evidence.get('verified') is not True:
        raise RuntimeError('T-FLEX не подтвердил перестроение профиля. Сверьте текущую ревизию в журнале.')
    dimensions[role]=nominal
    radius,length,thickness=(dimensions[key] for key in ('radius','straight_length','thickness'))
    expected=[length+2*radius,2*radius,thickness] if x>y else [2*radius,length+2*radius,thickness]
    actual=invoke('tflex_measure',{'target_ref':receipt['created_ref']})['measurement']
    if (actual.get('valid') is not True or actual.get('body_count')!=1 or
            math.dist(actual['size_mm'],expected)>TOLERANCE or not math.isclose(
                actual.get('volume_mm3') or 0,evidence['after']['volume_mm3'],rel_tol=1e-6)):
        raise RuntimeError('Правка выполнена, но повторный обмер T-FLEX не подтвердил новые размеры.')
    return evidence



def _separated_dwg_views(lines,axis):
    bands=[]
    for line in sorted(lines,key=lambda segment:min(point[axis] for point in segment)):
        low,high=sorted(point[axis] for point in line)
        if not bands or low>bands[-1][0]+TOLERANCE:
            bands.append([high,[line]])
        else:
            bands[-1][0]=max(bands[-1][0],high)
            bands[-1][1].append(line)
    return [part for _,part in bands]


def _orthogonal_view_scales(dimensions,views):
    def bind(row):
        first,last,span=_linear_witness_span(row)
        matches=[name for name,loop in views.items()
                 if _point_on_orthogonal_loop(first,loop) and _point_on_orthogonal_loop(last,loop)]
        if len(matches)!=1:
            raise ValueError('Точки размерного объекта DWG не привязаны к одному виду ступенчатой детали.')
        return matches[0],span
    scales,evidence=_dwg_view_scales(dimensions,views,bind)
    if evidence and {item['view'] for item in evidence}!=set(views):
        raise ValueError('Для определения масштаба ступенчатой детали нужны нативные размеры на обоих видах.')
    return scales,evidence


def _orthogonal_side_view(lines,points,axis,dimensions):
    depth=1-axis
    low,high=([measure(point[k] for line in lines for point in line) for k in (0,1)] for measure in (min,max))
    stations=_unique_levels(point[axis] for point in points)
    if not any(_near(a,b) for a,b in ((low[axis],stations[0]),(high[axis],stations[-1]),
                                     ((low[axis]+high[axis])/2,(stations[0]+stations[-1])/2))):
        return None
    boundary=[]
    ribs=[]
    for first,last in lines:
        fixed=next(k for k in (0,1) if _near(first[k],last[k]))
        value=first[fixed]
        if _near(value,low[fixed]) or _near(value,high[fixed]):
            boundary.append((first,last))
        elif fixed==axis:
            ribs.append((value,sorted((first[depth],last[depth]))))
        else:
            return None
    edges=closed_line_loops(boundary)
    corners={(x,y) for x in (low[0],high[0]) for y in (low[1],high[1])}
    if len(edges)!=1 or set(map(tuple,_merge_straight(edges[0])))!=corners:
        return None
    scales,evidence=_orthogonal_view_scales(dimensions,{'face':points,'profile':edges[0]})
    factor=scales['profile']
    thickness=(high[depth]-low[depth])*factor
    if not TOLERANCE<thickness<=100000:
        return None
    if not _near((high[axis]-low[axis])*factor,(stations[-1]-stations[0])*scales['face']):
        if evidence:
            raise ValueError('После применения масштабов общая сторона ступенчатых видов DWG не совпала.')
        return None
    projected_stations=[(station-stations[0])*scales['face'] for station in stations[1:-1]]
    by_station={}
    for value,interval in ribs:
        matches=[station for station in projected_stations if _near((value-low[axis])*factor,station)]
        if len(matches)!=1:
            return None
        by_station.setdefault(matches[0],[]).append((value,interval))
    for segments in by_station.values():
        cursor=low[depth]
        for start,end in sorted(interval for _,interval in segments):
            if not _near(start,cursor):
                return None
            cursor=end
        if not _near(cursor,high[depth]):
            return None
    side={'shared_axis':'XY'[axis],'min_mm':low,'max_mm':high,'thickness_mm':thickness,
          'visible_step_stations_mm':sorted(segments[0][0] for segments in by_station.values())}
    return side,scales,evidence


def dwg_orthogonal_stock(source):
    """Recover an orthogonal face and, when aligned, its side-view thickness."""
    outlines=source.get('outlines') or []
    if source.get('solid_vectors_only') is not True or not 6<=len(outlines)<=96:
        return None
    lines=[(item.get('start'),item.get('end')) for item in outlines]
    if any(not _point(first) or not _point(last) or
           not (_near(first[0],last[0]) ^ _near(first[1],last[1])) for first,last in lines):
        return None
    loops=closed_line_loops(lines)
    dimensions=source.get('dimensions') or []
    side=None
    if len(loops)==1:
        points=_merge_straight(loops[0])
        scales,evidence=_orthogonal_view_scales(dimensions,{'face':points})
    else:
        candidates=[]
        for depth in (0,1):
            views=_separated_dwg_views(lines,depth)
            if len(views)!=2:
                continue
            for face_index in (0,1):
                face=closed_line_loops(views[face_index])
                if len(face)!=1:
                    continue
                outline=_merge_straight(face[0])
                if 6<=len(outline)<=32:
                    side_view=_orthogonal_side_view(views[1-face_index],outline,1-depth,dimensions)
                    if side_view:
                        candidates.append((outline,*side_view))
        if len(candidates)!=1:
            return None
        points,side,scales,evidence=candidates[0]
    if not 6<=len(points)<=32:
        return None
    stations=[_unique_levels(point[axis] for point in points) for axis in (0,1)]
    absolute=[[min(levels,key=lambda level:abs(level-value)) for value,levels in zip(point,stations)]
              for point in points]
    edges=list(_edges(absolute))
    if any((first[0]==second[0])==(first[1]==second[1]) for first,second in edges):
        return None
    for i,(a,b) in enumerate(edges):
        for j,(c,d) in enumerate(edges[:i]):
            if i-j==1 or (j==0 and i==len(edges)-1):
                continue
            # The bounding boxes of axis-aligned segments intersect exactly
            # when the segments cross, overlap or touch.
            if all(max(min(a[k],b[k]),min(c[k],d[k]))<=min(max(a[k],b[k]),max(c[k],d[k])) for k in (0,1)):
                raise ValueError('Сегменты контура DWG пересекаются. Проверьте замкнутый контур исходного листа.')
    origin=[levels[0] for levels in stations]
    factor=scales['face']
    relative=[[(value-base)*factor for value,base in zip(point,origin)] for point in absolute]
    signed_area=sum(a[0]*b[1]-b[0]*a[1] for a,b in _edges(relative))/2
    if abs(signed_area)<=TOLERANCE:
        return None
    if signed_area<0:
        relative.reverse()
    index=min(range(len(relative)),key=relative.__getitem__)
    points=relative[index:]+relative[:index]
    x,y=[[(value-base)*factor for value in levels] for levels,base in zip(stations,origin)]
    if len(x)*len(y)>100 or x[-1]>100000 or y[-1]>100000:
        return None
    nominal_lengths={abs(a-b) for levels in (x,y) for a in levels for b in levels}
    if side:
        nominal_lengths.add(side['thickness_mm'])
    check_dwg_dimensions(dimensions,nominal_lengths)
    samples=[]
    for left,right in zip(x,x[1:]):
        mid_x=(left+right)/2
        for bottom,top in zip(y,y[1:]):
            mid_y=(bottom+top)/2
            crossings=sum(a[0]==b[0] and a[0]>mid_x and min(a[1],b[1])<mid_y<max(a[1],b[1])
                          for a,b in _edges(points))
            samples.append(([mid_x,mid_y],'inside' if crossings%2 else 'outside'))
    if not any(state=='outside' for _,state in samples):
        return None
    return {'geometry_family':'orthogonal_profile','source_origin_mm':origin,'profile_points_mm':points,
            'profile_size_mm':[x[-1],y[-1]],'profile_area_mm2':abs(signed_area),'sample_cells':samples,
            'source_outline_ids':[item['object_id'] for item in outlines],
            **({'source_side_view':side} if side else {}),
            **({'source_view_scale_factors':scales,'source_view_scale_evidence':evidence} if evidence else {})}


def rebuild_orthogonal_stock(stock, document, invoke, *, source_type="DWG"):
    pinned=document()['document_id']

    def run(operation,args):
        current=document()
        if current['document_id']!=pinned:
            raise RuntimeError(f'Целевой документ изменился во время построения контура {source_type}.')
        return invoke('tflex_run',{'id':operation,'args':args,'operation_id':str(uuid4()),
            'document_id':pinned,'expected_revision':current['revision']})['created_ref']

    top=stock['size_mm'][2]
    profile_label='Контур с наклонной стенкой' if stock.get('diagonal_profile') else 'Ступенчатый контур'
    profile_args={'name':f'{profile_label} {source_type}','bind_planar_coordinates':True,
                  'points_mm':[[-x,-y] for x,y in stock['profile_points_mm']]}
    if stock.get('diagonal_profile'):
        profile_args['allow_diagonal_edges']=True
    profile=run('create_polygon_profile',profile_args)
    result=run('extrude',{'profile_ref':profile,'depth_mm':top,'name':f'Выдавливание контура {source_type}'})
    measured=invoke('tflex_measure',{'target_ref':result})['measurement']
    if (measured.get('valid') is not True or measured.get('body_count')!=1 or
            math.dist(measured['min_mm'],[0,0,0])>TOLERANCE or
            math.dist(measured['max_mm'],stock['size_mm'])>TOLERANCE or not math.isclose(
                measured.get('volume_mm3') or 0,stock['volume_mm3'],rel_tol=1e-6)):
        raise RuntimeError(f'Габариты или объём модели расходятся с контуром {source_type}.')
    cells=stock['sample_cells']
    for index in range(0,len(cells),48):
        batch=cells[index:index+48]
        answer=invoke('tflex_sample_material',{'target_ref':result,'points_mm':[[*xy,top/2] for xy,_ in batch]})
        observed=[sample.get('enclosure') for sample in answer.get('samples',[])]
        if observed!=[state for _,state in batch]:
            raise RuntimeError(f'Материал модели не совпал с углами и выемками исходного контура {source_type}.')
    return measured
