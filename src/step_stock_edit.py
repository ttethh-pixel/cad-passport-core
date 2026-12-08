"""Inspect STEP stock, reconstruct native rectangular stock, and support drilling."""

import hashlib
import math
from pathlib import Path
import re
from uuid import uuid4

from recovery import cad_reports_missing_geometry
from step_axial import read_axial_stock, read_tapered_stock
from step_orthogonal import read_orthogonal_step
from step_capsule import read_capsule_step

_NUMBER = r'[+-]?\d+(?:[.,]\d+)?'
_REQUEST = re.compile(
    r'\s*(?:(?:импортируй|открой)\s+STEP(?:\s+из)?\s+[«"](?P<path>[^»"\r\n]+)[»"]\s+и\s+'
    r'|в\s+открытой\s+копии\s+STEP\s+)'
    rf'добавь\s+сквозное(?:\s+отверстие)?\s*[Ø⌀]\s*(?P<diameter>{_NUMBER})'
    rf'\s*(?:мм\s*)?по\s+(?:оси\s+)?Z\s+в\s+точке\s*\(\s*(?P<x>{_NUMBER})\s*,'
    rf'\s*(?P<y>{_NUMBER})\s*\)\s+от\s+угла\s+заготовки[.!]?\s*',
    re.I,
)
TOOLS = {'tflex_get_context','tflex_run','tflex_measure','tflex_list_faces','tflex_verify_model_features'}


def parse_imported_stock_hole(prompt):
    match = _REQUEST.fullmatch(prompt.replace('−', '-'))
    if not match:
        return
    diameter,x,y = (float(match[key].replace(',','.')) for key in ('diameter','x','y'))
    if diameter>0 and all(map(math.isfinite,(diameter,x,y))):
        return match['path'],diameter,x,y


def is_step(path):
    return Path(path).suffix.lower() in ('.step','.stp')


def step_attachment(prompt, attachments):
    if not any(is_step(path) for path in attachments):
        return None
    if len(attachments)!=1:
        raise ValueError('Приложите один STEP или STP без других вложений.')
    source=r'(?:(?:этого|этот|приложенн\w+)\s+)?(?:файл\w*\s+)?(?:step|stp|файл\w*|него)'
    part=r'(?:(?:новую|новый|связанный|ассоциативный)\s+)?(?:3d[- ]?)?(?:модель|деталь|черт[её]ж)'
    part=rf'{part}(?:\s+и\s+черт[её]ж)?'
    command=rf'(?:(?:открой|импортируй|загрузи)(?:\s+{source})?(?:\s+(?:как|в)\s+{part})?|' \
            rf'(?:построй|создай|сделай)\s+(?:{part}(?:\s+(?:из|по)\s+{source})?|(?:из|по)\s+{source}\s+{part}))'
    if prompt.strip() and not re.fullmatch(rf'{command}[.!]?',prompt.strip(),re.I):
        raise ValueError('Для импорта напишите «Сделай деталь из STEP». Правки задайте следующим сообщением.')
    return Path(attachments[0])


def step_action(prompt):
    if not prompt.strip() or re.match(r'\s*(?:открой|импортируй|загрузи)\b',prompt,re.I):
        return 'import'
    return 'drawing' if re.search(r'\bчерт[её]ж\b',prompt,re.I) else 'model'


def cache_step(path, journal):
    if not path.is_file() or not is_step(path):
        raise ValueError('Файл STEP не найден. Приложите его заново.')
    limit=20*1024*1024
    with path.open('rb') as stream:
        data=stream.read(limit+1)
    if len(data)>limit or not data.lstrip().startswith(b'ISO-10303-21;'):
        raise ValueError('Нужен текстовый файл STEP размером до 20 МБ.')
    asset=journal.store_asset(data,'.step')
    journal.record('step_attachment',path=str(path),**asset)
    return journal.path/asset['file'],asset['sha256']


def _sha256(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle,'sha256').hexdigest()


