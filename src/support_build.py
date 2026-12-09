"""Build and verify the centered, notched base and ribbed tower support family."""
from dataclasses import dataclass
import math
import re
from uuid import uuid4


SUPPORT_FIELDS = {
    'base_xyz_mm': 'Габариты основания по X, Y, Z по порядку.',
    'notch_xy_mm': 'Глубина выреза внутрь и ширина по Y, не координаты торцов X.',
    'tower_diameter_mm': 'Наружный диаметр стойки.',
    'tower_top_z_mm': 'Мировая отметка верхнего торца стойки Z.',
    'rib_thickness_mm': 'Полная толщина ребра по Y.',
    'rib_outer_x_mm': 'Положительный модуль X наружного нижнего конца ребра.',
    'rib_upper_x_mm': 'Положительный модуль X наружного верхнего конца ребра.',
    'rib_upper_z_mm': 'Мировая отметка Z наружного верхнего конца ребра.',
    'through_bore_mm': 'Диаметр нижнего сквозного отверстия.',
    'counterbore_diameter_mm': 'Диаметр верхней расточки.',
    'counterbore_depth_mm': 'Глубина верхней расточки от верхнего торца стойки.',
    'slot_width_mm': 'Полная ширина верхнего паза по X.',
    'slot_floor_z_mm': 'Мировая отметка дна верхнего паза Z.',
}

_NUMBER = r'([+-]?\d+(?:[.,]\d+)?)'
_TOLERANCE_MM = .015
_HEADER = (
    'Построй модель по проверенному паспорту опоры. Работай в уже подготовленной пустой детали. '
    'Построй все элементы и проверь геометрию через MCP. Модель оставь открытой для сохранения. '
    'Единицы мм. Начало X=Y=0 в центре основания, Z=0 на нижней плоскости.'
)
_INTRO = 'Паспорт полностью приведён ниже. Размеры сверены по главному и боковому полуразрезам и виду сверху.'
_FOOTER = (
    'Для контрольного образца положение наружных концов рёбер, сквозное исполнение нижнего отверстия '
    'и выход паза с двух сторон зафиксированы по проверенной инженерной реконструкции. Проверь одно тело '
    'и все перечисленные элементы. Не заменяй проверку сравнением одного объёма.'
)
_CLAUSES = (
    rf'- Основание {_NUMBER}\s*[×xх]\s*{_NUMBER}\s*[×xх]\s*{_NUMBER}\. По центру каждого торца '
    rf'X={_NUMBER} и {_NUMBER} прямоугольный сквозной вырез, глубина {_NUMBER} внутрь, ширина вдоль Y {_NUMBER}\.',
    rf'- Стойка по оси Z, центр \(0,\s*0\), наружный Ø{_NUMBER}\. '
    rf'Нижний торец Z={_NUMBER}, верхний торец Z={_NUMBER}\.',
    rf'- Два симметричных треугольных ребра вдоль ±X, толщина {_NUMBER} по Y, от Y={_NUMBER} до {_NUMBER}\. '
    rf'Наружные наклонные стороны идут от X=±{_NUMBER}, Z={_NUMBER} к X=±{_NUMBER}, Z={_NUMBER}\. '
    r'Внутри стойки продолжи ребро до X=0 для надёжного объединения\.',
    rf'- Ступенчатый канал по оси стойки\. Нижнее сквозное отверстие Ø{_NUMBER}\. '
    rf'Верхняя расточка Ø{_NUMBER} глубиной {_NUMBER} от Z={_NUMBER}\.',
    r'- Верхний паз проходит поперёк стойки вдоль Y от одной наружной стороны до другой\. '
    rf'Ширина {_NUMBER} по X, симметрично от {_NUMBER} до {_NUMBER}, дно Z={_NUMBER}\.',
)


@dataclass(frozen=True)
class SupportSpec:
    geometry: dict
    sources: dict[str, str]


def _agrees(a, b):
    return math.isclose(a, b, rel_tol=1e-12, abs_tol=1e-10)


