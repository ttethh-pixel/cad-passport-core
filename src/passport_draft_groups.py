"""Plan and combine bounded groups of one compact drawing passport draft."""

from copy import deepcopy
from math import isfinite

from passport_compact_draft import COMPACT_PASSPORT_DRAFT_SCHEMA, compile_compact_passport_draft


_GROUP_SECTIONS = ('features', 'steps', 'gaps', 'source_requirements')


def _need(condition, message):
    if not condition:
        raise ValueError(message)


def _identifier(value):
    return isinstance(value, str) and bool(value.strip())


def _ids(values, label):
    _need(isinstance(values, list) and all(_identifier(value) for value in values),
          f'{label}: expected an array of identifiers')
    _need(len(values) == len(set(values)), f'{label}: duplicate identifier')
    return values


def passport_inventory_schema(witnesses=()):
    identifier = {'type':'string','pattern':r'^[a-z][a-z0-9_]{0,63}$'}
    scope = {'bore_end':{'type':'string','enum':list(witnesses)}} if witnesses else {}
    return {'type':'object','additionalProperties':False,'required':['features'],'properties':{
        'features':{'type':'array','minItems':2,'maxItems':14,'items':{
            'type':'object','additionalProperties':False,'required':['id','label','required'],
            'properties':{
                'id':identifier,
                'label':{'type':'string','minLength':1,'maxLength':100},
                'required':{'type':'array','minItems':1,'maxItems':7,'uniqueItems':True,'items':identifier},
                **scope,
            },
        }},
    }}


def passport_inventory_guide(inventory, previous_features=(), *, witnesses=None):
    from re import fullmatch

    if not isinstance(inventory,dict) or set(inventory)!={'features'}:
        raise ValueError('Не получен список геометрических признаков.')
    rows = inventory['features']
    if not isinstance(rows,list) or not 2 <= len(rows) <= 14:
        raise ValueError('Ожидалось от 2 до 14 групп геометрических признаков.')
    known = {feature['id']:feature for feature in previous_features}
    witnesses = witnesses or {}
    items = []
    anchored_ends = {}
    seen = set()
    for row in rows:
        if not isinstance(row,dict) or set(row)-{'bore_end'}!={'id','label','required'}:
            raise ValueError('Некорректная запись геометрического признака.')
        identifier,label = row['id'],row['label']
        keys = _ids(row['required'],'Поля геометрического признака')
        if (not isinstance(identifier,str) or not fullmatch(r'[a-z][a-z0-9_]{0,63}',identifier)
                or identifier in seen or not isinstance(label,str) or not 1 <= len(label.strip()) <= 100
                or not 1 <= len(keys) <= 7 or any(not fullmatch(r'[a-z][a-z0-9_]{0,63}',key) for key in keys)):
            raise ValueError(f'Повтор или некорректный признак в списке: {identifier}.')
        seen.add(identifier)
        prior = known.get(identifier)
        if prior:
            keys = list(dict.fromkeys([*prior['required'],*keys]))
            label = prior['label']
        end = row.get('bore_end')
        if prior:
            prior_ids = prior.get('parameters',{}).get('diameter',{}).get('candidate_ids',())
            anchored = [side for side,witness in witnesses.items() if witness['candidate_id'] in prior_ids]
            if len(anchored)==1:
                if end is not None and end!=anchored[0]:
                    raise ValueError(f'Группа {identifier} меняет сторону уже записанной расточки.')
                end = anchored[0]
                anchored_ends.setdefault(end,set()).add(identifier)
        feature = {'id':identifier,'label':label,'required':keys,'enum_values':{}}
        if end is not None:
            if not isinstance(end,str) or end not in witnesses or 'diameter' not in keys:
                raise ValueError(f'Некорректная привязка расточки у {identifier}.')
            feature['bore_end'] = end
        items.append(feature)
    if not set(known) <= seen:
        raise ValueError('Список пропустил признаки сохранённого черновика: '+', '.join(sorted(set(known)-seen))+'.')
    unresolved = []
    for side in witnesses:
        proposed = [feature for feature in items if feature.get('bore_end')==side]
        if len(proposed)>1:
            anchored = anchored_ends.get(side,set())
            for feature in proposed:
                if len(anchored)!=1 or feature['id'] not in anchored:
                    del feature['bore_end']
                    unresolved.append(feature['id'])
    return {'features':items,'hints':['Координаты листа в пикселях, размеры детали в миллиметрах.'],
            'unresolved_bore_ends':unresolved}


