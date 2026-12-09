"""Build a support specification from a reviewed, source-linked drawing passport."""

import math

from support_build import SUPPORT_FIELDS, SupportSpec, _support_volume


# This is the archived geometric feature vocabulary, independent of drawing ID or image bytes.
_FEATURES = {
    'base': ('Основание', ('length','width','thickness')),
    'notches': ('Два симметричных торцевых выреза основания', ('depth','width','count')),
    'tower': ('Цилиндрическая стойка по центру основания', ('diameter','overall_height','height')),
    'ribs': ('Два симметричных ребра', ('thickness','top_offset','count','top_z','foot_x','upper_x')),
    'slot': ('Верхний открытый паз стойки', ('width','depth','floor_z','span')),
    'channel': ('Соосный ступенчатый канал', ('upper_diameter','upper_depth','lower_diameter','step_z','lower_end')),
}
_DERIVED = {('tower','height'), ('ribs','top_z'), ('ribs','foot_x'), ('slot','floor_z'), ('channel','step_z')}
_EXPLICIT_RECONSTRUCTION = {('ribs','upper_x'), ('slot','span')}
_COUNT = {('notches','count'), ('ribs','count')}
_TEXT_VALUES = {
    ('slot','span'):'through_along_y',
    ('channel','lower_end'):'до нижней плоскости основания',
}


def _need(condition):
    if not condition:
        raise ValueError('Unsupported or unverified support passport')


def _text(value):
    return isinstance(value,str) and bool(value.strip())


def _number(value):
    return type(value) in (int,float) and math.isfinite(value)


def _index(rows):
    _need(isinstance(rows,list))
    output = {}
    for row in rows:
        _need(isinstance(row,dict) and _text(row.get('id')) and row['id'] not in output)
        output[row['id']] = row
    return output


def _box(value, size):
    return (isinstance(value,list) and len(value)==4 and all(_number(n) for n in value)
            and min(value[:2])>=0 and min(value[2:])>0
            and all(start+extent<=limit for start,extent,limit in zip(value[:2],value[2:],size)))


def _matching_value(actual, expected):
    return (_number(actual) and actual==expected) if _number(expected) else (
        isinstance(actual,str) and actual==expected)


def _collect_parameters(record):
    revision,body,audit,source = (record.get(key) for key in ('revision','body','audit','source'))
    _need(type(revision) is int and revision>=2 and all(isinstance(row,dict) for row in (body,audit,source)))
    _need(audit.get('complete_for_listed_features') is True and not record.get('axial_checkpoint_review')
          and not any(audit.get(key) for key in ('issues','uncertain','missing','assumptions')))
    size = (source.get('width'),source.get('height'))
    _need(all(type(value) is int and value>0 for value in size))
    passport = body.get('passport')
    _need(isinstance(passport,dict) and passport.get('gaps')==[])
    views = _index(passport.get('views'))
    _need(sum(view.get('kind')=='section' for view in views.values())>=2
          and any(view.get('kind')=='view' for view in views.values())
          and all(view.get('reviewed') is True and _box(view.get('box'),size) for view in views.values()))
    candidate_ids = body.get('candidate_ids')
    _need(isinstance(candidate_ids,list) and all(_text(value) for value in candidate_ids)
          and len(candidate_ids)==len(set(candidate_ids)))
    requirements = _index(passport.get('source_requirements'))
    features = _index(body.get('features'))
    _need(features.keys()==_FEATURES.keys())
    values,proofs,linked = {},{},set()
    for identifier,(label,keys) in _FEATURES.items():
        feature = features[identifier]
        view_ids = feature.get('view_ids')
        required = feature.get('required')
        parameters = feature.get('parameters')
        _need(feature.get('label')==label and isinstance(view_ids,list) and view_ids
              and all(_text(view) and view in views for view in view_ids) and len(view_ids)==len(set(view_ids))
              and isinstance(parameters,dict) and set(parameters)==set(keys)
              and isinstance(required,list) and all(_text(key) for key in required)
              and len(required)==len(set(required))
              and set(keys)-({'floor_z'} if identifier=='slot' else set()) <= set(required) <= set(keys))
        values[identifier] = {}
        proofs[identifier] = [label]
        for key,parameter in parameters.items():
            _need(isinstance(parameter,dict))
            slot = (identifier,key)
            value,status = parameter.get('value'),parameter.get('status')
            if slot in _TEXT_VALUES:
                _need(value==_TEXT_VALUES[slot] and parameter.get('unit') is None)
            elif slot in _COUNT:
                _need(_number(value) and value==2 and parameter.get('unit') is None)
            else:
                _need(_number(value) and value>0 and parameter.get('unit')=='mm')
            candidate_links = parameter.get('candidate_ids',[])
            _need(isinstance(candidate_links,list) and all(_text(item) and item in candidate_ids for item in candidate_links))
            if 'source_box' in parameter:
                _need(_box(parameter['source_box'],size))
            if status=='confirmed':
                _need('source_box' in parameter or candidate_links)
            elif status=='derived':
                _need(slot in _DERIVED | _EXPLICIT_RECONSTRUCTION and _text(parameter.get('note')))
                if slot in _EXPLICIT_RECONSTRUCTION:
                    _need(_text(parameter.get('source')) and _text(parameter.get('locator')))
                    proofs[identifier].append(f"{parameter['source']} {parameter['locator']}: {parameter['note']}")
            else:
                _need(False)
            references = parameter.get('requirement_ids',[])
            _need(isinstance(references,list) and all(_text(item) for item in references)
                  and len(references)==len(set(references)))
            _need(references or status=='derived' and slot in _DERIVED)
            for reference in references:
                requirement = requirements.get(reference)
                _need(reference not in linked and requirement is not None and requirement.get('feature_id')==identifier
                      and _text(requirement.get('description'))
                      and _matching_value(requirement.get('expected_value'),value)
                      and ('box' not in requirement or _box(requirement['box'],size)))
                linked.add(reference)
                proofs[identifier].append(requirement['description'])
            values[identifier][key] = value
    _need(linked==requirements.keys())
    return values,proofs


