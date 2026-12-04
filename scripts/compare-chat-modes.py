"""Compare the actual chat in an owned CAD with a fixture or a configured API."""
import argparse
import hashlib
import math
import json
import os
import shutil
from pathlib import Path
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
BRIDGE_SHA = '8dbbbce32841af7c9a13e403f66491e2b8cee482c322eec436785be6a0ea4dd8'
BRACKET_IMAGE_SHA = 'ead39a595078c3c0266ed9a3f42b55b60fd8a117dbc1bb4bfcbe5a1bd1cb1c2f'
PROMPT = 'Построй 3D-модель этого кронштейна по чертежу.'
LIVE_PROMPT = (PROMPT + ' Прими низ детали за Z=0, ось левого отверстия за X=0, Y=0, '
               'а ось стойки расположи в положительном направлении X. '
               'Неоднозначные размеры прими самостоятельно и запиши допущения в паспорт.')


def api_settings(path):
    from backend import secret

    profile = json.loads(path.read_text(encoding='utf-8-sig'))
    url, model = profile.get('url', ''), profile.get('model', '')
    endpoint = urlsplit(url)
    if (profile.get('mode') != 'API' or not isinstance(model, str) or not model.strip() or
            endpoint.username or endpoint.password or endpoint.query or endpoint.fragment or
            not endpoint.hostname or
            (endpoint.scheme != 'https' and not (
                endpoint.scheme == 'http' and endpoint.hostname in ('localhost', '127.0.0.1', '::1')))):
        raise ValueError('Expected a saved API profile with an HTTPS or loopback endpoint and a model.')
    protected_key = profile.get('protected_key')
    try:
        key = secret(protected_key, True) if protected_key else ''
    except (OSError, ValueError):
        raise RuntimeError('The API profile key cannot be opened by this Windows account.') from None
    if endpoint.hostname not in ('localhost', '127.0.0.1', '::1') and not key:
        raise RuntimeError('Save the remote API key on this Windows account before the benchmark.')
    return {'url': url, 'model': model, 'api_key': key,
            'drawing_text_only': profile.get('drawing_text_only') is True}


def near(actual, expected, tolerance=0.01):
    return isinstance(actual, (float, int)) and math.isfinite(actual) and abs(actual-expected) <= tolerance


def same_vector(actual, expected):
    return (isinstance(actual, list) and len(actual) == len(expected) and
            all(near(a, b) for a, b in zip(actual, expected)))


def check_bracket(solid, faces):
    if (solid.get('valid') is not True or solid.get('body_count') != 1 or
            not same_vector(solid.get('min_mm'), [-21, -44, 0]) or
            not same_vector(solid.get('max_mm'), [96, 44, 80])):
        raise ValueError('Bracket must be one valid body with the specified position and bounds.')
    checks = {}
    for name, center, diameter, span, open_below in (
            ('left_blind', [0, 0], 28, [5, 30], False),
            ('stem_through', [70, 0], 22, [0, 57], True),
            ('stem_counterbore', [70, 0], 32, [57, 80], True),
            ('mount_left', [70, -34], 10, [62, 80], True),
            ('mount_right', [70, 34], 10, [62, 80], True)):
        checks[name] = any(
            same_vector((row.get('cylinder_axis_origin_mm') or [])[:2], center) and
            near(row.get('cylinder_diameter_mm'), diameter) and
            same_vector(row.get('bore_axial_span_mm'), span) and
            row.get('bore_axis_void_below') is open_below and
            row.get('bore_axis_void_above') is True for row in faces)
    for name, axis, position, side, span_axis, limits in (
            ('channel_floor', 2, 7, 1, 1, [-8, 8]),
            ('channel_ceiling', 2, 22, -1, 1, [-8, 8]),
            ('channel_wall_left', 1, -8, 1, 2, [7, 22]),
            ('channel_wall_right', 1, 8, -1, 2, [7, 22])):
        checks[name] = any(
            row.get('planar_void_axis') == axis and row.get('planar_void_side') == side and
            len(row.get('min_mm') or []) == 3 and len(row.get('max_mm') or []) == 3 and
            near(row['min_mm'][axis], position) and near(row['max_mm'][axis], position) and
            near(row['min_mm'][span_axis], limits[0]) and near(row['max_mm'][span_axis], limits[1]) and
            row['min_mm'][0] <= 18 and row['max_mm'][0] >= 60 for row in faces)
    return checks


