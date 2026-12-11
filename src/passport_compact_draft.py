"""Expand the local model's compact passport response into the canonical draft."""

import json
import math
import re

from drawing_passport_review import parse_dimension_mark


_VIEW_KINDS = ('view', 'section', 'detail', 'isometry', 'notes', 'title', 'frame')
_STATUSES = ('confirmed', 'derived', 'assumed', 'estimated', 'ambiguous')
_QUANTITIES = ('length', 'angle', 'other')
_TEXT = {'type': 'string', 'minLength': 1}
_NUMBER = {'type': 'number'}
_VALUE = {'anyOf': [_TEXT, _NUMBER]}
_BOX = {'type': 'array', 'minItems': 4, 'maxItems': 4, 'items': _NUMBER}
_IDS = {'type': 'array', 'uniqueItems': True, 'items': _TEXT}
def _field(schema, description):
    return {**schema, 'description': description}


_EVIDENCE = {
    'b': ('source_box', _field(_BOX, 'Рамка исходной отметки [x,y,ширина,высота] в пикселях листа.')),
    'c': ('candidate_ids', _field(_IDS, 'ID кандидатов OCR из текущего паспорта.')),
    'n': ('note', _field(_TEXT, 'Краткое обоснование вывода, допущения или сомнения.')),
    'u': ('unit', _field(_TEXT, 'Единица измерения значения, например mm.')),
    'q': ('quantity', _field({'type': 'string', 'enum': list(_QUANTITIES)}, 'Вид измеряемой величины.')),
    'f': ('confidence', _field({'type': 'number', 'minimum': 0, 'maximum': 1}, 'Уверенность от 0 до 1.')),
    's': ('source', _field(_TEXT, 'Источник значения.')),
    'l': ('locator', _field(_TEXT, 'Место отметки в источнике.')),
}


def _object(properties, required):
    return {'type': 'object', 'additionalProperties': False, 'properties': properties, 'required': required}


def _rows(properties, *, minimum=None):
    keys = list(properties)
    return {'type': 'array', 'items': _object(properties, keys if minimum is None else keys[:minimum])}


_PARAMETER_ROWS = _rows({
    'k': _field(_TEXT, 'Ключ параметра.'),
    's': _field({'type': 'string', 'enum': list(_STATUSES)}, 'Статус значения.'),
    'v': _field(_VALUE, 'Число или текст значения. Пропусти, если неизвестно.'),
    'e': _field(_object({key: schema for key, (_, schema) in _EVIDENCE.items()}, []),
                'Исходные доказательства и единицы.'),
}, minimum=2)
_SECTIONS = {
    'views': _field(_rows({
        'i': _field(_TEXT, 'Уникальный ID вида.'),
        'k': _field({'type': 'string', 'enum': list(_VIEW_KINDS)}, 'Вид, разрез или другая область листа.'),
        'l': _field(_TEXT, 'Название или обозначение вида.'),
        'r': _field({'type': 'boolean'}, 'Подтверждена ли привязка вида к листу.'),
        'b': _field(_BOX, 'Рамка вида [x,y,ширина,высота] в пикселях листа.'),
    }), 'Массив отдельных объектов видов.'),

    'features': _field(_rows({
        'i': _field(_TEXT, 'Уникальный ID геометрического признака.'),
        'l': _field(_TEXT, 'Краткое название признака.'),
        'v': _field(_IDS, 'ID видов, к которым привязан признак.'),
        'r': _field(_IDS, 'Ключи обязательных параметров признака.'),
        'p': _field(_PARAMETER_ROWS, 'Массив отдельных объектов параметров.'),
    }), 'Массив отдельных объектов геометрических признаков.'),

    'steps': _field(_rows({
        'i': _field(_TEXT, 'Уникальный ID шага.'),
        'o': _field(_TEXT, 'Операция или действие в этом шаге.'),
        'f': _field(_IDS, 'ID признаков, реализуемых на шаге.'),
        'c': _field(_TEXT, 'Как проверить результат шага.'),
    }), 'Массив отдельных объектов шагов.'),

    'gaps': _field(_rows({
        'q': _field(_TEXT, 'Вопрос о конкретном неподтвержденном факте.'),
        'b': _field(_BOX, 'Рамка исходной области [x,y,ширина,высота] в пикселях листа.'),
    }), 'Массив отдельных объектов с вопросами по листу.'),

    'source_requirements': _field({
        **_rows({
            'i': _field(_TEXT, 'Уникальный ID независимого исходного требования.'),
            'f': _field(_TEXT, 'ID признака, которого касается требование.'),
            'k': _field(_TEXT, 'Ключ параметра признака, к которому привязан факт.'),
            'd': _field(_TEXT, 'Краткое описание независимого исходного факта.'),
            'v': _field(_VALUE, 'Независимое ожидаемое значение, если известно.'),
            'b': _field(_BOX, 'Рамка исходного факта [x,y,ширина,высота] в пикселях листа.'),
        }, minimum=4),
        'maxItems': 500,
    }, 'Массив отдельных объектов исходных требований.'),
}
COMPACT_PASSPORT_DRAFT_SCHEMA = {
    'type': 'object', 'additionalProperties': False,
    'properties': _SECTIONS, 'required': list(_SECTIONS),
}