def _plane_checks(low, high):
    for axis in range(3):
        for side in (low,high):
            minimum,maximum = low.copy(),high.copy()
            minimum[axis] = maximum[axis] = side[axis]
            yield {'kind':'face','expected':{'surface_type':'PlaneSurface','min_mm':minimum,'max_mm':maximum}}


def drill_imported_stock(spec, document, invoke):
    return _import_stock(spec, document, invoke)


def import_single_body(path, document, invoke):
    return _import_stock((str(path),None,None,None),document,invoke)


def _import_stock(spec, document, invoke):
    path_name,diameter,offset_x,offset_y = spec
    initial = document()
    state = invoke('tflex_get_context',{})
    current = state.get('document')
    if not current or not initial or current!=initial:
        raise RuntimeError('Для операции STEP нужен актуальный закреплённый документ.')
    document_id = current['document_id']
    revision = current['revision']

    def mutate(operation,args):
        nonlocal revision
        data = invoke('tflex_run',{'id':operation,'args':args,'operation_id':str(uuid4()),
            'document_id':document_id,'expected_revision':revision})
        after = (data.get('context') or {}).get('document') or data.get('document_after') or {}
        ref = data.get('created_ref') or {}
        if (after.get('document_id')!=document_id or type(after.get('revision')) is not int
                or after['revision']<=revision or after!=document()
                or ref.get('kind')!='operation' or ref.get('document_id')!=document_id
                or ref.get('revision')!=after['revision']):
            raise RuntimeError('MCP не подтвердил результат операции на закреплённом документе.')
        revision = after['revision']
        return ref

    path,source_hash = None,None
    if path_name:
        path = Path(path_name)
        if not path.is_absolute() or path.suffix.lower() not in ('.stp','.step') or not path.is_file():
            raise RuntimeError('Укажите существующий локальный файл STEP полным путём.')
        if any(state.get(key) for key in ('operations','profiles','sketches','nodes','paths','lcss')):
            raise RuntimeError('Для импорта STEP выберите новую пустую деталь.')
        source_hash = _sha256(path)
        mutate('import_step',{'path':str(path)})
        state = invoke('tflex_get_context',{})

    rows = state.get('operations') or []
    if (len(rows)!=1 or rows[0].get('top_level') is not True or rows[0].get('type')!='ImportedOperation'
            or (state.get('document') or {}).get('document_id')!=document_id
            or (state.get('document') or {}).get('revision')!=revision):
        raise RuntimeError('Нужна закреплённая копия STEP с одним импортированным телом без правок.')
    imported = rows[0]['ref']
    measured = invoke('tflex_measure',{'target_ref':imported})['measurement']
    if measured.get('valid') is not True or measured.get('body_count')!=1:
        raise RuntimeError('Импортированное тело не прошло проверку.')
    low,high = measured['min_mm'],measured['max_mm']
    if diameter is None:
        if (len(low)!=3 or len(high)!=3 or not all(math.isfinite(a) and math.isfinite(b) and a<b
                for a,b in zip(low,high)) or document()!=state['document'] or _sha256(path)!=source_hash):
            raise RuntimeError('Габариты, ревизия или источник STEP не подтверждены. Проверьте открытую деталь.')
        return source_hash,measured
    planes = list(_plane_checks(low,high))
    require_rectangular_faces(imported,planes,invoke)
    x,y = low[0]+offset_x,low[1]+offset_y
    radius = diameter/2
    if not (low[0]+radius<x<high[0]-radius and low[1]+radius<y<high[1]-radius):
        raise RuntimeError('Отверстие заданного диаметра не помещается в заготовке.')

    cutter = mutate('create_cylinder',{'axis':'Z','diameter_mm':diameter,
        'height_mm':high[2]-low[2]+2,'center_mm':[x,y,(high[2]+low[2])/2]})
    fresh = invoke('tflex_get_context',{})
    top = {row['ref']['id']:row['ref'] for row in fresh['operations'] if row.get('top_level') is True}
    if set(top)!={imported['id'],cutter['id']} or any(ref['revision']!=revision for ref in top.values()):
        raise RuntimeError('MCP не подтвердил свежие ссылки на исходное тело и резец.')
    mutate('boolean',{'type':'Subtract','target_ref':top[imported['id']],'tool_ref':top[cutter['id']]})
    proof = invoke('tflex_verify_model_features',{'document_id':document_id,'expected_revision':revision,
        'required_features':[{'feature_id':'stock','source':'Исходные габариты и шесть граней STEP.'},
                             {'feature_id':'hole','source':'Сквозное отверстие по заданным координатам.'}],
        'features':[
            {'feature_id':'stock','checks':[{'kind':'bounds','expected':{'min_mm':low,'max_mm':high}},*planes]},
            {'feature_id':'hole','checks':[{'kind':'bore_z','expected':{'center_xy_mm':[x,y],
              'diameter_mm':diameter,'z_span_mm':[low[2],high[2]],'void_below':True,'void_above':True}}]},
        ]})
    if (proof.get('all_checks_passed') is not True or proof.get('document_id')!=document_id
            or proof.get('revision')!=revision):
        raise RuntimeError('Мост не подтвердил отверстие и сохранение наружных граней.')
    if path and _sha256(path)!=source_hash:
        raise RuntimeError('Контрольная сумма исходного STEP изменилась. Проверьте исходный файл.')
    return source_hash