def read_bracket(call):
    ctx = call('tflex_get_context')
    refs = [op['ref'] for op in ctx['operations'] if op.get('top_level') is True]
    solids = []
    for target in refs:
        solid = call('tflex_measure', {'target_ref': target})['measurement']
        if solid.get('body_count') == 1:
            solids.append((target, solid))
    model = call('tflex_measure')['measurement']
    if len(solids) != 1 or model.get('body_count') != 1:
        raise RuntimeError('Expected one result body in the owned document.')
    target, solid = solids[0]
    faces = call('tflex_list_faces', {'target_ref': target, 'include_bore_evidence': True,
                                    'include_channel_evidence': True})['faces']
    return {'target': solid, 'feature_checks': check_bracket(solid, faces)}


def owned_pin(path):
    pin = json.loads(path.read_text(encoding='utf-8-sig'))
    if pin.get('owned') is not True or pin.get('registered_by') != 'coverage-runner':
        raise RuntimeError('Owned instance registration required')
    return pin


def check_connection(connection, pin, bridge_sha):
    if (connection['instance_id'] != pin['instance_id'] or
            connection['versions']['bridge_sha256'].lower() != bridge_sha or
            connection['versions']['tflex_version'] != pin['tflex_version']):
        raise RuntimeError('Owned CAD identity or bridge hash did not verify')


def saved_run(path, mode, pin):
    report = json.loads(path.read_text(encoding='utf-8-sig'))
    if (report.get('status') != 'passed' or report.get('mode') != mode or
            report.get('image_sha256') != BRACKET_IMAGE_SHA):
        raise RuntimeError('Expected a passed run for this drawing and mode.')
    if not report.get('instance_id') or report['instance_id'] == pin['instance_id']:
        raise RuntimeError('Independent verification requires a different CAD lifetime.')
    source = path.parent / (mode + '-bracket.grb')
    if report.get('model_sha256') != digest(source):
        raise RuntimeError('Saved GRB differs from its run report.')
    return report, source


def verify_saved_run(directory, mode, pin_path, build_report_path, bridge_sha, report):
    from backend import Mcp
    from bound_mcp import TargetProcess, checked

    pin = owned_pin(pin_path)
    build, source = saved_run(build_report_path, mode, pin)
    if build.get('bridge_sha256') != bridge_sha or build.get('tflex_version') != pin['tflex_version']:
        raise RuntimeError('Verification must use the same CAD version and bridge bytes as construction.')
    copy = directory / (mode + '-verification-input.grb')
    with source.open('rb') as original, copy.open('xb') as target:
        shutil.copyfileobj(original, target)
    if digest(copy) != build['model_sha256']:
        raise RuntimeError('GRB changed while copying for verification.')
    report.update(instance_id=pin['instance_id'], built_in_instance=build['instance_id'],
                  bridge_sha256=bridge_sha, tflex_version=pin['tflex_version'],
                  model_sha256=build['model_sha256'], build_report_sha256=digest(build_report_path),
                  fixture_provider=build['fixture_provider'])
    target = TargetProcess(pin['process_id'])
    mcp = None
    connected = False
    document = None
    try:
        if not target.alive() or target.instance_key != pin['instance_id']:
            raise RuntimeError('Owned verifier process no longer matches its registration.')
        mcp = Mcp({'tflex_pid':pin['process_id']})

        def call(name, args=None):
            return checked(mcp.call('tools/call', {'name':name,'arguments':args or {}}))

        def run(operation, args=None):
            request = {'id':operation, 'args':args or {}, 'operation_id':str(uuid4())}
            if document:
                request.update(document_id=document['document_id'], expected_revision=document['revision'])
            report['pending_uuid'] = request['operation_id']
            response = call('tflex_run', request)
            report.pop('pending_uuid')
            return response

        connection = call('tflex_connect', {'process_id':pin['process_id']})
        connected = True
        check_connection(connection, pin, bridge_sha)
        if call('tflex_list_documents')['documents']:
            raise RuntimeError('The owned verifier must start with no documents.')
        document = run('open_document', {'path':str(copy)})['context']['document']
        document = run('activate_test_document')['context']['document']
        if document.get('active') is not True:
            raise RuntimeError('Verification copy did not activate.')
        report['reopened'] = read_bracket(call)
        run('close_test_document')
        document = None
        report['closed_documents'] = not call('tflex_list_documents')['documents']
        if not report['closed_documents'] or digest(copy) != build['model_sha256']:
            raise RuntimeError('Verification copy was not cleanly closed.')
        expected_volume = build['before']['target']['volume_mm3']
        actual_volume = report['reopened']['target']['volume_mm3']
        if ((expected_volume is None) != (actual_volume is None) or
                expected_volume is not None and not near(actual_volume, expected_volume, .001)):
            raise RuntimeError('Independent readback volume differs.')
        if not all(report['reopened']['feature_checks'].values()):
            raise RuntimeError('Independent readback missed required bracket features.')
        report['status'] = 'passed'
    finally:
        try:
            if mcp and connected:
                if document and not report.get('pending_uuid'):
                    try:
                        run('close_test_document')
                        report['closed_documents'] = not call('tflex_list_documents')['documents']
                    except Exception as error:
                        report['cleanup_error'] = str(error)
                call('tflex_disconnect')
        finally:
            if mcp:
                mcp.close()
            target.close()