_VISUAL_SECTIONS={**_SECTIONS,
    'features':_rows({key:value for key,value in _SECTIONS['features']['items']['properties'].items() if key!='p'}),
    'facts':_rows({'f':_field(_TEXT,'ID признака из features.'),
                   **_PARAMETER_ROWS['items']['properties']},minimum=3),
}
VISUAL_PASSPORT_DRAFT_SCHEMA={
    'type':'object','additionalProperties':False,'properties':_VISUAL_SECTIONS,
    'required':list(_VISUAL_SECTIONS),
}



class PassportNumericConflict(ValueError):
    def __init__(self, location, feature, parameter, expected, observed):
        self.feature = feature
        self.parameter = parameter
        super().__init__(
            f"{location}: requirement value conflicts with parameter value for {feature}.{parameter} "
            f"(requirement {expected!r}, parameter {observed!r})")


def _require(condition, location, message):
    if not condition:
        raise ValueError(f'{location}: {message}')


def _array(value, location):
    _require(isinstance(value, list), location, 'expected an array')
    return value


def _record_rows(values, location, *, allow_tuple_rows, allow_flat_evidence=False):
    schema = _SECTIONS.get(location, _PARAMETER_ROWS)['items']
    properties = schema['properties']
    for index, row in enumerate(_array(values, location)):
        path = f'{location}[{index}]'
        if isinstance(row, dict):
            if allow_flat_evidence:
                if row.get('s')=='ambiguous' and 'v' in row and row['v'] is None:
                    row={key:value for key,value in row.items() if key!='v'}
                flat=row.keys()-properties.keys()
                if flat and flat<=_EVIDENCE.keys():
                    nested=row.get('e',{})
                    _require(isinstance(nested,dict),path,'invalid parameter evidence fields')
                    _require(all(type(row[key]) is type(nested[key]) and row[key]==nested[key]
                                 for key in flat.intersection(nested)),
                             path,'duplicate parameter evidence field conflicts')
                    row={**{key:value for key,value in row.items() if key not in flat},
                         'e':{**nested,**{key:row[key] for key in flat}}}
            _require(row.keys() <= properties.keys(), path, 'unknown row field: '+', '.join(sorted(row.keys()-properties.keys()))[:160])
            _require(row.keys() >= set(schema['required']), path, 'missing required row field')
            _require(all(value is not None for value in row.values()), path, 'omit unknown optional fields')
            # Preserve an omitted optional value before supplied evidence or a supplied box.
            last_column = max(index for index, key in enumerate(properties) if key in row)
            row = [row.get(key) for key in list(properties)[:last_column+1]]
        else:
            _require(allow_tuple_rows and isinstance(row, list), path, 'expected a short-key row object')
            _require(len(schema['required']) <= len(row) <= len(properties), path, 'invalid row width')
        yield path, row


def _text(value, location):
    _require(isinstance(value, str) and value.strip(), location, 'expected nonempty text')
    return value


def _ids(values, location):
    ids = [_text(value, location) for value in _array(values, location)]
    _require(len(ids) == len(set(ids)), location, 'duplicate identifier')
    return ids