def _feature_map(features):
    _need(isinstance(features, list) and features, 'Guide has no features')
    by_id = {}
    for feature in features:
        _need(isinstance(feature, dict), 'Guide feature must be an object')
        identifier = feature.get('id')
        _need(_identifier(identifier), 'Guide feature has no ID')
        _need(identifier not in by_id, f'Duplicate guide feature {identifier}')
        required = _ids(feature.get('required'), f'{identifier} required keys')
        values = feature.get('enum_values')
        _need(required and isinstance(values, dict) and set(values) <= set(required)
              and all(_identifier(value) for value in values.values()),
              f'{identifier}: invalid guide slots or enum values')
        by_id[identifier] = {'id':identifier, 'required':list(required), 'enum_values':dict(values),
                             **{key:feature[key] for key in ('label','bore_end') if key in feature}}
    return by_id


def partition_passport_features(guide, *, max_features=2):
    """Partition the identified guide in its given order with at most two or three features per request."""
    _need(isinstance(guide, dict), 'Guide must be an object')
    _need(type(max_features) is int and max_features in (2,3), 'Group limit must be two or three')
    features = list(_feature_map(guide.get('features')).values())
    return [features[start:start+max_features] for start in range(0,len(features),max_features)]


def axial_bore_diameter_witnesses(walls):
    """Use independently observed bore walls and a unique diameter annotation at each end."""
    witnesses = {}
    ambiguous = set()
    for wall in walls:
        end = wall['side_in_pixels']
        if wall.get('radial_hatch',{}).get('kind')!='bore_wall' or end in ambiguous:
            continue
        if end in witnesses:
            del witnesses[end]
            ambiguous.add(end)
            continue
        reading = wall['reading']
        witnesses[end] = {'candidate_id':reading['candidate_id'],'source_box':reading['source_box'],
                          'value':wall['nominal_mm_candidate'],'wall_box':wall['box']}
    if len({witness['candidate_id'] for witness in witnesses.values()})!=len(witnesses):
        return {}
    return witnesses


def anchor_axial_inventory_numbers(group, reply, witnesses, views):
    """Anchor bore estimates to their own end and keep independent review required."""
    if not witnesses or not isinstance(reply,dict) or not all(
            isinstance(reply.get(key),list) for key in ('features','source_requirements')):
        return []
    members = {feature['id']:feature for feature in group}
    reserved_ids = {item['candidate_id'] for item in witnesses.values()}
    sections = {view['i']:view['b'] for view in views if view['k']=='section'}
    adjusted = []
    for feature in reply['features']:
        if not isinstance(feature,dict) or not isinstance(feature.get('i'),str) or not isinstance(feature.get('p'),list):
            continue
        identifier = feature['i']
        if identifier not in members:
            continue
        witness = witnesses.get(members[identifier].get('bore_end'))
        if witness:
            x,y,width,height = witness['wall_box']
            linked = feature.get('v')
            if not isinstance(linked,list) or not any(
                    left<=x and top<=y and x+width<=left+w and y+height<=top+h
                    for view_id,(left,top,w,h) in sections.items() if view_id in linked):
                witness = None
        for parameter in feature['p']:
            if not isinstance(parameter,dict) or not isinstance(parameter.get('k'),str):
                continue
            field = parameter['k']
            if field=='diameter' and witness:
                parameter.update(s='estimated',v=witness['value'],e={
                    'u':'mm','q':'length','c':[witness['candidate_id']],
                    'b':witness['source_box'],'n':'Диаметр по паре стенок этого торца. Вид требует сверки.'})
                for requirement in reply['source_requirements']:
                    if isinstance(requirement,dict) and (requirement.get('f'),requirement.get('k'))==(identifier,field):
                        requirement.update(d='Размер привязан к паре стенок этого торца.',
                                           v=witness['value'],b=witness['source_box'])
                adjusted.append(f'{identifier}.{field}')
            elif type(parameter.get('v')) in (int,float):
                evidence = parameter.get('e')
                if isinstance(evidence,dict):
                    box, ids = evidence.get('b'), evidence.get('c')
                    reserved_box = (isinstance(box,list) and len(box)==4
                                    and all(type(value) in (int,float) for value in box)
                                    and any(all(abs(a-b)<=1 for a,b in zip(box,item['source_box']))
                                            for item in witnesses.values()))
                    reserved_id = isinstance(ids,list) and any(isinstance(value,str) and value in reserved_ids
                                                               for value in ids)
                    if reserved_id or reserved_box:
                        parameter.pop('v')
                        parameter.update(s='ambiguous',e={'n':'Отметка относится к торцевой расточке.'})
                        for requirement in reply['source_requirements']:
                            if isinstance(requirement,dict) and (requirement.get('f'),requirement.get('k'))==(identifier,field):
                                requirement.pop('v',None)
                                requirement.pop('b',None)
                                requirement['d'] = 'Уточнить размер по собственной отметке элемента.'
                        continue
                if parameter.get('s') in ('confirmed','derived'):
                    parameter['s'] = 'estimated'
    return adjusted