def _matches_plane(face,check):
    return (face.get('surface_type')=='PlaneSurface'
            and all(len(face.get(key,[]))==3
                    and all(abs(a-b)<.001 for a,b in zip(face[key],check['expected'][key]))
                    for key in ('min_mm','max_mm')))


def require_rectangular_faces(reference, planes, invoke):
    faces = invoke('tflex_list_faces',{'target_ref':reference})['faces']
    if len(faces)!=6 or any(sum(_matches_plane(face,check) for face in faces)!=1 for check in planes):
        raise RuntimeError('Импортированное тело не подтверждено как прямоугольная заготовка.')


def _plane_level(face,axis):
    normal = face.get('plane_normal') or []
    origin = face.get('plane_origin_mm') or []
    if (face.get('surface_type')=='PlaneSurface' and len(normal)==len(origin)==3
            and abs(normal[axis])>1-1e-8 and math.isfinite(origin[axis])):
        return origin[axis]
    return None


def read_stock_bores(faces,volume):
    """Accept an axis-aligned box with independent cylindrical holes and flat blind floors."""
    # Imported body boxes can be inflated by CAD's internal tolerance. Use analytic
    # plane positions and cylinder axes, with bounds only to associate end faces.
    levels = [[(i,value) for i,face in enumerate(faces)
               if (value:=_plane_level(face,axis)) is not None] for axis in range(3)]
    if any(len(items)<2 for items in levels):
        raise RuntimeError('Не подтверждены шесть наружных плоскостей заготовки STEP.')
    ends = [(min(items,key=lambda item:item[1]),max(items,key=lambda item:item[1])) for items in levels]
    low = [pair[0][1] for pair in ends]
    high = [pair[1][1] for pair in ends]
    used = {i for pair in ends for i,_ in pair}
    tolerance = .001
    envelope = .25
    if len(used)!=6 or any(a>=b for a,b in zip(low,high)):
        raise RuntimeError('Не подтверждены габариты заготовки STEP.')
    for axis,pair in enumerate(ends):
        for i,_ in pair:
            face = faces[i]
            for other in range(3):
                if axis!=other and (abs(face['min_mm'][other]-low[other])>envelope
                                    or abs(face['max_mm'][other]-high[other])>envelope):
                    raise RuntimeError('Наружная плоскость STEP не покрывает габарит заготовки.')
    bores = []
    for i,face in enumerate(faces):
        if i in used or face.get('surface_type')!='CylinderSurface':
            continue
        direction = face.get('cylinder_axis') or []
        origin = face.get('cylinder_axis_origin_mm') or []
        span = face.get('bore_axial_span_mm') or []
        diameter = face.get('cylinder_diameter_mm') or 0
        axis_name=face.get('bore_axial_axis')
        if (axis_name not in ('X','Y','Z') or len(direction)!=3 or len(origin)!=3 or len(span)!=2
                or not math.isfinite(diameter) or diameter<=0
                or not all(math.isfinite(n) for n in [*direction,*origin,*span])):
            raise RuntimeError('Не подтверждена цилиндрическая поверхность отверстия STEP вдоль одной координатной оси.')
        axis='XYZ'.index(axis_name)
        if abs(direction[axis])<1-1e-8:
            raise RuntimeError('Ось отверстия STEP не совпала с его обмером.')
        across=[index for index in range(3) if index!=axis]
        center=[origin[index] for index in across]
        radius=diameter/2
        if not all(low[index]+radius+tolerance<coordinate<high[index]-radius-tolerance
                   for index,coordinate in zip(across,center)):
            raise RuntimeError('Канал пересекает наружный контур заготовки STEP.')
        below,above=face.get('bore_axis_void_below'),face.get('bore_axis_void_above')
        if type(below) is not bool or type(above) is not bool or not (below or above):
            raise RuntimeError('STEP не подтвердил выход отверстия.')
        lower,upper=(low[axis] if below else None),(high[axis] if above else None)
        if not (below and above):
            limit=span[0] if above else span[1]
            floors=[(n,floor) for n,floor in levels[axis]
                    if n not in used and low[axis]+tolerance<floor<high[axis]-tolerance
                    and abs(floor-limit)<=envelope and all(
                        abs(faces[n][key][index]-(coordinate+sign*radius))<=envelope
                        for index,coordinate in zip(across,center)
                        for key,sign in (('min_mm',-1),('max_mm',1)))]
            if len(floors)!=1:
                raise RuntimeError('Дно глухого отверстия STEP не подтверждено.')
            floor_index,floor=floors[0]
            used.add(floor_index)
            if above:
                lower=floor
            else:
                upper=floor
        if upper<=lower or abs(lower-span[0])>envelope or abs(upper-span[1])>envelope:
            raise RuntimeError('Осевая длина отверстия STEP не совпадает с его торцами.')
        bore={'center':center,'diameter':diameter,'span':[lower,upper],'open_below':below,'open_above':above}
        if axis_name!='Z':
            bore['axis']=axis_name
        if any(not _disjoint_stock_bores(bore,other,tolerance) for other in bores):
            raise RuntimeError('Пересекающиеся или соосные каналы STEP требуют отдельного восстановления.')
        used.add(i)
        bores.append(bore)
    dimensions = [b-a for a,b in zip(low,high)]
    removed = sum(math.pi*(hole['diameter']/2)**2*(hole['span'][1]-hole['span'][0]) for hole in bores)
    if len(used)!=len(faces) or not math.isclose(volume,math.prod(dimensions)-removed,rel_tol=1e-6,abs_tol=.001):
        raise RuntimeError('Грани и объём STEP не подтверждают заготовку с независимыми цилиндрическими отверстиями.')
    return {'min_mm':low,'max_mm':high,'volume_mm3':volume,'size_mm':dimensions,
            'bores':sorted(bores,key=lambda hole:(hole.get('axis','Z'),hole['center']))}