def _add_unique(index, identifier, value, location):
    _text(identifier, location)
    _require(identifier not in index, location, f'duplicate identifier {identifier}')
    index[identifier] = value


def _finite(value):
    if type(value) is int:
        return abs(value) <= (1 << 53) - 1
    return type(value) is float and math.isfinite(value)


def _value(value, location):
    _require(_finite(value) or isinstance(value, str) and value.strip(), location,
             'expected a finite number or nonempty string')
    return value


def _box(box, location):
    _require(isinstance(box, list) and len(box) == 4 and all(_finite(n) for n in box)
             and min(box[:2]) >= 0 and min(box[2:]) > 0,
             location, 'expected [x, y, width, height] with positive dimensions')
    return list(box)


def _parameter_evidence(evidence, available_ids, location, *, defer_unknown_ocr=False):
    _require(isinstance(evidence, dict) and evidence.keys() <= _EVIDENCE.keys(),
             location, 'invalid parameter evidence fields')
    result = {}
    invalid_citations = False
    for key, value in evidence.items():
        field = _EVIDENCE[key][0]
        if key == 'b':
            value = _box(value, location)
        elif key == 'c':
            value = _ids(value, location)
            if available_ids is not None and not available_ids.issuperset(value):
                _require(defer_unknown_ocr, location, 'unknown OCR candidate')
                invalid_citations = True
                value = [identifier for identifier in value if identifier in available_ids]
                if not value:
                    continue
        elif key == 'f':
            _require(_finite(value) and 0 <= value <= 1, location, 'invalid confidence')
        elif key == 'q':
            _require(value in _QUANTITIES, location, 'unknown quantity')
        else:
            _text(value, location)
        result[field] = value
    if invalid_citations:
        result.pop('confidence', None)
        note = 'Ссылка на кандидата OCR отсутствует в сохранённом листе. Сверьте привязку по выноске.'
        result.update(status='estimated', note=(result['note']+' '+note if result.get('note') else note))
    return result


def _feature_rows(values):
    # Some providers nest a complete feature as the last parameter of the previous one.
    # Keep only an exact single-level structural correction; the compiler still checks every link.
    keys=set(_SECTIONS['features']['items']['required'])
    for row in _array(values,'features'):
        if isinstance(row,dict) and set(row)==keys and isinstance(row['p'],list) and row['p']:
            nested=row['p'][-1]
            if isinstance(nested,dict) and set(nested)==keys and isinstance(nested['p'],list):
                yield {**row,'p':row['p'][:-1]}
                yield nested
                continue
        yield row


def _unresolved_ocr_literal(expected, parameter, candidates):
    value=parameter.get('value')
    if (not isinstance(expected,str) or not re.fullmatch(r'[OoОо]\s*\d+(?:[.,]\d+)?',expected)
            or not (_finite(value) or (parameter.get('status')=='ambiguous' and value==expected))):
        return None
    identifiers=set(parameter.get('candidate_ids') or ())
    identifiers.add(parameter.get('locator'))
    matches=[candidate for candidate in candidates if candidate.get('id') in identifiers and
             candidate.get('text')==expected]
    return matches[0] if len(matches)==1 else None


def _same_mark_box(a,b):
    return bool(a and b and len(a)==len(b)==4 and all(abs(x-y)<=1 for x,y in zip(a,b)))


