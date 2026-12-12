#!/usr/bin/env python3
"""Read-only MCP stdio smoke. Isolated temporary data; NEVER connects to CAD."""
import argparse
import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import sys
import tempfile
import threading


def smoke(root, node, timeout=30):
    root = Path(root).resolve(strict=True)
    node = str(Path(node).resolve(strict=True))
    with tempfile.TemporaryDirectory(prefix='tflex-portable-smoke-') as data:
        env = os.environ.copy()
        # No copied instance registry or credentials. Discovery is intentionally empty.
        env['TFLEX_ASSISTANT_DATA'] = data
        env.pop('TFLEX_RESEARCH_MODE', None)
        env.pop('TFLEX_BRIDGE_URL', None)
        process = subprocess.Popen([node, str(root / 'mcp/engineer-server.mjs'), '--dsh-vision'],
                                   cwd=root / 'mcp', env=env, stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   encoding='utf-8', errors='replace', bufsize=1)
        responses = queue.Queue()
        errors = []
        def read_stdout():
            try:
                for line in process.stdout:
                    responses.put(json.loads(line))
            except Exception as error:
                responses.put({'reader_error': str(error)})
            finally:
                responses.put({'eof': True})
        def read_stderr():
            for line in process.stderr:
                # Retain only a bounded diagnostic tail; never print ambient environment.
                errors.append(line.rstrip())
                del errors[:-20]
        threads = [threading.Thread(target=read_stdout, daemon=True),
                   threading.Thread(target=read_stderr, daemon=True)]
        for thread in threads:
            thread.start()
        def send(value):
            process.stdin.write(json.dumps(value) + '\n')
            process.stdin.flush()
        def request(number, method, params=None):
            send({'jsonrpc': '2.0', 'id': number, 'method': method, 'params': params or {}})
            response = responses.get(timeout=timeout)
            if response.get('id') != number or 'error' in response or 'result' not in response:
                raise RuntimeError('Invalid MCP response: ' + json.dumps(response))
            result = response['result']
            if result.get('isError'):
                raise RuntimeError('MCP error: ' + json.dumps(result))
            return result
        try:
            initialized = request(1, 'initialize', {'protocolVersion': '2025-03-26',
                'capabilities': {}, 'clientInfo': {'name': 'portable-smoke', 'version': '1'}})
            if not initialized.get('instructions') or not initialized.get('serverInfo'):
                raise RuntimeError('Missing server instructions or identity.')
            send({'jsonrpc': '2.0', 'method': 'notifications/initialized'})
            listed = request(2, 'tools/list')
            names = {tool['name'] for tool in listed.get('tools', [])}
            for name in ('tflex_discover_instances', 'tflex_connect', 'tflex_bind_document',
                         'tflex_vision_sweep', 'tflex_ocr_with_model', 'tflex_ocr_commit'):
                if name not in names:
                    raise RuntimeError('Missing tool: ' + name)
            discovered = request(3, 'tools/call', {'name': 'tflex_discover_instances', 'arguments': {}})
            payload = discovered.get('structuredContent')
            if payload is None:
                payload = json.loads(next(c['text'] for c in discovered['content'] if c['type'] == 'text'))
            if payload.get('status') != 'succeeded' or payload.get('instances') != []:
                raise RuntimeError('Isolated discovery did not return an empty successful result.')
            process.stdin.close()
            if process.wait(timeout=5) != 0:
                raise RuntimeError('MCP exited unsuccessfully.')
            return {'status': 'passed', 'tool_count': len(names),
                    'instruction_bytes': len(initialized['instructions'].encode('utf-8')),
                    'discovered_instances': 0, 'cad_mutations': 0,
                    'note': 'Isolated offline transport smoke only; not live CAD/DSH acceptance.'}
        except queue.Empty as error:
            raise RuntimeError('Timed out waiting for MCP response. ' + '\n'.join(errors)) from error
        finally:
            if process.poll() is None:
                process.kill()
                process.wait(timeout=5)
            for stream in (process.stdin, process.stdout, process.stderr):
                if stream and not stream.closed:
                    stream.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--node', help='Path to node.exe; defaults to PATH node.exe/node')
    parser.add_argument('--timeout', type=float, default=30)
    args = parser.parse_args()
    if args.timeout <= 0:
        parser.error('--timeout must be positive')
    node = args.node or shutil.which('node.exe') or shutil.which('node')
    if not node:
        parser.error('Node.js not found. Pass --node.')
    print(json.dumps(smoke(Path(__file__).resolve().parents[1], node, args.timeout), indent=2))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('ERROR: ' + str(error), file=sys.stderr)
        sys.exit(1)
