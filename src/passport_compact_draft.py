"""Expand the local model's compact passport response into the canonical draft."""

import json
import math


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
                flat=row.keys()-properties.keys()
                if flat and flat<=_EVIDENCE.keys():
                    nested=row.get('e',{})
                    _require(isinstance(nested,dict),path,'invalid parameter evidence fields')
                    _require(not flat.intersection(nested),path,'duplicate parameter evidence field')
                    row={**{key:value for key,value in row.items() if key not in flat},
                         'e':{**nested,**{key:row[key] for key in flat}}}
            _require(row.keys() <= properties.keys(), path, 'unknown row field')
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


def _parameter_evidence(evidence, available_ids, location):
    _require(isinstance(evidence, dict) and evidence.keys() <= _EVIDENCE.keys(),
             location, 'invalid parameter evidence fields')
    result = {}
    for key, value in evidence.items():
        field = _EVIDENCE[key][0]
        if key == 'b':
            value = _box(value, location)
        elif key == 'c':
            value = _ids(value, location)
            if available_ids is not None:
                _require(available_ids.issuperset(value), location, 'unknown OCR candidate')
        elif key == 'f':
            _require(_finite(value) and 0 <= value <= 1, location, 'invalid confidence')
        elif key == 'q':
            _require(value in _QUANTITIES, location, 'unknown quantity')
        else:
            _text(value, location)
        result[field] = value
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


def compile_compact_passport_draft(draft, *, candidate_ids=None, allow_tuple_rows=False, allow_json_sections=False):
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
    views = {}
    for path, (identifier, kind, label, reviewed, bounds) in _record_rows(draft['views'], 'views', allow_tuple_rows=allow_tuple_rows):
        _require(kind in _VIEW_KINDS and type(reviewed) is bool, path, 'unknown view kind or invalid review flag')
        _add_unique(views, identifier, {
            'id': identifier, 'kind': kind, 'label': _text(label, path),
            'reviewed': reviewed, 'box': _box(bounds, path),
        }, path)

    features = {}
    rows = draft['features'] if allow_tuple_rows else list(_feature_rows(draft['features']))
    for path, (identifier, label, view_ids, required, parameters) in _record_rows(rows, 'features', allow_tuple_rows=allow_tuple_rows):
        linked_views = _ids(view_ids, path)
        _require(views.keys() >= set(linked_views), path, 'unknown view')
        values = {}
        for field, (key, status, *optional) in _record_rows(
                parameters,f'{path}.parameters',allow_tuple_rows=allow_tuple_rows,allow_flat_evidence=allow_json_sections):
            _require(status in _STATUSES, field, 'unknown parameter status')
            parameter = {'status': status}
            if optional and optional[0] is not None:
                parameter['value'] = _value(optional[0], field)
            if len(optional) == 2:
                evidence=optional[1]
                if (isinstance(parameter.get('value'),str) and isinstance(evidence,dict)
                        and evidence.get('u')==''):
                    evidence={key:value for key,value in evidence.items() if key!='u'}
                parameter.update(_parameter_evidence(evidence, available_ids, field))
            _add_unique(values, key, parameter, field)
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
        if optional and optional[0] is not None:
            expected = _value(optional[0], path)
            if parameter.get('value') != expected:
                if type(expected) in (int,float) and (
                        'value' not in parameter or type(parameter['value']) in (int,float)):
                    raise PassportNumericConflict(path,feature_id,key,expected,parameter.get('value'))
                _require(False,path,'requirement value conflicts with parameter value')
            requirement['expected_value'] = expected
        if len(optional) == 2:
            requirement['box'] = _box(optional[1], path)
        _add_unique(requirements, identifier, requirement, path)
        parameter.setdefault('requirement_ids', []).append(identifier)
    _require(len(requirements) <= _SECTIONS['source_requirements']['maxItems'],
             'source_requirements', 'too many independent requirements')

    return {'features': list(features.values()), 'passport': {
        'views': list(views.values()), 'steps': list(steps.values()), 'gaps': gaps,
        'source_requirements': list(requirements.values()),
    }}