def summarize_live_events(events, mode):
    requests = {row['call_id']: row for row in events if row['kind'] == 'mcp_request'}
    succeeded = [
        requests[row['call_id']] for row in events
        if row['kind'] == 'mcp_response' and row.get('status') == 'succeeded' and row['call_id'] in requests
    ]
    steps = [row for row in succeeded if row.get('tool') == 'tflex_run' and
             (row.get('arguments') or {}).get('id') not in ('save_document', 'create_document', 'open_document')]
    batches = [row for row in succeeded if row.get('tool') == 'tflex_codemode_execute']
    count = sum(row['kind'] == 'provider_request' for row in events)
    if mode == 'MCP' and steps and not batches:
        kind = 'stepwise'
    elif mode == 'Codemode' and batches and not steps:
        kind = 'codemode'
    elif mode == 'Codemode' and steps:
        kind = 'mixed' if batches else 'stepwise_fallback'
    else:
        kind = 'unverified'
    return {'provider_requests': count, 'successful_stepwise_calls': len(steps),
            'successful_batch_calls': len(batches), 'execution': kind}



def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


class Fixture:
    def __init__(self, mode, workflow, document):
        self.mode = mode
        self.steps = workflow['steps'] if mode == 'MCP' else [
            {'key': 'workflow', 'id': 'recipe:' + workflow['name'], 'args': {}}]
        self.document = document
        self.index = 0
        self.requests = 0
        self.results = []
        self.calls = []
        self.context = {}

    def resolve(self, value):
        if isinstance(value, list):
            return [self.resolve(item) for item in value]
        if isinstance(value, dict):
            if '$step' in value:
                matches = [item['ref'] for key in ('operations', 'profiles')
                           for item in self.context.get(key, [])
                           if item.get('name') == value['$step'] and item.get('ref')]
                if len(matches) != 1:
                    raise RuntimeError('Ambiguous step reference: ' + value['$step'])
                return matches[0]
            return {key: self.resolve(item) for key, item in value.items()}
        return value

    def reply(self, body):
        message = {'role': 'assistant', 'content': 'OK'}
        if body.get('tool_choice') == 'none':
            return message
        self.requests += 1
        tools = {entry['function']['name'] for entry in body['tools']}
        name = 'tflex_run' if self.mode == 'MCP' else 'tflex_codemode_execute'
        if (('tflex_codemode_execute' in tools) != (self.mode == 'Codemode')) or name not in tools:
            raise RuntimeError('Chat published the wrong toolbox')
        if self.index:
            answer = json.loads(body['messages'][-1]['content'])
            self.results.append(answer)
            if answer.get('status') != 'succeeded':
                return {**message, 'content': 'CAD остановил построение. Подробности в журнале.'}
            self.context = answer['context']
            if self.context['document']['document_id'] != self.document['document_id']:
                raise RuntimeError('Model document changed')
            self.document = self.context['document']
        if self.index == len(self.steps):
            return {**message, 'content': 'Геометрия кронштейна построена. Проверяются измерения и сохранение.'}
        step = self.steps[self.index]
        self.index += 1
        args = {'id': step['id'], 'args': self.resolve(step['args']), 'operation_id': str(uuid4()),
                'document_id': self.document['document_id'], 'expected_revision': self.document['revision']}
        self.calls.append(args)
        return {'role': 'assistant', 'content': None, 'tool_calls': [
            {'id': f'fixture-{self.index}', 'type': 'function',
             'function': {'name': name, 'arguments': json.dumps(args)}}]}


