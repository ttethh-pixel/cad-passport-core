"""Plan and combine bounded groups of one compact drawing passport draft."""

from copy import deepcopy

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
        by_id[identifier] = {'id':identifier, 'required':list(required), 'enum_values':dict(values)}
    return by_id


def partition_passport_features(guide, *, max_features=2):
    """Partition the identified guide in its given order with at most two or three features per request."""
    _need(isinstance(guide, dict), 'Guide must be an object')
    _need(type(max_features) is int and max_features in (2,3), 'Group limit must be two or three')
    features = list(_feature_map(guide.get('features')).values())
    return [features[start:start+max_features] for start in range(0,len(features),max_features)]


def _group_features(group):
    specs = _feature_map(group)
    _need(len(specs)<=3, 'Each group may contain up to three guide features')
    return specs


def _group_limits(specs):
    slots = sum(len(spec['required']) for spec in specs.values())
    return {'features':len(specs), 'steps':max(4,slots), 'gaps':slots,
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


def compile_grouped_passport_draft(groups, drafts, views, *, candidate_ids=None):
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