def normalize_inventory_group(group, reply, views=(), *, candidate_ids=()):
    """Retain unresolved questions and replace an unusable crop with its shared view."""
    if not isinstance(reply,dict) or not all(isinstance(reply.get(key),list) for key in _GROUP_SECTIONS):
        return reply
    specs = {row['id']:set(row['required']) for row in group}
    links = {(row['f'],row['k']) for row in reply['source_requirements']
             if isinstance(row,dict) and isinstance(row.get('f'),str) and isinstance(row.get('k'),str)}
    candidates = set(candidate_ids)
    unresolved_locators = {}
    linked_views = set()
    for feature in reply['features']:
        if not isinstance(feature,dict) or not isinstance(feature.get('i'),str):
            continue
        identifier = feature['i']
        if identifier not in specs or not isinstance(feature.get('p'),list):
            continue
        fields = specs[identifier]
        if isinstance(feature.get('v'),list):
            linked_views.update(value for value in feature['v'] if isinstance(value,str))
        feature['p'] = [row for row in feature['p'] if not (
            isinstance(row,dict) and isinstance(row.get('k'),str) and row['k'] not in fields
            and row.get('s') in ('estimated','ambiguous') and 'v' not in row
            and (identifier,row['k']) not in links)]
        for row in feature['p']:
            if not isinstance(row,dict):
                continue
            evidence = row.get('e')
            if isinstance(evidence,dict) and 'b' in row and ('b' not in evidence or evidence['b']==row['b']):
                evidence['b'] = row.pop('b')
            if not isinstance(evidence,dict):
                continue
            if evidence.get('u')=='mm' and evidence.get('q') in (
                    'diameter','radius','width','depth','height','thickness'):
                evidence['q'] = 'length'
            locator = evidence.get('l')
            if (isinstance(row.get('k'),str) and row['k'] in fields and row.get('s') in ('estimated','ambiguous') and 'v' not in row
                    and evidence.get('u') in ('mm','deg') and isinstance(locator,str) and locator in candidates):
                unresolved_locators[(identifier,row['k'])] = locator
        nested = feature.get('gaps')
        if isinstance(nested,list) and all(gap in reply['gaps'] for gap in nested):
            del feature['gaps']
    for row in reply['source_requirements']:
        if not isinstance(row,dict) or not isinstance(row.get('f'),str) or not isinstance(row.get('k'),str):
            continue
        locator = unresolved_locators.get((row['f'],row['k']))
        if locator is not None and row.get('v')==locator:
            # A reference in the value slot conveys no dimension for an already unresolved field.
            row.pop('v')
    known_boxes = [view['b'] for view in views if view['i'] in linked_views]
    if not known_boxes:
        return reply
    left = min(box[0] for box in known_boxes)
    top = min(box[1] for box in known_boxes)
    right = max(box[0]+box[2] for box in known_boxes)
    bottom = max(box[1]+box[3] for box in known_boxes)
    for gap in reply['gaps']:
        if not isinstance(gap,dict) or not isinstance(gap.get('q'),str) or not gap['q'].strip():
            continue
        box = gap.get('b')
        if (not isinstance(box,list) or len(box)!=4
                or any(type(value) not in (int,float) or not isfinite(value) for value in box)
                or min(box[:2])<0 or min(box[2:])<=0):
            gap['b'] = [left,top,right-left,bottom-top]
    return reply


def _group_features(group):
    specs = _feature_map(group)
    _need(len(specs)<=3, 'Each group may contain up to three guide features')
    return specs


def _group_limits(specs):
    slots = sum(len(spec['required']) for spec in specs.values())
    return {'features':len(specs), 'steps':max(4,slots),
            'gaps':max(8,slots) if all('label' in spec for spec in specs.values()) else slots,
            'source_requirements':min(500,4*slots)}


