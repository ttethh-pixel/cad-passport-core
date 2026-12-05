"""Typed stepwise sheet development for small local API models."""
import json
import math
import re
from pathlib import PureWindowsPath
from uuid import uuid4

from cad_modes import CODEMODE_MODES
from progress import event, safe, tool_failure

_ACTION = re.compile(r'\b(?:сделай|создай|построй|получи|выпусти|построить)\b[^\n.!?]*разв[её]ртк|\bразверни\b', re.I)
_THICKNESS = re.compile(r'\bтолщин\w*\s*(?:листа\s*)?(?:[=:]\s*)?(\d+(?:[.,]\d+)?)\s*мм', re.I)
_FACTOR = re.compile(r'\b[KК]\s*=\s*(\d+(?:[.,]\d+)?)', re.I)
_COMPOUND = re.compile(r'\b(?:потом|затем|и\s+(?:удали|измени|добавь|создай|построй|нанеси|экспортируй))\b', re.I)
_SAVE = re.compile(r'\bсохрани\w*[^\n]*?[«"]([^»"\n]+\.grb)[»"]', re.I)


def sheet_request(prompt):
    thickness, factor = _THICKNESS.search(prompt), _FACTOR.search(prompt)
    if not (_ACTION.search(prompt) and thickness and factor) or _COMPOUND.search(prompt):
        return None
    size, k = (float(match[1].replace(',', '.')) for match in (thickness, factor))
    if not math.isfinite(size) or size <= 0 or not 0 <= k <= 1:
        return None
    save = _SAVE.search(prompt)
    path = save[1] if save and PureWindowsPath(save[1]).is_absolute() else None
    return size, k, path


