"""Typed, stepwise MCP construction for an explicitly dimensioned rectangular plate."""
from dataclasses import dataclass
import math
from pathlib import PureWindowsPath
import re
from uuid import uuid4


PLATE_TOOL = 'tflex_build_rectangular_plate'
PLATE_SYSTEM = (
    'Вызови tflex_build_rectangular_plate один раз через tool_calls. Перенеси точные мировые размеры '
    'из задания в мм. Для заготовки укажи нижнюю и верхнюю XYZ-границы, для каждого отверстия '
    'его отдельный центр XY и диаметр в порядке задания, для кармана границы XY и отметку дна Z. '
    'Проверку, сохранение и ссылки CAD обрабатывает чат.'
)
PLATE_RETRY = (
    'Вызов не принят. Верни один структурированный вызов tflex_build_rectangular_plate '
    'со всеми полями схемы и точными числами из исходного задания. Используй JSON tool_calls.'
)

_NUMBER = r'[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)'
_START = re.compile(
    r'\s*(?:построй|создай|сделай)\s+(?:в\s+(?:(?:текущем|открытом|пустом|закрепл[её]нном|3d[- ]?)\s*)+'
    r'документе\s+)?(?:одну\s+)?(?:прямоугольную\s+)?плиту\s*'
    rf'(?:(?P<width>{_NUMBER})\s*[×xх]\s*(?P<length>{_NUMBER})\s*[×xх]\s*(?P<height>{_NUMBER})\s*мм\s*)?[.!]',
    re.I,
)
def _coordinate(name,axes):
    return r'\[\s*' + r'\s*,\s*'.join(rf'(?P<{name}_{axis}>{_NUMBER})' for axis in axes) + r'\s*\]'


_CENTER_STOCK = re.compile(
    rf'\s*(?:построй|создай|сделай)\s+(?:прямоугольную\s+)?плиту\s+'
    rf'(?P<width>{_NUMBER})\s*[×xх]\s*(?P<length>{_NUMBER})\s*[×xх]\s*(?P<height>{_NUMBER})'
    rf'\s*мм\s*[,;]\s*центр(?:ом)?\s*{_coordinate("stock","xyz")}\s*[.!]',re.I)
_ORIGIN_BLOCK = re.compile(
    rf'\s*(?:построй|создай|сделай)\s+(?:прямоугольный\s+)?блок\s+'
    rf'(?P<width>{_NUMBER})\s*[×xх]\s*(?P<length>{_NUMBER})\s*[×xх]\s*(?P<height>{_NUMBER})'
    r'\s*мм\s*[,;]\s*центр\s+в\s+начале\s+координат\s*[.!]',re.I)
_CENTERED_HOLES = re.compile(
    r'\s*(?:сделай|выполни|просверли)\s+два\s+сквозных\s+отверстия\s+(?:по|вдоль)\s+(?:оси\s+)?Z\s*:\s*'
    rf'[Ø⌀∅]\s*(?P<a_d>{_NUMBER})\s*(?:мм\s*)?с\s+центром\s*(?:XY\s*)?{_coordinate("a","xy")}'
    rf'\s+и\s+[Ø⌀∅]\s*(?P<b_d>{_NUMBER})\s*(?:мм\s*)?с\s+центром\s*(?:XY\s*)?{_coordinate("b","xy")}\s*[.!]',re.I)
_CENTER_POCKET = re.compile(
    r'\s*(?:сверху\s+)?(?:сделай|вырежи|выполни)\s+(?:сверху\s+)?'
    r'центральный\s+(?:прямоугольный\s+)?карман\s+'
    rf'(?P<width>{_NUMBER})\s*[×xх]\s*(?P<length>{_NUMBER})\s*мм\s*[,;]?\s*'
    rf'глубин(?:а|ой)\s+(?P<depth>{_NUMBER})\s*мм\s*[.!]',re.I)
_BORE_COUNT = {'одно':1,'два':2,'три':3,'четыре':4,'пять':5,'шесть':6}
_BORE_GROUP = re.compile(
    r'\s*(?:сделай|выполни|просверли)\s+(?P<count>одно|два|три|четыре|пять|шесть|\d{1,2})\s+'
    r'сквозн(?:ое|ых)\s+отверсти(?:е|я|й)\s+(?:по|вдоль)\s+(?:оси\s+)?Z\s*:\s*',re.I)
_POSITIONED_BORE = re.compile(
    rf'[Ø⌀∅]\s*(?P<diameter>{_NUMBER})\s*(?:мм\s*)?с\s+центром\s*(?:XY\s*)?{_coordinate("bore","xy")}',re.I)
_BORE_ORDINALS = ('первое','второе','третье','четвертое')
_ORDINAL_BORE_GROUP = re.compile(
    r'\s*через\s+блок\s+(?:по|вдоль)\s+(?:оси\s+)?Z\s+'
    r'(?:сделай|выполни|просверли)\s+(?P<count>два|три|четыре|[234])\s+'
    r'(?:независимых\s+)?сквозных\s+отверстия\s*[.!:]',re.I)
