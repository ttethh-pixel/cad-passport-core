"""Plan and combine bounded groups of one compact drawing passport draft."""

from copy import deepcopy
from math import isfinite

from passport_compact_draft import COMPACT_PASSPORT_DRAFT_SCHEMA, compile_compact_passport_draft
from passport_recipe import DIRECTED_BORE_PASSPORT_FIELDS


INVENTORY_FIELD_LIMIT = len(DIRECTED_BORE_PASSPORT_FIELDS)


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
                'required':{'type':'array','minItems':1,'maxItems':INVENTORY_FIELD_LIMIT,'uniqueItems':True,'items':identifier},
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
                or not 1 <= len(keys) <= INVENTORY_FIELD_LIMIT or any(not fullmatch(r'[a-z][a-z0-9_]{0,63}',key) for key in keys)):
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


def ocr_for_passport_group(ocr, prior_features, views):
    """Keep OCR near the saved views and retain linked labels outside them."""
    if not isinstance(ocr,dict) or not prior_features:
        return ocr
    saved_views = [feature.get('view_ids') for feature in prior_features]
    if any(not identifiers for identifiers in saved_views):
        return ocr
    by_id = {view['i']:view['b'] for view in views}
    identifiers = {identifier for members in saved_views for identifier in members}
    if not identifiers <= by_id.keys():
        return ocr
    boxes = [by_id[identifier] for identifier in identifiers]
    keep_ids = {
        identifier for feature in prior_features for parameter in feature.get('parameters',{}).values()
        for identifier in parameter.get('candidate_ids',())
    }

    def nearby(box):
        x,y,width,height = box
        for vx,vy,vw,vh in boxes:
            border = max(24,min(vw,vh)*0.075)
            if (x+width >= vx-border and x <= vx+vw+border
                    and y+height >= vy-border and y <= vy+vh+border):
                return True
        return False

    candidates = ocr.get('candidates')
    annotations = ocr.get('annotations',[])
    if (not isinstance(candidates,list) or any(not isinstance(row,list) or len(row)!=7 for row in candidates)
            or not isinstance(annotations,list)
            or any(not isinstance(row,list) or len(row)!=6 or not isinstance(row[1],list) for row in annotations)):
        return ocr
    visible_ids = {row[0] for row in candidates if nearby(row[3:7])} | keep_ids
    visible_annotations = [row for row in annotations if nearby(row[2:6]) or visible_ids.intersection(row[1])]
    for row in visible_annotations:
        visible_ids.update(row[1])
    visible_candidates = [row for row in candidates if row[0] in visible_ids]
    if not visible_candidates or len(visible_candidates)==len(candidates):
        return ocr
    return {**ocr,'candidates':visible_candidates,'annotations':visible_annotations}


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


def _restore_inventory_feature_ids(group, reply, prefix):
    """Repair only a misplaced current-group prefix on an otherwise exact feature ID."""
    if not prefix:
        return
    specs = {row['id']:row for row in group}
    features = reply['features']
    ids = [row.get('i') for row in features if isinstance(row,dict)]
    if len(ids)!=len(features) or not all(isinstance(value,str) for value in ids) or len(set(ids))!=len(ids):
        return
    aliases = {}
    for feature in features:
        identifier = feature['i']
        if identifier in specs:
            continue
        target = identifier.removeprefix(prefix)
        spec = specs.get(target)
        if (target==identifier or not spec or target in ids
                or feature.get('l')!=spec.get('label') or not isinstance(feature.get('r'),list)
                or sorted(feature['r'],key=str)!=sorted(spec['required'])):
            return
        aliases[identifier] = target
    if {aliases.get(value,value) for value in ids}!=set(specs):
        return
    for feature in features:
        feature['i'] = aliases.get(feature['i'],feature['i'])
    for step in reply['steps']:
        if isinstance(step,dict) and isinstance(step.get('f'),list):
            step['f'] = [aliases.get(value,value) if isinstance(value,str) else value for value in step['f']]
    for requirement in reply['source_requirements']:
        if isinstance(requirement,dict) and isinstance(requirement.get('f'),str):
            requirement['f'] = aliases.get(requirement['f'],requirement['f'])