def _unanchored_extents(features, views, requirements, scale):
    spans=[row for row in (scale or {}).get('source_spans',()) if row.get('kind')=='center_spacing']
    spacings=sorted(row['nominal_mm'] for row in spans)
    for feature in features.values():
        parameters=feature['parameters']
        for names in (('length','width'),('length_mm','width_mm')):
            pair=[parameters[name] for name in names if name in parameters and _finite(parameters[name].get('value'))]
            values=sorted(row['value'] for row in pair)
            pixel=len(pair)==2 and any(values==sorted(views[ref]['box'][2:]) for ref in feature['view_ids'])
            paired_spacings=len(pair)==2 and values==spacings
            for row in pair:
                linked=[requirements[ref] for ref in row.get('requirement_ids',())]
                candidates=set(row.get('candidate_ids',()))
                matches=[span for span in spans if span['nominal_mm']==row['value']]
                proven=[]
                for span in matches:
                    box=span.get('box')
                    candidate=span.get('candidate_id')
                    requirements_at_mark=[item for item in linked if item.get('expected_value')==row['value']
                                          and _same_mark_box(box,item.get('box'))]
                    if requirements_at_mark or _same_mark_box(box,row.get('source_box')) or (
                            candidate and candidate in candidates|{row.get('locator')}):
                        proven.append(span)
                if not (proven or (pixel or paired_spacings) and row.get('status') in ('assumed','estimated','derived')):
                    continue
                for span in proven or (matches if paired_spacings else ()):
                    candidates.discard(span.get('candidate_id'))
                    for requirement in linked:
                        if (requirement.get('expected_value')==span['nominal_mm']
                                and _same_mark_box(span.get('box'),requirement.get('box'))):
                            nominal=requirement.pop('expected_value')
                            requirement['description']+=f' [Межосевое расстояние {nominal:g} мм, габарит не подтверждён.]'
                if not candidates and not any('expected_value' in requirement for requirement in linked):
                    reason=('Номинал относится к расстоянию между центрами. Габарит требует отдельной размерной линии.'
                            if proven or paired_spacings else
                            'Размер совпадает с границей вида в пикселях. Нужен номинал или обмер с калибровкой.')
                    yield row,reason


UNLISTED_FEATURE_PREFIX = 'Требуется паспорт признака '


def _defer_unlisted_visual_steps(sections):
    # A planned operation is evidence of an omission, not enough to create the feature.
    shapes=sections.get('features')
    steps=sections.get('steps')
    views=sections.get('views')
    requirements=sections.get('source_requirements',[])
    if (not isinstance(shapes,list) or not isinstance(steps,list) or not isinstance(views,list)
            or not isinstance(requirements,list)):
        return
    available={row['i'] for row in _feature_rows(shapes) if isinstance(row,dict) and isinstance(row.get('i'),str)}
    if not available:
        return
    deferred={}
    retained=[]
    for row in steps:
        if (not isinstance(row,dict) or not isinstance(row.get('f'),list)
                or any(not isinstance(key,str) for key in row['f']) or not isinstance(row.get('o'),str)):
            return
        absent=set(row['f'])-available
        if absent:
            for name in sorted(absent):
                deferred.setdefault(name,row['o'])
        else:
            retained.append(row)
    if not deferred or any(not isinstance(row,dict) or not isinstance(row.get('f'),str)
                           or row['f'] in deferred for row in requirements):
        return
    box=next((row.get('b') for row in views if isinstance(row,dict) and row.get('r') is True and
              row.get('k') in ('view','section','detail') and isinstance(row.get('b'),list)),None)
    gaps=sections.get('gaps',[])
    if box is None or not isinstance(gaps,list):
        return
    sections['steps']=retained
    sections['gaps']=[*gaps,*({'q':f'{UNLISTED_FEATURE_PREFIX}{name}: {operation}', 'b':box}
                              for name,operation in deferred.items())]


def _attach_flat_visual_facts(sections):
    facts=_array(sections.pop('facts'),'facts')
    features=_array(sections.get('features',[]),'features')
    by_feature={}
    for i,row in enumerate(facts):
        path=f'facts[{i}]'
        _require(isinstance(row,dict) and {'f','k','s'}<=row.keys() and row.keys()<={'f','k','s','v','e'},
                 path,'expected a parameter linked to its feature')
        name=_text(row['f'],path)
        by_feature.setdefault(name,[]).append({key:value for key,value in row.items() if key!='f'})
    result=[]
    for i,row in enumerate(features):
        path=f'features[{i}]'
        _require(isinstance(row,dict) and isinstance(row.get('i'),str),path,'missing feature ID')
        assigned=by_feature.pop(row['i'],[])
        if 'p' in row and assigned:
            _require(row['p']==assigned,path,'conflicting flat and nested parameters')
        result.append({**row,'p':row.get('p',assigned)})
    _require(not by_feature,'facts','unknown feature in flat parameter rows')
    sections['features']=result