def parse_support_prompt(prompt):
    """Accept a complete passport when all repeated dimensions and topology agree."""
    if not isinstance(prompt, str):
        return None
    lines = [' '.join(line.split()) for line in prompt.splitlines() if line.strip()]
    if len(lines) != 8 or lines[:2] != [_HEADER, _INTRO] or lines[-1] != _FOOTER:
        return None
    clauses = lines[2:-1]
    dimensions = []
    for pattern, clause in zip(_CLAUSES, clauses):
        match = re.fullmatch(pattern, clause.replace('−', '-'), re.I)
        if match is None:
            return None
        values = [float(number.replace(',', '.')) for number in match.groups()]
        if not all(map(math.isfinite, values)):
            return None
        dimensions.append(values)

    x, y, base, left, right, notch, notch_y = dimensions[0]
    diameter, tower_low, top = dimensions[1]
    rib, rib_low_y, rib_high_y, outer, rib_base, upper, rib_top = dimensions[2]
    bore, counter, counter_depth, counter_top = dimensions[3]
    slot, slot_left, slot_right, slot_floor = dimensions[4]
    redundant = [(left,-x/2), (right,x/2), (tower_low,base), (rib_base,base),
                 (rib_low_y,-rib/2), (rib_high_y,rib/2), (counter_top,top),
                 (slot_left,-slot/2), (slot_right,slot/2)]
    if not all(_agrees(actual, expected) for actual, expected in redundant):
        return None

    back, radius, step = x/2-notch, diameter/2, top-counter_depth
    if not (base > 0 and 0 < notch < x/2 and 0 < rib < notch_y < y
            and 0 < bore < counter < diameter < y and radius <= back
            and 0 < upper < outer <= back and outer > radius
            and base < rib_top < top and base < step < slot_floor < top
            and 0 < slot < counter and rib < diameter):
        return None
    # Keep the entire sloping rib face visible at its upper end at the edge of
    # the cylinder, and keep exposed rib material clear of the upper slot.
    circle_at_rib_edge = radius * math.sqrt(1-(rib/diameter)**2)
    if upper + 1e-10 < circle_at_rib_edge or slot/2 >= circle_at_rib_edge:
        return None
    geometry = dict(zip(SUPPORT_FIELDS, (
        [x,y,base], [notch,notch_y], diameter, top, rib, outer, upper, rib_top,
        bore, counter, counter_depth, slot, slot_floor,
    )))
    if not math.isfinite(_support_volume(geometry)):
        return None
    base_source, tower_source, rib_source, bore_source, slot_source = clauses
    sources = {
        'bounds':base_source, 'base_end_notches':base_source, 'tower':tower_source,
        'two_ribs':rib_source, 'through_bore':bore_source, 'counterbore':bore_source, 'slot':slot_source,
    }
    return SupportSpec(geometry, sources)


def _support_volume(g):
    x,y,base = g['base_xyz_mm']
    notch, notch_y = g['notch_xy_mm']
    radius, top = g['tower_diameter_mm']/2, g['tower_top_z_mm']
    half_rib = g['rib_thickness_mm']/2
    outer, upper, rib_top = (g[key] for key in ('rib_outer_x_mm','rib_upper_x_mm','rib_upper_z_mm'))
    bore, counter = g['through_bore_mm']/2, g['counterbore_diameter_mm']/2
    counter_depth = g['counterbore_depth_mm']
    half_slot, slot_floor = g['slot_width_mm']/2, g['slot_floor_z_mm']

    def chord(r, offset):
        return math.sqrt((r-offset)*(r+offset))

    def circular_strip(r, half_width):
        return 2*(half_width*chord(r,half_width) + r*r*math.asin(half_width/r))

    # Integrate the squared width between the cylinder and each triangle edge.
    def outside_edge(end):
        limit = chord(radius,end) if end < radius else 0
        if limit >= half_rib:
            return 0

        def primitive(v):
            return ((end*end + radius*radius)*v - v*v*v/3
                    - end*(v*chord(radius,v) + radius*radius*math.asin(v/radius)))

        return 2*(primitive(half_rib)-primitive(limit))

    rib_area = (outside_edge(outer)/(outer-upper)
                - (1/(outer-upper)+1/upper)*outside_edge(upper))
    base_volume = base*(x*y-2*notch*notch_y)
    tower_volume = math.pi*radius*radius*(top-base)
    channel_volume = math.pi*(bore*bore*(top-counter_depth)+counter*counter*counter_depth)
    slot_volume = (top-slot_floor)*(circular_strip(radius,half_slot)-circular_strip(counter,half_slot))
    return base_volume+tower_volume+(rib_top-base)*rib_area-channel_volume-slot_volume