def _disjoint_stock_bores(first,second,tolerance):
    first_axis,second_axis=(bore.get('axis','Z') for bore in (first,second))
    if first_axis==second_axis:
        return math.dist(first['center'],second['center'])>(first['diameter']+second['diameter'])/2+tolerance

    def intervals(bore):
        radius=bore['diameter']/2
        values=[(x-radius,x+radius) for x in bore['center']]
        values.insert('XYZ'.index(bore.get('axis','Z')),bore['span'])
        return values

    return any(max(a,b)>min(c,d)+tolerance
               for (a,c),(b,d) in zip(intervals(first),intervals(second)))


def read_exchange_stock(document, invoke, *, legacy=False, stepped_axial=False, tapered_axial=False):
    state = invoke('tflex_get_context',{})
    rows = state.get('operations') or []
    if (state.get('document')!=document() or len(rows)!=1 or rows[0].get('type')!='ImportedOperation'
            or rows[0].get('top_level') is not True):
        raise RuntimeError('Для восстановления нужно одно исходное тело STEP без родных операций.')
    reference = rows[0]['ref']
    measured = invoke('tflex_measure',{'target_ref':reference})['measurement']
    low,high = measured['min_mm'],measured['max_mm']
    dimensions = [b-a for a,b in zip(low,high)]
    volume = measured.get('volume_mm3') or 0
    if (measured.get('valid') is not True or measured.get('body_count')!=1
            or len(low)!=3 or len(high)!=3 or volume<=0
            or not all(math.isfinite(length) and length>0 for length in dimensions)):
        raise RuntimeError('У тела STEP не подтверждены габариты и объём.')
    faces = invoke('tflex_list_faces',{'target_ref':reference,'include_bore_evidence':True})['faces']
    try:
        return read_stock_bores(faces,volume)
    except RuntimeError as rectangular_error:
        if legacy:
            if stepped_axial:
                axial=read_axial_stock(faces,measured,reference,invoke)
                if axial and not (axial.get('mounting_ring') or axial.get('mounting_bores')):
                    return axial
            if tapered_axial:
                tapered=read_tapered_stock(faces,measured,reference,invoke)
                if tapered is not None:
                    return tapered
            families=' и деталей вращения без крепёжных отверстий' if stepped_axial or tapered_axial else ''
            raise RuntimeError('На этой версии T-FLEX восстановление STEP доступно для прямоугольных '
                               'заготовок'+families+'. '+str(rectangular_error)) from rectangular_error
        axial = read_axial_stock(faces,measured,reference,invoke)
        if axial is not None:
            return axial
        tapered=read_tapered_stock(faces,measured,reference,invoke)
        if tapered is not None:
            return tapered
        orthogonal=read_orthogonal_step(faces,measured,reference,invoke)
        if orthogonal is not None:
            return orthogonal
        capsule=read_capsule_step(faces,measured,reference,invoke)
        if capsule is not None:
            return capsule
        raise RuntimeError('STEP не совпал с распознаваемой заготовкой, телом вращения или поддерживаемым призматическим профилем. '
                           +str(rectangular_error)) from rectangular_error