_ORDINAL_BORE = re.compile(
    rf'\s*(?P<ordinal>первое|второе|третье|четв[её]ртое)(?:\s+отверстие)?\s*[-–—:]?\s*'
    rf'[Ø⌀∅]\s*(?P<diameter>{_NUMBER})\s*(?:мм\s*)?с\s+центром\s+'
    rf'[XХ]\s*=\s*(?P<bore_x>{_NUMBER})\s*(?:мм\s*)?,\s*'
    rf'[YУ]\s*=\s*(?P<bore_y>{_NUMBER})\s*(?:мм\s*)?',re.I)
_POSITIONED_CUT = re.compile(
    r'\s*(?:сверху\s+)?(?:сделай|вырежи|выполни)\s+(?:сверху\s+)?'
    r'(?:прямоугольн(?:ый|ое)\s+)?(?P<kind>карман|сквозное\s+окно)\s+'
    rf'(?P<width>{_NUMBER})\s*[×xх]\s*(?P<length>{_NUMBER})\s*мм\s*[,;]?\s*'
    rf'с\s+центром\s*(?:XY\s*)?{_coordinate("cut","xy")}'
    rf'(?:\s*[,;]?\s*глубин(?:а|ой)\s+(?P<depth>{_NUMBER})\s*мм)?\s*[.!]',re.I)
_SHORT_VERIFY = re.compile(r'\s*Проверь(?:\s+геометрию)?[.!]?\s*',re.I)


_WORLD = re.compile(r'\s*Все координаты мировые,?\s+в миллиметрах[.!]', re.I)


def _axis(axis, prefix):
    return (rf'{axis}\s*(?:от\s+|=\s*)?(?P<{prefix}_min>{_NUMBER})\s*(?:до\s+|…|\.\.)'
            rf'\s*(?P<{prefix}_max>{_NUMBER})')


_BOUNDS = re.compile(
    rf'\s*(?:Плита\s+занимает\s+)?{_axis("X", "x")}\s*[,;]\s*'
    rf'{_axis("Y", "y")}\s*[,;]\s*{_axis("Z", "z")}\s*(?:мм)?[.!]',
    re.I,
)


def _hole(prefix):
    return (rf'(?:[Ø⌀∅]|диаметром\s+)(?P<{prefix}_d>{_NUMBER})\s*(?:мм\s*)?'
            rf'(?:с\s+)?центром\s+X\s*=\s*(?P<{prefix}_x>{_NUMBER})\s*,\s*'
            rf'Y\s*=\s*(?P<{prefix}_y>{_NUMBER})')


_HOLES = re.compile(
    r'\s*(?:сделай|выполни|построй|создай)\s+два\s+сквозных\s+отверстия\s+по\s+(?:оси\s+)?Z'
    rf'(?:\s+на всю толщину)?\s*:\s*{_hole("a")}\s+и\s+{_hole("b")}[.!]',
    re.I,
)
_POCKET = re.compile(
    r'\s*(?:сверху\s+)?(?:выполни|сделай|вырежи|создай)\s+глухой\s+прямоугольный\s+карман\s*'
    rf'(?:(?P<width>{_NUMBER})\s*[×xх]\s*(?P<length>{_NUMBER})\s*мм\s*)?'
    rf'(?:глубиной\s+(?P<depth>{_NUMBER})\s*мм\s*)?:\s*'
    rf'{_axis("X", "x")}\s*[,;]\s*{_axis("Y", "y")}'
    rf'(?:\s*[,;]\s*(?:верхняя\s+поверхность|верх)\s+Z\s*=\s*(?P<top>{_NUMBER}))?'
    rf'(?:\s*[,;]\s*дно\s+Z\s*=\s*(?P<floor>{_NUMBER}))?[.!]',
    re.I,
)
_VERIFY = re.compile(r'\s*Проверь\s+оба\s+отверстия\s+и\s+карман\s+отдельно[.!]', re.I)
_SAVE = re.compile(r'\s*Сохрани\s+(?:готовую\s+)?(?:деталь|модель)\s+в\s+[«"](?P<path>[^«»"\r\n]+)[»"][.!]?', re.I)
_PINNED = re.compile(r'\s*Выполни\s+все\s+действия\s+в\s+текущем\s+закрепл[её]нном\s+документе[.!]', re.I)