def _stamp(value):
    if not isinstance(value, dict) or not value.get('document_id') or type(value.get('revision')) is not int:
        raise RuntimeError('MCP не подтвердил закреплённый документ и его ревизию.')
    return value['document_id'], value['revision']


def _near(actual, expected):
    return (type(actual) in (float,int) and math.isfinite(actual)
            and abs(actual-expected) <= _TOLERANCE_MM)


def _same(actual, expected):
    return (isinstance(actual,list) and len(actual) == len(expected)
            and all(_near(a,b) for a,b in zip(actual,expected)))


def _bounds(measurement, low, high):
    return _same(measurement.get('min_mm'),low) and _same(measurement.get('max_mm'),high)


def _axis(direction, index):
    return isinstance(direction,list) and len(direction) == 3 and abs(direction[index]) > .999999


def _verify(g, measurement, faces):
    x,y,base = g['base_xyz_mm']
    notch,notch_y = g['notch_xy_mm']
    diameter,top = g['tower_diameter_mm'],g['tower_top_z_mm']
    half_rib = g['rib_thickness_mm']/2
    outer,upper,rib_top = (g[key] for key in ('rib_outer_x_mm','rib_upper_x_mm','rib_upper_z_mm'))
    counter = g['counterbore_diameter_mm']
    step = top-g['counterbore_depth_mm']
    half_slot,slot_floor = g['slot_width_mm']/2,g['slot_floor_z_mm']

    planes = [face for face in faces if face.get('plane_normal')]
    signs = (-1,1)

    def plane(low, high, axis=None):
        return sum(_bounds(f,low,high) and (axis is None or _axis(f['plane_normal'],axis))
                   for f in planes) == 1

    back = x/2-notch
    notches = [
        plane([sign*back,-notch_y/2,0],[sign*back,notch_y/2,base],0)
        for sign in signs
    ]
    ribs = [
        plane([lo,-half_rib,base],[hi,half_rib,rib_top])
        for lo,hi in ((-outer,-upper),(upper,outer))
    ]

    def cylinder(size, lo, hi):
        return [
            f for f in faces if _near(f.get('cylinder_diameter_mm'),size)
            and _axis(f.get('cylinder_axis'),2) and _same(f.get('cylinder_axis_origin_mm',[])[:2],[0,0])
            and _near(f['min_mm'][2],lo) and _near(f['max_mm'][2],hi)
        ]

    def slot_face(f, axis, low_x, high_x, high_z):
        lo,hi = f['min_mm'],f['max_mm']
        return (_axis(f['plane_normal'],axis) and _near(lo[0],low_x) and _near(hi[0],high_x)
                and _near(lo[2],slot_floor) and _near(hi[2],high_z))

    def exits(selected, y_extent):
        if len(selected) != 2:
            return False
        negative,positive = sorted(selected,key=lambda f:f['min_mm'][1])
        return (_near(negative['min_mm'][1],-y_extent) and negative['max_mm'][1] < 0
                and _near(positive['max_mm'][1],y_extent) and positive['min_mm'][1] > 0)

    slot_floors = [f for f in planes if slot_face(f,2,-half_slot,half_slot,slot_floor)]
    radius = diameter/2
    wall_y = math.sqrt((radius-half_slot)*(radius+half_slot))
    slot_walls = [
        exits([f for f in planes if slot_face(f,0,s*half_slot,s*half_slot,top)],wall_y)
        for s in signs
    ]
    lower = cylinder(g['through_bore_mm'],0,step)
    through = (len(lower) == 1 and _same(lower[0].get('bore_axial_span_mm'),[0,step])
               and lower[0].get('bore_axis_void_below') is True
               and lower[0].get('bore_axis_void_above') is True)
    return {
        'bounds':_bounds(measurement,[-x/2,-y/2,0],[x/2,y/2,top]),
        'base_end_notches':all(notches),
        'tower':bool(cylinder(diameter,base,top)),
        'two_ribs':all(ribs),
        'through_bore':through,
        'counterbore':bool(cylinder(counter,step,top)),
        'slot':exits(slot_floors,radius) and all(slot_walls),
    }