def reconstruct_rectangular_stock(stock, document, invoke, *, source_type="STEP"):
    snapshot = document()
    low,high = stock['min_mm'],stock['max_mm']
    x,y,z = stock['size_mm']
    result = invoke('tflex_run',{
        'id':'create_parametric_block','document_id':snapshot['document_id'],
        'expected_revision':snapshot['revision'],'operation_id':str(uuid4()),
        'args':{'x_mm':x,'y_mm':y,'z_mm':z,'center_mm':[(a+b)/2 for a,b in zip(low,high)],
                'name':'Основа из '+source_type},
    })
    state = invoke('tflex_get_context',{})
    operations = state.get('operations') or []
    if (state.get('document')!=document() or len(operations)!=1 or operations[0].get('type')!='Block'
            or operations[0].get('top_level') is not True
            or operations[0]['ref']['id']!=(result.get('created_ref') or {}).get('id')):
        raise RuntimeError('T-FLEX не подтвердил самостоятельную родную операцию в дереве.')
    def verify():
        current = invoke('tflex_get_context',{})
        reference = current['operations'][0]['ref']
        if (current['document']!=document() or reference['document_id']!=snapshot['document_id']
                or reference['id']!=operations[0]['ref']['id']):
            raise RuntimeError('Перед проверкой изменилась привязка к построенной заготовке.')
        proof = invoke('tflex_verify_model_features',{
            'document_id':snapshot['document_id'],'expected_revision':document()['revision'],
            'required_features':[{'feature_id':'stock','source':'Прямоугольная заготовка по исходному '+source_type+'.'}],
            'features':[{'feature_id':'stock','checks':[
                {'kind':'bounds','expected':{'min_mm':low,'max_mm':high}},*_plane_checks(low,high)
            ]}],
        })
        return proof,invoke('tflex_measure',{'target_ref':reference})['measurement']

    reference = operations[0]['ref']
    try:
        proof,measured = verify()
    except RuntimeError as error:
        if 'CAD_GEOMETRY_UNAVAILABLE' not in str(error) and 'Incorrect data' not in str(error):
            raise
        measured = invoke('tflex_measure',{'target_ref':reference})['measurement']
        if not cad_reports_missing_geometry(measured):
            raise error
        proof = {}
    if cad_reports_missing_geometry(measured):
        current = document()
        if (current['document_id']!=snapshot['document_id'] or current['revision']!=reference['revision']):
            raise RuntimeError('Перед восстановлением изменилась ревизия построенной заготовки.')
        invoke('tflex_run',{'id':'regenerate_document','document_id':current['document_id'],
            'expected_revision':current['revision'],'operation_id':str(uuid4()),
            'args':{'mode':'full','target_ref':reference}})
        proof,measured = verify()
    if (proof.get('all_checks_passed') is not True or measured.get('body_count')!=1
            or measured.get('valid') is not True
            or not math.isclose(measured.get('volume_mm3') or 0,math.prod(stock['size_mm']),rel_tol=1e-6,abs_tol=1e-6)):
        raise RuntimeError('Габариты, грани или объём новой детали расходятся с паспортом '+source_type+'.')
    if stock.get('bores'):
        return build_stock_bores(stock,document,invoke,source_type=source_type)
    return measured