_CORNER_PLATE = re.compile(
    rf'\s*(?:построй|создай|сделай)\s+(?:прямоугольную\s+)?плиту\s+'
    rf'(?P<x>{_NUMBER})\s*[×xх]\s*(?P<y>{_NUMBER})\s*[×xх]\s*(?P<t>{_NUMBER})\s*(?:мм)?'
    rf'\s*[,;]\s*низ\s*Z\s*=\s*(?P<z>{_NUMBER})\s*[,;]\s*начало\s+контура\s*'
    rf'\(\s*(?P<ox>{_NUMBER})\s*,\s*(?P<oy>{_NUMBER})\s*\)\s*[,;]\s*'
    rf'(?:вырезанный|вырежи)\s+угол\s+{_axis("X", "cut_x")}\s*[,;]\s*{_axis("Y", "cut_y")}'
    r'\s*(?:мм)?\s*[.!]?(?:\s*Проверь(?:\s+геометрию)?[.!]?)?\s*',
    re.I,
)


def corner_plate_plan(prompt):
    """Compile an explicit through corner cut into six outline segments."""
    match = _CORNER_PLATE.fullmatch(re.sub(r'(?<!\w)[Хх](?=\s*(?:от\b|=|[-+\d]))','X',prompt.replace('−', '-')))
    if not match:
        return
    width, length, thickness, bottom, x0, y0 = _numbers(match, ('x','y','t','z','ox','oy'))
    xa, xb, ya, yb = _numbers(match, ('cut_x_min','cut_x_max','cut_y_min','cut_y_max'))
    values = (width,length,thickness,bottom,x0,y0,xa,xb,ya,yb)
    if not all(math.isfinite(n) for n in values) or min(width,length,thickness) <= 0:
        return
    x1,y1,top = x0+width,y0+length,bottom+thickness
    if not all(map(math.isfinite,(x1,y1,top))):
        return
    left, right, front, back = (math.isclose(a,b,abs_tol=1e-9,rel_tol=0)
                               for a,b in ((xa,x0),(xb,x1),(ya,y0),(yb,y1)))
    xa,xb,ya,yb = x0 if left else xa,x1 if right else xb,y0 if front else ya,y1 if back else yb
    if not (x0 <= xa < xb <= x1 and y0 <= ya < yb <= y1):
        return
    if left == right or front == back:
        return
    # Describe the outer contour counterclockwise. Reflect it for another corner.
    inner_x,inner_y = (xb if left else xa),(yb if front else ya)
    far_x,far_y = (x1 if left else x0),(y1 if front else y0)
    near_x,near_y = (x0 if left else x1),(y0 if front else y1)
    points = [[far_x,far_y],[near_x,far_y],[near_x,inner_y],[inner_x,inner_y],
              [inner_x,near_y],[far_x,near_y]]
    if left != front:
        points.reverse()
    checks = [{'after':'plate','scope':'model','expected':{'body_count':1,'size_mm':[width,length,thickness]}}]
    for start, end in zip(points,points[1:]+points[:1]):
        checks.append({'after':'plate','scope':'face','selector':{
            'kind':'face','target':{'$step':'plate'},'surface_type':'PlaneSurface',
            'bounds':{'min_mm':[*map(min,zip(start,end)),bottom], 'max_mm':[*map(max,zip(start,end)),top]},
        }})
    steps = [
        # Native Top's X and Y profile coordinates are opposite to the model axes.
        {'key':'outline','id':'create_polygon_profile','args':{'points_mm':[[-x,-y] for x,y in points]}},
        {'key':'plate','id':'extrude','args':{'profile_ref':{'$step':'outline'},'depth_mm':thickness,'start_mm':bottom}},
    ]
    return steps, checks


_CUT_PLATE = re.compile(
    rf'\s*Из\s+(?:прямоугольной\s+)?плиты\s+(?P<x>{_NUMBER})\s*[×xх]\s*(?P<y>{_NUMBER})'
    rf'\s*[×xх]\s*(?P<t>{_NUMBER})\s*(?:мм\s*)?с\s+низом\s+Z\s*=\s*(?P<z>{_NUMBER})'
    rf'(?:\s*[,;]\s*начало\s+контура\s*\(\s*(?P<ox>{_NUMBER})\s*,\s*(?P<oy>{_NUMBER})\s*\))?'
    r'\s*[,;]?\s*вычти\s+', re.I,
)
_CUT = re.compile(
    rf'(?P<label>(?:глухой\s+)?(?:прямоугольный\s+)?(?:карман|паз)|(?:сквозное\s+)?окно)\s+'
    rf'{_axis("X", "cut_x")}\s*[,;]\s*{_axis("Y", "cut_y")}\s+'
    rf'(?:(?:на|глубиной)\s+(?P<depth>{_NUMBER})\s*(?:мм\s*)?сверху|(?P<through>насквозь))', re.I,
)
_FEATURE_END = re.compile(r'\s*[.!]')
_CUT_SEPARATOR = re.compile(r'\s*(?:[,;]\s*(?:и\s+)?|и\s+)', re.I)


@dataclass(frozen=True)
class RectangularCut:
    low: tuple[float, float]
    high: tuple[float, float]
    floor: float
    through: bool
    source: str