def verify_support(spec, measurement, faces, native_mass_properties):
    g = spec.geometry
    criteria = _verify(g, measurement, faces)
    expected_volume = _support_volume(g)
    measured_volume = measurement.get('volume_mm3')
    volume_unavailable = native_mass_properties is False and measured_volume is None
    volume_ok = (type(measured_volume) in (int,float)
                 and math.isclose(measured_volume,expected_volume,abs_tol=.2,rel_tol=1e-7))
    features = [{'feature_id':key,'source':spec.sources[key],
                 'status':'checks_passed' if matched else 'mismatch'} for key,matched in criteria.items()]
    failed = [key for key,matched in criteria.items() if not matched]
    if not volume_ok and not volume_unavailable:
        failed.append('volume')
    if measurement.get('valid') is not True or measurement.get('body_count') != 1:
        failed.append('one_valid_body')
    if failed:
        raise RuntimeError('MCP не подтвердил элементы опоры: '+', '.join(failed)+'.')
    return {'features':features,'measurement':measurement,'expected_volume_mm3':expected_volume,
            'volume_status':'unavailable' if volume_unavailable else 'verified'}


def support_passport_checks(spec):
    """Describe independently computed faces and exits for the six saved support features."""
    g = spec.geometry
    x,y,base = g['base_xyz_mm']
    notch,notch_y = g['notch_xy_mm']
    radius,top = g['tower_diameter_mm']/2,g['tower_top_z_mm']
    half_rib = g['rib_thickness_mm']/2
    rib_end,rib_upper,rib_z = (g[key] for key in ('rib_outer_x_mm','rib_upper_x_mm','rib_upper_z_mm'))
    half_slot = g['slot_width_mm']/2
    floor = g['slot_floor_z_mm']
    counter = g['counterbore_diameter_mm']
    shoulder = top-g['counterbore_depth_mm']
    inner_y = math.sqrt((counter/2)**2-half_slot**2)
    wall_y = math.sqrt(radius**2-half_slot**2)
    sides = (-1,1)

    def face(low,high,kind='face',**criteria):
        return {'kind':kind,'expected':{'min_mm':low,'max_mm':high,'surface_type':'PlaneSurface',**criteria}}

    def bore(diameter,low,high):
        return {'kind':'bore_z','expected':{'center_xy_mm':[0,0],'diameter_mm':diameter,
                                          'z_span_mm':[low,high],'void_below':True,'void_above':True}}

    checks = {
        'base':[face([-x/2,-y/2,0],[x/2,y/2,0])],
        'notches':[],
        'tower':[face([-radius,-radius,base],[radius,radius,top],surface_type='CylinderSurface',
                      cylinder_axis='Z',cylinder_diameter_mm=2*radius,cylinder_center_uv_mm=[0,0])],
        'ribs':[],
        'slot':[],
        'channel':[bore(g['through_bore_mm'],0,shoulder),bore(counter,shoulder,top),
                   face([-counter/2,-counter/2,shoulder],[counter/2,counter/2,shoulder])],
    }
    for sign in sides:
        exterior = sign*y/2
        top_min,top_max = sorted((exterior,sign*half_rib))
        checks['base'] += [face([-x/2,exterior,0],[x/2,exterior,base]),
                           face([-x/2,top_min,base],[x/2,top_max,base])]
        back = sign*(x/2-notch)
        low,high = sorted((back,sign*x/2))
        checks['notches'].append(face([back,-notch_y/2,0],[back,notch_y/2,base],void_axis=0,void_side=sign))
        for side in sides:
            wall = side*notch_y/2
            checks['notches'].append(face([low,wall,0],[high,wall,base],void_axis=1,void_side=-side))
        checks['notches'].append(face([low,-notch_y/2,base],[high,notch_y/2,base],kind='face_absent'))
        low,high = sorted((sign*rib_upper,sign*rib_end))
        checks['ribs'].append(face([low,-half_rib,base],[high,half_rib,rib_z]))
        low,high = sorted((sign*inner_y,sign*radius))
        checks['slot'].append(face([-half_slot,low,floor],[half_slot,high,floor]))
        low,high = sorted((sign*inner_y,sign*wall_y))
        for side in sides:
            wall = side*half_slot
            checks['slot'].append(face([wall,low,floor],[wall,high,top]))
    return [{'feature_id':identifier,'checks':checks[identifier]} for identifier in checks]