def build_stock_bores(stock,document,invoke,*,source_type="STEP",rectangular=True):
    pinned = document()['document_id']

    def run(operation,args):
        now = document()
        if now['document_id']!=pinned:
            raise RuntimeError('Целевой документ изменился при восстановлении отверстий.')
        return invoke('tflex_run',{'id':operation,'args':args,'document_id':pinned,
                                  'expected_revision':now['revision'],'operation_id':str(uuid4())})

    def operations():
        state = invoke('tflex_get_context',{})
        if state['document']!=document() or document()['document_id']!=pinned:
            raise RuntimeError('MCP не подтвердил актуальные ссылки на заготовку.')
        return state['operations']

    def top():
        return [row['ref'] for row in operations() if row.get('top_level') is True]

    checks = [{'kind':'bounds','expected':{'min_mm':stock['min_mm'],'max_mm':stock['max_mm']}}]
    if rectangular:
        checks.extend(_plane_checks(stock['min_mm'],stock['max_mm']))
    features = [{'feature_id':'stock','checks':checks}]
    for i,hole in enumerate(stock['bores'],1):
        history = operations()
        body, = (row['ref'] for row in history if row.get('top_level') is True)
        bottom,upper = hole['span']
        z0 = bottom-1 if hole['open_below'] else bottom
        z1 = upper+1 if hole['open_above'] else upper
        axis=hole.get('axis','Z')
        center=list(hole['center'])
        center.insert('XYZ'.index(axis),(z0+z1)/2)
        cutter={'axis':axis,'diameter_mm':hole['diameter'],'height_mm':z1-z0,
                'center_mm':center,'name':f'Резец отверстия {i}'}
        root, = (row['ref'] for row in history
                 if (row.get('stock_parameters') if rectangular else row.get('type')=='ThickenExtrusion'))
        opening='through' if hole['open_below'] and hole['open_above'] else 'top' if hole['open_above'] else 'bottom'
        cutter.update(stock_ref=root,stock_opening=opening)
        tool=run('create_cylinder',cutter)['created_ref']
        fresh = {ref['id']:ref for ref in top()}
        if set(fresh)!={body['id'],tool['id']}:
            raise RuntimeError('Нативные ссылки заготовки и резца изменились.')
        run('boolean',{'type':'Subtract','target_ref':fresh[body['id']],'tool_ref':fresh[tool['id']],
                       'name':f'Отверстие {i}'})
        feature = {'feature_id':f'bore_{i}','checks':[{'kind':'bore_axis','expected':{
            'axis':axis,'center_uv_mm':hole['center'],'diameter_mm':hole['diameter'],'axial_span_mm':hole['span'],
            'void_below':hole['open_below'],'void_above':hole['open_above'],
        }}]}
        features.append(feature)
    proof = invoke('tflex_verify_model_features',{'document_id':pinned,'expected_revision':document()['revision'],
        'required_features':[{'feature_id':feature['feature_id'],'source':f'Подтверждённый контур {source_type}'}
                             for feature in features],'features':features})
    measured = invoke('tflex_measure',{})['measurement']
    if (proof.get('all_checks_passed') is not True or measured.get('body_count')!=1
            or measured.get('valid') is not True
            or not math.isclose(measured.get('volume_mm3') or 0,stock['volume_mm3'],rel_tol=1e-6,abs_tol=.001)):
        raise RuntimeError(f'T-FLEX не подтвердил все отверстия восстановленной детали {source_type}.')
    return measured