def parse_rectangular_cut_plate(prompt):
    text = prompt.replace('−','-')
    prefix = _CUT_PLATE.match(text)
    if not prefix:
        return
    width,length,thickness,bottom = _numbers(prefix,('x','y','t','z'))
    x0,y0 = _numbers(prefix,('ox','oy')) if prefix['ox'] is not None else (0,0)
    low, high = [x0,y0,bottom], [x0+width,y0+length,bottom+thickness]
    if min(width,length,thickness)<=0 or not all(map(math.isfinite, (*low,*high))):
        return
    rest = text[prefix.end():]
    cuts = []
    while rest and len(cuts)<12:
        match = _CUT.match(rest)
        if not match:
            return
        xa,xb,ya,yb = _numbers(match,('cut_x_min','cut_x_max','cut_y_min','cut_y_max'))
        through = match['through'] is not None
        label = match['label'].lower()
        depth = thickness if through else _numbers(match,('depth',))[0]
        if (not (low[0]<xa<xb<high[0] and low[1]<ya<yb<high[1])
                or not (through or 0<depth<thickness)
                or through and 'глухой' in label
                or not through and label.endswith('окно')):
            return
        if any(xa<=prior.high[0] and xb>=prior.low[0] and ya<=prior.high[1] and yb>=prior.low[1] for prior in cuts):
            return
        floor = low[2] if through else high[2]-depth
        cuts.append(RectangularCut((xa,ya),(xb,yb),floor,through,match[0]))
        rest = rest[match.end():]
        if re.fullmatch(r'\s*[.!]?\s*(?:Проверь(?:\s+геометрию)?[.!]?)?\s*',rest,re.I):
            return low,high,cuts
        separator = _CUT_SEPARATOR.match(rest)
        if not separator:
            return
        rest = rest[separator.end():]


@dataclass(frozen=True)
class CompoundPlate:
    low: list[float]
    high: list[float]
    bores: list[tuple[float,float,float]]
    cuts: list[RectangularCut]


def parse_compound_plate(prompt):
    text = prompt.replace('−','-')
    stock = _CENTER_STOCK.match(text)
    if stock:
        center = _numbers(stock,('stock_x','stock_y','stock_z'))
    else:
        stock = _ORIGIN_BLOCK.match(text)
        if not stock:
            return
        center = (0,0,0)
    dimensions = _numbers(stock,('width','length','height'))
    low,high = [[point+sign*size/2 for point,size in zip(center,dimensions)] for sign in (-1,1)]
    if min(dimensions)<=0 or not all(map(math.isfinite,[*low,*high])):
        return
    rest = text[stock.end():]
    bores,cuts = [],[]
    while rest.strip() and not _SHORT_VERIFY.fullmatch(rest):
        ordinal_group = _ORDINAL_BORE_GROUP.match(rest)
        group = ordinal_group or _BORE_GROUP.match(rest)
        if group:
            token = group['count'].lower()
            count = int(token) if token.isascii() and token.isdigit() else _BORE_COUNT.get(token,0)
            if not 1<=count<=16-len(bores)-len(cuts):
                return
            rest = rest[group.end():]
            for index in range(count):
                bore = (_ORDINAL_BORE if ordinal_group else _POSITIONED_BORE).match(rest)
                if not bore:
                    return
                if ordinal_group and bore['ordinal'].lower().replace('ё','е') != _BORE_ORDINALS[index]:
                    return
                bores.append(tuple(_numbers(bore,('bore_x','bore_y','diameter'))))
                rest = rest[bore.end():]
                separator = (_CUT_SEPARATOR if not ordinal_group and index+1<count else _FEATURE_END).match(rest)
                if not separator:
                    return
                rest = rest[separator.end():]
            continue

        cut = _POSITIONED_CUT.match(rest)
        if not cut or len(bores)+len(cuts)>=16:
            return
        width,length,x,y = _numbers(cut,('width','length','cut_x','cut_y'))
        through = cut['kind'].lower()!='карман'
        if through != (cut['depth'] is None):
            return
        depth = dimensions[2] if through else _numbers(cut,('depth',))[0]
        a,b = (x-width/2,y-length/2),(x+width/2,y+length/2)
        if (not all(map(math.isfinite,(*a,*b,depth))) or not 0<depth<=dimensions[2]
                or not through and depth==dimensions[2]
                or any(not low[i]<a[i]<b[i]<high[i] for i in range(2))
                or any(all(a[i]<=prior.high[i] and b[i]>=prior.low[i] for i in range(2)) for prior in cuts)):
            return
        cuts.append(RectangularCut(a,b,low[2] if through else high[2]-depth,through,cut[0].strip()))
        rest = rest[cut.end():]

    if not bores and not cuts:
        return
    for index,(x,y,d) in enumerate(bores):
        radius=d/2
        if (not all(map(math.isfinite,(x,y,d))) or radius<=0
                or not (low[0]<x-radius<x+radius<high[0] and low[1]<y-radius<y+radius<high[1])
                or any(math.hypot(x-u,y-v)<=radius+prior/2 for u,v,prior in bores[:index])
                or any(math.hypot(*(pos-min(max(pos,a),b) for pos,a,b in zip((x,y),cut.low,cut.high)))<=radius
                       for cut in cuts)):
            return
    return CompoundPlate(low,high,bores,cuts)


