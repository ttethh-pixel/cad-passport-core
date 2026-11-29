"""Drive the actual Tk chat and API transport with a deterministic local provider."""
import hashlib
import json
import os
from pathlib import Path
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
BRIDGE_SHA = '8dbbbce32841af7c9a13e403f66491e2b8cee482c322eec436785be6a0ea4dd8'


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


def compare(directory, image, mode, pin_path, report):
    import app
    from bound_mcp import checked, payload

    pin = json.loads(pin_path.read_text(encoding='utf-8-sig'))
    if pin.get('owned') is not True or pin.get('registered_by') != 'coverage-runner':
        raise RuntimeError('Owned instance registration required')
    workflow = json.loads((directory / 'workflow.json').read_text(encoding='utf-8'))
    state = {}
    provider = make_provider(state)
    original_settings = app.load_settings
    app.load_settings = lambda: dict(original_settings(), mode='API', mcp_mode='MCP',
                                    model='fixture', api_key='', confirm_mutations=False,
                                    url=f'http://127.0.0.1:{provider.server_port}/v1')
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
            if (connection['instance_id'] != pin['instance_id'] or
                    connection['versions']['bridge_sha256'].lower() != BRIDGE_SHA or
                    ui.mcp.list_documents()):
                raise RuntimeError('Owned CAD identity, bridge hash or empty state did not verify')
            report.update(instance_id=pin['instance_id'], bridge_sha256=BRIDGE_SHA,
                          tflex_version=pin['tflex_version'], source_sha256=workflow['source_sha256'],
                          image_sha256=digest(image), fixture_provider=True)
            if mode == 'Codemode':
                ui.mcp_mode.set(mode)
                ui.mcp_selector.event_generate('<<ComboboxSelected>>')
                wait_for_ui(30)
                if ui.settings['mcp_mode'] != mode or not ui.mcp.mode_instructions:
                    raise RuntimeError('Mode selector did not switch the live chat tools')
                proof = call('tflex_describe_operation', {'id': 'recipe:' + workflow['name']})['result']
                if proof['source_sha256'] != workflow['source_sha256']:
                    raise RuntimeError('Reviewed workflow differs from fixture')
                report['reviewer'] = proof['review']['reviewer']
            run('create_document', {'prototype': 'stock_3d_part'}, switch=True)
            context = run('activate_test_document')['context']
            if context['document']['active'] is not True or context['operations'] or context['profiles']:
                raise RuntimeError('The owned empty CAD document was not explicitly activated')
            state['fixture'] = fixture = Fixture(mode, workflow, context['document'])
            ui.images = [image]
            ui.update_attachments()
            ui.entry.insert('1.0', 'Построй 3D-модель этого кронштейна по чертежу.')
            start = time.perf_counter()
            ui.send_button.invoke()
            wait_for_ui(180)
            report['elapsed_s'] = time.perf_counter()-start
            task = ui.tasks[ui.active_task]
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
            run('save_document', {'path': str(model_path)})
            report['model_sha256'] = digest(model_path)
            run('close_test_document')
            run('open_document', {'path': str(model_path)}, switch=True)
            run('activate_test_document')
            report['reopened'] = verify()
            if abs(report['before']['target']['volume_mm3']-report['reopened']['target']['volume_mm3'])>0.001:
                raise RuntimeError('Volume changed after reopening')
            run('close_test_document')
            if ui.mcp.list_documents():
                raise RuntimeError('Owned CAD still has an open document')
            report['status']='passed'
        finally:
            if ui and not ui.busy:
                ui.release_resources()
                if ui.target:ui.target.close()
                ui.destroy()
            provider.shutdown()
            provider.server_close()


def main():
    directory, image, mode, pin = sys.argv[1:]
    directory, image, pin = (Path(value).resolve(strict=True) for value in (directory,image,pin))
    if mode not in ('MCP', 'Codemode'):
        raise ValueError('Expected MCP or Codemode')
    if not os.environ.get('TFLEX_ASSISTANT_DATA'):
        raise RuntimeError('Set TFLEX_ASSISTANT_DATA to the CAD discovery directory')
    os.environ['LOCALAPPDATA'] = str(directory / 'profile')
    os.environ['TFLEX_RESEARCH_MODE'] = '1'
    os.environ['NO_PROXY'] = 'localhost,127.0.0.1'
    report = {'mode': mode, 'status': 'stopped'}
    result = directory / (mode + '-result.json')
    with result.open('x', encoding='utf-8') as file:
        try:
            compare(directory, image, mode, pin, report)
        except Exception as error:
            report['error'] = str(error)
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