def _reconcile_inventory_parameters(feature, fields, reply, views, gap_limit):
    from passport_compact_draft import PassportNumericConflict

    rows = feature['p']
    if not isinstance(feature.get('r'),list) or any(not isinstance(row,dict) or not isinstance(row.get('k'),str) for row in rows):
        return
    by_key = {}
    for row in rows:
        by_key.setdefault(row['k'],[]).append(row)
    for key, entries in by_key.items():
        if len(entries)<2 or key not in fields or key not in feature.get('r',()):
            continue
        first = entries[0]
        conflicting = False
        if all(row==first for row in entries):
            kept = first
        else:
            if any(row.get('s') not in ('estimated','ambiguous') or row.keys()-{'k','s','v','e'}
                   or not isinstance(row.get('e',{}),dict) for row in entries):
                continue
            comparable = [{**row,'e':{k:v for k,v in row.get('e',{}).items() if k!='n'}} for row in entries]
            if all(row==comparable[0] for row in comparable):
                notes = list(dict.fromkeys(row.get('e',{}).get('n','') for row in entries
                                           if isinstance(row.get('e',{}).get('n',''),str)))
                kept = {**first,'e':{**first.get('e',{}),'n':' '.join(note for note in notes if note)}}
                if not kept['e']['n']:
                    kept['e'].pop('n')
            else:
                if (len(reply['gaps'])>=gap_limit or not isinstance(feature.get('v'),list)
                        or not any(view['i'] in feature['v'] for view in views)):
                    continue
                kept = {'k':key,'s':'ambiguous'}
                conflicting = True
        rows = [kept if row is first else row for row in rows if row is first or row['k']!=key]
        feature['p'] = rows
        if conflicting:
            defer_inventory_conflict(reply,views,PassportNumericConflict(
                'duplicate parameter',feature['i'],key,entries[-1].get('v'),first.get('v')))


def normalize_inventory_group(group, reply, views=(), *, candidate_ids=(), terminal_flange=None, group_prefix=None):
    """Retain unresolved questions and replace an unusable crop with its shared view."""
    if not isinstance(reply,dict) or not all(isinstance(reply.get(key),list) for key in _GROUP_SECTIONS):
        return reply
    _restore_inventory_feature_ids(group,reply,group_prefix)
    specs = {row['id']:set(row['required']) for row in group}
    gap_limit = _group_limits({row['id']:row for row in group})['gaps']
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
        _reconcile_inventory_parameters(feature,fields,reply,views,gap_limit)
        for row in feature['p']:
            if not isinstance(row,dict):
                continue
            evidence = row.get('e')
            if isinstance(evidence,dict) and 'b' in row and ('b' not in evidence or evidence['b']==row['b']):
                evidence['b'] = row.pop('b')
            if not isinstance(evidence,dict):
                continue
            for key in ('n','u','s','l'):
                value=evidence.get(key)
                if key in evidence and (value is None or isinstance(value,str) and not value.strip()):
                    del evidence[key]
            if evidence.get('u')=='mm' and evidence.get('q') in (
                    'diameter','radius','width','depth','height','thickness'):
                evidence['q'] = 'length'
            if terminal_flange and feature.get('l') in ('Фланец','Торцевой фланец') and row.get('k')=='thickness':
                local_id = terminal_flange.get('ocr_candidate_id')
                local_box = terminal_flange.get('source_box')
                if (isinstance(local_id,str) and local_id.startswith('region:') and local_id not in candidates
                        and evidence.get('c')==[local_id] and evidence.get('s')=='drawing' and evidence.get('u')=='mm'
                        and evidence.get('b')==local_box and row.get('s') in ('estimated','confirmed')
                        and type(row.get('v')) in (int,float) and row['v']==terminal_flange.get('thickness_mm_candidate')
                        and isinstance(feature.get('v'),list)
                        and any(view['i'] in feature['v'] and view['k']=='section' for view in views)):
                    evidence.pop('c')
                    evidence.update(l='terminal_flange',q='length')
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


