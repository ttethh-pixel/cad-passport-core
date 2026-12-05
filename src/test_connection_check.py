import io
import json
import unittest
import urllib.error
from unittest.mock import MagicMock, patch

from backend import check_api_connection
from codex_session import CodexSession


class ConnectionCheckTests(unittest.TestCase):
    def test_api_checks_selected_model_without_cad_tools_or_data(self):
        with patch('backend.urllib.request.build_opener') as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.read.return_value = b'{"choices":[{"message":{"content":"OK"}}]}'
            check_api_connection({'url': 'https://provider.example/v1', 'model': 'example', 'api_key': 'test-key'})
            request = opener.return_value.open.call_args.args[0]
        self.assertEqual(request.full_url, 'https://provider.example/v1/chat/completions')
        payload = json.loads(request.data)
        self.assertEqual(payload['model'], 'example')
        self.assertEqual(payload['tool_choice'], 'none')
        self.assertEqual([tool['function']['name'] for tool in payload['tools']], ['connection_check'])
        self.assertNotIn('test-key', request.data.decode())

    def test_flash_next_probe_exercises_structured_tool_calls(self):
        with patch('backend.urllib.request.build_opener') as opener:
            chunks = [
                {'choices':[{'index':0,'delta':{'role':'assistant','reasoning_content':'probe'}}]},
                {'choices':[{'index':0,'delta':{'tool_calls':[{'index':0,'id':'probe',
                    'function':{'name':'connection_check','arguments':'{'}}]}}]},
                {'choices':[{'index':0,'delta':{'tool_calls':[{'index':0,
                    'function':{'arguments':'}'}}]},'finish_reason':'tool_calls'}]},
            ]
            wire = ''.join('data: '+json.dumps(chunk)+'\n\n' for chunk in chunks)
            response = io.BytesIO((wire+'data: [DONE]\n\n').encode())
            response.headers = {'Content-Type':'text/event-stream'}
            opener.return_value.open.return_value = response
            settings={'url':'https://provider.example/v1','model':'Qwen/Qwen3.8-Flash-Next'}
            check_api_connection(settings)
            payload = json.loads(opener.return_value.open.call_args.args[0].data)
            self.assertEqual(payload['tool_choice'], 'auto')
            self.assertTrue(payload['stream'])
            self.assertEqual([tool['function']['name'] for tool in payload['tools']],['connection_check'])
            response = io.BytesIO(json.dumps({'choices':[{'message':{
                'role':'assistant','tool_calls':[{'id':'probe','function':{
                    'name':'connection_check','arguments':'{}'}}],
            }}]}).encode())
            response.headers = {'Content-Type':'application/json'}
            opener.return_value.open.return_value = response
            check_api_connection(settings)
            for invalid,media in (
                (wire.split('\n\n')[1]+'\n\n','text/event-stream'),
                ('{"choices":[{"message":{"content":"OK","tool_calls":null}}]}','application/json'),
            ):
                response = io.BytesIO(invalid.encode())
                response.headers = {'Content-Type':media}
                opener.return_value.open.return_value = response
                with self.assertRaisesRegex(RuntimeError,'не вернул структурированный вызов'):
                    check_api_connection(settings)

    def test_api_error_does_not_report_provider_body(self):
        with patch('backend.urllib.request.build_opener') as opener:
            opener.return_value.open.side_effect = urllib.error.HTTPError(
                'https://provider.example/v1', 401, 'private response', None, None)
            with self.assertRaisesRegex(RuntimeError, '^API вернул HTTP 401'):
                check_api_connection({'url': 'https://provider.example/v1', 'model': 'example'})

    def test_codex_checks_required_account(self):
        session = CodexSession({}, None, None, None)
        session.proc = object()
        session.request = MagicMock(return_value={'requiresOpenaiAuth': True, 'account': None})
        with self.assertRaisesRegex(RuntimeError, 'Войдите в Codex'):
            session.check_account()
        session.request.assert_called_once_with('account/read', {'refreshToken': False}, timeout=15)
        session.request.return_value['account'] = {'type': 'chatgpt'}
        session.check_account()