def unwrap_visual_passport_draft(value, *, expected_revision=None, mcp_visual=False):
    """Normalize supported provider encodings, leaving semantic checks to the compiler."""
    if isinstance(value,str) and len(value)<=65536:
        try:
            value=json.loads(value)
        except (ValueError,RecursionError):
            raise ValueError('draft: expected a JSON object') from None
    _require(isinstance(value,dict),'draft','expected a JSON object')
    sections=dict(value)
    if 'passport' in sections:
        passport=sections.pop('passport')
        _require(isinstance(passport,dict) and not sections.keys() & passport.keys(),
                 'draft.passport','expected disjoint passport sections')
        sections.update(passport)
    if mcp_visual and 'facts' in sections:
        _attach_flat_visual_facts(sections)
    unknown=sections.keys()-_SECTIONS.keys()
    _require(not unknown,'draft','unknown compact sections: '+', '.join(sorted(unknown))[:160])
    _require('views' in sections or 'features' in sections,'draft','missing views and features')
    features=sections.get('features')
    if isinstance(features,list):
        aliases={'id':'i','label':'l','view_ids':'v','required':'r','parameters':'p'}
        normalized=[]
        for index,feature in enumerate(features):
            if not isinstance(feature,dict):
                normalized.append(feature)
                continue
            row={}
            for name,value in feature.items():
                if name=='expected_revision' and expected_revision is not None:
                    _require(type(value) is int and value==expected_revision,
                             f'features[{index}].expected_revision','passport revision changed')
                    continue
                if name in ('steps','gaps','source_requirements'):
                    location=f'features[{index}].{name}'
                    current=_array(sections.get(name,[]),name)
                    nested=_array(value,location)
                    sections[name]=current+[entry for entry in nested if entry not in current]
                    continue
                key=aliases.get(name,name)
                _require(key not in row,f'features[{index}]','duplicate feature field '+key)
                row[key]=value
            normalized.append(row)
        sections['features']=normalized
        if mcp_visual:
            _defer_unlisted_visual_steps(sections)
    return {key:sections.get(key,[]) for key in _SECTIONS}


def _defer_coaxial_through_bores(features, views, gaps):
    groups = {}
    for feature in features.values():
        params = feature['parameters']

        def value(key):
            parameter = params.get(key, {})
            return parameter.get('value') if parameter.get('status') in ('confirmed', 'derived') else None

        if value('axis') != 'Z' or value('mode') != 'through':
            continue
        diameter, x, y = (value(key) for key in ('diameter', 'x', 'y'))
        if not all(_finite(number) for number in (diameter, x, y)) or diameter <= 0:
            continue
        basis = value('coordinate_basis')
        box = next((views[key]['box'] for key in feature['view_ids'] if views[key]['kind']=='section'), None)
        if box is None:
            box = next((views[key]['box'] for key in feature['view_ids']), None)
        groups.setdefault((basis, x, y), []).append((feature, diameter, box))
    for (_, x, y), group in groups.items():
        if len({diameter for _, diameter, _ in group}) < 2:
            continue
        box = next((bounds for _, _, bounds in group if bounds is not None), None)
        if box is None:
            continue
        diameters = ', '.join(f'Ø{diameter:g}' for diameter in sorted({d for _, d, _ in group}))
        note = (f'На одной оси Z в точке ({x:g}; {y:g}) указаны несколько сквозных диаметров: {diameters}. '
                'По разрезу сверь наружный контур стойки, проход и глубину каждой ступени.')
        for feature, _, _ in group:
            mode = feature['parameters']['mode']
            mode.pop('value', None)
            mode['status'] = 'ambiguous'
            mode['note'] = note
        gaps.insert(0, {'question': note, 'box': box})


def _defer_shared_ocr_citations(features):
    groups={}
    for feature in features.values():
        for parameter in feature['parameters'].values():
            candidates=parameter.get('candidate_ids',())
            box=parameter.get('source_box')
            if (parameter.get('status')=='confirmed' and parameter.get('unit')=='mm'
                    and _finite(parameter.get('value')) and box and len(candidates)>=3):
                groups.setdefault((tuple(box),tuple(sorted(candidates))),[]).append(parameter)
    for parameters in groups.values():
        if len({parameter['value'] for parameter in parameters})<3:
            continue
        for parameter in parameters:
            parameter['status']='estimated'
            parameter.pop('confidence',None)
            parameter.pop('candidate_ids',None)
            parameter['note']='Несколько номиналов ссылаются на одну группу OCR. Сверьте размер по его выноске.'