def verify_support_stages(spec, measurement, faces, stages):
    g=spec.geometry
    x,y,base=g['base_xyz_mm']
    diameter,top=g['tower_diameter_mm'],g['tower_top_z_mm']
    checks={'bounds':_bounds(measurement,[-x/2,-y/2,0],[x/2,y/2,top])}
    planes=[row for row in faces if row.get('plane_normal')]
    if 'notches' in stages:
        notch,width=g['notch_xy_mm']
        back=x/2-notch
        checks['base_end_notches']=all(any(
            _bounds(face,[sign*back,-width/2,0],[sign*back,width/2,base])
            and _axis(face['plane_normal'],0) for face in planes) for sign in (-1,1))
    if 'ribs' in stages:
        outer,upper,height=(g[key] for key in ('rib_outer_x_mm','rib_upper_x_mm','rib_upper_z_mm'))
        half=g['rib_thickness_mm']/2
        checks['two_ribs']=all(any(_bounds(face,[low,-half,base],[high,half,height])
            for face in planes) for low,high in ((-outer,-upper),(upper,outer)))
    if 'slot' in stages:
        floor=g['slot_floor_z_mm']
        half=g['slot_width_mm']/2
        extent=math.sqrt((diameter/2)**2-half**2)
        checks['slot']=all(any(_axis(face['plane_normal'],0) and _near(face['min_mm'][0],sign*half)
            and _near(face['min_mm'][2],floor) and _near(face['max_mm'][2],top)
            and _near(face['max_mm'][1],extent) for face in planes) for sign in (-1,1))
    if 'bores' in stages:
        step=top-g['counterbore_depth_mm']
        for key,nominal,low,high in (('through_bore',g['through_bore_mm'],0,step),
                                     ('counterbore',g['counterbore_diameter_mm'],step,top)):
            checks[key]=any(_near(face.get('cylinder_diameter_mm'),nominal) and _axis(face.get('cylinder_axis'),2)
                and _same(face.get('cylinder_axis_origin_mm',[])[:2],[0,0])
                and _near(face['min_mm'][2],low) and _near(face['max_mm'][2],high)
                and (low>0 or face.get('bore_axis_void_below') is True and face.get('bore_axis_void_above') is True)
                for face in faces)
    failed=[key for key,valid in checks.items() if not valid]
    if measurement.get('valid') is not True or measurement.get('body_count')!=1:
        failed.append('one_valid_body')
    if failed:
        raise RuntimeError('MCP не подтвердил признаки достройки: '+', '.join(failed)+'.')
    return {'measurement':measurement,'features':[{'feature_id':key,'source':spec.sources[key],
              'status':'checks_passed'} for key in checks]}