def bind_group_questions_to_views(reply, views, source):
    if not isinstance(reply,dict) or not isinstance(reply.get('gaps'),list) or not isinstance(source,dict):
        return 0
    width,height=source.get('width'),source.get('height')
    if type(width) is not int or type(height) is not int:
        return 0
    by_view={view['i']:view for view in views}
    features=reply.get('features')
    if not isinstance(features,list):
        return 0
    ids={key for feature in features if isinstance(feature,dict)
         and isinstance(feature.get('v'),list) for key in feature['v'] if isinstance(key,str) and key in by_view}
    if not ids:
        return 0
    linked_boxes=[by_view[key]['b'] for key in ids]
    repaired=0
    for gap in reply['gaps']:
        if not isinstance(gap,dict):
            continue
        box=gap.get('b')
        if (not isinstance(box,list) or len(box)!=4 or
                not all(type(value) in (int,float) and isfinite(value) for value in box)
                or min(box[:2])<0 or min(box[2:])<=0 or box[0]+box[2]>width or box[1]+box[3]>height):
            anchor=box[:2] if isinstance(box,list) and len(box)>=2 else []
            matches=[view for view in linked_boxes if len(anchor)==2
                     and all(type(n) in (int,float) and isfinite(n) for n in anchor)
                     and view[0]<=anchor[0]<=view[0]+view[2] and view[1]<=anchor[1]<=view[1]+view[3]]
            if len(matches)==1:
                gap['b']=matches[0].copy()
            elif len(linked_boxes)==1:
                gap['b']=linked_boxes[0].copy()
            else:
                gap['b']=[0,0,width,height]
            repaired+=1
    return repaired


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


def compile_grouped_passport_draft(groups, drafts, views, *, candidate_ids=None, source=None,
                                   raster_scale=None, reject_pixel_extents=False):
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

    canonical = compile_compact_passport_draft(compact, candidate_ids=candidate_ids,
        raster_scale=raster_scale,reject_pixel_extents=reject_pixel_extents)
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


