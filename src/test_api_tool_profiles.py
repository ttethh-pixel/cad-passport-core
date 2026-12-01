import io
import json
import subprocess
import threading
import unittest
from unittest.mock import Mock, patch

from api_tool_profiles import COMPACT_SYSTEM, ROUND_ENDED_ROUTE_EXAMPLE, completion_tools, use_compact_api_profile
from backend import ApiAgent, ROOT, SYSTEM, installed_node


def reply(message):
    response = io.BytesIO(json.dumps({'choices': [{'message': message}]}).encode())
    response.headers = {'Content-Type': 'application/json'}
    return response


class ApiProfileTests(unittest.TestCase):
    def test_remote_and_known_local_families(self):
        profiles = (
            ('https://provider.example/v1', 'qwen3.5:9b', False),
            ('https://localhost.example/v1', 'qwen3.5:9b', False),
            ('http://127.0.0.1:11434/v1', 'qwen2.5-coder:latest', True),
            ('http://localhost:1234/v1', 'lmstudio-community/Qwen3.5-9B-GGUF', True),
            ('http://localhost:1234/v1', 'qwen-3.5:4b', True),
            ('http://localhost:11434/v1', 'gemma3:latest', False),
        )
        with patch('api_tool_profiles.urllib.request.build_opener') as opener:
            for url, model, expected in profiles:
                with self.subTest(url=url, model=model):
                    self.assertEqual(use_compact_api_profile({'url': url, 'model': model}), expected)
            opener.assert_not_called()

    def test_unknown_local_model_falls_back_to_compact(self):
        settings = {'url': 'http://localhost:1234/v1', 'model': 'opaque-alias'}
        with patch('api_tool_profiles.urllib.request.build_opener') as opener:
            opener.return_value.open.side_effect = OSError
            self.assertTrue(use_compact_api_profile(settings))

    def test_openai_model_metadata_uses_only_selected_alias(self):
        settings = {'url': 'http://localhost:1234/v1', 'model': 'cad', 'api_key': 'mock'}
        for architecture, expected in (('qwen3_5', True), ('gemma3', False)):
            with self.subTest(architecture=architecture),                  patch('api_tool_profiles.urllib.request.build_opener') as opener:
                response = opener.return_value.open.return_value.__enter__.return_value
                response.read.return_value = json.dumps({'data': [
                    {'id': 'unselected', 'architecture': 'qwen3'},
                    {'id': 'cad', 'architecture': architecture},
                ]}).encode()
                self.assertEqual(use_compact_api_profile(settings), expected)
                opener.return_value.open.assert_called_once()
                request = opener.return_value.open.call_args.args[0]
                self.assertEqual(request.full_url, 'http://localhost:1234/v1/models')

    def test_ollama_show_detects_underlying_model_family_for_alias(self):
        settings = {'url': 'http://127.0.0.1:11434/v1', 'model': 'cad'}
        for family, expected in (('qwen2', True), ('qwen35moe', True), ('gemma3', False)):
            with self.subTest(family=family), patch('api_tool_profiles.urllib.request.build_opener') as opener:
                response = opener.return_value.open.return_value.__enter__.return_value
                response.read.side_effect = (
                    b'{"data":[{"id":"cad","owned_by":"library"}]}',
                    json.dumps({'details': {'family': family}}).encode(),
                )
                self.assertEqual(use_compact_api_profile(settings), expected)
                request = opener.return_value.open.call_args.args[0]
                self.assertEqual(request.full_url, 'http://127.0.0.1:11434/api/show')
                self.assertEqual(json.loads(request.data), {'model': 'cad'})

    def test_lm_studio_loaded_instance_alias_uses_base_model(self):
        settings = {'url': 'http://localhost:1234/v1', 'model': 'cad'}
        with patch('api_tool_profiles.urllib.request.build_opener') as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.read.side_effect = (
                b'{"data":[{"id":"cad"}]}',
                b'{}',
                b'{"models":[{"key":"google/gemma-3-4b","architecture":"gemma3","loaded_instances":[{"id":"cad"}]}]}',
            )
            self.assertFalse(use_compact_api_profile(settings))
            request = opener.return_value.open.call_args.args[0]
            self.assertEqual(request.full_url, 'http://localhost:1234/api/v1/models')


class CompactToolsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        calls = [
            {'jsonrpc': '2.0', 'id': 1, 'method': 'tools/list'},
            {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/call', 'params': {
                'name': 'tflex_find_build_routes', 'arguments': {'stages': [ROUND_ENDED_ROUTE_EXAMPLE]},
            }},
        ]
        result = subprocess.run([installed_node(), str(ROOT / 'mcp' / 'engineer-server.mjs')],
                                input=''.join(json.dumps(call) + '\n' for call in calls),
                                capture_output=True, encoding='utf-8', timeout=20, check=True)
        replies = {value['id']: value['result'] for value in map(json.loads, result.stdout.splitlines())}
        cls.tools = replies[1]['tools']
        cls.route_result = replies[2]

    def test_round_ended_prism_compact_schema_and_real_mcp_route(self):
        full = next(tool for tool in self.tools if tool['name'] == 'tflex_find_build_routes')
        compact_tools = completion_tools(self.tools, True)
        compact = next(tool for tool in compact_tools if tool['name'] == 'tflex_find_build_routes')
        self.assertLess(len(compact_tools), len(self.tools) / 2)
        self.assertLess(len(json.dumps(compact_tools)), len(json.dumps(self.tools)) / 2)
        self.assertEqual(full['inputSchema']['properties']['stages']['items']['anyOf'][1]
                         ['properties']['params'], {'type': 'object'})
        params = (compact['inputSchema']['properties']['stages']['items']
                  ['properties']['params']['properties'])
        centers, radii = params['centers_mm'], params['radii_mm']
        self.assertEqual((centers['minItems'], centers['maxItems']), (2, 2))
        self.assertEqual((centers['items']['minItems'], centers['items']['maxItems']), (2, 2))
        self.assertEqual((radii['minItems'], radii['maxItems']), (2, 2))
        self.assertEqual(radii['items']['exclusiveMinimum'], 0)
        self.assertIn('"centers_mm":[[-2,3],[4,11]],"radii_mm":[7,2]', compact['description'])

        self.assertFalse(self.route_result['isError'])
        stage = self.route_result['structuredContent']['stages'][0]
        self.assertEqual(stage['decision'], 'review_route')
        route = stage['candidates'][0]
        self.assertEqual(route['id'], 'round_ended_prism')
        self.assertEqual(route['missing_inputs'], [])
        self.assertEqual(route['suggested_tool_args']['cylinders'], [
            {'diameter_mm': 14, 'height_mm': 3, 'center_mm': [-2, 3, 3.5], 'axis': 'Z'},
            {'diameter_mm': 4, 'height_mm': 3, 'center_mm': [4, 11, 3.5], 'axis': 'Z'},
        ])

    def test_compact_drawing_turns_keep_relevant_passport_and_output_tools(self):
        model = {tool['name'] for tool in completion_tools(self.tools, True)}
        passport = {tool['name'] for tool in completion_tools(self.tools, True, passport_only=True)}
        drawing = {tool['name'] for tool in completion_tools(self.tools, True, prompt='Оформи чертёж')}
        self.assertNotIn('tflex_save_drawing_passport', model)
        self.assertIn('tflex_save_drawing_passport', passport)
        self.assertNotIn('tflex_run', passport)
        self.assertIn('tflex_preview_drawing', drawing)
        self.assertIn('tflex_run', drawing)

    def test_api_request_and_compact_route_dispatch(self):
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='')
        mcp.call.return_value = self.route_result
        agent = ApiAgent({'url': 'http://127.0.0.1:11434/v1', 'model': 'qwen3.5:9b'},
                         Mock(), Mock(), mcp=mcp)
        args = {'stages': [ROUND_ENDED_ROUTE_EXAMPLE]}
        function = {'name': 'tflex_find_build_routes', 'arguments': json.dumps(args)}
        with patch('backend.urllib.request.urlopen', side_effect=[
                reply({'role': 'assistant', 'tool_calls': [{'id': 'test', 'function': function}]}),
                reply({'role': 'assistant', 'content': 'Готово'}),
        ]) as provider:
            self.assertEqual(agent.run('Построй призму', [], threading.Event()), ('api-2', 'Готово'))
        request = json.loads(provider.call_args_list[0].args[0].data)
        self.assertIn(COMPACT_SYSTEM, request['messages'][0]['content'])
        self.assertLess(len(COMPACT_SYSTEM), len(SYSTEM) / 2)
        self.assertEqual([tool['function']['name'] for tool in request['tools']],
                         [tool['name'] for tool in completion_tools(self.tools, True)])
        mcp.call.assert_called_once_with('tools/call', {'name': function['name'], 'arguments': args})

    def test_compact_plate_uses_exact_schema_and_fresh_bound_revision(self):
        from uuid import UUID
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='',
                   document={'document_id':'plate-doc','revision':3})
        block={'x_mm':80,'y_mm':60,'z_mm':12,'center_mm':[0,0,6]}
        def call(method, request):
            if request['name']=='tflex_describe_operations':
                return {'structuredContent':{'operations':[{
                    'id':'create_block','purpose':'Создать блок','inputSchema':{'type':'object',
                    'properties':{'x_mm':{'type':'number'}},'required':['x_mm','y_mm','z_mm']}
                }]}}
            args=request['arguments']
            self.assertEqual((method,request['name'],args['id'],args['args']),
                             ('tools/call','tflex_run','create_block',block))
            self.assertEqual(args['document_id'],'plate-doc')
            self.assertEqual(args['expected_revision'],3)
            self.assertEqual(UUID(args['operation_id']).version,4)
            return {'structuredContent':{'status':'succeeded','created_ref':{'id':42}}}
        mcp.call.side_effect=call
        agent=ApiAgent({'url':'http://127.0.0.1:11434/v1','model':'qwen2.5-coder:latest'},
                       Mock(),Mock(),mcp=mcp)
        function={'name':'tflex_create_block','arguments':json.dumps(block)}
        turns=[reply({'role':'assistant','tool_calls':[{'id':'step','function':function}]}),
               reply({'role':'assistant','content':'Готово'})]
        with patch('backend.urllib.request.urlopen',side_effect=turns) as provider:
            agent.run('Построй плиту',[],threading.Event())
        first,second=(json.loads(call.args[0].data) for call in provider.call_args_list)
        initial={tool['function']['name']:tool['function']['parameters'] for tool in first['tools']}
        self.assertEqual(initial['tflex_create_block']['required'],['x_mm','y_mm','z_mm'])
        self.assertNotIn('tflex_verify_model_features',initial)
        self.assertIn('tflex_verify_model_features',[tool['function']['name'] for tool in second['tools']])
        self.assertEqual(json.loads(second['messages'][-1]['content'])['created_ref']['id'],42)

    def test_provider_duration_is_emitted_when_the_request_fails(self):
        events = []
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='')
        agent = ApiAgent({'url': 'http://localhost:11434/v1', 'model': 'qwen3.5:9b'},
                         Mock(), Mock(), mcp=mcp, emit=events.append)
        with patch('backend.urllib.request.urlopen', side_effect=OSError), \
             patch('backend.time.perf_counter', side_effect=(3.0, 4.25)):
            with self.assertRaises(OSError):
                agent.run('Задача', [], threading.Event())
        self.assertEqual([event['type'] for event in events], ['provider_request', 'provider_response'])
        self.assertEqual(events[-1]['duration_s'], 1.25)

    def test_remote_api_request_retains_full_tools_and_system_prompt(self):
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='')
        agent = ApiAgent({'url': 'https://provider.example/v1', 'model': 'qwen3.5:9b'},
                         Mock(), Mock(), mcp=mcp)
        with patch('backend.urllib.request.urlopen', return_value=reply(
                {'role': 'assistant', 'content': 'Готово'})) as provider:
            agent.run('Задача', [], threading.Event())
        request = json.loads(provider.call_args.args[0].data)
        self.assertIn(SYSTEM, request['messages'][0]['content'])
        self.assertEqual([tool['function']['parameters'] for tool in request['tools']],
                         [tool['inputSchema'] for tool in self.tools])