def rectangular_cut_checks(low, high, floor, top, *, through=False):
    x0,y0 = low
    x1,y1 = high
    def wall(min_mm,max_mm,axis,side):
        return {'kind':'face','expected':{'surface_type':'PlaneSurface',
                'min_mm':min_mm,'max_mm':max_mm,'void_axis':axis,'void_side':side}}
    checks = [wall([x0,y0,floor],[x0,y1,top],0,1),
              wall([x1,y0,floor],[x1,y1,top],0,-1),
              wall([x0,y0,floor],[x1,y0,top],1,1),
              wall([x0,y1,floor],[x1,y1,top],1,-1)]
    if through:
        for height in (floor,top):
            checks.append({'kind':'face_absent','expected':{
                'surface_type':'PlaneSurface','min_mm':[*low,height],'max_mm':[*high,height],
            }})
    else:
        checks.append(wall([*low,floor],[*high,floor],2,1))
    return checks


def execute_compound_plate(spec, document, invoke):
    low,high = spec.low,spec.high
    top = high[2]
    center_z = (low[2]+top)/2
    thickness = top-low[2]

    def construct(mutate,combine):
        stock = mutate('create_block',block_from_bounds(low,high))
        tools = [mutate('create_cylinder',{'axis':'Z','center_mm':[x,y,center_z],
                  'height_mm':thickness+2,'diameter_mm':d}) for x,y,d in spec.bores]
        for cut in spec.cuts:
            tools.append(mutate('create_block',block_from_bounds(
                [*cut.low,cut.floor-1 if cut.through else cut.floor],[*cut.high,top+1])))
        combine('Subtract',stock,*tools)

    checks = [{'feature_id':'stock','checks':[{'kind':'bounds','expected':{'min_mm':low,'max_mm':high}}]}]
    sources = [{'feature_id':'stock','source':'Габариты и положение заготовки.'}]
    for index,(x,y,d) in enumerate(spec.bores,1):
        feature_id = f'bore_{index}'
        sources.append({'feature_id':feature_id,'source':f'Сквозное Ø{d:g}, центр ({x:g}, {y:g}).'})
        checks.append({'feature_id':feature_id,'checks':[{'kind':'bore_z','expected':{
            'center_xy_mm':[x,y],'diameter_mm':d,'z_span_mm':[low[2],top],'void_below':True,'void_above':True,
        }}]})
    for index,cut in enumerate(spec.cuts,1):
        feature_id = f'cut_{index}'
        sources.append({'feature_id':feature_id,'source':cut.source})
        checks.append({'feature_id':feature_id,'checks':rectangular_cut_checks(
            cut.low,cut.high,cut.floor,top,through=cut.through)})
    return execute_solid(document,invoke,construct,checks,{'required_features':sources})


def execute_rectangular_cut_plate(spec, document, invoke):
    low, high, cuts = spec
    def construct(mutate,combine):
        stock = mutate('create_block',block_from_bounds(low,high))
        for cut in cuts:
            cutter = mutate('create_block',block_from_bounds(
                [*cut.low,cut.floor-1 if cut.through else cut.floor],[*cut.high,high[2]+1]))
            stock = combine('Subtract',stock,cutter)

    checks = [{'feature_id':'stock','checks':[{'kind':'bounds','expected':{'min_mm':low,'max_mm':high}}]}]
    sources = [{'feature_id':'stock','source':'Габариты и положение плиты.'}]
    for index,cut in enumerate(cuts,1):
        feature_id = f'cut_{index}'
        checks.append({'feature_id':feature_id,'checks':rectangular_cut_checks(
            cut.low,cut.high,cut.floor,high[2],through=cut.through)})
        sources.append({'feature_id':feature_id,'source':cut.source})
    return execute_solid(document,invoke,construct,checks,{'required_features':sources})


_FIELDS = {
    'stock_min_mm': (3, 'Нижние границы заготовки X,Y,Z.'),
    'stock_max_mm': (3, 'Верхние границы заготовки X,Y,Z.'),
    'first_hole_center_xy_mm': (2, 'Центр первого сквозного отверстия X,Y.'),
    'first_hole_diameter_mm': (0, 'Диаметр первого отверстия в мм.'),
    'second_hole_center_xy_mm': (2, 'Центр второго сквозного отверстия X,Y.'),
    'second_hole_diameter_mm': (0, 'Диаметр второго отверстия в мм.'),
    'pocket_min_xy_mm': (2, 'Минимум кармана по X,Y.'),
    'pocket_max_xy_mm': (2, 'Максимум кармана по X,Y.'),
    'pocket_floor_z_mm': (-1, 'Мировая отметка дна кармана Z в мм.'),
}