def confirm_axial_bore_diameters(record, draft, guide, walls):
    """Carry each short diameter label into its own measured end-bore slot."""
    source = record.get('source',{}).get('sha256')
    section = record.get('section_evidence') or {}
    role = section.get('role_review') or {}
    pairs = section.get('paired_diameters',())
    if (not source or role.get('geometry_role')!='axial_section' or
            any(item.get('source_sha256')!=source for item in (section,role)) or
            role.get('box')!=section.get('section_box') or len(pairs)!=1):
        return []
    view_id = role['view_id']
    passport = draft['passport']
    if sum(view['id']==view_id and view['kind']=='section' and view['box']==role['box']
           for view in passport['views'])!=1:
        return []
    pair, = pairs
    readings = pair['readings']
    reviewed_walls = role.get('walls',())
    if len(readings)!=2 or len(reviewed_walls)!=2 or len(walls)!=2:
        return []
    sides = ('at_min_pixel','at_max_pixel')
    observed = {row['side_in_pixels']:row for row in walls}
    witnesses = axial_bore_diameter_witnesses(walls)
    scopes = {side:[row['id'] for row in guide['features'] if row.get('bore_end')==side] for side in sides}
    preliminary = record.get('preliminary_draft') or {}
    if preliminary.get('source_sha256')!=source:
        return []
    prior = {row['id']:row for row in preliminary.get('draft',{}).get('features',())}
    recognized = {row['id']:row for row in record.get('ocr',{}).get('candidates',())}
    changed = []
    for side,reading,reviewed in zip(sides,readings,reviewed_walls):
        current = observed.get(side)
        witness = witnesses.get(side)
        candidate = recognized.get(reading['candidate_id'])
        ids = scopes[side]
        if (not current or not witness or not candidate or len(ids)!=1
                or current['box']!=reviewed['box'] or current['walls_px']!=reviewed['lines']
                or current['reading']!=reading or candidate['box']!=reading['source_box']
                or candidate['text']!=reading['literal'] or witness['value']!=pair['nominal_mm_candidate']):
            continue
        identifier, = ids
        matches = [feature for feature in draft['features'] if feature['id']==identifier]
        if len(matches)!=1:
            continue
        feature, = matches
        parameter = feature['parameters'].get('diameter') or {}
        previous = prior.get(identifier,{})
        previous_diameter = previous.get('parameters',{}).get('diameter') or {}
        if (previous.get('label')!=feature['label'] or view_id not in previous.get('view_ids',())
                or previous_diameter.get('status') not in ('estimated','confirmed')
                or any(previous_diameter.get(key)!=parameter.get(key)
                       for key in ('value','unit','quantity','candidate_ids','source_box'))):
            continue
        if (view_id not in feature['view_ids'] or 'diameter' not in feature['required'] or
                parameter.get('status')!='estimated' or parameter.get('unit')!='mm' or
                parameter.get('quantity')!='length' or parameter.get('value')!=witness['value'] or
                parameter.get('candidate_ids')!=[reading['candidate_id']] or
                parameter.get('source_box')!=reading['source_box']):
            continue
        requirements = [row for row in passport['source_requirements'] if row['id'] in parameter.get('requirement_ids',())]
        if len(requirements)!=1 or any(
                row['feature_id']!=identifier or row.get('expected_value')!=witness['value'] or
                row.get('box')!=reading['source_box'] for row in requirements):
            continue
        if any(other is not parameter and (other.get('source_box')==reading['source_box'] or
                reading['candidate_id'] in other.get('candidate_ids',()))
                for row in draft['features'] for other in row['parameters'].values()):
            continue
        parameter.update(status='confirmed',source='drawing',
                         note='Диаметр относится к своей паре стенок осевой расточки.')
        changed.append(f'{identifier}.diameter')
    return changed


def _prior_bore_depth_box(record, draft, bore, previous, identifier, previous_depth):
    """Recover the narrow requirement crop only within the same source and axial section."""
    source = record['source']['sha256']
    section = record['section_evidence']
    role = section['role_review']
    passport = draft['passport']
    box = section.get('section_box')
    view_id = role.get('view_id')
    if (section.get('source_sha256')!=source or box!=role.get('box')
            or view_id not in bore['view_ids'] or previous.get('view_ids')!=bore['view_ids']
            or sum(view['id']==view_id and view['kind']=='section' and view['box']==box
                   for view in passport['views'])!=1):
        return None
    archived = record['preliminary_draft']
    if archived.get('source_sha256')!=source or previous['parameters']['depth'].get('requirement_ids')!=[identifier]:
        return None
    prior_draft = archived['draft']
    if any(sum(identifier in entry.get('requirement_ids',()) for feature in item['features']
               for entry in feature['parameters'].values())!=1 for item in (prior_draft,draft)):
        return None
    old = [row for row in prior_draft['passport']['source_requirements'] if row['id']==identifier]
    if len(old)!=1 or old[0]['feature_id']!=bore['id'] or old[0].get('expected_value')!=previous_depth['value']:
        return None
    crop = old[0].get('box')
    if (not isinstance(crop,list) or len(crop)!=4 or not all(type(v) in (int,float) and isfinite(v) for v in crop)):
        return None
    x,y,w,h = crop
    left,top,width,height = box
    if w<=0 or h<=0 or x<left or y<top or x+w>left+width or y+h>top+height:
        return None
    return crop