def sheet_development(agent, prompt, cancelled):
    selection = sheet_request(prompt)
    mcp = agent.mcp
    if not selection or not getattr(mcp, 'document', None):
        return None
    connection = getattr(mcp, 'connection', {}).get('structuredContent', {})
    if connection.get('sheet_development') is not True:
        return None
    document_id = mcp.document['document_id']

    def call(name, arguments):
        return mcp.call('tools/call', {'name': name, 'arguments': arguments})

    codemode = agent.settings.get('mcp_mode') in CODEMODE_MODES
    if codemode:
        lookup = call('tflex_find_operations', {'group':'recipe', 'status':'verified',
                                                 'query':'u_sheet_development'})
        catalogue = lookup.get('structuredContent', {})
        if lookup.get('isError') or catalogue.get('status') != 'succeeded':
            return None
        if any(entry.get('id') == 'recipe:u_sheet_development' and entry.get('status') == 'verified'
               for entry in catalogue.get('operations', [])):
            return None

    context = call('tflex_get_context', {}).get('structuredContent', {})
    if context.get('status') != 'succeeded' or context.get('document', {}).get('document_id') != document_id:
        return None
    folds = [op for op in context.get('operations', []) if op.get('top_level') and op.get('type') == 'Bend']
    if len(folds) != 1:
        return None

    metrics = getattr(mcp, 'task_metrics', None)
    if metrics is not None:
        metrics['execution_route'] = 'sheet_development_fallback' if codemode else 'sheet_development_stepwise'
    thickness, factor, path = selection
    steps = [
        ('create_sheet_neutral_surface', 'Построить нейтральную поверхность', {'thickness_mm': thickness, 'k_factor': factor}, 'target_ref'),
        ('create_sheet_development_profile', 'Развернуть профиль листа', {}, 'target_ref'),
        ('create_sheet_flat_body', 'Создать плоское тело развёртки', {'thickness_mm': thickness}, 'profile_ref'),
    ]
    if path:
        steps.append(('save_document', 'Сохранить GRB', {'path': path}, None))

    source = folds[0]['ref']
    measured = None
    for operation, label, values, reference in steps:
        pinned = dict(mcp.document or {})
        if (cancelled.is_set() or pinned.get('document_id') != document_id
                or (reference and (source.get('document_id') != document_id
                    or source.get('revision') != pinned.get('revision')))):
            raise RuntimeError('Документ или ревизия изменились. Проверьте состояние развёртки.')
        properties = {key: {'type': 'number' if type(value) is float else 'string'}
                      for key, value in values.items()}
        schema = {'type': 'object', 'additionalProperties': False, 'properties': properties, 'required': list(properties)}
        offered = [{'type': 'function', 'function': {'name': operation, 'description': label, 'parameters': schema}}]
        messages = [
            {'role': 'system', 'content': 'Выполни ровно один указанный шаг листовой развёртки вызовом доступной функции.'},
            {'role': 'user', 'content': label + '. Параметры ' + json.dumps(values, ensure_ascii=False)},
        ]
        for _ in range(2):
            item_id, response = agent.request_completion(messages, offered, cancelled)
            agent.emit(event('message_superseded', item_id=item_id))
            calls = response.get('tool_calls') or []
            if len(calls) == 1 and calls[0].get('function', {}).get('name') == operation:
                try:
                    arguments = json.loads(calls[0]['function']['arguments'])
                except (KeyError, TypeError, ValueError):
                    arguments = None
                if (isinstance(arguments, dict) and arguments == values and
                        all(type(arguments[key]) in (int, float) for key in values if type(values[key]) is float)):
                    break
            messages.append({'role': 'user', 'content': 'Нужен один вызов функции с указанными параметрами.'})
        else:
            raise RuntimeError(f'Модель не подтвердила шаг «{label}». Проверьте уже созданные элементы.')

        if cancelled.is_set() or mcp.document != pinned:
            raise RuntimeError('Документ или ревизия изменились до запуска операции.')
        args = {**values, **({reference: source} if reference else {})}
        identifier = str(uuid4())
        request = {'id': operation, 'args': args, 'operation_id': identifier,
                   'document_id': document_id, 'expected_revision': pinned['revision']}
        if agent.settings.get('confirm_mutations', False) and not agent.approve('tflex_run', request):
            raise RuntimeError(f'Операция «{label}» отменена.')
        if cancelled.is_set() or mcp.document != pinned:
            raise RuntimeError('Операция остановлена до запуска CAD.')
        technical = {'tool': 'tflex_run', 'arguments': safe(request)}
        agent.emit(event('stage_started', operation_id=identifier, text=label, technical=technical))
        try:
            reply = call('tflex_run', request)
        except Exception:
            agent.emit(event('stage_completed', operation_id=identifier, text=label, success=False, technical=technical))
            raise RuntimeError('Исход операции неизвестен. Проверьте UUID '+identifier+' в журнале MCP.') from None
        data = reply.get('structuredContent', {})
        ok = not reply.get('isError') and data.get('status') == 'succeeded' and data.get('result_evidence', {}).get('verified') is True
        error = tool_failure(reply) if not ok else None
        agent.emit(event('stage_completed', operation_id=identifier, text=label, success=ok,
                         technical={**technical, 'status': data.get('status'), 'error': safe(error)}))
        if not ok:
            raise RuntimeError(str(error or 'Мост не подтвердил геометрию.') + ' UUID ' + identifier + '.')
        if reference:
            source = data.get('created_ref') or {}
        if operation == 'create_sheet_flat_body':
            expected = data.get('sheet_flat_measurement') or {}
            verify_id, verify_label = str(uuid4()), 'Проверяю плоское тело развёртки'
            check = {'tool': 'tflex_measure', 'arguments': {'target_ref': source}}
            agent.emit(event('stage_started', operation_id=verify_id, text=verify_label, technical=check))
            verification = call('tflex_measure', {'target_ref': source})
            values = verification.get('structuredContent', {})
            measured = values.get('measurement') or {}
            verified = (not verification.get('isError') and values.get('status') == 'succeeded'
                        and measured.get('valid') is True and measured.get('body_count') == 1
                        and len(measured.get('size_mm', [])) == len(expected.get('size_mm', [])) == 3
                        and all(math.isclose(a, b, abs_tol=.001) for a, b in zip(measured['size_mm'], expected['size_mm']))
                        and measured.get('volume_mm3', 0) > 0
                        and math.isclose(measured['volume_mm3'], expected.get('volume_mm3', 0), abs_tol=.001))
            agent.emit(event('stage_completed', operation_id=verify_id, text=verify_label,
                             success=verified, technical={**check, 'status':values.get('status')}))
            if not verified:
                raise RuntimeError('Повторный обмер не подтвердил плоское тело развёртки.')

    size = ' × '.join(f'{value:.4g}' for value in measured['size_mm'])
    summary = f'Развёртка построена. Габариты плоского тела {size} мм. Гнутая модель сохранена в документе.'
    if path:
        summary += f' GRB сохранён в «{path}».'
    if codemode:
        summary += ' Развёртка выполнена пошагово через MCP.'
    agent.messages.append({'role': 'assistant', 'content': summary})
    agent.log('Модель', summary)
    agent.emit(event('message_completed', item_id=item_id, text=summary))
    return item_id, summary