def make_provider(state):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            try:
                if self.path != '/v1/chat/completions':
                    raise RuntimeError('Unexpected local API endpoint')
                request = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                reply = ({'role': 'assistant', 'content': 'OK'} if request.get('tool_choice') == 'none'
                         else state['fixture'].reply(request))
                payload = json.dumps({'choices': [{'message': reply}]}).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
            except Exception as error:
                state['error'] = str(error)
                self.send_error(500)

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def compare(directory, image, mode, pin_path, report, *, live=None, bridge_sha=BRIDGE_SHA):
    import app
    from bound_mcp import checked, payload

    pin = owned_pin(pin_path)
    workflow = None if live else json.loads((directory / 'workflow.json').read_text(encoding='utf-8'))
    state = {}
    provider = None if live else make_provider(state)
    original_settings = app.load_settings
    original_save_settings = app.App.save_settings
    if live:
        app.App.save_settings = lambda self: None
    api = live or {'model': 'fixture', 'api_key': '', 'url': f'http://127.0.0.1:{provider.server_port}/v1'}
    app.load_settings = lambda: dict(original_settings(), **api, mode='API', mcp_mode='MCP',
                                     confirm_mutations=False)
    sys.argv = [str(ROOT / 'src' / 'app.py'), '--tflex-pid', str(pin['process_id'])]
    ui = None
    log_path = directory / (mode + '-lifecycle.jsonl')
    with log_path.open('x', encoding='utf-8') as journal:
        def log(row):
            journal.write(json.dumps(row, ensure_ascii=False) + '\n')
            journal.flush()
            os.fsync(journal.fileno())

        def wait_for_ui(seconds):
            deadline = time.monotonic()+seconds
            while ui.busy:
                ui.update()
                if time.monotonic() >= deadline:
                    raise RuntimeError('Timeout waiting for the chat. Consult the journal before retrying.')
                time.sleep(0.01)
            if ui.last_error:
                raise RuntimeError(ui.last_error)

        def call(name, args=None):
            return checked(ui.mcp.call('tools/call', {'name': name, 'arguments': args or {}}))

        def run(operation, args=None, *, switch=False):
            request = {'id': operation, 'args': args or {}, 'operation_id': str(uuid4())}
            doc = ui.mcp.document
            if doc and not switch:
                request.update(document_id=doc['document_id'], expected_revision=doc['revision'])
            log({'phase': 'intent', 'request': request})
            report['pending_uuid'] = request['operation_id']
            # Document creation/open is explicit fixture setup on this exact owned process.
            old_confirm = ui.mcp.confirm_document
            if switch:
                ui.mcp.confirm_document = lambda *_: True
            try:
                result = call('tflex_run', request)
            finally:
                ui.mcp.confirm_document = old_confirm
            log({'phase': 'outcome', 'operation_id': request['operation_id'], 'status': result['status']})
            report.pop('pending_uuid')
            if operation == 'close_test_document':
                ui.mcp.document = None
            return result

        def verify():
            if live:
                return read_bracket(call)
            ctx = call('tflex_get_context')
            objects = [op['ref'] for op in ctx['operations'] if op['name'] == 'bracket']
            if len(objects) != 1:
                raise RuntimeError('Final bracket reference must be unique')
            target = objects[0]
            solid = call('tflex_measure', {'target_ref': target})['measurement']
            model = call('tflex_measure')['measurement']
            if (not solid['valid'] or model['body_count'] != 1 or
                    any(abs(a-b)>0.001 for a,b in zip(solid['size_mm'],[117,88,80]))):
                raise RuntimeError('Bracket geometry checks failed')
            cylinders = call('tflex_list_faces', {'target_ref': target, 'surface_type': 'CylinderSurface'})
            return {'target': solid, 'body_count': model['body_count'], 'cylinders': cylinders['faces']}

        try:
            ui = app.App()
            ui.update()
            wait_for_ui(30)
            connection = payload(ui.mcp.connection)
            check_connection(connection, pin, bridge_sha)
            if ui.mcp.list_documents():
                raise RuntimeError('The owned benchmark CAD must start with no documents.')
            report.update(instance_id=pin['instance_id'], bridge_sha256=bridge_sha,
                          tflex_version=pin['tflex_version'], image_sha256=digest(image),
                          fixture_provider=not live, model=api['model'])
            if workflow:
                report['source_sha256'] = workflow['source_sha256']
            if live:
                report['prompt_sha256'] = hashlib.sha256(LIVE_PROMPT.encode()).hexdigest()
                report['text_only'] = api['drawing_text_only']
                report['reopen_scope'] = 'same_owned_cad_process_after_close'
            if mode == 'Codemode':
                ui.mcp_mode.set(mode)
                ui.mcp_selector.event_generate('<<ComboboxSelected>>')
                wait_for_ui(30)
                if ui.settings['mcp_mode'] != mode or not ui.mcp.mode_instructions:
                    raise RuntimeError('Mode selector did not switch the live chat tools')
                if workflow:
                    proof = call('tflex_describe_operation', {'id': 'recipe:' + workflow['name']})['result']
                    if proof['source_sha256'] != workflow['source_sha256']:
                        raise RuntimeError('Reviewed workflow differs from fixture')
                    report['reviewer'] = proof['review']['reviewer']
            run('create_document', {'prototype': 'stock_3d_part'}, switch=True)
            context = run('activate_test_document')['context']
            if context['document']['active'] is not True or context['operations'] or context['profiles']:
                raise RuntimeError('The owned empty CAD document was not explicitly activated')
            if workflow:
                state['fixture'] = fixture = Fixture(mode, workflow, context['document'])
            ui.images = [image]
            ui.update_attachments()
            ui.entry.insert('1.0', LIVE_PROMPT if live else PROMPT)
            start = time.perf_counter()
            ui.send_button.invoke()
            wait_for_ui(600 if live else 180)
            report['elapsed_s'] = time.perf_counter()-start
            task = ui.tasks[ui.active_task]
            if live:
                task_journal = ui.task_journals[ui.active_task].path / 'events.jsonl'
                events = [json.loads(line) for line in task_journal.read_text(encoding='utf-8').splitlines() if line]
                report.update(chat_state=task.state, metrics=task.metrics,
                              chat_journal_sha256=digest(task_journal), **summarize_live_events(events, mode))
                if task.state != 'Завершено' or not report['provider_requests'] or report['execution'] == 'unverified':
                    raise RuntimeError('The configured provider did not complete verified CAD calls.')
            else:
                report.update(events=task.details, metrics=task.metrics, provider_requests=fixture.requests,
                          mutation_calls=fixture.calls, mutation_results=[{
                              'status': item.get('status'), 'id': item.get('id'), 'results': item.get('results'),
                              'operation_id': item.get('operation_id'), 'error': item.get('error')
                          } for item in fixture.results])
                if (state.get('error') or task.state != 'Завершено' or len(fixture.results) != len(fixture.steps) or
                        any(item.get('status') != 'succeeded' for item in fixture.results)):
                    raise RuntimeError('Construction stopped: ' + str(state.get('error') or report['mutation_results'][-1:]))
            report['before'] = verify()
            model_path = directory / (mode + '-bracket.grb')
            if model_path.exists():
                raise RuntimeError('Choose a new GRB output path.')
            if live:
                from unittest.mock import patch
                with patch.object(app.filedialog, 'asksaveasfilename', return_value=str(model_path)):
                    ui.resolve_save_offer(ui.active_task, True)
                    wait_for_ui(30)
                if not task.model_saved or not model_path.is_file():
                    raise RuntimeError('The chat save offer did not save a GRB.')
                report['time_to_save_s'] = time.perf_counter()-start
                report['chat_journal_sha256'] = digest(task_journal)
            else:
                run('save_document', {'path': str(model_path)})
            report['model_sha256'] = digest(model_path)
            run('close_test_document')
            run('open_document', {'path': str(model_path)}, switch=True)
            run('activate_test_document')
            report['reopened'] = verify()
            before_volume = report['before']['target']['volume_mm3']
            reopened_volume = report['reopened']['target']['volume_mm3']
            if (before_volume is None) != (reopened_volume is None) or (
                    before_volume is not None and not near(reopened_volume, before_volume, 0.001)):
                raise RuntimeError('Volume changed after reopening')
            run('close_test_document')
            if ui.mcp.list_documents():
                raise RuntimeError('Owned CAD still has an open document')
            if live and not all(all(report[phase]['feature_checks'].values()) for phase in ('before', 'reopened')):
                raise RuntimeError('Required bracket features did not all pass before and after saving.')
            report['status']='passed'
        finally:
            if ui and not ui.busy:
                ui.release_resources()
                if ui.target:ui.target.close()
                ui.destroy()
            app.load_settings = original_settings
            app.App.save_settings = original_save_settings
            if provider:
                provider.shutdown()
                provider.server_close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('image', type=Path)
    parser.add_argument('mode', choices=('MCP', 'Codemode'))
    parser.add_argument('pin', type=Path)
    phase = parser.add_mutually_exclusive_group()
    phase.add_argument('--api-settings', type=Path, help='Saved T-FLEX API profile from this Windows account')
    phase.add_argument('--verify-saved-report', type=Path, help='Verify a saved run in a second owned CAD')
    parser.add_argument('--bridge-sha256', help='Exact expected installed bridge hash for the benchmark or verifier')
    options = parser.parse_args()
    directory, image, pin = (value.resolve(strict=True) for value in (options.directory, options.image, options.pin))
    mode = options.mode
    bridge_sha = (options.bridge_sha256 or BRIDGE_SHA).lower()
    live = None
    if options.api_settings or options.verify_saved_report:
        if not options.bridge_sha256 or len(bridge_sha) != 64 or any(c not in '0123456789abcdef' for c in bridge_sha):
            raise ValueError('This phase requires the exact --bridge-sha256.')
        if digest(image) != BRACKET_IMAGE_SHA:
            raise ValueError('The original bracket image SHA-256 did not match.')
    elif options.bridge_sha256:
        raise ValueError('Use --bridge-sha256 with --api-settings or --verify-saved-report.')
    if not os.environ.get('TFLEX_ASSISTANT_DATA'):
        raise RuntimeError('Set TFLEX_ASSISTANT_DATA to the CAD discovery directory')
    os.environ['LOCALAPPDATA'] = str(directory / 'profile')
    os.environ['TFLEX_RESEARCH_MODE'] = '1'
    os.environ['NO_PROXY'] = 'localhost,127.0.0.1'
    if options.api_settings:
        live = api_settings(options.api_settings.resolve(strict=True))
    report = {'mode': mode, 'status': 'stopped'}
    suffix = '-independent-reopen.json' if options.verify_saved_report else '-result.json'
    result = directory / (mode + suffix)
    with result.open('x', encoding='utf-8') as file:
        try:
            if options.verify_saved_report:
                verify_saved_run(directory, mode, pin, options.verify_saved_report.resolve(strict=True), bridge_sha, report)
            else:
                compare(directory, image, mode, pin, report, live=live, bridge_sha=bridge_sha)
        except Exception as error:
            message = str(error)
            key = live.get('api_key') if live else None
            report['error'] = message.replace(key, '<redacted>') if key else message
        finally:
            json.dump(report, file, ensure_ascii=False, indent=2)
    print(json.dumps({key: report.get(key) for key in ('mode','status','elapsed_s','error')},ensure_ascii=True))
    return 0 if report['status']=='passed' else 1


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except Exception as error:
        print(json.dumps({'status':'stopped','error':str(error)},ensure_ascii=True),file=sys.stderr)
        raise SystemExit(1)