def plate_tool_definition():
    properties = {}
    for key, (size, description) in _FIELDS.items():
        shape = {'type': 'array', 'minItems': size, 'maxItems': size,
                 'items': {'type': 'number'}} if size > 0 else {'type': 'number'}
        if size == 0:
            shape['exclusiveMinimum'] = 0
        properties[key] = {**shape, 'description': description}
    return {'type': 'function', 'function': {
        'name': PLATE_TOOL, 'strict': True, 'description': 'Передать точную геометрию заданной плиты.',
        'parameters': {'type': 'object', 'additionalProperties': False, 'properties': properties,
                       'required': list(properties)},
    }}


@dataclass(frozen=True)
class PlateSpec:
    geometry: dict
    sources: tuple[str, ...]
    save_path: str | None
    compact_input: bool = False


def _numbers(match, keys):
    return [float(match[key].replace(',', '.')) for key in keys]


def _agrees(match, key, expected):
    return match[key] is None or math.isclose(_numbers(match, [key])[0], expected, rel_tol=1e-12, abs_tol=1e-10)


def centered_plate_prompt(prompt):
    text = prompt.replace('−','-')
    parts = []
    for pattern in (_CENTER_STOCK,_CENTERED_HOLES,_CENTER_POCKET):
        match = pattern.match(text)
        if not match:
            return
        parts.append(match)
        text = text[match.end():]
    if text.strip() and not _SHORT_VERIFY.fullmatch(text):
        return
    stock,holes,pocket = parts
    center = _numbers(stock,('stock_x','stock_y','stock_z'))
    size = _numbers(stock,('width','length','height'))
    lo = [point-length/2 for point,length in zip(center,size)]
    hi = [point+length/2 for point,length in zip(center,size)]
    first,second = [_numbers(holes,(f'{label}_x',f'{label}_y',f'{label}_d')) for label in ('a','b')]
    p_size = _numbers(pocket,('width','length'))
    p_lo = [point-length/2 for point,length in zip(center,p_size)]
    p_hi = [point+length/2 for point,length in zip(center,p_size)]
    floor = hi[2]-_numbers(pocket,('depth',))[0]
    return checked_plate_spec(lo,hi,first,second,p_lo,p_hi,floor,stock[0],pocket[0],None,compact_input=True)


def parse_plate_prompt(prompt):
    """Recognize complete specifications in the supported syntax, leaving other turns to MCP."""
    centered = centered_plate_prompt(prompt)
    if centered is not None:
        return centered
    # Normalize axis spelling inside dimension clauses while preserving the original Russian text and save path.
    remaining = re.sub(r'(?<!\w)[Хх](?=\s*(?:от\b|=))', 'X', prompt).replace('−', '-')
    matches = []
    for pattern, required in ((_START, True), (_WORLD, False), (_BOUNDS, True), (_HOLES, True),
                              (_POCKET, True), (_VERIFY, False), (_SAVE, False), (_PINNED, False)):
        match = pattern.match(remaining)
        if not match and required:
            return None
        matches.append(match)
        if match:
            remaining = remaining[match.end():]
    if remaining.strip():
        return None
    header, _, stock, holes, pocket, _, save, _ = matches
    lo = _numbers(stock, ('x_min','y_min','z_min'))
    hi = _numbers(stock, ('x_max','y_max','z_max'))
    first = _numbers(holes, ('a_x','a_y','a_d'))
    second = _numbers(holes, ('b_x','b_y','b_d'))
    p_lo = _numbers(pocket, ('x_min','y_min'))
    p_hi = _numbers(pocket, ('x_max','y_max'))
    depth = _numbers(pocket, ('depth',))[0] if pocket['depth'] is not None else None
    if pocket['floor'] is None and depth is None:
        return None
    floor = _numbers(pocket, ('floor',))[0] if pocket['floor'] is not None else hi[2] - depth
    if not all(math.isfinite(value) for value in [*lo,*hi,*first,*second,*p_lo,*p_hi,floor]):
        return None
    if not all(a < b for a,b in zip(lo,hi)) or not lo[2] < floor < hi[2]:
        return None
    if not all(_agrees(header,key,hi[i]-lo[i]) for i,key in enumerate(('width','length','height'))):
        return None
    if not (_agrees(pocket,'depth',hi[2]-floor) and _agrees(pocket,'top',hi[2])
            and _agrees(pocket,'width',p_hi[0]-p_lo[0]) and _agrees(pocket,'length',p_hi[1]-p_lo[1])
            and all(lo[i] < p_lo[i] < p_hi[i] < hi[i] for i in range(2))):
        return None
    path = save['path'] if save else None
    if path:
        # Re-read the original path, which can contain a Unicode minus.
        path = _SAVE.search(prompt)['path']
        file = PureWindowsPath(path)
        if not file.is_absolute() or file.suffix.lower() != '.grb':
            return None
    return checked_plate_spec(lo,hi,first,second,p_lo,p_hi,floor,stock[0],pocket[0],path)