def passport_group_schema(group, *, view_ids):
    """Constrain one response to the guide features and already established shared view IDs."""
    specs = _group_features(group)
    views = _ids(view_ids, 'Shared view IDs')
    _need(views, 'At least one shared view is required')
    counts = [len(spec['required']) for spec in specs.values()]
    keys = sorted({key for spec in specs.values() for key in spec['required']})
    properties = deepcopy({name:COMPACT_PASSPORT_DRAFT_SCHEMA['properties'][name] for name in _GROUP_SECTIONS})
    for name,limit in _group_limits(specs).items():
        properties[name]['maxItems'] = limit
    features = properties['features']
    features['minItems'] = len(specs)
    feature = features['items']['properties']
    feature['i']['enum'] = list(specs)
    feature['v'].update(minItems=1,maxItems=len(views))
    feature['v']['items'] = {**feature['v']['items'], 'enum':list(views)}
    feature['r'].update(minItems=min(counts),maxItems=max(counts))
    feature['r']['items'] = {**feature['r']['items'], 'enum':keys}
    feature['p'].update(minItems=min(counts),maxItems=max(counts))
    feature['p']['items']['properties']['k']['enum'] = keys
    step_links = properties['steps']['items']['properties']['f']
    step_links.update(minItems=1,maxItems=len(specs))
    step_links['items'] = {**step_links['items'], 'enum':list(specs)}
    requirement = properties['source_requirements']['items']['properties']
    requirement['f']['enum'] = list(specs)
    requirement['k']['enum'] = keys
    return {'type':'object', 'additionalProperties':False, 'properties':properties,
            'required':list(_GROUP_SECTIONS)}


def defer_inventory_conflict(reply, views, conflict):
    """Retain an unresolved numeric field after the provider failed to reconcile it."""
    features = [feature for feature in reply['features'] if feature['i']==conflict.feature]
    if len(features)!=1:
        raise conflict
    feature, = features
    parameters = [entry for entry in feature['p'] if entry['k']==conflict.parameter]
    box = next((view['b'] for view in views if view['i'] in feature['v']),None)
    if len(parameters)!=1 or conflict.parameter not in feature['r'] or box is None:
        raise conflict
    parameter, = parameters
    # Neither contradictory numeric claim is carried into construction or its requirements.
    parameter.clear()
    parameter.update(k=conflict.parameter,s='ambiguous',e={
        'n':'Числовые данные расходятся. Нужна независимая отметка именно для этого элемента.'})
    for requirement in reply['source_requirements']:
        if isinstance(requirement,dict) and (requirement.get('f'),requirement.get('k'))==(conflict.feature,conflict.parameter):
            requirement.pop('v',None)
            requirement.pop('b',None)
            requirement['d'] = 'Уточнить размер по независимой отметке на связанном виде.'
    reply['gaps'].insert(0,{'q':f"Уточните размер «{feature['l']} / {conflict.parameter}» по исходному виду.",
                           'b':box})


def validate_passport_group_boxes(draft, source):
    """Check the same sheet bounds as MCP without treating coordinates as geometry."""
    width,height = source.get('width'),source.get('height')
    if type(width) is not int or type(height) is not int or min(width,height)<=0:
        return
    passport = draft['passport']
    boxes = [(f"views.{view['id']}.box",view['box']) for view in passport['views']]
    boxes.extend((f"features.{feature['id']}.{key}.source_box",parameter['source_box'])
                 for feature in draft['features'] for key,parameter in feature['parameters'].items()
                 if 'source_box' in parameter)
    boxes.extend((f"gaps[{index}].box",gap['box']) for index,gap in enumerate(passport['gaps']))
    boxes.extend((f"source_requirements.{item['id']}.box",item['box'])
                 for item in passport['source_requirements'] if 'box' in item)
    invalid = [f'{field}={box}' for field,box in boxes if box[0]+box[2]>width or box[1]+box[3]>height]
    if invalid:
        raise ValueError(f'Рамки вне листа {width} × {height} px: '+', '.join(invalid)
                         +'. Формат [x, y, ширина, высота], последние два числа — не координаты угла')