def stock_dimension_request(prompt):
    match = re.fullmatch(
        rf'\s*(?P<verb>измени|поменяй|увеличь|уменьши|сделай)\s+'
        rf'(?:габарит\s+по\s+(?:оси\s+)?(?P<axis>[XYZ])|'
        rf'(?P<dimension>ширину|длину|толщину)(?:\s+(?:заготовки|детали|блока))?)'
        rf'\s+(?P<relation>до|на|равн(?:ой|ым))?\s*(?P<value>{_NUMBER})\s*(?:мм)?[.!]?\s*',
        prompt,re.I)
    if match and not (match['relation'] and match['relation'].lower()=='на'
                      and match['verb'].lower() in ('увеличь','уменьши')):
        axis = match['axis'].upper() if match['axis'] else {
            'ширину':'X','длину':'Y','толщину':'Z',
        }[match['dimension'].lower()]
        value = float(match['value'].replace(',','.'))
        if math.isfinite(value) and value>0:
            return axis,value


def resize_stock(request, document, invoke):
    axis,value = request
    before = invoke('tflex_get_context',{})
    rows = before.get('operations') or []
    pinned = document()
    blocks = [row for row in rows if row.get('type')=='Block' and row.get('stock_parameters')]
    results = [row for row in rows if row.get('top_level') is True]
    if (before.get('document')!=pinned or len(blocks)!=1 or len(results)!=1
            or results[0].get('type') not in ('Block','BooleanOperation')):
        return None
    parameter = blocks[0]['stock_parameters'].get(axis)
    if not parameter:
        return None
    result = invoke('tflex_run',{
        'id':'resize_parametric_block','operation_id':str(uuid4()),
        'document_id':pinned['document_id'],'expected_revision':pinned['revision'],
        'args':{'target_ref':results[0]['ref'],'axis':axis,'expected_mm':parameter['value_mm'],'value_mm':value},
    })
    evidence = result.get('parametric_block_evidence') or {}
    if evidence.get('verified') is not True or evidence.get('axis')!=axis:
        raise RuntimeError('Мост не подтвердил изменение параметра T-FLEX.')
    after = document()
    native = evidence.get('after') or {}
    measured = invoke('tflex_measure',{'target_ref':result['created_ref']})['measurement']
    if (measured.get('valid') is not True or measured.get('body_count')!=1
            or not math.isclose(measured['size_mm']['XYZ'.index(axis)],value,rel_tol=1e-6,abs_tol=.001)):
        raise RuntimeError('Мост не подтвердил новый габарит модели.')
    if native.get('projection_ids'):
        proof = invoke('tflex_verify_drawing_projection',{'document_id':after['document_id'],
            'expected_revision':after['revision'],'model_axis':axis})
        if (proof.get('verification')!='verified' or not proof.get('observations')
                or not all(math.isclose(row.get('nominal_mm',-1),value,rel_tol=1e-6,abs_tol=.001)
                           for row in proof['observations'])):
            raise RuntimeError('Модель изменена. Номинал связанного размера на листе пока не подтверждён.')
        evidence = {**evidence,'drawing_projection':proof}
    return evidence
