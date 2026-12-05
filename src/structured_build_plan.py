import json
import math
import re
from urllib.parse import urlsplit

from api_tool_profiles import PLAN_BUILD, is_flash_next, starting_primitive


TOOLS = {
    'tflex_describe_operations', 'tflex_get_context', 'tflex_check_build_plan',
    'tflex_next_build_step', 'tflex_run', 'tflex_measure', 'tflex_list_edges', 'tflex_list_faces',
}
# This route needs explicit geometric coordinates and leaves multi-feature or file workflows to the planner.
NUMBER = r'\d+(?:[.,]\d+)?'
COORDINATE = r'(-?\d+(?:\.\d+)?)'
XYZ = re.compile(r'\[\s*'+r'\s*,\s*'.join([COORDINATE]*3)+r'\s*\]')
BLOCK_SIZE = re.compile(r'\b(?:блок|параллелепипед)\s+'+r'\s*[хx×]\s*'.join(['('+NUMBER+')']*3)+r'\s*мм\b', re.I)
RADIUS = re.compile(r'\b(?:[rр]|радиус(?:ом)?\s+)\s*('+NUMBER+r')', re.I)
CHAMFER = re.compile(r'\bфаску\s+('+NUMBER+r')\s*мм\s*(?:под\s+|[xх×]\s*)('+NUMBER+r')\s*(?:°|градус\w*)', re.I)
OTHER_ACTION = re.compile(
    r'\b(?:сохран\w*|экспорт\w*|открой|открыть|grb|step|pdf|отверсти\w*|резьб\w*|'
    r'выреж\w*|вычти|паз\w*|сверл\w*|не\s+(?:строй|построй|скругл\w*|сним\w*))\b', re.I,
)
EDGE_OPERATIONS = {
    'fillet_edges': re.compile(r'\b(?:скругли|скруглить|скругление)\b', re.I),
    'chamfer_edges': re.compile(r'\bфаск\w*\b', re.I),
}


def _object(properties, required=None):
    return {'type': 'object', 'additionalProperties': False,
            'properties': properties, 'required': list(properties) if required is None else required}


def planned_operations(settings, prompt):
    endpoint = urlsplit(settings.get('url', ''))
    model = settings.get('model')
    local_coder = (endpoint.hostname in ('127.0.0.1', 'localhost', '::1')
                   and isinstance(model,str) and model.lower().startswith('qwen2.5-coder'))
    if not (local_coder or is_flash_next(model)):
        return
    build = PLAN_BUILD.search(prompt)
    if not build or len(XYZ.findall(prompt)) < 2 or OTHER_ACTION.search(prompt):
        return
    verb = build.group().split()[-1]
    primitive = starting_primitive(verb + prompt[build.end():])
    features = [name for name, pattern in EDGE_OPERATIONS.items() if pattern.search(prompt)]
    if primitive == 'create_block' and len(features) == 1:
        return primitive, features[0]


def explicit_parameters(prompt, feature):
    """Resolve literals from the request independently of the model."""
    dims = BLOCK_SIZE.search(prompt)
    edge_size = (RADIUS if feature == 'fillet_edges' else CHAMFER).search(prompt)
    points = XYZ.findall(prompt)
    if (not dims or not edge_size or len(points) != 2
            or not re.search(r'\bцентр\w*\s+в\s+(?:нуле|начале координат)\b', prompt, re.I)):
        return
    size = [float(value.replace(',', '.')) for value in dims.groups()]
    endpoints = [[float(value) for value in point] for point in points]
    bounds = {'min_mm': [min(axis) for axis in zip(*endpoints)],
              'max_mm': [max(axis) for axis in zip(*endpoints)]}
    quantities = [float(value.replace(',', '.')) for value in edge_size.groups()]
    if not all(math.isfinite(n) for n in (*size, *quantities, *endpoints[0], *endpoints[1])):
        return
    if sum(a != b for a, b in zip(*endpoints)) != 1:
        return
    base = {**dict(zip(('x_mm', 'y_mm', 'z_mm'), size)), 'center_mm': [0, 0, 0]}
    edge = (dict(zip(('width_mm', 'angle_deg'), quantities)) if feature == 'chamfer_edges'
            else {'radius_mm': quantities[0]})
    return base, {**edge, 'edge_refs': [bounds]}



def plan_schema(operations, catalogue, explicit=None):
    descriptions = {item['id']: item for item in catalogue if item.get('reachable_via') == 'run'}
    if not all(item in descriptions for item in operations):
        return
    primitive, feature = operations
    base = descriptions[primitive]['inputSchema']
    edge = descriptions[feature]['inputSchema']
    xyz = {'type': 'array', 'items': {'type': 'number'}, 'minItems': 3, 'maxItems': 3}
    bounds = _object({'min_mm': xyz, 'max_mm': xyz})
    edge_parameters = _object({**edge['properties'], 'edge_refs': {
        'type': 'array', 'items': bounds, 'minItems': 1, 'maxItems': 12,
        'description': 'Границы каждого выбранного ребра в исходном теле. Для прямого ребра — минимум и максимум по каждой оси.',
    }}, edge['required'])
    if explicit:
        def bind(schema, values):
            properties = {key: {**schema['properties'][key], 'enum': [value]}
                          for key,value in values.items()}
            return _object(properties)
        base = bind(base, explicit[0])
        edge_parameters = bind(edge_parameters, explicit[1])
    return {'name': 'tflex_primitive_edge_plan', 'schema': _object({
        'complete': {'type': 'boolean', 'description': 'Все действия из запроса описаны этими двумя шагами.'},
        'base': base, 'edge': edge_parameters,
    })}


def schema_arguments(message, function_name=None):
    try:
        if function_name:
            calls = message.get('tool_calls') or []
            if len(calls)!=1 or calls[0]['function']['name']!=function_name:
                return
            return json.loads(calls[0]['function']['arguments'])
        return json.loads(message.get('content') or '')
    except (KeyError, TypeError, ValueError):
        return


def plan_steps(message, operations, explicit=None, *, function_name=None):
    try:
        plan = schema_arguments(message,function_name)
        base, edge = plan['base'], plan['edge']
        refs = edge['edge_refs']
        if (set(plan) != {'complete', 'base', 'edge'} or plan['complete'] is not True
                or not isinstance(base, dict)
                or not isinstance(refs, list) or not 1 <= len(refs) <= 12):
            return
        if explicit and (base,edge)!=explicit:
            return
        selectors = [{'$select': {'kind': 'edge', 'target': {'$step': 'base'}, 'bounds': bounds}}
                     for bounds in refs]
        return [{'key': 'base', 'id': operations[0], 'args': base},
                {'key': 'edge', 'id': operations[1], 'args': {**edge, 'edge_refs': selectors}}]
    except (KeyError, TypeError, ValueError):
        return