def confirm_rounded_right_bore_depth(record, draft, diameters, proof):
    """Replace an estimated tangent length only for the right bore already bound to its label."""
    import re

    source = record.get('source',{}).get('sha256')
    section = record.get('section_evidence') or {}
    role = section.get('role_review') or {}
    if (not proof or not source or proof.get('source_sha256')!=source
            or role.get('source_sha256')!=source or role.get('geometry_role')!='axial_section'):
        return None
    cid = proof['candidate_id']
    ocr = [row for row in record.get('ocr',{}).get('candidates',()) if row['id']==cid
           and row['box']==proof['source_box'] and row['text']==proof['literal']]
    if len(ocr)!=1 or cid not in record.get('body',{}).get('candidate_ids',()):
        return None
    matches = [row for row in draft['features'] if f"{row['id']}.diameter" in diameters and
               row['parameters']['diameter'].get('candidate_ids')==[proof['diameter_candidate_id']]]
    if len(matches)!=1:
        return None
    bore, = matches
    parameter = bore['parameters'].get('depth') or {}
    estimated = parameter.get('value')
    scale = section['px_per_mm_estimated']
    _,_,face = proof['bar_px']
    straight = (face-proof['tangent_x_px'])/scale
    nominal = proof['nominal_mm_candidate']
    direct = (parameter.get('source') in ('ocr','ocr_candidate') and parameter.get('locator')==cid
              and parameter.get('source_box')==proof['source_box'] and estimated==nominal)
    if (not re.fullmatch(r'правая\s+расточка(?:\s+[Ø⌀Фф]\s*\d+(?:[.,]\d+)?)?',bore['label'].strip(),re.I)
            or 'depth' not in bore['required'] or parameter.get('status')!='estimated'
            or parameter.get('unit')!='mm' or type(estimated) not in (int,float) or nominal<=straight
            or (not direct and (parameter.get('source')!='section_inner_intervals' or abs(estimated-straight)>.10))):
        return None
    prior = [row for row in (record.get('preliminary_draft') or {}).get('draft',{}).get('features',())
             if row['id']==bore['id'] and row['label']==bore['label']]
    if len(prior)!=1:
        return None
    prior_depth = prior[0]['parameters'].get('depth',{})
    expected_source = {'status':'estimated','source':'section_inner_intervals','unit':'mm'}
    if (any(prior_depth.get(key)!=value for key,value in expected_source.items())
            or type(prior_depth.get('value')) not in (int,float) or abs(prior_depth['value']-straight)>.10
            or (not direct and prior_depth['value']!=estimated)):
        return None
    passport = draft['passport']
    requirements = [row for row in passport['source_requirements'] if row['id'] in parameter.get('requirement_ids',())]
    if len(requirements)!=1:
        return None
    requirement, = requirements
    box = requirement.get('box')
    if (requirement['feature_id']!=bore['id'] or requirement.get('expected_value')!=estimated
            or not isinstance(box,list) or len(box)!=4):
        return None
    crop = box
    if direct and box!=proof['source_box']:
        return None
    if direct or box==section.get('section_box'):
        crop = _prior_bore_depth_box(record,draft,bore,prior[0],requirement['id'],prior_depth)
        if crop is None:
            return None
    x,y,w,h = crop
    if abs(x-proof['tangent_x_px'])>3 or x+w<face or not y<=proof['bar_px'][1]<=y+h:
        return None
    if any(row is not parameter and (cid in row.get('candidate_ids',()) or row.get('source_box')==proof['source_box'])
           for feature in draft['features'] for row in feature['parameters'].values()):
        return None
    parameter.update(status='confirmed',source='drawing',value=nominal,quantity='length',
                     candidate_ids=[cid],source_box=proof['source_box'],locator='right_counterbore_depth',
                     note='Размер от торца до уступа, к которому примыкают оба скругления расточки.')
    parameter.pop('confidence',None)
    requirement.update(expected_value=nominal,box=proof['source_box'],
                       description='Глубина правой расточки от торца до измеренного уступа.')
    passport['gaps'] = [gap for gap in passport['gaps'] if not (gap['box']==box and re.fullmatch(
        r'(?:какова\s+|уточните\s+)?(?:фактическая\s+|фактическую\s+)?глубин[ау]\s+правой\s+расточки'
        r'(?:\s+не\s+подтверждена)?',gap['question'].strip(' ?.').casefold()))]
    return f"{bore['id']}.depth"