def checked_plate_spec(lo,hi,first,second,p_lo,p_hi,floor,stock_source,pocket_source,path,*,compact_input=False):
    if (not all(math.isfinite(value) for value in [*lo,*hi,*first,*second,*p_lo,*p_hi,floor])
            or not all(a < b for a,b in zip(lo,hi)) or not lo[2] < floor < hi[2]
            or not all(lo[i]<p_lo[i]<p_hi[i]<hi[i] for i in range(2))):
        return
    for x,y,diameter in (first,second):
        radius = diameter / 2
        near_x = min(max(x,p_lo[0]),p_hi[0])
        near_y = min(max(y,p_lo[1]),p_hi[1])
        if (radius <= 0 or not (lo[0] < x-radius < x+radius < hi[0]
                                and lo[1] < y-radius < y+radius < hi[1])
                or math.hypot(x-near_x,y-near_y) <= radius):
            return None
    if math.dist(first[:2],second[:2]) <= (first[2]+second[2])/2:
        return None
    geometry = dict(zip(_FIELDS, (lo,hi,first[:2],first[2],second[:2],second[2],p_lo,p_hi,floor)))
    hole_sources = tuple(f'Сквозное отверстие по Z: Ø{diameter:g}, X={x:g}, Y={y:g}.'
                         for x,y,diameter in (first,second))
    return PlateSpec(geometry,(stock_source.strip(),*hole_sources,pocket_source.strip()),path,compact_input)


def matches_plate_arguments(args, expected):
    if not isinstance(args, dict) or args.keys() != expected.keys():
        return False
    def number(actual, wanted):
        return type(actual) in (int, float) and actual == wanted
    return all(
        (isinstance(args[key], list) and len(args[key]) == len(value)
         and all(number(actual,wanted) for actual,wanted in zip(args[key],value)))
        if isinstance(value, list) else number(args[key],value)
        for key,value in expected.items()
    )


def block_from_bounds(lo, hi):
    size = [b-a for a,b in zip(lo,hi)]
    return {'x_mm':size[0], 'y_mm':size[1], 'z_mm':size[2],
            'center_mm':[a+length/2 for a,length in zip(lo,size)]}


def _feature_checks(spec):
    g = spec.geometry
    lo, hi = g['stock_min_mm'], g['stock_max_mm']
    top = hi[2]

    ids = ('stock','first_through_hole','second_through_hole','blind_pocket')
    checks = [[{'kind':'bounds','expected':{'min_mm':lo,'max_mm':hi}}]]
    for label in ('first','second'):
        checks.append([{'kind':'bore_z','expected':{'center_xy_mm':g[label+'_hole_center_xy_mm'],
                        'diameter_mm':g[label+'_hole_diameter_mm'], 'z_span_mm':[lo[2],top],
                        'void_below':True, 'void_above':True}}])
    if 'pocket_floor_z_mm' not in g:
        return [], [{'feature_id':name,'checks':tests}
                    for name,tests in zip(('base','hole_1','hole_2'),checks)]
    a,b = g['pocket_min_xy_mm'],g['pocket_max_xy_mm']
    floor = g['pocket_floor_z_mm']
    checks.append(rectangular_cut_checks(a,b,floor,top))
    verify = [{'feature_id':name,'checks':tests} for name,tests in zip(ids,checks)]
    sources = [{'feature_id':name,'source':source} for name,source in zip(ids,spec.sources)]
    return sources, verify