def support_spec_from_drawing_passport(record):
    """Return a checked spec for the supported topology, or None if any source fact is unresolved."""
    if not isinstance(record,dict):
        return None
    try:
        values,proofs = _collect_parameters(record)
        base,notches,tower,ribs,slot,channel = (values[key] for key in _FEATURES)
        x,y,z = (base[key] for key in ('length','width','thickness'))
        notch,notch_width = notches['depth'],notches['width']
        diameter,top = tower['diameter'],tower['overall_height']
        rib,outer,upper,rib_top = (ribs[key] for key in ('thickness','foot_x','upper_x','top_z'))
        bore,counter,counter_depth,step = (channel[key] for key in ('lower_diameter','upper_diameter','upper_depth','step_z'))
        slot_width,floor = slot['width'],slot['floor_z']
        back,radius = x/2-notch,diameter/2

        _need(all(math.isclose(actual,expected,rel_tol=1e-12,abs_tol=1e-10) for actual,expected in (
            (tower['height'],top-z), (rib_top,top-ribs['top_offset']), (outer,back),
            (floor,top-slot['depth']), (step,top-counter_depth),
        )))
        _need(0<notch<x/2 and 0<rib<notch_width<y and 0<bore<counter<diameter<y
              and radius<=back and 0<upper<outer<=back and outer>radius
              and z<rib_top<top and z<step<floor<top and 0<slot_width<counter and rib<diameter)
        edge = radius*math.sqrt(1-(rib/diameter)**2)
        _need(upper+1e-10>=edge and slot_width/2<edge)
        geometry = dict(zip(SUPPORT_FIELDS,(
            [x,y,z], [notch,notch_width], diameter,top,rib,outer,upper,rib_top,bore,counter,counter_depth,slot_width,floor,
        )))
        _need(0<_support_volume(geometry)<math.inf)
    except (ValueError,OverflowError,ZeroDivisionError):
        return None
    sources = {check:'. '.join(proofs[feature]) for check,feature in {
        'bounds':'base', 'base_end_notches':'notches', 'tower':'tower', 'two_ribs':'ribs',
        'through_bore':'channel', 'counterbore':'channel', 'slot':'slot',
    }.items()}
    return SupportSpec(geometry,sources)