def compile_grouped_passport_draft(groups, drafts, views, *, candidate_ids=None, source=None):
    """Validate every response and return one canonical draft. The shared views remain authoritative."""
    _need(isinstance(groups, list) and groups, 'No passport groups')
    _need(isinstance(drafts, list) and len(drafts)==len(groups), 'Missing or extra passport group response')
    _need(isinstance(views, list) and views, 'At least one shared view is required')
    compact = {'views':views, **{name:[] for name in _GROUP_SECTIONS}}
    expected = set()
    specs_by_group = []
    for index,(group,draft) in enumerate(zip(groups,drafts),1):
        specs = _group_features(group)
        _need(expected.isdisjoint(specs), f'Group {index}: guide feature offered more than once')
        expected.update(specs)
        specs_by_group.append(specs)
        _need(isinstance(draft, dict) and draft.keys()==set(_GROUP_SECTIONS),
              f'Group {index}: expected only features, steps, gaps and source_requirements')
        for name,limit in _group_limits(specs).items():
            rows = draft[name]
            _need(isinstance(rows, list) and len(rows)<=limit, f'Group {index}: invalid {name} array')
            compact[name].extend(rows)

    canonical = compile_compact_passport_draft(compact, candidate_ids=candidate_ids)
    if source is not None:
        validate_passport_group_boxes(canonical,source)
    features = {feature['id']:feature for feature in canonical['features']}
    for index,(draft,specs) in enumerate(zip(drafts,specs_by_group),1):
        _need({row['i'] for row in draft['features']}==set(specs),
              f'Group {index}: missing or foreign feature')
        for identifier,spec in specs.items():
            feature = features[identifier]
            required = set(spec['required'])
            _need(set(feature['required'])==required and set(feature['parameters'])==required,
                  f'Group {index}: required slots do not match guide for {identifier}')
            _need(feature['view_ids'], f'Group {index}: no view link for {identifier}')
            for key,value in spec['enum_values'].items():
                parameter = feature['parameters'][key]
                _need('value' not in parameter or parameter['value']==value,
                      f'Group {index}: conflicting value for {identifier}.{key}')
        for row in draft['steps']:
            _need(row['f'] and set(row['f'])<=specs.keys(), f'Group {index}: foreign or empty step feature links')
        for row in draft['source_requirements']:
            _need(row['f'] in specs, f'Group {index}: foreign requirement feature')
    return canonical


def confirm_terminal_flange_thickness(record, draft, proof):
    """Promote only the exact thickness field linked to the measured section and OCR crop."""
    import re

    if not isinstance(proof,dict):
        return None
    source_hash = record.get('source',{}).get('sha256')
    section = record.get('section_evidence') or {}
    role = section.get('role_review') or {}
    if (not isinstance(source_hash,str) or not re.fullmatch(r'[a-f0-9]{64}',source_hash)
            or role.get('geometry_role')!='axial_section'
            or any(item.get('source_sha256')!=source_hash for item in (proof,section,role))
            or role.get('box')!=section.get('section_box')):
        return None
    passport = draft['passport']
    views = [view for view in passport['views'] if view['id']==role.get('view_id')
             and view['kind']=='section' and view['box']==role['box']]
    if len(views)!=1:
        return None
    flanges = [feature for feature in draft['features'] if re.search(r'\bфланец\b',feature['label'],re.I)
               and 'thickness' in feature['required']]
    if len(flanges)!=1:
        return None
    flange, = flanges
    parameter = flange['parameters'].get('thickness') or {}
    value,box = proof.get('thickness_mm_candidate'),proof.get('source_box')
    if (not re.fullmatch(r'(?:торцевой\s+)?фланец',flange['label'].strip(),re.I)
            or views[0]['id'] not in flange['view_ids'] or not isinstance(box,list) or len(box)!=4
            or type(value) not in (int,float) or not isfinite(value) or value<=0
            or parameter.get('status') not in ('estimated','confirmed')
            or parameter.get('unit')!='mm' or parameter.get('quantity')!='length'
            or parameter.get('source')!='drawing' or parameter.get('locator')!='terminal_flange' or parameter.get('source_box')!=box
            or type(parameter.get('value')) not in (int,float) or parameter['value']!=value):
        return None
    if any(candidate is not parameter and candidate.get('source_box')==box
           for feature in draft['features'] for candidate in feature['parameters'].values()):
        return None
    requirements = [row for row in passport['source_requirements'] if row['id'] in parameter.get('requirement_ids',())]
    if (len(requirements)!=1 or requirements[0]['feature_id']!=flange['id']
            or requirements[0].get('box')!=box or requirements[0].get('expected_value')!=value):
        return None
    parameter.update(status='confirmed',source='drawing',
                     note='Номинал связан с обеими стенками концевого фланца в осевом разрезе.')
    parameter.pop('confidence',None)
    passport['gaps'] = [gap for gap in passport['gaps'] if not (gap['box']==box and re.fullmatch(
        r'(?:(?:какова|какая|уточните|подтвердите)\s+)?(?:(?:фактическая|фактическую|номинальная|номинальную)\s+)?'
        r'толщин[ау]\s+(?:торцевого\s+)?фланца',gap['question'].strip(' ?.').casefold()))]
    return f"{flange['id']}.thickness"