def confirm_short_axial_step(record, draft, diameters, proof):
    """Confirm the neck's diameter and use only its own axial stations for depth."""
    if not proof or proof.get('source_sha256')!=record.get('source',{}).get('sha256'):
        return []
    passport = draft['passport']
    view_id = proof['view_id']
    if sum(view['kind']=='section' and view['id']==view_id for view in passport['views'])!=1:
        return []
    mouths = [feature for feature in draft['features'] if f"{feature['id']}.diameter" in diameters
              and feature['parameters']['diameter'].get('candidate_ids')==[proof['mouth_ocr_candidate_id']]]
    if len(mouths)!=1:
        return []
    mouth_depth = mouths[0]['parameters'].get('depth',{})
    if (mouth_depth.get('status') not in ('confirmed','derived') or mouth_depth.get('unit')!='mm'
            or mouth_depth.get('value')!=proof['axial_interval_mm'][0]):
        return []
    reading = proof['diameter_reading']
    cid,box = reading['candidate_id'],reading['source_box']
    candidates = {row['id']:row for row in record.get('ocr',{}).get('candidates',())}
    prior = (record.get('preliminary_draft') or {}).get('draft',{}).get('features',())

    def near(box1,box2):
        return isinstance(box1,list) and isinstance(box2,list) and len(box1)==len(box2)==4 and all(
            type(a) in (int,float) and type(b) in (int,float) and abs(a-b)<=2.5 for a,b in zip(box1,box2))

    if cid not in record.get('body',{}).get('candidate_ids',()) or candidates.get(cid,{}).get('text')!=reading['literal']:
        return []
    features = [row for row in draft['features'] if {'diameter','depth'}<=set(row['required'])
                and row['parameters'].get('diameter',{}).get('locator')==cid and view_id in row['view_ids']]
    if len(features)!=1:
        return []
    feature, = features
    diameter,depth = (feature['parameters'][key] for key in ('diameter','depth'))
    if any(entry.get('status')!='estimated' or entry.get('unit')!='mm' or entry.get('source')!='ocr'
           for entry in (diameter,depth)):
        return []
    if diameter.get('value')!=proof['diameter_mm'] or not near(diameter.get('source_box'),box):
        return []
    previous = [row for row in prior if row['id']==feature['id'] and row['label']==feature['label']]
    if len(previous)!=1 or any(any(previous[0]['parameters'].get(key,{}).get(field)!=current.get(field)
            for field in ('status','source','value','locator')) for key,current in (('diameter',diameter),('depth',depth))):
        return []
    depth_ocr = candidates.get(depth.get('locator'),{})
    if depth_ocr.get('angle') not in (90,270) or not near(depth.get('source_box'),depth_ocr.get('box')):
        return []

    linked = []
    for parameter in (diameter,depth):
        found = [row for row in passport['source_requirements'] if row['id'] in parameter.get('requirement_ids',())]
        if len(found)!=1 or found[0]['feature_id']!=feature['id'] or found[0].get('expected_value')!=parameter['value']:
            return []
        linked.append(found[0])
    if linked[0] is linked[1] or any(not near(row.get('box'),parameter.get('source_box'))
                                    for row,parameter in zip(linked,(diameter,depth))):
        return []
    diameter.update(status='confirmed',source='drawing',candidate_ids=[cid],source_box=box,
                    note='Диаметр связан со стенками короткого участка осевой расточки.')
    depth.update(status='derived',source='drawing',value=proof['depth_mm'],locator='short_bore_step',
                 source_box=proof['depth_box'],quantity='length',
                 note='Длина участка вычислена по разности двух связанных осевых отметок.')
    for parameter in (diameter,depth):
        parameter.pop('confidence',None)
    depth.pop('candidate_ids',None)
    linked[0].update(box=box,description='Диаметр короткого участка подтверждён размерной линией.')
    linked[1].update(expected_value=depth['value'],box=depth['source_box'],
                     description='Длина короткого участка между двумя связанными осевыми отметками.')
    return [f"{feature['id']}.diameter",f"{feature['id']}.depth"]