def execute_solid(document, invoke, construct, checks, origin, *, save_path=None, repair=None,
                  existing=None):
    """Build one solid or extend the exact verified revision of a preceding stage."""
    def stamp(value):
        if not isinstance(value, dict) or not value.get('document_id') or type(value.get('revision')) is not int:
            raise RuntimeError('MCP не подтвердил закреплённый документ и его ревизию.')
        return value['document_id'],value['revision']

    pinned_id,revision = stamp(document())

    def check_pinned():
        if stamp(document()) != (pinned_id,revision):
            raise RuntimeError('Закреплённый документ или ревизия изменились. Построение остановлено.')

    def context():
        check_pinned()
        data = invoke('tflex_get_context', {})
        if stamp(data.get('document')) != (pinned_id,revision):
            raise RuntimeError('Контекст CAD изменился. Построение остановлено.')
        check_pinned()
        return data

    def mutate(operation,args):
        nonlocal revision
        check_pinned()
        data = invoke('tflex_run', {'id':operation,'args':args,'operation_id':str(uuid4()),
                      'document_id':pinned_id,'expected_revision':revision})
        after = (data.get('context') or {}).get('document') or data.get('document_after')
        next_id,next_revision = stamp(after)
        if next_id != pinned_id or next_revision < revision or (operation != 'save_document' and next_revision == revision):
            raise RuntimeError('MCP не подтвердил новую ревизию из того же документа.')
        revision = next_revision
        check_pinned()
        if operation == 'save_document':
            return None
        ref = data.get('created_ref') or {}
        if ref.get('kind') != 'operation' or type(ref.get('id')) is not int or stamp(ref) != (pinned_id,revision):
            raise RuntimeError('MCP не подтвердил ссылку на результат построения.')
        return ref['id']

    listing = invoke('tflex_list_documents', {}).get('documents', [])
    selected = [item for item in listing if item.get('document_id') == pinned_id]
    if (len(selected) != 1 or stamp(selected[0]) != (pinned_id,revision)
            or selected[0].get('has_model') is not (existing is not None)
            or selected[0].get('has_drawing') is not False):
        raise RuntimeError('MCP не подтвердил состояние закреплённой 3D-детали.')
    snapshot = context()
    if not isinstance(snapshot.get('operations'), list):
        raise RuntimeError('MCP не подтвердил дерево закреплённой 3D-детали.')
    if existing is None:
        if any(snapshot.get(key) for key in ('operations','profiles','sketches','nodes','paths','lcss')):
            raise RuntimeError('Для построения нужен пустой закреплённый 3D-документ.')
    elif (stamp(existing) != (pinned_id,revision)
          or len([row for row in snapshot['operations'] if row.get('top_level') is True]) != 1):
        raise RuntimeError('Деталь изменилась после проверки предыдущего этапа.')

    def combine(operation,stock_id,*tool_ids):
        operations = context()['operations']
        top = [item['ref'] for item in operations if item.get('top_level') is True]
        refs = {ref.get('id'):ref for ref in top}
        if (not tool_ids or len(top)!=len(tool_ids)+1 or set(refs)!={stock_id,*tool_ids} or any(
                ref.get('kind')!='operation' or stamp(ref)!=(pinned_id,revision) for ref in top)):
            raise RuntimeError('MCP не подтвердил свежие ссылки на заготовку и резцы.')
        args = {'type':operation,'target_ref':refs[stock_id]}
        if len(tool_ids)==1:
            args['tool_ref'] = refs[tool_ids[0]]
        else:
            args['tool_refs'] = [refs[tool_id] for tool_id in tool_ids]
        return mutate('boolean',args)

    construct(mutate,combine)
    check_pinned()
    request = {'document_id':pinned_id, 'expected_revision':revision, **origin, 'features':checks}
    report = invoke('tflex_verify_model_features', request)
    check_pinned()
    if repair is not None and report.get('all_checks_passed') is not True and stamp(report)==(pinned_id,revision):
        corrected=repair(request,report)
        if corrected is not None:
            new_id,new_revision=stamp(document())
            if new_id!=pinned_id or new_revision<=revision:
                raise RuntimeError('Правка не подтверждена новой ревизией той же детали.')
            revision=new_revision
            report=corrected
        check_pinned()
    if (stamp(report) != (pinned_id,revision) or report.get('all_checks_passed') is not True
            or report.get('body_count') != 1 or report.get('geometry_valid') is not True
            or {item.get('feature_id') for item in report.get('features', []) if item.get('status')=='checks_passed'}
               != {item['feature_id'] for item in checks}):
        raise RuntimeError('Геометрия модели или одного из её элементов не подтверждена. Сохранение остановлено.')
    if save_path:
        mutate('save_document',{'path':save_path})
    return report


def execute_plate(spec, document, invoke, *, passport=None):
    def construct(mutate,combine):
        g = spec.geometry
        lo, hi = g['stock_min_mm'], g['stock_max_mm']
        floor = g.get('pocket_floor_z_mm')
        stock = mutate('create_block',block_from_bounds(lo,hi))

        for hole in ('first','second'):
            cutter = mutate('create_cylinder', {
                'axis':'Z', 'center_mm':[*g[hole+'_hole_center_xy_mm'],lo[2]+(hi[2]-lo[2])/2],
                'height_mm':hi[2]-lo[2]+2, 'diameter_mm':g[hole+'_hole_diameter_mm'],
            })
            stock = combine('Subtract',stock,cutter)
        if floor is not None:
            cutter = mutate('create_block',block_from_bounds([*g['pocket_min_xy_mm'],floor],[*g['pocket_max_xy_mm'],hi[2]+1]))
            combine('Subtract',stock,cutter)

    sources,checks = _feature_checks(spec)
    origin = passport if passport is not None else {'required_features':sources}
    return execute_solid(document,invoke,construct,checks,origin,save_path=spec.save_path)