def compile_compact_passport_draft(draft, *, candidate_ids=None, allow_tuple_rows=False, allow_json_sections=False,
                                   mcp_visual=False,
                                  raster_ocr=None, reject_pixel_extents=False, raster_scale=None):
    """Return a fresh canonical draft or raise ValueError for invalid compact input.

    Candidate IDs come from the pinned passport when supplied. Revision, completeness,
    image bounds, evidence quality and permission to use assumptions remain reviewer checks.
    Enable tuple rows only for previously reviewed internal fixtures.
    """
    _require(isinstance(draft, dict) and draft.keys() == _SECTIONS.keys(),
             'draft', 'invalid compact draft fields')
    if allow_json_sections:
        draft=dict(draft)
        for name,section in draft.items():
            if isinstance(section,str) and len(section)<=65536:
                try:
                    rows=json.loads(section)
                except (ValueError,RecursionError):
                    continue
                if isinstance(rows,list):
                    draft[name]=rows
    available_ids = None if candidate_ids is None else set(_ids(candidate_ids, 'candidate_ids'))
    candidates = [row for row in (raster_ocr or ()) if isinstance(row,dict)
                  and (available_ids is None or row.get('id') in available_ids)]
    views = {}
    for path, (identifier, kind, label, reviewed, bounds) in _record_rows(draft['views'], 'views', allow_tuple_rows=allow_tuple_rows):
        _require(kind in _VIEW_KINDS and type(reviewed) is bool, path, 'unknown view kind or invalid review flag')
        _add_unique(views, identifier, {
            'id': identifier, 'kind': kind, 'label': _text(label, path),
            'reviewed': reviewed, 'box': _box(bounds, path),
        }, path)

    features = {}
    unresolved = []
    rows = draft['features'] if allow_tuple_rows else list(_feature_rows(draft['features']))
    for path, (identifier, label, view_ids, required, parameters) in _record_rows(rows, 'features', allow_tuple_rows=allow_tuple_rows):
        linked_views = _ids(view_ids, path)
        _require(views.keys() >= set(linked_views), path, 'unknown view')
        values = {}
        for field, (key, status, *optional) in _record_rows(
                parameters,f'{path}.parameters',allow_tuple_rows=allow_tuple_rows,allow_flat_evidence=allow_json_sections):
            observation = raster_ocr is not None and isinstance(status,str) and (
                status in ('layout','ocr','raster_strokes_px','circular_strokes_px')
                or status.startswith('view ') and status[5:] in views)
            _require(status in _STATUSES or observation, field, 'unknown parameter status')
            parameter = {'status': 'ambiguous' if observation else status}
            if optional and optional[0] is not None:
                parameter['value'] = _value(optional[0], field)
            if len(optional) == 2:
                evidence=optional[1]
                if (isinstance(parameter.get('value'),str) and isinstance(evidence,dict)
                        and 'u' in evidence and evidence['u'] in ('',None)):
                    evidence={key:value for key,value in evidence.items() if key!='u'}
                parameter.update(_parameter_evidence(evidence, available_ids, field, defer_unknown_ocr=mcp_visual))
            if observation:
                parameter.setdefault('source',status)
                parameter.setdefault('note','Модель указала наблюдение по растру без подтверждения номинала.')
                unresolved.append(parameter)
            elif _unresolved_ocr_literal(parameter.get('value'),parameter,candidates):
                parameter.setdefault('note','Сомнительное чтение OCR требует сверки с размерной линией.')
                unresolved.append(parameter)
            _add_unique(values, key, parameter, field)
        if (mcp_visual and values.get('coordinate_basis',{}).get('value')=='world_xyz'
                and any(values.get(key,{}).get('unit')=='mm' for key in ('length','width','thickness'))):
            for key in ('x_min','y_min','z_min'):
                entry=values.get(key,{})
                if entry.get('status')=='derived' and entry.get('value')==0 and entry.get('note'):
                    entry.setdefault('unit','mm')
        _add_unique(features, identifier, {
            'id': identifier, 'label': _text(label, path), 'view_ids': linked_views,
            'required': _ids(required, path), 'parameters': values,
        }, path)

    steps = {}
    for path, (identifier, operation, feature_ids, check) in _record_rows(draft['steps'], 'steps', allow_tuple_rows=allow_tuple_rows):
        linked_features = _ids(feature_ids, path)
        _require(features.keys() >= set(linked_features), path, 'unknown step feature')
        _add_unique(steps, identifier, {
            'id': identifier, 'operation': _text(operation, path),
            'feature_ids': linked_features, 'check': _text(check, path),
        }, path)
    gaps = [{'question': _text(question, path), 'box': _box(bounds, path)}
            for path, (question, bounds) in _record_rows(draft['gaps'], 'gaps', allow_tuple_rows=allow_tuple_rows)]

    requirements = {}
    for path, (identifier, feature_id, key, description, *optional) in _record_rows(
            draft['source_requirements'], 'source_requirements', allow_tuple_rows=allow_tuple_rows):
        feature = features.get(_text(feature_id, path))
        _require(feature is not None, path, 'unknown requirement feature')
        parameter = feature['parameters'].get(_text(key, path))
        _require(parameter is not None, path, 'unknown requirement parameter')
        requirement = {'id': identifier, 'feature_id': feature_id, 'description': _text(description, path)}
        reading = None
        if optional and optional[0] is not None:
            expected = _value(optional[0], path)
            if mcp_visual and _finite(parameter.get('value')) and isinstance(expected,str):
                numeric=parse_dimension_mark(expected,key,allow_bare=True)
                if numeric is not None:
                    expected=numeric
            reading = _unresolved_ocr_literal(expected,parameter,candidates)
            if parameter.get('value') != expected and reading is None:
                if type(expected) in (int,float) and (
                        'value' not in parameter or type(parameter['value']) in (int,float)):
                    raise PassportNumericConflict(path,feature_id,key,expected,parameter.get('value'))
                _require(False,path,'requirement value conflicts with parameter value')
            if reading:
                requirement['description'] += f" [Неподтверждённое чтение OCR {reading['id']}: {expected}]"
                unresolved.append(parameter)
            else:
                requirement['expected_value'] = expected
        if reading and reading.get('box'):
            requirement['box'] = _box(reading['box'],path)
        elif len(optional) == 2:
            requirement['box'] = _box(optional[1], path)
        _add_unique(requirements, identifier, requirement, path)
        parameter.setdefault('requirement_ids', []).append(identifier)
    _require(len(requirements) <= _SECTIONS['source_requirements']['maxItems'],
             'source_requirements', 'too many independent requirements')

    for parameter in unresolved:
        if not any('expected_value' in requirements[ref] for ref in parameter.get('requirement_ids',())):
            parameter.pop('value',None)
            parameter['status']='ambiguous'
    if mcp_visual:
        _defer_shared_ocr_citations(features)
    if reject_pixel_extents:
        unanchored=list(_unanchored_extents(features,views,requirements,raster_scale))
        for parameter,reason in unanchored:
            parameter.pop('value',None)
            parameter['status']='ambiguous'
            parameter['note']=reason
        raw_pixels=False
        for feature in features.values():
            for parameter in feature['parameters'].values():
                if (parameter.get('source') in ('raster_strokes_px','circular_strokes_px')
                        and _finite(parameter.get('value')) and
                        not any('expected_value' in requirements[ref] for ref in parameter.get('requirement_ids',()))):
                    parameter.pop('value')
                    parameter['status']='ambiguous'
                    parameter['note']='Обмер дан в пикселях. Номинал в миллиметрах не подтверждён.'
                    raw_pixels=True
        if (unanchored or raw_pixels or unresolved) and gaps:
            gaps[0] = {**gaps[0], 'question':(
                'Укажите габариты и размеры отверстий в миллиметрах по размерным линиям. '
                'Пиксельные обмеры отложены до подтверждения масштаба.')}

        _defer_coaxial_through_bores(features, views, gaps)

    return {'features': list(features.values()), 'passport': {
        'views': list(views.values()), 'steps': list(steps.values()), 'gaps': gaps,
        'source_requirements': list(requirements.values()),
    }}