def execute_support(spec, document, invoke, *, existing=None, stages=None):
    """Run typed stages on an empty document or the exact verified preceding stock."""
    complete={'notches','ribs','bores','slot'}
    stages=complete if stages is None else set(stages)
    if not stages or not stages<=complete:
        raise ValueError('Некорректный набор этапов достройки.')
    pinned,revision = _stamp(document())

    def check_pinned():
        if _stamp(document()) != (pinned,revision):
            raise RuntimeError('Закреплённый документ или ревизия изменились. Построение остановлено.')

    def read(name, args):
        check_pinned()
        data = invoke(name,args)
        check_pinned()
        return data

    context = read('tflex_get_context',{})
    if (_stamp(context.get('document')) != (pinned,revision)
            or not isinstance(context.get('operations'),list)):
        raise RuntimeError('MCP не подтвердил текущую геометрию детали.')
    if existing is None:
        listing = read('tflex_list_documents',{}).get('documents',[])
        selected = [item for item in listing if item.get('document_id') == pinned]
        if (len(selected) != 1 or _stamp(selected[0]) != (pinned,revision)
                or selected[0].get('has_model') is not False or selected[0].get('has_drawing') is not False
                or any(context.get(key) for key in ('operations','profiles','sketches','nodes','paths','lcss'))):
            raise RuntimeError('Для построения опоры нужен пустой закреплённый 3D-документ.')
    elif existing != {'document_id':pinned,'revision':revision}:
        raise RuntimeError('Текущая ревизия отличается от проверенной заготовки.')

    native_mass_properties = context.get('native_mass_properties')

    def valid_ref(ref, kind):
        return (isinstance(ref,dict) and ref.get('kind') == kind and type(ref.get('id')) is int
                and _stamp(ref) == (pinned,revision))

    def mutate(operation, args, kind='operation'):
        nonlocal context,revision
        check_pinned()
        data = invoke('tflex_run',{'id':operation,'args':args,'operation_id':str(uuid4()),
                                  'document_id':pinned,'expected_revision':revision})
        context = data.get('context') or {}
        next_id,next_revision = _stamp(context.get('document'))
        if next_id != pinned or next_revision <= revision:
            raise RuntimeError('MCP не подтвердил новую ревизию того же документа.')
        revision = next_revision
        check_pinned()
        ref = data.get('created_ref')
        if not valid_ref(ref,kind):
            raise RuntimeError('MCP не подтвердил ссылку на результат построения.')
        return ref

    def top_refs(ids):
        refs = [row.get('ref') for row in context['operations'] if row.get('top_level') is True]
        if (len(refs) != len(ids) or not all(valid_ref(ref,'operation') for ref in refs)
                or {ref['id'] for ref in refs} != ids):
            raise RuntimeError('MCP не подтвердил свежие ссылки на итоговые тела.')
        return {ref['id']:ref for ref in refs}

    def box(name, size, center):
        return mutate('create_block',dict(zip(('name','x_mm','y_mm','z_mm','center_mm'),(name,*size,center))))

    def cylinder(name, diameter, low, high):
        return mutate('create_cylinder',{'name':name,'axis':'Z','diameter_mm':diameter,
                                        'height_mm':high-low,'center_mm':[0,0,low+(high-low)/2]})

    def combine(body, tool, mode):
        refs = top_refs({body['id'],tool['id']})
        return mutate('boolean',{'type':mode,'target_ref':refs[body['id']],'tool_ref':refs[tool['id']]})

    g = spec.geometry
    x,y,base = g['base_xyz_mm']
    diameter,top = g['tower_diameter_mm'],g['tower_top_z_mm']
    allowance = 1.0
    if existing is None:
        body = box('Основание',[x,y,base],[0,0,base/2])
    else:
        bodies=[row['ref'] for row in context['operations'] if row.get('top_level') is True]
        if len(bodies)!=1:
            raise RuntimeError('Для достройки нужна ровно одна проверенная заготовка.')
        body=top_refs({bodies[0]['id']})[bodies[0]['id']]
    if 'notches' in stages:
        notch,notch_y = g['notch_xy_mm']
        for sign in (1,-1):
            width = notch+allowance
            side = '+X' if sign > 0 else '-X'
            cutter = box(f'Торцевой вырез {side}',[width,notch_y,base+2*allowance],
                         [sign*(x/2-notch+width/2),0,base/2])
            body = combine(body,cutter,'Subtract')
    if existing is None:
        tower = cylinder('Стойка',diameter,base,top)
        body = combine(body,tower,'Unite')

    if 'ribs' in stages:
        rib=g['rib_thickness_mm']
        outer,upper,rib_top=(g[key] for key in ('rib_outer_x_mm','rib_upper_x_mm','rib_upper_z_mm'))
        for sign in (1,-1):
            points = [[0,-base],[-sign*outer,-base],[-sign*upper,-rib_top]]
            if sign < 0:
                points.reverse()
            side = '+X' if sign > 0 else '-X'
            profile = mutate('create_polygon_profile',{'name':f'Контур ребра {side}','points_mm':points},'profile')
            rib_ref = mutate('extrude',{'name':f'Ребро {side}','profile_ref':profile,'depth_mm':rib})
            raw = read('tflex_measure',{'target_ref':rib_ref})['measurement']
            low,high = (0,outer) if sign > 0 else (-outer,0)
            raw_bottom,raw_top = raw['min_mm'][2],raw['max_mm'][2]
            if not _near(raw_top-raw_bottom,rib):
                raise RuntimeError('MCP не подтвердил толщину выдавленного ребра.')
            if _bounds(raw,[low,base,raw_bottom],[high,rib_top,raw_top]):
                quarter_turn = 1
            elif _bounds(raw,[low,-rib_top,raw_bottom],[high,-base,raw_top]):
                quarter_turn = -1
            else:
                raise RuntimeError('MCP не подтвердил положение выдавленного ребра.')
            y_offset = quarter_turn*(raw_bottom+raw_top)/2
            placed = mutate('transform_operation',{'target_ref':rib_ref,
                            'rotation_deg':[90*quarter_turn,0,0],'translation_mm':[0,y_offset,0]})
            physical = read('tflex_measure',{'target_ref':placed})['measurement']
            if not _bounds(physical,[low,-rib/2,base],[high,rib/2,rib_top]):
                raise RuntimeError('MCP не подтвердил мировые границы ребра.')
            body = combine(body,placed,'Unite')

    if 'bores' in stages:
        cutter = cylinder('Сквозное отверстие',g['through_bore_mm'],-allowance,top+allowance)
        body = combine(body,cutter,'Subtract')
        cutter = cylinder('Верхняя расточка',g['counterbore_diameter_mm'],top-g['counterbore_depth_mm'],top+allowance)
        body = combine(body,cutter,'Subtract')
    if 'slot' in stages:
        floor=g['slot_floor_z_mm']
        depth = top+allowance-floor
        cutter = box('Верхний паз',[g['slot_width_mm'],diameter+2*allowance,depth],[0,0,floor+depth/2])
        body = combine(body,cutter,'Subtract')

    body = top_refs({body['id']})[body['id']]
    measurement = read('tflex_measure',{})['measurement']
    faces = read('tflex_list_faces',{'target_ref':body,'include_bore_evidence':True})['faces']
    if _stamp(read('tflex_get_context',{}).get('document')) != (pinned,revision):
        raise RuntimeError('Ревизия модели изменилась во время проверки опоры.')
    verified = (verify_support(spec, measurement, faces, native_mass_properties) if stages==complete
                else verify_support_stages(spec,measurement,faces,stages))
    return {'status':'succeeded','document_id':pinned,'revision':revision,'all_checks_passed':True,
            'body_count':1,'geometry_valid':True,**verified}
