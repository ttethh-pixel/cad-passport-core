import io
import json
import subprocess
import threading
import unittest
from urllib.error import HTTPError
from unittest.mock import Mock, patch

from api_tool_profiles import COMPACT_SYSTEM, ROUND_ENDED_ROUTE_EXAMPLE, centered_through_bore_spec, completion_tools, use_compact_api_profile
from backend import ApiAgent, ROOT, SYSTEM, api_response, centered_bore_features, cylinder_entry, installed_node


def reply(message):
    response = io.BytesIO(json.dumps({'choices': [{'message': message}]}).encode())
    response.headers = {'Content-Type': 'application/json'}
    return response


class ApiProfileTests(unittest.TestCase):
    def test_ambiguous_chamfer_is_resolved_before_model_or_mcp(self):
        mcp=Mock(mode_instructions='',application_id='fixture')
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        with patch.object(agent,'request_completion') as request:
            _,answer=agent.run('На открытой модели сделай фаску на выделенном ребре R2',[],threading.Event())
        self.assertIn('[УТОЧНЕНИЕ]',answer)
        self.assertIn('скругление R2 или фаску 2 × 45°',answer)
        request.assert_not_called()
        mcp.call.assert_not_called()

    def test_specialized_request_keeps_common_rules_and_machine_readable_schema(self):
        from chat_system_rules import CHAT_SYSTEM_RULES, with_chat_system_rules

        settings={'url':'https://example.com/v1','model':'fixture'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=Mock(mode_instructions='',application_id='fixture'))
        instructions='Прочитай только размеры осевого разреза.'
        schema={'name':'geometry','schema':{'type':'object'}}
        messages=[{'role':'system','content':with_chat_system_rules(instructions)},
                  {'role':'user','content':'Чертёж'}]
        with patch.object(agent,'read_provider_response',return_value=({'content':'{}'},None)) as wire:
            agent.request_completion(messages,[],threading.Event(),response_schema=schema)
        body=json.loads(wire.call_args.args[0].data)
        self.assertIn(instructions,body['messages'][0]['content'])
        self.assertEqual(body['messages'][0]['content'].count(CHAT_SYSTEM_RULES),1)
        self.assertIn('Всегда отвечай в окне чата по-русски',body['messages'][0]['content'])
        self.assertEqual(body['response_format']['json_schema'],schema)

    def test_model_verification_projection_pairs_native_check_types_and_source_fields(self):
        from copy import deepcopy

        xyz = {'type':'array','minItems':3,'maxItems':3,'items':{'type':'number'}}
        bounds = {'type':'object','required':['min_mm','max_mm'],'properties':{'min_mm':xyz,'max_mm':xyz}}
        face = {**bounds,'required':[*bounds['required'],'surface_type'],
                'properties':{**bounds['properties'],'surface_type':{'type':'string'}}}
        check = {'type':'object','required':['kind','expected'],'additionalProperties':False,
                 'properties':{'kind':{'enum':['bounds','face']},'expected':{'anyOf':[bounds,face]}}}
        features = {'type':'array','items':{'type':'object','properties':{
            'checks':{'type':'array','items':check}}}}
        fields = {'document_id':{'type':'string'},'expected_revision':{'type':'integer'},'features':features,
                  'required_features':{'type':'array'},'drawing_id':{'type':'string'},'passport_revision':{'type':'integer'}}
        tool = {'name':'tflex_verify_model_features','description':'Проверка.',
                'inputSchema':{'type':'object','properties':fields,
                               'required':['document_id','expected_revision','features']}}
        archived = deepcopy(tool)
        projected, = completion_tools([tool],True,prompt='Проверь грань.')
        self.assertEqual(tool,archived)
        schema=projected['inputSchema']
        self.assertEqual(schema['anyOf'][0]['required'],['required_features'])
        self.assertIs(schema['anyOf'][0]['properties']['drawing_id'],False)
        self.assertEqual(schema['anyOf'][1]['required'],['drawing_id','passport_revision'])
        self.assertIs(schema['anyOf'][1]['properties']['required_features'],False)
        variants=schema['properties']['features']['items']['properties']['checks']['items']['anyOf']
        self.assertEqual(variants[0]['properties']['kind']['enum'],['bounds'])
        self.assertNotIn('surface_type',variants[0]['properties']['expected']['properties'])
        typed_face = variants[1]['properties']
        self.assertEqual(typed_face['kind']['enum'],['face'])
        self.assertEqual(typed_face['expected']['properties']['min_mm'],xyz)
        self.assertIn('PlaneSurface',typed_face['expected']['properties']['surface_type']['description'])
        self.assertIn('исходной фразой source',projected['description'])
        request='Проверь плоскую грань фаски 4 × 45° с границами до [20, 15, 10] мм.'
        text_tool, = completion_tools([tool],True,prompt=request,text_verification=True)
        text_schema = text_tool['inputSchema']
        self.assertEqual(text_schema['required'],[*archived['inputSchema']['required'],'required_features'])
        self.assertNotIn('drawing_id',text_schema['properties'])
        self.assertNotIn('passport_revision',text_schema['properties'])
        self.assertNotIn('anyOf',text_schema)
        self.assertEqual(variants,text_schema['properties']['features']['items']['properties']['checks']['items']['anyOf'])
        for options in ({'prompt':request+' По паспорту.'},
                        {'prompt':request,'has_attachments':True},
                        {'prompt':'Проверь открытую деталь.'}):
            verify, = completion_tools([tool],True,text_verification=True,**options)
            self.assertEqual(verify['inputSchema']['anyOf'],schema['anyOf'])
        for mode in ('MCP','Codemode'):
            with self.subTest(mode=mode):
                settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs','mcp_mode':mode}
                mcp=Mock(tools=[tool],mode_instructions='',application_id='fixture',construction_passports={})
                agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
                with patch('backend.urllib.request.urlopen',return_value=reply({'role':'assistant','content':'Проверка.'})) as wire:
                    agent.run(request,[],threading.Event())
                sent=json.loads(wire.call_args.args[0].data)['tools'][0]['function']['parameters']
                self.assertEqual(sent,text_schema)
        self.assertEqual(tool,archived)



    def test_fast_flash_request_only_disables_thinking_for_one_typed_operation(self):
        mcp=Mock(mode_instructions='',application_id='fixture')
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        hole={'type':'function','function':{'name':'tflex_op_hole'}}
        find={'type':'function','function':{'name':'tflex_find_operations'}}
        history=[{'role':'user','content':'Просверли отверстие'}]
        with patch.object(agent,'read_provider_response',return_value=({'content':'Готово'},None)) as wire:
            for tools in ([hole],[hole,find],[find]):
                agent.request_completion(history,tools,threading.Event())
        bodies=[json.loads(call.args[0].data) for call in wire.call_args_list]
        self.assertEqual(bodies[0]['chat_template_kwargs'],{'enable_thinking':False})
        self.assertTrue(all('chat_template_kwargs' not in body for body in bodies[1:]))

    def test_shokin_disables_thinking_for_chat_tools_and_structured_output(self):
        settings = {'url': 'https://provider.example/v1', 'model': 'Shokin'}
        agent = ApiAgent(settings, Mock(), Mock())
        history = [{'role': 'user', 'content': 'Проверь модель.'}]
        tool = {'type': 'function', 'function': {'name': 'tflex_find_operations'}}
        schema = {'name': 'geometry', 'schema': {'type': 'object'}}
        with patch.object(agent, 'read_provider_response', return_value=({'content': '{}'}, None)) as wire:
            agent.request_completion(history, [], threading.Event())
            agent.request_completion(history, [tool], threading.Event())
            agent.request_completion(history, [], threading.Event(), response_schema=schema)
        for call in wire.call_args_list:
            body = json.loads(call.args[0].data)
            self.assertEqual(body['chat_template_kwargs'], {'enable_thinking': False})

    def test_qwen_build_sends_saved_geometry_without_earlier_drawing_images(self):
        mcp=Mock(mode_instructions='',application_id='fixture',
                 task_metrics={'locked_construction_passports':{'passport':2}})
        agent=ApiAgent({'model':'Shokin','url':'https://provider.example/v1'},Mock(),Mock(),mcp=mcp)
        messages=[{'role':'user','content':[{'type':'text','text':'Чертёж'},
                    {'type':'image_url','image_url':{'url':'data:image/png;base64,YQ=='}}]},
                  {'role':'user','content':'Размер из проверенного паспорта: 60 мм.'}]
        with patch.object(agent,'read_provider_response',return_value=({'content':'Готово'},None)) as wire:
            agent.request_completion(messages,[],threading.Event())
        body=json.loads(wire.call_args.args[0].data)
        self.assertNotIn('image_url',json.dumps(body))
        self.assertIn('60 мм',body['messages'][-1]['content'])

    def test_flash_passport_write_keeps_read_tools_and_uses_32k_without_identical_retry(self):
        from backend import ProviderAnswerLimit

        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=Mock(mode_instructions='',application_id='fixture'))
        names=['tflex_save_drawing_passport','tflex_read_drawing_region_ocr']
        tools=[{'type':'function','function':{'name':name}} for name in names]
        history=[{'role':'user','content':'Прочитай разрез и запиши паспорт'}]
        with patch.object(agent,'read_provider_response',side_effect=ProviderAnswerLimit('length')) as wire:
            with self.assertRaises(ProviderAnswerLimit):
                agent.request_completion(history,tools,threading.Event())
        wire.assert_called_once()
        body=json.loads(wire.call_args.args[0].data)
        self.assertEqual(body['max_tokens'],32768)
        self.assertEqual(body['chat_template_kwargs'],{'enable_thinking':False})
        self.assertEqual(body['tools'],tools)
        self.assertNotIn('tool_choice',body)

    def test_exact_sheet_tool_forces_choice_without_thinking_for_flash(self):
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=Mock(mode_instructions='',application_id='fixture'))
        tools=[{'type':'function','function':{'name':'create_sheet_flat_body'}}]
        request=[{'role':'user','content':'Создать тело развёртки'}]
        with patch.object(agent,'read_provider_response',return_value=({'content':'Готово'},None)) as transport:
            agent.request_completion(request,tools,threading.Event(),exact_tool=True)
            with self.assertRaisesRegex(ValueError,'one tool'):
                agent.request_completion(request,tools+tools,threading.Event(),exact_tool=True)
        transport.assert_called_once()
        body=json.loads(transport.call_args.args[0].data)
        self.assertEqual(body['tool_choice']['function']['name'],'create_sheet_flat_body')
        self.assertEqual(body['chat_template_kwargs'],{'enable_thinking':False})

    def test_structured_passport_recovery_has_budget_for_fields_instead_of_repeated_reasoning(self):
        from backend import InitialPassportRequests

        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=Mock(mode_instructions='',application_id='fixture'))
        history=[{'role':'system','content':'Паспорт'}, {'role':'user','content':'Проверь черновик'}]
        schema={'name':'drawing_passport_draft','schema':{'type':'object'}}
        with patch.object(agent,'read_provider_response',return_value=({'content':'Готово'},None)) as wire:
            agent.request_schema_completion(history,schema,'Проверка черновика',threading.Event())
            agent.request_schema_completion(history,schema,'Быстрый черновик',InitialPassportRequests(threading.Event()))
        self.assertEqual(wire.call_count,2)
        for call in wire.call_args_list:
            body=json.loads(call.args[0].data)
            self.assertEqual(body['max_tokens'],32768)
            self.assertEqual(body['tool_choice']['function']['name'],'drawing_passport_draft')
            self.assertEqual(body['chat_template_kwargs'],{'enable_thinking':False})

    def test_inventory_requests_a_short_exact_tool_without_thinking(self):
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=Mock(mode_instructions='',application_id='fixture'))
        history=[{'role':'system','content':'Перечень признаков'},{'role':'user','content':'Разбери лист'}]
        schema={'name':'inventory_drawing_features','schema':{'type':'object'}}
        with patch.object(agent,'read_provider_response',return_value=({'content':'Готово'},None)) as wire:
            agent.request_schema_completion(history,schema,'Перечень признаков',threading.Event())
        body=json.loads(wire.call_args.args[0].data)
        self.assertEqual(body['max_tokens'],1536)
        self.assertEqual(body['tool_choice']['function']['name'],'inventory_drawing_features')
        self.assertEqual(body['chat_template_kwargs'],{'enable_thinking':False})

    def test_inventory_sends_prior_roles_without_old_parameters_and_keeps_all_drawing_evidence(self):
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=Mock(mode_instructions='',application_id='fixture'))
        full={'id':'bore','label':'Левая расточка','required':['diameter','depth'],'view_ids':['section'],
              'parameters':{'diameter':{'candidate_ids':['d15'],'value':42},'depth':{'value':12}}}
        walls=[{'side_in_pixels':'at_min_pixel','radial_hatch':{'kind':'bore_wall'},
                'reading':{'candidate_id':'d15','source_box':[0,0,10,10]},'nominal_mm_candidate':42,
                'box':[0,0,40,43],'walls_px':[[1,1,40,1],[1,43,40,43]]}]
        drawing={'candidates':[['d15','42',90,18,1,4,12],['far','R6',0,999,900,8,5]]}
        context={'preliminary_draft':{'features':[full],'passport':{'steps':[{'prior':'retained locally'}]}},
                 'ocr':drawing,'section_end_wall_candidates':walls}
        record={'drawing_id':'sheet','revision':6}
        parts={'features':[{'id':'bore','label':'Расточка','required':['diameter','depth']},
                          {'id':'flange','label':'Фланец','required':['diameter']}]}
        with patch.object(agent,'request_schema_completion',return_value=('api-1',
                {'content':json.dumps(parts)},None)) as called:
            result=agent.propose_passport_inventory(record,context,'Разбери чертёж',threading.Event())
        prompt=json.loads(called.call_args.args[0][1]['content'].split('\n',1)[1])
        self.assertEqual(prompt['ocr'],drawing)
        self.assertNotIn('preliminary_draft',prompt)
        self.assertEqual(result['features'][0]['label'],full['label'])
        self.assertEqual({key:prompt['prior_features'][0][key] for key in ('id','label','required','view_ids')},
                         {key:full[key] for key in ('id','label','required','view_ids')})
        self.assertEqual(prompt['prior_features'][0]['bore_end'],'at_min_pixel')
        self.assertEqual(result['features'][0]['bore_end'],'at_min_pixel')
        self.assertNotIn('parameters',prompt['prior_features'][0])
        self.assertEqual(context['preliminary_draft']['features'][0],full)

    def test_local_structured_passport_does_not_repeat_an_exhausted_draft(self):
        from backend import ProviderAnswerLimit

        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=Mock(mode_instructions='',application_id='fixture'))
        history=[{'role':'system','content':'Паспорт'},{'role':'user','content':'Разбери лист'}]
        schema={'name':'drawing_passport_draft','schema':{'type':'object'}}
        with patch.object(agent,'read_provider_response',side_effect=ProviderAnswerLimit('лимит')) as wire:
            with self.assertRaises(ProviderAnswerLimit):
                agent.request_schema_completion(history,schema,'Проверка',threading.Event())
        wire.assert_called_once()

    def test_exhausted_stream_logs_usage_without_dispatching_partial_tools(self):
        from backend import ProviderAnswerLimit
        usage={'prompt_tokens':1720,'completion_tokens':4096}
        frames=[
            {'choices':[{'finish_reason':'length','delta':{'tool_calls':[{'index':0,'function':{'arguments':'{'}}]}}]},
            {'choices':[],'usage':usage},
        ]
        response=io.BytesIO((''.join('data: '+json.dumps(frame)+'\n\n' for frame in frames)+
                             'data: [DONE]\n\n').encode())
        response.headers={'Content-Type':'text/event-stream'}
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        emit=Mock()
        agent=ApiAgent(settings,Mock(),Mock(),mcp=Mock(mode_instructions='',application_id='fixture'),emit=emit)
        with self.assertRaises(ProviderAnswerLimit) as failure:
            api_response(response,emit,'test')
        self.assertEqual(failure.exception.usage,usage)
        history=[{'role':'system','content':'Паспорт'},{'role':'user','content':'Разбери лист'}]
        schema={'name':'drawing_passport_compact_draft','schema':{'type':'object'}}
        with patch.object(agent,'read_provider_response',side_effect=failure.exception):
            with self.assertRaises(ProviderAnswerLimit):
                agent.request_schema_completion(history,schema,'Проверка',threading.Event())
        events=[call.args[0] for call in emit.call_args_list]
        self.assertEqual([row['usage'] for row in events if row['type']=='usage'],[usage])
        self.assertEqual([row['max_tokens'] for row in events if row['type']=='provider_output_limit'],[32768])
        self.assertNotIn('model_choice',[row['type'] for row in events])

    def test_view_layout_requests_only_a_bounded_read_only_proposal(self):
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        mcp=Mock(mode_instructions='',application_id='fixture')
        emit=Mock()
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp,emit=emit)
        record={'drawing_id':'fixture','source':{
            'width':160,'height':80,'layout_candidates':[[0,0,80,60],[90,0,65,65]],
        }}
        def response(request,*_):
            body=json.loads(request.data)
            self.assertEqual(body['max_tokens'],384)
            self.assertEqual(body['chat_template_kwargs'],{'enable_thinking':False})
            name=body['tool_choice']['function']['name']
            self.assertEqual(name,'identify_drawing_views')
            regions=json.loads(body['messages'][-1]['content'])
            self.assertEqual(len(regions),2)
            args={'views':[{'role':'front','region_ids':[regions[0]['id']]}]}
            return {'tool_calls':[{'function':{'name':name,'arguments':json.dumps(args)}}]},None
        with patch.object(agent,'read_provider_response',side_effect=response):
            result=agent.drawing_view_hypotheses(record,[],threading.Event())
        self.assertEqual(result[0]['box'],[0,0,80,60])
        self.assertFalse(result[0]['reviewed'])
        mcp.call.assert_not_called()

    def test_exhausted_passport_retries_route_to_structured_draft_recovery(self):
        from backend import PassportProviderStalled, ProviderAnswerLimit

        for passport_only,error in ((True,PassportProviderStalled),(False,ProviderAnswerLimit)):
            with self.subTest(passport_only=passport_only):
                mcp=Mock(tools=[],mode_instructions='',application_id='fixture',document=None,
                         passport_only=passport_only)
                agent=ApiAgent({'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'},
                               Mock(),Mock(),mcp=mcp)
                with patch.object(agent,'request_completion',side_effect=ProviderAnswerLimit('лимит длины ответа')):
                    with self.assertRaises(error):
                        agent.run('Разбери этот чертёж',[],threading.Event())
                mcp.call.assert_not_called()

    def test_plain_cube_uses_the_primitive_parser_without_discarding_compound_commands(self):
        from api_tool_profiles import single_primitive_spec

        self.assertEqual(single_primitive_spec('Построй куб со стороной 20 мм.')[1], [20,20,20])
        self.assertEqual(single_primitive_spec('Построй кубик 20 мм. Проверь размеры.')[0], 'create_block')
        self.assertIsNone(single_primitive_spec('Построй куб 20 мм со сквозным отверстием Ø6.'))

    def test_unpositioned_rod_end_sphere_asks_before_provider_or_cad(self):
        from progress import clarification

        mcp = Mock(mode_instructions='', application_id='fixture',
                   document={'document_id':'fixture','revision':4}, tools=[])
        agent = ApiAgent({'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'},
                         Mock(),Mock(),mcp=mcp)
        with patch('backend.urllib.request.urlopen') as provider:
            _,text = agent.run('Сделай шар на конце стержня.',[],threading.Event(),require_execution=True)
        self.assertTrue(clarification(text))
        for expected in ('диаметр','координаты центра','объединить'):
            self.assertIn(expected,text)
        provider.assert_not_called()
        mcp.call.assert_not_called()

    def test_cube_bore_clarification_preserves_placement(self):
        from api_tool_profiles import cube_bore_after_answer, rectangular_bore_spec

        bare = cube_bore_after_answer('Сделай кубик 40 мм и сквозное отверстие.', '8 мм')
        self.assertEqual(rectangular_bore_spec(bare), ([40, 40, 40], [0, 0, 0], 'Z', 8, None))

        axial = cube_bore_after_answer(
            'Построй куб 40 мм со сквозным отверстием по центру по оси Y', 'Диаметр 8 мм')
        self.assertEqual(rectangular_bore_spec(axial), ([40, 40, 40], [0, 0, 0], 'Y', 8, None))

        for tail in ('не по центру', 'из боковой грани', 'и выпусти чертёж'):
            with self.subTest(tail=tail):
                self.assertIsNone(cube_bore_after_answer(
                    f'Построй куб 40 мм со сквозным отверстием {tail}', '8 мм'))

    def test_followup_sends_one_copy_of_each_identical_attachment(self):
        original={'type':'image_url','image_url':{'url':'data:image/png;base64,AQID'}}
        separate={'type':'image_url','image_url':{'url':'data:image/png;base64,AQIE'}}
        detail={**original,'image_url':{**original['image_url'],'detail':'high'}}
        first={'role':'user','content':[{'type':'text','text':'Построй модель'},original,separate,detail]}
        tool={'role':'assistant','content':None,'reasoning_content':'provider reasoning',
              'tool_calls':[{'id':'receipt','type':'function','function':{'name':'tflex_run','arguments':'{}'}}]}
        receipt={'role':'tool','tool_call_id':'receipt','content':'Квитанция записи и актуальная ревизия'}
        last={'role':'user','content':[{'type':'text','text':'Подтверждаю размер'},original]}
        history=[first,tool,receipt,last]
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=Mock(mode_instructions='',application_id='fixture'))
        with patch.object(agent,'read_provider_response',return_value=({'content':'Готово'},None)) as wire:
            agent.request_completion(history,[],threading.Event())
        system,*messages=json.loads(wire.call_args.args[0].data)['messages']
        from chat_system_rules import CHAT_SYSTEM_RULES
        self.assertEqual(system,{'role':'system','content':CHAT_SYSTEM_RULES})
        self.assertEqual(messages[0]['content'][0],first['content'][0])
        self.assertEqual(messages[0]['content'][1]['type'],'text')
        self.assertEqual(messages[0]['content'][2:], [separate,detail])
        self.assertEqual(messages[1:],[tool,receipt,last])
        self.assertEqual(history[0]['content'][1],original)

    def test_native_preview_is_visual_content_for_vision_api(self):
        preview = {'name':'tflex_preview_model','inputSchema':{'type':'object'},
                   'annotations':{'readOnlyHint':True}}
        measure = {**preview,'name':'tflex_measure'}
        image = {'type':'image','mimeType':'image/png','data':'iVBORw0KGgo='}
        doc = {'document_id':'test-part','revision':7}
        for text_only in (False,True):
            with self.subTest(text_only=text_only):
                name = measure['name'] if text_only else preview['name']
                args = {} if text_only else {'document_id':doc['document_id'],'expected_revision':7,'view':'top'}
                evidence = {'status':'succeeded',**(
                    {'measurement':{'size_mm':[20,10,5]}} if text_only else {**doc,'view':'top'})}
                mcp = Mock(tools=[preview,measure],document=doc,application_id='fixture',mode_instructions='')
                mcp.call.return_value = {'structuredContent':evidence,'content':[] if text_only else [image]}
                settings = {'url':'http://127.0.0.1:11434/v1','model':'fixture','drawing_text_only':text_only}
                agent = ApiAgent(settings,Mock(),Mock(),mcp=mcp)
                with patch('backend.urllib.request.urlopen',side_effect=[
                    reply({'role':'assistant','tool_calls':[{'id':'view','type':'function',
                           'function':{'name':name,'arguments':json.dumps(args)}}]}),
                    reply({'role':'assistant','content':'Done'}),
                ]) as provider:
                    agent.run('Check open 3D model',[],threading.Event())
                first,second = (json.loads(call.args[0].data) for call in provider.call_args_list)
                offered = {tool['function']['name'] for tool in first['tools']}
                self.assertIn(name,offered)
                self.assertEqual(preview['name'] in offered,not text_only)
                mcp.call.assert_called_once_with('tools/call',{'name':name,'arguments':args})
                messages = second['messages']
                receipt = next(message for message in messages if message['role']=='tool')
                self.assertEqual(json.loads(receipt['content']),evidence)
                images = [part for message in messages if isinstance(message.get('content'),list)
                          for part in message['content'] if part['type']=='image_url']
                expected = [] if text_only else [
                    {'type':'image_url','image_url':{'url':'data:image/png;base64,'+image['data']}}]
                self.assertEqual(images,expected)

    def test_context_limit_retries_with_current_snapshot_and_original_write_receipt(self):
        mcp=Mock(mode_instructions='',application_id='fixture')
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)

        def call(identifier,name):
            return {'role':'assistant','content':None,'tool_calls':[{'id':identifier,'type':'function',
                    'function':{'name':name,'arguments':'{}'}}]}

        def snapshot(identifier,revision):
            return {'role':'tool','tool_call_id':identifier,'content':json.dumps({
                'status':'succeeded','document':{'document_id':'doc','revision':revision},
                'operations':[{'name':'block','ref':{'revision':revision}}]})}

        old=snapshot('read-before',4)
        current=snapshot('read-after',7)
        receipt={'role':'tool','tool_call_id':'write','content':'Квитанция CAD, UUID исходной записи'}
        history=[{'role':'user','content':'Построй и проверь деталь'},call('read-before','tflex_get_context'),old,
                 call('write','tflex_run'),receipt,call('read-after','tflex_get_context'),current]
        from backend import ProviderContextLimit

        def context_failure():
            return HTTPError('https://example.com/v1',400,'Bad Request',{},io.BytesIO(json.dumps({
                'error':{'code':'context_length_exceeded'}}).encode()))

        done={'role':'assistant','content':'Проверено'}
        with patch('backend.urllib.request.urlopen',side_effect=[
                context_failure(),reply(done),reply(done),context_failure()]) as sender:
            agent.request_completion(history,[],threading.Event())
            agent.request_completion(history,[],threading.Event())
            with self.assertRaises(ProviderContextLimit):
                agent.request_completion(history,[],threading.Event())
        self.assertEqual(sender.call_count,4)
        sent=[json.loads(attempt.args[0].data)['messages'] for attempt in sender.call_args_list]
        from chat_system_rules import CHAT_SYSTEM_RULES
        for attempt in sent:
            self.assertEqual(attempt[0],{'role':'system','content':CHAT_SYSTEM_RULES})
        sent=[attempt[1:] for attempt in sent]
        self.assertEqual(sent[0],history)
        for retry in sent[1:]:
            self.assertEqual(retry[:2],history[:2])
            self.assertEqual(retry[3:],history[3:])
            self.assertEqual(retry[2]['tool_call_id'],'read-before')
            self.assertEqual(json.loads(retry[2]['content'])['status'],'superseded_context')
        self.assertIn('operations',json.loads(history[2]['content']))
        mcp.call.assert_not_called()

    def test_unspecified_bore_asks_for_position_and_depth_without_cad_or_model(self):
        mcp=Mock(tools=[],mode_instructions='',application_id='fixture',document=None)
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        with patch.object(agent,'request_completion') as provider:
            _,text=agent.run('Сделай отверстие 6 мм.',[],threading.Event(),require_execution=True)
        self.assertIn('[УТОЧНЕНИЕ]',text)
        self.assertIn('сквозное или глухое',text)
        mcp.call.assert_not_called()
        provider.assert_not_called()

    def test_explicit_top_center_blind_bore_preserves_axis_depth_and_single_intent(self):
        from api_tool_profiles import block_center_blind_bore_spec
        from backend import centered_bore_checks

        prompt = 'Сделай глухое цилиндрическое отверстие Ø6 мм, глубиной 9 мм от верхней грани, по центру заготовки.'
        axis,entry,steps=block_center_blind_bore_spec(prompt)
        self.assertEqual((axis,entry,steps),('Z',None,[(6,9)]))
        checks=centered_bore_checks([-20,-15,-5],[20,15,5],axis,steps)[0]['checks']
        self.assertEqual(checks[0]['expected']['axial_span_mm'],[-4,5])
        self.assertFalse(checks[0]['expected']['void_below'])
        self.assertEqual(checks[1]['expected']['min_mm'],[-3,-3,-4])
        for other in (prompt.replace('верхней','нижней'),prompt.replace('по центру','сбоку'),
                      prompt+' Затем построй ещё одно отверстие.',prompt.replace('Ø6','Ø0')):
            with self.subTest(other=other):
                self.assertIsNone(block_center_blind_bore_spec(other))

    def test_centered_through_bore_requires_explicit_axis_and_single_intent(self):
        prompt = 'В уже открытой заготовке сделай сквозное отверстие Ø8,5 по центру вдоль оси Z'
        self.assertEqual(centered_through_bore_spec(prompt+'. Проверь геометрию и оставь деталь открытой.'),
                         ('Z', None, [(8.5, None)]))
        self.assertEqual(centered_through_bore_spec(
            'Просверли сквозное отверстие Ø6 мм по оси Z через центр этой детали.'),
            ('Z', None, [(6, None)]))
        for other in (prompt+'. Сохрани GRB.', prompt.replace('по центру', 'со смещением 4 мм'),
                      prompt.replace(' вдоль оси Z', ''), prompt.replace('сквозное', 'глухое')):
            with self.subTest(other=other):
                self.assertIsNone(centered_through_bore_spec(other))

    def test_centered_through_bore_checks_the_axis_and_both_ends(self):
        cylinder = {'cylinder_axis':[0,0,1], 'min_mm':[-5,-4,2], 'max_mm':[5,6,12],
                    'cylinder_diameter_mm':10}
        steps = [(8,None)]
        self.assertIsNone(cylinder_entry([cylinder], 'Y', None, steps))
        self.assertIsNone(cylinder_entry([cylinder], 'Z', None, [(10,None)]))
        self.assertIs(cylinder_entry([cylinder], 'Z', None, steps), cylinder)
        self.assertEqual(centered_bore_features(cylinder,'Z',steps)[1]['checks'], [
            {'kind':'bore_axis','expected':{'axis':'Z','center_uv_mm':[0,1],'diameter_mm':8,
             'axial_span_mm':[2,12],'void_below':True,'void_above':True}},
        ])

    def test_qwen_stream_accepts_null_tool_calls_before_split_native_call(self):
        chunks = [
            {'choices': [{'delta': {'reasoning_content': 'hidden', 'tool_calls': None}}]},
            {'choices': [{'delta': {'content': 'Проверяю', 'tool_calls': None}}]},
            {'choices': [{'delta': {'tool_calls': [{'index': 0, 'id': 'call-1',
                'function': {'name': 'tflex_get_context', 'arguments': '{'}}]}}]},
            {'choices': [{'delta': {'tool_calls': [{'index': 0,
                'function': {'arguments': '}'}}]}}]},
            {'choices': [], 'usage': {'prompt_tokens': 18, 'completion_tokens': 7}},
        ]
        stream = ''.join('data: '+json.dumps(chunk)+'\n\n' for chunk in chunks) + 'data: [DONE]\n\n'
        response = io.BytesIO(stream.encode('utf-8'))
        response.headers = {'Content-Type': 'text/event-stream'}
        emit = Mock()
        message, usage = api_response(response, emit, 'api-1')
        self.assertEqual(message['content'], 'Проверяю')
        self.assertEqual(message['tool_calls'], [{'id': 'call-1', 'type': 'function',
            'function': {'name': 'tflex_get_context', 'arguments': '{}'}}])
        self.assertEqual(usage, {'prompt_tokens': 18, 'completion_tokens': 7})
        self.assertEqual(emit.call_count, 1)
        self.assertEqual(emit.call_args.args[0]['text'], 'Проверяю')

    def test_provider_event_can_span_several_sse_data_lines(self):
        stream = ('event: message\r\n'
                  'data: {"choices": [\r\n'
                  'data: {"delta": {"content": "Готово"}, "finish_reason": "stop"}\r\n'
                  'data: ]}\r\n\r\n'
                  'data: [DONE]\r\n')
        response = io.BytesIO(stream.encode('utf-8'))
        response.headers = {'Content-Type': 'text/event-stream'}
        self.assertEqual(api_response(response, Mock(), 'api-1')[0]['content'],'Готово')

    def test_model_cannot_supply_two_values_for_one_native_argument(self):
        arguments = '{"id":"create_cylinder","args":{"diameter_mm":6,"diameter_mm":10}}'
        call = {'id':'call-1','function':{'name':'tflex_run','arguments':arguments}}
        message = {'role':'assistant','tool_calls':[call]}
        frames = [{'choices':[{'index':0,'delta':{'tool_calls':[{**call,'index':0}]},
                              'finish_reason':'tool_calls'}]}]
        stream = ''.join('data: '+json.dumps(frame)+'\n\n' for frame in frames)
        sse = io.BytesIO((stream+'data: [DONE]\n\n').encode())
        sse.headers = {'Content-Type':'text/event-stream'}
        for response in (reply(message),sse):
            with self.assertRaisesRegex(ValueError,'неверные аргументы'):
                api_response(response,Mock(),'api-1',preserve_reasoning=True)

    def test_terminal_tool_calls_status_requires_actual_calls_for_every_model(self):
        chunk = {'choices':[{'delta':{'content':'Готово'},'finish_reason':'tool_calls'}]}
        response = io.BytesIO(('data: '+json.dumps(chunk)+'\n\ndata: [DONE]\n\n').encode())
        response.headers = {'Content-Type':'text/event-stream'}
        with self.assertRaisesRegex(ValueError,'без сообщения или полного вызова'):
            api_response(response,Mock(),'api-1')

    def test_unterminated_stream_cannot_dispatch_even_valid_json(self):
        chunk = {'choices': [{'delta': {'tool_calls': [{'index': 0, 'id': 'call-1',
            'function': {'name': 'tflex_run', 'arguments': '{}'}}]}}]}
        response = io.BytesIO(('data: '+json.dumps(chunk)+'\n\n').encode())
        response.headers = {'Content-Type': 'text/event-stream'}
        with self.assertRaisesRegex(ValueError, 'оборвался'):
            api_response(response, Mock(), 'api-1')

    def test_stream_error_invalidates_a_complete_looking_tool_call(self):
        call = {'index':0,'id':'rejected','function':{'name':'tflex_run','arguments':'{}'}}
        chunk = {'choices':[{'delta':{'tool_calls':[call]},'finish_reason':'tool_calls'}]}
        for error in ('event: error\ndata: {"status": 503}\n\n',
                      'data: {"error":{"code":"overloaded_error"}}\n\n',
                      'data: {"choices":[{"finish_reason":"error"}]}\n\n'):
            with self.subTest(error=error):
                response = io.BytesIO(('data: '+json.dumps(chunk)+'\n\n'+error+'data: [DONE]\n\n').encode())
                response.headers = {'Content-Type':'text/event-stream'}
                with self.assertRaisesRegex(ValueError,'Провайдер прервал ответ'):
                    api_response(response,Mock(),'api-1',preserve_reasoning=True)

    def test_transient_stream_error_retries_provider_without_dispatching_any_call(self):
        mcp = Mock(tools=[{'name':'tflex_run','inputSchema':{'type':'object'},
                           'annotations':{'readOnlyHint':False}}],
                   application_id='fixture', mode_instructions='')
        emit = Mock()
        cancellation = Mock()
        cancellation.is_set.return_value = False
        cancellation.wait.return_value = False
        agent = ApiAgent({'model':'Shokin','url':'https://example.com/v1'},Mock(),Mock(),mcp=mcp,emit=emit)
        chunk = {'choices':[{'delta':{'content':'Готово','tool_calls':[{'index':0,'id':'unsafe',
            'function':{'name':'tflex_run','arguments':'{}'}}]}}]}
        data = 'data: '+json.dumps(chunk)+'\n\nevent: error\ndata: {"status":503}\n\ndata: [DONE]\n\n'
        response = io.BytesIO(data.encode())
        response.headers = {'Content-Type':'text/event-stream'}
        with patch('backend.urllib.request.urlopen',side_effect=[
            response,reply({'role':'assistant','content':'[УТОЧНЕНИЕ] Какой размер?'})
        ]) as provider:
            _,message = agent.run('Построй модель',[],cancellation,require_execution=True)
        self.assertEqual(provider.call_count,2)
        self.assertIn('Какой размер',message)
        self.assertIn('message_superseded',[event.args[0]['type'] for event in emit.call_args_list])
        mcp.call.assert_not_called()

    def test_non_stream_error_is_reported_without_echoing_provider_payload(self):
        response = io.BytesIO(b'{"error":{"type":"authentication_error","message":"private-provider-details"}}')
        response.headers = {'Content-Type':'application/json'}
        with self.assertRaisesRegex(ValueError,'Проверьте подключение') as caught:
            api_response(response,Mock(),'api-1')
        self.assertNotIn('private-provider-details',str(caught.exception))

    def test_completed_stream_accepts_finish_reason_without_done_marker(self):
        chunk = {'choices': [{'delta': {'content': 'Готово'}, 'finish_reason': 'stop'}]}
        response = io.BytesIO(('data: '+json.dumps(chunk)+'\n\n').encode())
        response.headers = {'Content-Type': 'text/event-stream'}
        message, _ = api_response(response, Mock(), 'api-1')
        self.assertEqual(message['content'], 'Готово')

    def test_canonical_qwen_flash_next_id_uses_compact_profile(self):
        self.assertTrue(use_compact_api_profile({
            'model': 'Qwen/Qwen3.8-Flash-Next', 'url': 'https://example.com/v1',
        }))

    def test_flash_tool_turn_preserves_provider_reasoning_only_in_next_wire_request(self):
        for field in ('reasoning_content','reasoning'):
            with self.subTest(field=field):
                mcp = Mock(tools=[{'name':'tflex_get_context','inputSchema':{'type':'object'},
                                   'annotations':{'readOnlyHint':True}}],
                           application_id='fixture',mode_instructions='')
                mcp.call.return_value = {'structuredContent':{'status':'succeeded'}}
                emit, log = Mock(),Mock()
                agent = ApiAgent({'model':'Qwen/Qwen3.8-Flash-Next-FP8','url':'https://example.com/v1'},
                                 Mock(),log,mcp=mcp,emit=emit)
                calls = [
                    {'delta':{field:'internal ', 'tool_calls':None}},
                    {'delta':{field:'continuity'}},
                    {'delta':{'tool_calls':[{'index':0,'id':'ctx','function':{
                        'name':'tflex_get_context','arguments':'{}'}}]},'finish_reason':'tool_calls'},
                ]
                data = ''.join('data: '+json.dumps({'choices':[chunk]})+'\n\n' for chunk in calls)
                first = io.BytesIO((data+'data: [DONE]\n\n').encode())
                first.headers = {'Content-Type':'text/event-stream'}
                with patch('backend.urllib.request.urlopen',side_effect=[
                        first,reply({'role':'assistant','content':'Готово'})
                ]) as provider:
                    agent.run('Проверь контекст',[],threading.Event())
                sent = json.loads(provider.call_args_list[1].args[0].data)['messages']
                self.assertEqual(sent[-2][field],'internal continuity')
                self.assertEqual(sent[-2]['tool_calls'][0]['id'],'ctx')
                self.assertEqual(sent[-1]['tool_call_id'],'ctx')
                self.assertNotIn('internal continuity',repr(emit.call_args_list))
                self.assertNotIn('internal continuity',repr(log.call_args_list))
                mcp.call.assert_called_once()

    def test_flash_reasoning_only_completion_retries_without_cad(self):
        agent = ApiAgent({'model':'Shokin','url':'https://example.com/v1'},Mock(),Mock())
        cancellation = Mock()
        cancellation.is_set.return_value = False
        cancellation.wait.return_value = False
        first = reply({'role':'assistant','content':None,'reasoning_content':'only reasoning'})
        with patch('backend.urllib.request.urlopen',side_effect=[
                first,reply({'role':'assistant','content':'Готово'})]) as provider:
            self.assertEqual(agent.request_completion([],[],cancellation)[1]['content'],'Готово')
        self.assertEqual(provider.call_args_list[0].args[0].data,provider.call_args_list[1].args[0].data)
        cancellation.wait.assert_called_once_with(1)

    def test_transient_http_failure_retries_only_provider_request(self):
        agent = ApiAgent({'model': 'Shokin', 'url': 'https://example.com/v1'}, Mock(), Mock())
        cancelled = Mock()
        cancelled.is_set.return_value = False
        cancelled.wait.return_value = False
        limited = HTTPError('https://example.com/v1', 429, 'Rate limited', {'Retry-After': '2'}, None)
        with patch('backend.urllib.request.urlopen', side_effect=[
                limited, reply({'role': 'assistant', 'content': 'Продолжаю'})]) as provider:
            item, message = agent.request_completion([], [], cancelled)
        self.assertEqual(item, 'api-2')
        self.assertEqual(message['content'], 'Продолжаю')
        cancelled.wait.assert_called_once_with(2)
        self.assertEqual(provider.call_count, 2)

    def test_retry_after_http_dates_are_bounded_and_respect_provider_status(self):
        from email.utils import formatdate
        from backend import provider_retry_delay

        now=1_800_000_000
        samples=[
            (503,formatdate(now+2,usegmt=True),0,2),
            (429,formatdate(now-3,usegmt=True),0,0),
            (429,formatdate(now+45,usegmt=True),0,None),
            (429,'00002',0,2),
            (429,'not a date',0,None),
            (503,'2',2,None),
            (401,'2',0,None),
            (500,'',1,2),
            (408,'',0,1),
        ]
        with patch('backend.time.time',return_value=now):
            for status,hint,retry,expected in samples:
                with self.subTest(status=status,hint=hint,retry=retry):
                    error=HTTPError('https://example.com/v1',status,'Test',{'Retry-After':hint},None)
                    self.assertEqual(provider_retry_delay(error,retry),expected)

    def test_remote_and_known_local_families(self):
        profiles = (
            ('https://provider.example/v1', 'qwen3.5:9b', False),
            ('https://provider.example/v1', 'Shokin', True),
            ('https://provider.example/v1', 'Qwen3.8 Flash Next', True),
            ('https://provider.example/v1', 'other-shokin', False),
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
            {'jsonrpc': '2.0', 'id': 3, 'method': 'tools/call', 'params': {
                'name': 'tflex_describe_operations', 'arguments': {'ids': ['create_cylinder', 'boolean']},
            }},
            {'jsonrpc':'2.0','id':4,'method':'tools/call','params':{
                'name':'tflex_describe_operations','arguments':{'ids':['PrismaticBlock','GeometryInvented']},
            }},
            {'jsonrpc':'2.0','id':5,'method':'tools/call','params':{
                'name':'tflex_describe_operations','arguments':{'ids':['PrismaticBlock']},
            }},
            {'jsonrpc':'2.0','id':6,'method':'tools/call','params':{
                'name':'tflex_describe_operations','arguments':{'ids':['loft_profiles']},
            }},
        ]
        result = subprocess.run([installed_node(), str(ROOT / 'mcp' / 'engineer-server.mjs')],
                                input=''.join(json.dumps(call) + '\n' for call in calls),
                                capture_output=True, encoding='utf-8', timeout=20, check=True)
        replies = {value['id']: value['result'] for value in map(json.loads, result.stdout.splitlines())}
        cls.tools = replies[1]['tools']
        cls.route_result = replies[2]
        cls.described_operations = replies[3]
        cls.catalog_recovery = replies[4],replies[5]
        cls.described_loft = replies[6]

    def test_scoped_text_verification_prefers_one_native_tool_and_recovers_to_read_only(self):
        document={'document_id':'part','revision':7}
        mcp=Mock(tools=self.tools,document=document,mode_instructions='',application_id='fixture',
                 construction_passports={})
        mcp.call.return_value={'structuredContent':{'status':'succeeded','document':document,'operations':[]}}
        agent=ApiAgent({'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs',
                        'mcp_mode':'Codemode'},Mock(),Mock(),mcp=mcp)
        agent.request_completion=Mock(side_effect=[
            ('api-1',{'role':'assistant','content':'Геометрия выглядит правильно.'}),
            ('api-2',{'role':'assistant','content':'Нужны дополнительные исходные данные для проверки.'}),
        ])
        prompt='Проверь, что в открытой детали сквозное отверстие Ø6 мм.'
        _,text=agent.run(prompt,[],threading.Event())
        self.assertIn('Нужны дополнительные',text)
        first,second=agent.request_completion.call_args_list
        self.assertEqual(first.kwargs,{'exact_tool':True})
        self.assertEqual([tool['function']['name'] for tool in first.args[1]],['tflex_verify_model_features'])
        self.assertEqual([message['role'] for message in first.args[0]],['system','user'])
        self.assertIn('редакция 7',first.args[0][0]['content'])
        tools={tool['function']['name'] for tool in second.args[1]}
        self.assertIn('tflex_get_context',tools)
        self.assertNotIn('tflex_run',tools)
        self.assertNotIn('tflex_codemode_execute',tools)
        self.assertEqual([call.args[1]['name'] for call in mcp.call.call_args_list],['tflex_get_context'])

    def test_mcp_schema_lookup_resolves_alias_and_separates_unknown_names(self):
        mixed, single = self.catalog_recovery
        self.assertFalse(mixed['isError'])
        data = mixed['structuredContent']
        self.assertEqual([operation['id'] for operation in data['operations']],['create_block'])
        self.assertEqual(data['unknown_operation_ids'],['GeometryInvented'])
        self.assertFalse(single['isError'])
        self.assertEqual(single['structuredContent']['operations'][0]['id'],'create_block')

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

    def test_full_profile_offers_only_passport_tools_during_passport_preparation(self):
        names = {tool['name'] for tool in completion_tools(self.tools, False, passport_only=True)}
        self.assertEqual(names, {'tflex_get_drawing_passport','tflex_save_drawing_passport',
                                 'tflex_drawing_passport_fragments','tflex_read_drawing_region_ocr','tflex_read_drawing_strokes',
                                 'tflex_ocr_with_model','tflex_ocr_commit','tflex_check_drawing_requirements'})
        attached = {tool['name'] for tool in completion_tools(self.tools,True,has_attachments=True)}
        self.assertTrue({'tflex_ocr_with_model','tflex_ocr_commit'} <= attached)

    def test_text_only_passport_sends_no_cad_or_image_tools(self):
        mcp = Mock(tools=self.tools, application_id='fixture',
                   mode_instructions='Full CAD and recipe guidance',
                   passport_only=True, save_only=False)
        agent = ApiAgent({'url':'http://127.0.0.1:11434/v1','model':'qwen2.5-coder:latest',
                          'drawing_text_only':True}, Mock(), Mock(), mcp=mcp)
        with patch('backend.urllib.request.urlopen', return_value=reply(
                {'role':'assistant','content':'Не хватает данных о видах'})) as provider:
            agent.run('Проверь паспорт', [], threading.Event())
        request = json.loads(provider.call_args.args[0].data)
        self.assertEqual({tool['function']['name'] for tool in request['tools']},
                         {'tflex_get_drawing_passport','tflex_save_drawing_passport',
                          'tflex_read_drawing_region_ocr','tflex_read_drawing_strokes','tflex_check_drawing_requirements'})
        system = request['messages'][0]['content']
        self.assertIn('Кандидат OCR сам по себе не подтверждает размер', system)
        self.assertNotIn('Full CAD and recipe guidance', system)

    def test_passport_phase_exposes_only_existing_revision_fields(self):
        from api_tool_profiles import PASSPORT_UPDATE_FIELDS
        fields = (*PASSPORT_UPDATE_FIELDS,'image_path','allow_assumptions')
        native = {'name':'tflex_save_drawing_passport',
                  'inputSchema':{'type':'object','properties':{key:{} for key in fields}}}
        projected, = completion_tools([native],True,passport_only=True)
        self.assertEqual(tuple(projected['inputSchema']['properties']),PASSPORT_UPDATE_FIELDS)
        self.assertEqual(tuple(projected['inputSchema']['required']),PASSPORT_UPDATE_FIELDS)
        self.assertIn('image_path',native['inputSchema']['properties'])

    def test_incomplete_passport_write_stays_out_of_mcp(self):
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='', passport_only=True)
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        call = {'id':'save','function':{'name':'tflex_save_drawing_passport',
                'arguments':'{"drawing_id":"bracket","expected_revision":2,"candidate_ids":["d1"]}'}}
        agent.request_completion = Mock(side_effect=[
            ('first',{'role':'assistant','tool_calls':[call]}), ('second',{'role':'assistant','content':'Недостаточно данных.'}),
        ])
        agent.run('Подготовь паспорт',[],threading.Event())
        mcp.call.assert_not_called()
        self.assertIn('features, passport',agent.messages[-2]['content'])

    def test_nested_passport_errors_are_reported_before_saving(self):
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='', passport_only=True)
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        feature = {'id':'line_1','label':'Видимый контур',
                   'parameters':{'thickness':{'status':'ambiguous'}}}
        args = {'drawing_id':'6e9ab760-66e3-47eb-9729-1e35c06d0c21','expected_revision':1,
                'candidate_ids':['d1'],'features':[feature],'passport':{}}

        def response(identifier, payload):
            return (identifier, {'role':'assistant','tool_calls':[{'id':identifier,
                'function':{'name':'tflex_save_drawing_passport','arguments':json.dumps(payload)}}]})

        malformed = {**args,'features':[{**feature,'required':['thickness'],
                     'parameters':{**feature['parameters'],'unit':'mm'}}]}
        corrected = {**args,'features':[{**feature,'required':['thickness']}],
                     'passport':{'views':[],'steps':[],'gaps':[]}}
        mcp.call.return_value = {'structuredContent':{'drawing_id':args['drawing_id'],'revision':2}}
        agent.request_completion = Mock(side_effect=[
            response('missing',args), response('misplaced',malformed),
            response('valid',corrected), ('done',{'role':'assistant','content':'Черновик записан.'})
        ])
        self.assertEqual(agent.run('Подготовь паспорт',[],threading.Event()),('done','Черновик записан.'))
        feedback = {item['tool_call_id']: item['content'] for item in agent.messages if item['role']=='tool'}
        self.assertIn('Паспорт.features[0] — обязательные поля: required',feedback['missing'])
        self.assertIn('Паспорт.features[0].parameters.unit должен быть объектом',feedback['misplaced'])
        mcp.call.assert_called_once_with('tools/call',{'name':'tflex_save_drawing_passport','arguments':corrected})

    def test_quick_passport_counts_wire_requests_across_helpers(self):
        from backend import FAST_PASSPORT_GUIDANCE, InitialPassportRequests, PassportDraftBlocked

        agent=ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock())
        messages=[{'role':'system','content':FAST_PASSPORT_GUIDANCE},
                  {'role':'user','content':'Первичный паспорт'}]
        budget=InitialPassportRequests(threading.Event())
        draft={'type':'function','function':{'name':'drawing_passport_compact_draft',
                                             'description':'Draft','parameters':{'type':'object'}}}
        with patch.object(agent,'read_provider_response',
                          return_value=({'role':'assistant','content':'готово'},None)) as provider:
            agent.request_completion(messages,[draft],budget)
            agent.request_completion(messages,[draft],budget)
            with self.assertRaises(PassportDraftBlocked):
                agent.request_completion(messages,[draft],budget)
        self.assertEqual(provider.call_count,2)
        body=json.loads(provider.call_args.args[0].data)
        self.assertEqual(body['chat_template_kwargs'],{'enable_thinking':False})
        self.assertEqual(body['max_tokens'],32768)

    def test_vision_pass_deadlines_and_inspection_limit_preserve_user_cancellation(self):
        from backend import PassportPassExhausted, VisionPassportPass

        now=[100.0]
        cancelled=threading.Event()
        with patch('backend.time.monotonic',side_effect=lambda:now[0]):
            budget=VisionPassportPass()
            window=budget.start_request(cancelled)
            self.assertEqual(window.deadline,175)
            self.assertFalse(window.is_set())
            now[0]=175
            self.assertTrue(window.is_set())
            self.assertFalse(cancelled.is_set())
            final_window=budget.start_request(cancelled)
            self.assertEqual(final_window.deadline,220)
            tool='tflex_read_drawing_region_ocr'
            for index in range(8):
                args={'box':[index,0,2,2]}
                self.assertTrue(budget.allow_inspection(tool,args))
                self.assertFalse(budget.allow_inspection(tool,args))
            self.assertFalse(budget.allow_inspection(tool,{'box':[8,0,2,2]}))
            for _ in range(4):
                budget.start_request(cancelled)
            with self.assertRaisesRegex(PassportPassExhausted,'provider_rounds'):
                budget.start_request(cancelled)
            now[0]=220
            with self.assertRaisesRegex(PassportPassExhausted,'time_budget'):
                budget.before_write()

    def test_fast_vision_pass_follows_new_evidence_without_total_deadline(self):
        from backend import PassportPassExhausted, VisionPassportPass
        from progress import PASSPORT_SAVE

        cancelled = threading.Event()
        with patch('backend.time.monotonic', side_effect=[100, 230, 280, 325]):
            review = VisionPassportPass(round_limit=2, evidence_driven=True)
            self.assertEqual(review.start_request(cancelled).deadline, 175)
            tool = 'tflex_read_drawing_region_ocr'
            region = {'drawing_id': 'sheet', 'box': [10, 20, 80, 100], 'revision': 1, 'reading': 'digits'}
            self.assertTrue(review.allow_inspection(tool, region))
            self.assertFalse(review.allow_inspection(tool, {**region, 'revision': 2, 'box': [11, 20, 80, 100]}))
            ocr = {'candidates': [{'text': '68', 'box': [15, 25, 9, 10]}]}
            review.record_evidence(tool, {'ocr': ocr, 'elapsed_ms': 20})
            self.assertEqual(review.start_request(cancelled).deadline, 305)
            review.record_evidence(PASSPORT_SAVE, {'body': {'features': [{'id': 'mounts',
                'parameters': {'center_spacing': {'status': 'confirmed', 'value': 68}}}]}})
            self.assertEqual(review.start_request(cancelled).deadline, 355)
            review.record_evidence(tool, {'ocr': {**ocr, 'elapsed_ms': 15}})
            with self.assertRaisesRegex(PassportPassExhausted, 'no_new_evidence'):
                review.start_request(cancelled)

    def test_quick_passport_keeps_two_request_limit_even_with_new_evidence(self):
        from backend import PassportPassExhausted, VisionPassportPass

        cancelled=threading.Event()
        review=VisionPassportPass(round_limit=2,evidence_driven=True,limit_requests=True)
        self.assertEqual(review.remaining_requests,2)
        review.start_request(cancelled)
        tool='tflex_read_drawing_region_ocr'
        review.record_evidence(tool,{'ocr':{'candidates':[{'text':'Ø12'}]}})
        review.start_request(cancelled)
        review.record_evidence(tool,{'ocr':{'candidates':[{'text':'Ø10'}]}})
        self.assertEqual(review.remaining_requests,0)
        with self.assertRaisesRegex(PassportPassExhausted,'provider_rounds'):
            review.start_request(cancelled)

    def test_targeted_review_uses_original_when_attachment_list_includes_label_preview(self):
        from hashlib import sha256
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from PIL import Image
        from backend import VisionPassportPass

        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        box=[8,8,12,12]
        with TemporaryDirectory() as directory:
            source=Path(directory)/'drawing.png'
            preview=Path(directory)/'labels.png'
            Image.new('RGB',(30,30),'white').save(source)
            Image.new('RGB',(30,30),'black').save(preview)
            passport={'drawing_id':drawing_id,'revision':2,
                'source':{'sha256':sha256(source.read_bytes()).hexdigest()},
                'body':{'features':[{'id':'hole_1','parameters':{'diameter':{}}}],
                        'passport':{'views':[{'id':'top'}]}},
                'audit':{'automatic_review':{'targets':[{'box':box,
                    'reasons':[{'reason':'ocr_value_mismatch'}]}]}}}
            crop={'structuredContent':{'box':box},'content':[
                {'type':'image','mimeType':'image/png','data':'fixture'}]}
            region={'structuredContent':{'ocr':{'candidates':[{'text':'12'}]}}}
            responses={'tflex_get_drawing_passport':{'structuredContent':passport},
                       'tflex_drawing_fragment':crop,'tflex_read_drawing_region_ocr':region}
            mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='',passport_only=True,
                     passport_first_look=False)
            mcp.call.side_effect=lambda _method, request: responses[request['name']]
            agent=ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
            with patch.object(agent,'request_completion',side_effect=RuntimeError('mock stop')) as request:
                with self.assertRaisesRegex(RuntimeError,'mock stop'):
                    agent.run('Построй модель по листу',[source,preview],threading.Event(),
                        ready_passport_id=drawing_id,vision_pass=VisionPassportPass(
                            completed_rounds=1,round_limit=2,evidence_driven=True))
            calls=[item.args[1] for item in mcp.call.call_args_list]
            self.assertIn({'name':'tflex_drawing_fragment',
                           'arguments':{'image_path':str(source.resolve()),'box':box}},calls)
            self.assertIn({'name':'tflex_read_drawing_region_ocr',
                           'arguments':{'drawing_id':drawing_id,'revision':2,'box':box,'engine':'tesseract'}},calls)
            self.assertIn('hole_1',request.call_args.args[0][0]['content'])

    def test_saved_visual_review_uses_json_without_tool_calls_and_keeps_revision_on_bad_reply(self):
        from hashlib import sha256
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from backend import ApiAgent, ProviderStreamInterrupted, VisionPassportPass

        with TemporaryDirectory() as directory:
            image=Path(directory)/'sheet.png'
            image.write_bytes(b'fixture')
            record={'drawing_id':'sheet','revision':2,
                    'source':{'sha256':sha256(image.read_bytes()).hexdigest()},
                    'body':{'features':[{'id':'base','view_ids':['plan']}],
                            'passport':{'views':[{'id':'plan','label':'Вид сверху','kind':'view',
                                                   'reviewed':True,'box':[0,0,50,40]}]}}}
            mcp=Mock(tools=[],application_id='fixture',mode_instructions='')
            agent=ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
            review=VisionPassportPass(round_limit=2,completed_rounds=1,evidence_driven=True,limit_requests=True)
            with patch.object(agent,'request_completion',side_effect=ProviderStreamInterrupted('invalid JSON')) as request:
                _,summary=agent.review_saved_visual_passport(record,{'attachment:1':image},review,threading.Event())
            self.assertEqual(request.call_args.args[1],[])
            self.assertEqual(request.call_args.kwargs['response_schema']['name'],'drawing_passport_view_review')
            self.assertEqual(review.remaining_requests,0)
            self.assertIn('текущую редакцию',summary)
            mcp.call.assert_not_called()

            question='Уточните диаметр отверстия отдельно от диаметра болта.'
            record['audit']={'c2cad_rules':[{'questions':[{'question':question},{'question':question}]}]}
            review=VisionPassportPass(round_limit=2,completed_rounds=1,evidence_driven=True,limit_requests=True)
            with patch.object(agent,'request_completion',return_value=('review',{'content':'{"views":[]}'})) as request:
                _,summary=agent.review_saved_visual_passport(record,{'attachment:1':image},review,threading.Event())
            request.assert_called_once()
            self.assertIn('[УТОЧНЕНИЕ] '+question,summary)
            self.assertEqual(summary.count(question),1)
            mcp.call.assert_not_called()

    def test_empty_ocr_and_generated_overlay_do_not_extend_fast_review(self):
        from backend import PassportPassExhausted, VisionPassportPass

        cancelled = threading.Event()
        review = VisionPassportPass(evidence_driven=True)
        review.start_request(cancelled)
        review.record_evidence('tflex_read_drawing_region_ocr', {'ocr': {'candidates': []}})
        review.record_evidence('tflex_drawing_passport_overlay', {}, [{'type': 'image', 'data': 'generated'}])
        with self.assertRaisesRegex(PassportPassExhausted, 'no_new_evidence'):
            review.start_request(cancelled)

    def test_shokin_medium_uses_passport_budget_in_quick_and_auto(self):
        from backend import VisionPassportPass

        agent=ApiAgent({'url':'https://provider.example/v1','model':'shokin-medium'},Mock(),Mock())
        history=[{'role':'user','content':'Сохрани рабочий паспорт'}]
        tools=[{'type':'function','function':{'name':name}} for name in
               ('tflex_save_drawing_passport','tflex_read_drawing_region_ocr')]
        with patch.object(agent,'read_provider_response',return_value=({'content':'Готово'},None)) as wire:
            for rounds in (2,6):
                agent.request_completion(history,tools,VisionPassportPass(round_limit=rounds)
                                         .start_request(threading.Event()))
        for call in wire.call_args_list:
            body=json.loads(call.args[0].data)
            self.assertEqual(body['max_tokens'],32768)
            self.assertEqual(body['chat_template_kwargs'],{'enable_thinking':False})

    def test_quick_vision_returns_saved_partial_passport_before_another_model_request(self):
        from backend import VisionPassportPass

        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='',passport_only=True)
        mcp.call.return_value={'structuredContent':{'drawing_id':drawing_id,'revision':2}}
        agent=ApiAgent({'url':'https://provider.example/v1','model':'shokin-medium'},Mock(),Mock(),mcp=mcp)
        budget=VisionPassportPass(round_limit=2,checkpoint_first_write=True)
        args={'drawing_id':drawing_id,'expected_revision':1,'candidate_ids':[],'features':[],
              'passport':{'views':[],'steps':[],'gaps':[]}}
        message={'role':'assistant','tool_calls':[{'id':'save','function':{
            'name':'tflex_save_drawing_passport','arguments':json.dumps(args)}}]}
        with patch.object(agent,'request_completion',return_value=('save',message)) as wire:
            agent.run('Построй модель по листу',[],threading.Event(),
                      ready_passport_id=drawing_id,vision_pass=budget)
        wire.assert_called_once()
        self.assertEqual(budget.checkpoint_revision,2)

    def test_vision_build_bounds_incomplete_passport_revisions(self):
        from backend import PassportProviderStalled

        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        mcp=Mock(tools=self.tools, application_id='fixture', mode_instructions='', passport_only=True)
        agent=ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        def save_request(index):
            args={'drawing_id':drawing_id,'expected_revision':index,'candidate_ids':[], 'features':[],
                  'passport':{'views':[],'steps':[],'gaps':[]}}
            return str(index),{'role':'assistant','tool_calls':[{'id':str(index),'function':{
                'name':'tflex_save_drawing_passport','arguments':json.dumps(args)}}]}
        mcp.call.return_value={'structuredContent':{'drawing_id':drawing_id,'revision':2}}
        with patch.object(agent,'request_completion',side_effect=[save_request(i) for i in range(1,9)]):
            with self.assertRaises(PassportProviderStalled):
                agent.run('Build from attachment',[],threading.Event(),ready_passport_id=drawing_id)
        self.assertEqual(mcp.call.call_count,3)

    def test_repeated_stale_passport_save_preserves_revision_and_enters_recovery(self):
        from backend import PassportProviderStalled

        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='',passport_only=True)
        mcp.call.return_value={'isError':True,'structuredContent':{'status':'failed','error':{
            'code':'PASSPORT_REVISION_MISMATCH','current_revision':2,'message':'Passport revision changed.',
        }}}
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        args={'drawing_id':'6e9ab760-66e3-47eb-9729-1e35c06d0c21','expected_revision':1,'candidate_ids':[],
              'features':[],'passport':{'views':[],'steps':[],'gaps':[]}}
        calls=[(f'save-{i}',{'role':'assistant','tool_calls':[{'id':f'save-{i}','function':{
            'name':'tflex_save_drawing_passport','arguments':json.dumps(args),
        }}]}) for i in range(2)]
        with patch.object(agent,'request_completion',side_effect=calls) as provider:
            with self.assertRaisesRegex(PassportProviderStalled,'устаревшей ревизии'):
                agent.run('Запиши паспорт детали.',[],threading.Event())
        self.assertEqual(provider.call_count,2)
        self.assertEqual([call.args[1]['arguments']['expected_revision'] for call in mcp.call.call_args_list],[1,1])

    def test_repeated_array_in_passport_parameter_map_leaves_current_revision_untouched(self):
        from backend import PassportProviderStalled
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='', passport_only=True)
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        args={'drawing_id':'6e9ab760-66e3-47eb-9729-1e35c06d0c21','expected_revision':1,
              'candidate_ids':['d1'],'features':[{'id':'hole','label':'Отверстие',
                  'required':['diameter'],'parameters':[{'status':'ambiguous'}]}],
              'passport':{'views':[],'steps':[],'gaps':[]}}

        def attempt(identifier):
            return (identifier,{'role':'assistant','tool_calls':[{'id':identifier,'function':{
                'name':'tflex_save_drawing_passport','arguments':json.dumps(args)}}]})

        agent.request_completion=Mock(side_effect=[attempt('wrong'),attempt('same')])
        with self.assertRaisesRegex(PassportProviderStalled,'повторила неверный формат'):
            agent.run('Подготовь паспорт',[],threading.Event())
        self.assertEqual(agent.request_completion.call_count,2)
        self.assertIn('"parameters":{"diameter":{"status":"ambiguous","unit":"mm"}}',
                      agent.messages[-1]['content'])
        mcp.call.assert_not_called()

    def test_api_request_and_compact_route_dispatch(self):
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='')
        mcp.call.return_value = self.route_result
        agent = ApiAgent({'url': 'https://provider.example/v1', 'model': 'Shokin'},
                         Mock(), Mock(), mcp=mcp)
        args = {'stages': [ROUND_ENDED_ROUTE_EXAMPLE]}
        function = {'name': 'tflex_find_build_routes', 'arguments': json.dumps(args)}
        with patch('backend.urllib.request.urlopen', side_effect=[
                reply({'role': 'assistant', 'tool_calls': [{'id': 'test', 'function': function}]}),
                reply({'role': 'assistant', 'content': 'Готово'}),
        ]) as provider:
            self.assertEqual(agent.run('Построй призму', [], threading.Event()), ('api-2', 'Готово'))
        request = json.loads(provider.call_args_list[0].args[0].data)
        self.assertEqual(request['model'], 'Shokin')
        self.assertIn(COMPACT_SYSTEM, request['messages'][0]['content'])
        self.assertIn('native_mass_properties=false', request['messages'][0]['content'])
        self.assertLess(len(COMPACT_SYSTEM), len(SYSTEM) / 2)
        self.assertEqual([tool['function']['name'] for tool in request['tools']],
                         [tool['name'] for tool in completion_tools(self.tools, True)
                          if tool['name'] not in {'tflex_operation_status','tflex_operation_reconcile'}])
        mcp.call.assert_called_once_with('tools/call', {'name': function['name'], 'arguments': args})

    def test_compact_discovers_native_schema_and_dispatches_through_approval(self):
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='')
        mcp.call.side_effect = [self.described_operations, {'structuredContent':{'status':'succeeded'}}]
        approve = Mock(return_value=True)
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin','confirm_mutations':True},
                         approve, Mock(), mcp=mcp)
        requested = {'ids':['create_cylinder','boolean']}
        cylinder = {'args':{'diameter_mm':10,'height_mm':8}, 'document_id':'fixture',
                    'expected_revision':4, 'operation_id':'8a270026-d8ad-4cf3-a038-c8a07b69e006'}

        def call(name, args):
            return reply({'role':'assistant','tool_calls':[{'id':name,'function':{
                'name':name,'arguments':json.dumps(args)}}]})

        with patch('backend.urllib.request.urlopen', side_effect=[
                call('tflex_describe_operations', requested), call('tflex_op_create_cylinder', cylinder),
                reply({'role':'assistant','content':'Готово'}),
        ]) as provider:
            agent.run('Построй цилиндр', [], threading.Event())
        first, second = [json.loads(request.args[0].data) for request in provider.call_args_list[:2]]
        initial_names = {tool['function']['name'] for tool in first['tools']}
        next_schemas = {tool['function']['name']:tool['function']['parameters'] for tool in second['tools']}
        self.assertNotIn('tflex_op_create_cylinder', initial_names)
        self.assertIn('tflex_op_boolean', next_schemas)
        self.assertNotIn('tflex_run', next_schemas)
        self.assertNotIn('tflex_operation_reconcile', next_schemas)
        guidance = json.loads(second['messages'][-1]['content'])['operations'][0]
        self.assertEqual(guidance['tool_name'], 'tflex_op_create_cylinder')
        self.assertNotIn('inputSchema', guidance)
        native_cylinder, _ = self.described_operations['structuredContent']['operations']
        self.assertEqual(guidance['outputSchema'], native_cylinder['outputSchema'])
        parameters = next_schemas['tflex_op_create_cylinder']
        self.assertNotIn('id', parameters['properties'])
        self.assertEqual(parameters['properties']['args'], native_cylinder['inputSchema'])
        sent = dict(cylinder, id='create_cylinder')
        approve.assert_called_once_with('tflex_run', sent)
        self.assertEqual([request.args[1] for request in mcp.call.call_args_list], [
            {'name':'tflex_describe_operations','arguments':requested},
            {'name':'tflex_run','arguments':sent},
        ])

    def test_local_flash_prescreens_geometry_operations_with_catalogue(self):
        prompt = 'Построй тело по сечениям'
        document = {'document_id':'fixture','revision':4}
        loft = self.described_loft['structuredContent']['operations'][0]
        mcp = Mock(tools=self.tools, document=document, application_id='fixture',
                   mode_instructions='', stage_label=Mock(return_value='Читаю'))
        mcp.call.side_effect = [
            {'structuredContent':{'status':'succeeded','document':document}},
            {'structuredContent':{'status':'succeeded','operations':[
                {'id':'recipe:loft','mutates':True,'group':'recipe'},
                {'id':'list_profiles','mutates':False},
                {'id':'loft_profiles','mutates':True},
                {'id':'loft_profiles','mutates':True},
            ]}},
            self.described_loft,
            {'structuredContent':{'status':'succeeded'}},
        ]
        agent = ApiAgent({'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'},
                         Mock(), Mock(), mcp=mcp)
        args = {'profile_refs':[dict(document,id=10,kind='profile'),dict(document,id=11,kind='profile')]}
        command = {'role':'assistant','tool_calls':[{'id':'build','function':{
            'name':'tflex_op_loft_profiles','arguments':json.dumps(args)}}]}
        with patch('backend.urllib.request.urlopen', side_effect=[
                reply(command),reply({'role':'assistant','content':'Готово'})]) as provider:
            self.assertEqual(agent.run(prompt+'\nСлужебный контекст', [], threading.Event(),
                                       require_execution=True)[1], 'Готово')

        first = json.loads(provider.call_args_list[0].args[0].data)
        offered = {tool['function']['name']:tool['function']['parameters'] for tool in first['tools']}
        self.assertEqual({name for name in offered if name.startswith('tflex_op_')},
                         {'tflex_op_loft_profiles'})
        self.assertEqual(offered['tflex_op_loft_profiles'], loft['inputSchema'])
        self.assertTrue({'tflex_find_operations','tflex_describe_operations'} <= offered.keys())
        self.assertNotIn('tflex_run', offered)
        self.assertIn('Если ни одна схема не подходит', first['messages'][0]['content'])
        trace = [call.args[1] for call in mcp.call.call_args_list]
        self.assertEqual(trace[:3],[
            {'name':'tflex_get_context','arguments':{}},
            {'name':'tflex_find_operations','arguments':{'query':prompt,'limit':5}},
            {'name':'tflex_describe_operations','arguments':{'ids':['loft_profiles']}},
        ])
        self.assertEqual(trace[3]['name'], 'tflex_run')
        native = trace[3]['arguments']
        self.assertEqual((native['id'],native['args'],native['document_id'],native['expected_revision']),
                         ('loft_profiles',args,'fixture',4))

    def test_local_focused_edit_reuses_the_confirmed_operation_refs_for_first_selection(self):
        document={'document_id':'fixture','revision':4}
        refs=[dict(document,kind='operation',id=i) for i in (10,11)]
        operations=[{'ref':ref,'type':kind,'top_level':i==0}
                    for i,(ref,kind) in enumerate(zip(refs,('BooleanOperation','LinearArrayOperation')))]
        ids=['test_edit_linear_bore_array','test_move_plate_bore']
        mcp=Mock(tools=self.tools,document=document,application_id='fixture',mode_instructions='')
        mcp.call.side_effect=[
            {'structuredContent':{'status':'succeeded','document':document,'operations':operations}},
            {'structuredContent':{'status':'succeeded','operations':[{'id':name,'mutates':True} for name in ids]}},
            {'structuredContent':{'status':'succeeded','operations':[{
                'id':name,'mutates':True,'reachable_via':'run','inputSchema':{'type':'object','properties':{}},
            } for name in ids]}},
        ]
        agent=ApiAgent({'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'},Mock(),Mock(),mcp=mcp)
        prompt='Измени существующий массив сквозных отверстий по X.'
        with patch('backend.urllib.request.urlopen',return_value=reply({
                'role':'assistant','content':'[УТОЧНЕНИЕ] Сколько отверстий нужно в массиве?'})) as provider:
            agent.run(prompt,[],threading.Event(),require_execution=True)
        request=json.loads(provider.call_args_list[0].args[0].data)
        names={tool['function']['name'] for tool in request['tools']}
        self.assertEqual(request.get('chat_template_kwargs'),{'enable_thinking':False})
        self.assertEqual(request['max_tokens'],1280)
        self.assertNotIn('tool_choice',request)
        self.assertNotIn('tflex_get_context',names)
        self.assertTrue({'tflex_list_faces','tflex_find_operations','tflex_op_test_edit_linear_bore_array'}<=names)
        context=request['messages'][0]['content']
        self.assertIn('"type":"LinearArrayOperation"',context)
        self.assertIn('"id":11',context)
        self.assertEqual([call.args[1]['name'] for call in mcp.call.call_args_list],
                         ['tflex_get_context','tflex_find_operations','tflex_describe_operations'])

    def test_verified_focused_edit_keeps_only_explicit_repeat_verification(self):
        document={'document_id':'fixture','revision':4}
        after=dict(document,revision=5)
        name='test_edit_linear_bore_array'
        ref=dict(document,id=10,kind='operation')
        operation={'ref':ref,'type':'BooleanOperation','top_level':True}
        measured={'valid':True,'size_mm':[60,40,10],'volume_mm3':22586.28}
        for extra in ('',' Проверь крепёжные отверстия.'):
            with self.subTest(extra=extra):
                mcp=Mock(tools=self.tools,document=document,application_id='fixture',mode_instructions='')
                def native(_,args):
                    if args['name']=='tflex_get_context':
                        data={'status':'succeeded','document':document,'operations':[operation]}
                    elif args['name']=='tflex_find_operations':
                        data={'status':'succeeded','operations':[{'id':name,'mutates':True}]}
                    elif args['name']=='tflex_describe_operations':
                        data={'status':'succeeded','operations':[{'id':name,'mutates':True,'reachable_via':'run',
                            'inputSchema':{'type':'object','properties':{}}}]}
                    elif args['name']=='tflex_measure':
                        data={'status':'succeeded','size_mm':measured['size_mm']}
                    else:
                        self.assertEqual(args['name'],'tflex_run')
                        self.assertEqual(args['arguments']['id'],name)
                        mcp.document=after
                        data={'id':name,'status':'succeeded','context':{'document':after},
                              'measurements':{'model':{'before':{**measured,'volume_mm3':22869.03},'after':measured}},
                              'result_evidence':{'verified':True,'linear_bore_array':{
                                  'verified':True,'after_commit':{'centers_xy_mm':[[10,15],[20,15]]}}}}
                    return {'structuredContent':data}
                mcp.call.side_effect=native
                agent=ApiAgent({'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'},
                               Mock(),Mock(),mcp=mcp)
                call={'role':'assistant','tool_calls':[{'id':'apply','function':{
                    'name':'tflex_op_'+name,'arguments':'{}'}}]}
                read={'role':'assistant','tool_calls':[{'id':'read','function':{
                    'name':'tflex_measure','arguments':'{}'}}]}
                with patch('backend.urllib.request.urlopen',side_effect=[
                        reply(read),reply(call),reply({'role':'assistant','content':'Готово.'})]) as transport:
                    agent.run('Измени существующий массив отверстий.'+extra,[],threading.Event(),require_execution=True)
                second=json.loads(transport.call_args_list[1].args[0].data)
                self.assertEqual(second.get('chat_template_kwargs'),{'enable_thinking':False})
                self.assertEqual(second['max_tokens'],1280)
                self.assertIn('tflex_op_'+name,{tool['function']['name'] for tool in second['tools']})
                third=json.loads(transport.call_args_list[2].args[0].data)
                self.assertNotIn('Актуальные операции закреплённой детали',third['messages'][0]['content'])
                names={tool['function']['name'] for tool in third['tools']}
                self.assertEqual('tflex_verify_model_features' in names,bool(extra))
                self.assertIn('tflex_measure',names)

    def test_focused_edit_tool_keeps_explicit_volume_and_does_not_change_original_schema(self):
        from backend import focused_edit_tool
        fields={'volume_mm3':{'type':'number'},'tolerance_mm3':{'type':'number'},
                'size_mm':{'type':'array'},'body_count':{'type':'integer'}}
        expected={'type':'object','properties':fields}
        tool={'operation_id':'test_resize_cylinder','inputSchema':{
            'type':'object','properties':{'expected':expected}}}
        projected=focused_edit_tool(tool,'Измени высоту цилиндра и проверь габариты.')
        self.assertEqual(set(projected['inputSchema']['properties']['expected']['properties']),
                         {'size_mm','body_count'})
        self.assertIs(tool['inputSchema']['properties']['expected'],expected)
        for prompt in ('Проверь объём 30000 мм³.','Check volume after the edit.','Проверь 30000 мм3.'):
            self.assertIs(focused_edit_tool(tool,prompt),tool)

    def test_local_shortlist_uses_confirmed_slot_topology_before_provider_selection(self):
        document={'document_id':'fixture','revision':4}
        names=['test_resize_pocket_depth','test_resize_tower_slot']
        mcp=Mock(tools=self.tools,document=document,application_id='fixture',mode_instructions='')
        prompt='Поменяй глубину прямоугольного паза в тестовой стойке'
        mcp.call.side_effect=[
            {'structuredContent':{'status':'succeeded','document':document,
                'operations':[],'tower_slot_research_editing':{'floor_z_mm':70}}},
            {'structuredContent':{'status':'succeeded','operations':[{'id':name,'mutates':True} for name in names]}},
            {'structuredContent':{'status':'succeeded','operations':[{
                'id':name,'mutates':True,'reachable_via':'run','inputSchema':{'type':'object','properties':{}},
            } for name in names]}},
        ]
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        with patch('backend.urllib.request.urlopen',return_value=reply({
                'role':'assistant','content':'[УТОЧНЕНИЕ] До какой глубины изменить паз?' })) as provider:
            agent.run(prompt,[],threading.Event(),require_execution=True)
        request=json.loads(provider.call_args.args[0].data)
        offered={tool['function']['name'] for tool in request['tools']}
        self.assertEqual({name for name in offered if name.startswith('tflex_op_')},
                         {'tflex_op_test_resize_tower_slot'})
        self.assertEqual([call.args[1]['name'] for call in mcp.call.call_args_list],
                         ['tflex_get_context','tflex_find_operations','tflex_describe_operations'])
        self.assertEqual(mcp.call.call_args.args[1]['arguments']['ids'],['test_resize_tower_slot'])

    def test_compact_alias_uses_only_current_confirmed_document(self):
        from uuid import UUID

        context = {'document_id':'fixture','revision':4}
        for mode in ('current', 'stale', 'different'):
            with self.subTest(mode=mode):
                mcp = Mock(tools=self.tools, document=None, application_id='fixture', mode_instructions='')

                def dispatch(method, params):
                    if params['name']=='tflex_get_context':
                        mcp.document = dict(context)
                        return {'structuredContent':{'status':'succeeded','document':context}}
                    if params['name']=='tflex_describe_operations':
                        return self.described_operations
                    return {'structuredContent':{'status':'succeeded'}}

                mcp.call.side_effect = dispatch
                approve = Mock(return_value=True)
                agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin','confirm_mutations':True},
                                 approve, Mock(), mcp=mcp)
                args = {'args':{'diameter_mm':10,'height_mm':8},
                        'operation_id':'', 'passport_source':{}, 'resume_from':''}
                if mode=='different':
                    args['document_id'] = 'other'

                def command(name, arguments):
                    return reply({'role':'assistant','tool_calls':[{'id':name,'function':{
                        'name':name,'arguments':json.dumps(arguments)}}]})

                responses = iter([
                    command('tflex_get_context', {}),
                    command('tflex_describe_operations', {'ids':['create_cylinder','boolean']}),
                    command('tflex_op_create_cylinder', args),
                    reply({'role':'assistant','content':'Готово'}),
                ])

                def from_provider(request, **_):
                    names = {tool['function']['name']:tool['function']['parameters']
                             for tool in json.loads(request.data)['tools']}
                    if 'tflex_op_create_cylinder' in names:
                        self.assertIn('diameter_mm', names['tflex_op_create_cylinder']['properties'])
                        if mode=='stale':
                            mcp.document = dict(context, revision=5)
                    return next(responses)

                with patch('backend.urllib.request.urlopen', side_effect=from_provider):
                    agent.run('Построй цилиндр', [], threading.Event())
                if mode!='current':
                    self.assertEqual(mcp.call.call_count, 2)
                    approve.assert_not_called()
                    self.assertIn('не совпадают', agent.messages[-2]['content'])
                    continue
                sent = mcp.call.call_args.args[1]['arguments']
                self.assertEqual((sent['id'],sent['document_id'],sent['expected_revision']),
                                 ('create_cylinder','fixture',4))
                self.assertEqual(UUID(sent['operation_id']).version, 4)
                self.assertNotIn('passport_source', sent)
                self.assertNotIn('resume_from', sent)
                approve.assert_called_once_with('tflex_run', sent)

    def test_compact_primitive_starts_with_confirmed_context_and_catalogue_schema(self):
        document = {'document_id':'fixture','revision':4}
        cylinder, _ = self.described_operations['structuredContent']['operations']
        mcp = Mock(tools=self.tools, document=document, application_id='fixture',
                   mode_instructions='', stage_label=Mock(return_value='Читаю'))
        mcp.call.side_effect = [
            {'structuredContent':{'status':'succeeded','document':document}},
            {'structuredContent':{'status':'succeeded','result':cylinder}},
            {'structuredContent':{'status':'succeeded'}},
        ]
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'}, Mock(), Mock(), mcp=mcp)
        create = {'role':'assistant','tool_calls':[{'id':'create','function':{
            'name':'tflex_op_create_cylinder','arguments':'{"diameter_mm":18,"height_mm":7}'}}]}
        wrong = json.loads(json.dumps(create))
        wrong['tool_calls'][0]['function']['arguments'] = (
            '{"diameter_mm":18,"height_mm":7,"center_xyz_mm":[0,0,3.5]}')
        with patch('backend.urllib.request.urlopen', side_effect=[
                reply(wrong),reply(create),reply({'role':'assistant','content':'Готово'})]) as provider:
            agent.run('Добавь цилиндр Ø18 высотой 7 мм', [], threading.Event())
        request, correction = [json.loads(call.args[0].data) for call in provider.call_args_list[:2]]
        self.assertIn('нет в схеме: center_xyz_mm', correction['messages'][-1]['content'])
        offered = {tool['function']['name']:tool['function']['parameters'] for tool in request['tools']}
        self.assertIn('document_id=fixture, revision=4', request['messages'][0]['content'])
        self.assertEqual(offered['tflex_op_create_cylinder'], cylinder['inputSchema'])
        self.assertNotIn('tflex_run', offered)
        trace = [call.args[1] for call in mcp.call.call_args_list]
        self.assertEqual([item['name'] for item in trace],
                         ['tflex_get_context','tflex_describe_operation','tflex_run'])
        self.assertEqual(trace[-1]['arguments']['document_id'],'fixture')
        self.assertEqual(trace[-1]['arguments']['expected_revision'],4)

    def test_centered_bore_keeps_hole_schema_and_passes_fresh_native_ref(self):
        document = {'document_id':'fixture','revision':4}
        updated = {'document_id':'fixture','revision':5}
        first_ref = {**document,'kind':'operation','id':8}
        second_ref = {**updated,'kind':'operation','id':9}
        operation = {'id':'hole','reachable_via':'run','mutates':True,'inputSchema':{
            'type':'object','required':['target_ref','diameter_mm','depth_mm'],'properties':{
                'target_ref':{'type':'object'},'diameter_mm':{'type':'number'},'depth_mm':{'type':'number'},
            },
        }}
        tools = self.tools + [{'name':'tflex_list_faces','inputSchema':{'type':'object'},
                              'annotations':{'readOnlyHint':True}}]
        mcp = Mock(tools=tools,document=document,application_id='fixture',mode_instructions='')
        trace = []

        def wire(_method, request):
            trace.append(request)
            if request['name']=='tflex_get_context':
                return {'structuredContent':{'status':'succeeded','document':document,
                    'operations':[{'top_level':True,'type':'Cylinder','ref':first_ref}]}}
            if request['name']=='tflex_list_faces':
                return {'structuredContent':{'status':'succeeded','faces':[{
                    'cylinder_axis':[0,0,1],'cylinder_diameter_mm':100,
                    'min_mm':[-50,-50,0],'max_mm':[50,50,140],
                }]}}
            if request['name']=='tflex_describe_operation':
                return {'structuredContent':{'status':'succeeded','result':operation}}
            if len(trace)==4:
                mcp.document = updated
                return {'structuredContent':{'status':'succeeded','created_ref':second_ref}}
            return {'structuredContent':{'status':'succeeded'}}

        def drill(call_id, diameter, depth):
            return reply({'role':'assistant','tool_calls':[{'id':call_id,'function':{
                'name':'tflex_op_hole','arguments':json.dumps({
                    'mode':'blind','diameter_mm':diameter,'depth_mm':depth})}}]})

        mcp.call.side_effect = wire
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        with patch('backend.urllib.request.urlopen', side_effect=[
            drill('first',60,40),
            reply({'role':'assistant','content':'<tool_calls><tflex_op_hole diameter_mm="20"/></tool_calls>'}),
            drill('second',20,120),
            reply({'role':'assistant','content':'Готово.'}),
        ]) as provider:
            agent.run('В открытой детали со стороны Z=140 выполни соосную глухую расточку Ø60 '
                      'глубиной 40 мм и глухой канал Ø20 глубиной 120 мм.',[],threading.Event())
        self.assertEqual([(row['name'],row['arguments'].get('expected_revision')) for row in trace],
                         [('tflex_get_context',None),('tflex_list_faces',None),('tflex_describe_operation',None),
                          ('tflex_run',4),('tflex_run',5)])
        self.assertEqual([row['arguments']['args']['target_ref'] for row in trace[-2:]],
                         [first_ref,second_ref])
        for call in provider.call_args_list[:3]:
            request = json.loads(call.args[0].data)
            names = {tool['function']['name'] for tool in request['tools']}
            self.assertIn('tflex_op_hole',names)
            self.assertNotIn('tflex_run',names)
            self.assertIn('Ссылку на закреплённое тело подставит чат',request['messages'][0]['content'])
        retry = json.loads(provider.call_args_list[2].args[0].data)
        self.assertIn('Предыдущий ответ был текстом',retry['messages'][0]['content'])

    def test_center_blind_bore_on_native_block_needs_no_stock_metadata(self):
        current = {'document_id':'fixture','revision':4}
        updated = {'document_id':'fixture','revision':5}
        source = {**current,'kind':'operation','id':8}
        result = {**updated,'kind':'operation','id':9}
        operation = {'id':'hole','reachable_via':'run','mutates':True,'inputSchema':{
            'type':'object','required':['target_ref','mode','diameter_mm'],
            'properties':{'target_ref':{'type':'object'},'mode':{'type':'string'},
                          'diameter_mm':{'type':'number'},'depth_mm':{'type':'number'}},
        }}
        mcp = Mock(tools=self.tools,document=current,application_id='fixture',mode_instructions='')
        trace = []

        def wire(_method, request):
            trace.append(request)
            name = request['name']
            if name=='tflex_get_context':
                data = {'document':current,'operations':[{'top_level':True,'type':'Block','ref':source}]}
            elif name=='tflex_measure':
                data = {'measurement':{'valid':True,'body_count':1,'min_mm':[-20,-15,-10],'max_mm':[20,15,10]}}
            elif name=='tflex_describe_operation':
                data = {'result':operation}
            elif name=='tflex_run':
                mcp.document = updated
                data = {'created_ref':result}
            elif name=='tflex_verify_model_features':
                self.assertEqual(request['arguments']['target_ref'], result)
                self.assertEqual(request['arguments']['features'][1]['checks'][0]['expected']['axial_span_mm'], [1,10])
                data = {**updated,'all_checks_passed':True,'geometry_valid':True,'body_count':1}
            else:
                self.fail(name)
            return {'structuredContent':{'status':'succeeded',**data}}

        mcp.call.side_effect = wire
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        call = {'role':'assistant','tool_calls':[{'id':'bore','function':{
            'name':'tflex_op_hole','arguments':'{"mode":"blind","diameter_mm":6,"depth_mm":9}'}}]}
        with patch('backend.urllib.request.urlopen',return_value=reply(call)) as provider:
            _,text = agent.run('Сделай глухое цилиндрическое отверстие Ø6 мм, глубиной 9 мм от верхней грани, по центру заготовки.',
                               [],threading.Event(),require_execution=True)
        provider.assert_called_once()
        request = json.loads(provider.call_args.args[0].data)
        self.assertEqual([tool['function']['name'] for tool in request['tools']],['tflex_op_hole'])
        self.assertIn('глухое отверстие',text)
        self.assertEqual([row['name'] for row in trace],
                         ['tflex_get_context','tflex_measure','tflex_describe_operation','tflex_run','tflex_verify_model_features'])

    def test_offset_through_bore_uses_checked_native_plan_on_open_block(self):
        prompt = ('Просверли сквозное отверстие Ø6 мм вдоль Z. '
                  'Центр отверстия в мировых координатах X=-10 мм, Y=0 мм.')
        for case in ('success','tangent','multiple_bodies','other_stock','initial_stale','measure_stale',
                     'invalid_measurement','rotated_block','preflight_stale','verification_stale','unchecked_result'):
            with self.subTest(case=case):
                document = {'document_id':'fixture','revision':4}
                cutting = {**document,'revision':5}
                finished = {**document,'revision':6}
                stock = {**document,'kind':'operation','id':8}
                cutter = {**cutting,'kind':'operation','id':9}
                result = {**finished,'kind':'operation','id':10}
                mcp = Mock(tools=self.tools,document=document,application_id='fixture',mode_instructions='')
                trace = []
                operations = [{'top_level':True,'type':'Block','ref':stock}]
                if case=='other_stock':
                    operations.append({'top_level':True,'type':'Cylinder','ref':{**stock,'id':11}})
                if case=='initial_stale':
                    operations[0]['ref'] = {**stock,'revision':3}
                low,high = [-20,-15,-3],[20,15,7]
                cutter_args = {'axis':'Z','diameter_mm':6,'height_mm':12,'center_mm':[-10,0,2]}
                first = {'document_id':'fixture','expected_revision':4,'id':'create_cylinder','args':cutter_args}
                subtraction = {'type':'Subtract','target_ref':{**stock,'revision':5},'tool_ref':cutter}
                second = {'document_id':'fixture','expected_revision':5,'id':'boolean','args':subtraction}
                completed = []

                def wire(_method, request):
                    name,args = request['name'],request['arguments']
                    trace.append(name)
                    if name=='tflex_get_context':
                        data = {'document':document,'operations':operations}
                    elif name=='tflex_measure':
                        self.assertEqual(args,{'target_ref':stock})
                        if case=='measure_stale':
                            mcp.document = cutting
                        data = {'context':{'document':document},'measurement':{
                            'valid':case!='invalid_measurement','body_count':2 if case=='multiple_bodies' else 1,
                            'min_mm':[-13,-15,-3] if case=='tangent' else low,'max_mm':high,
                        }}
                    elif name=='tflex_check_build_plan':
                        self.assertEqual((args['document_id'],args['expected_revision']),('fixture',4))
                        self.assertEqual(args['steps'],[
                            {'key':'cutter','id':'create_cylinder','args':cutter_args},
                            {'key':'bore','id':'boolean','args':{
                                'type':'Subtract','target_ref':stock,'tool_ref':{'$step':'cutter'}}},
                        ])
                        self.assertEqual(args['checks'],[
                            {'after':'bore','scope':'model','expected':{'body_count':1,'size_mm':[40,30,10]}},
                        ])
                        if case=='preflight_stale':
                            mcp.document = cutting
                        data = {'plan_id':'checked-bore','first_call':first}
                    elif name=='tflex_run':
                        revision,command,created = (cutting,first,cutter) if not completed else (finished,second,result)
                        self.assertEqual({key:value for key,value in args.items() if key!='operation_id'},command)
                        self.assertTrue(args['operation_id'])
                        mcp.document = revision
                        completed.append({'key':'cutter' if not completed else 'bore',
                                          'operation_id':args['operation_id'],'created_ref':created})
                        data = {'created_ref':created}
                    elif name=='tflex_next_build_step':
                        self.assertEqual(args,{'plan_id':'checked-bore','operation_id':completed[-1]['operation_id']})
                        data = {'completed':list(completed)}
                        if len(completed)==1:
                            data['next_call'] = second
                        else:
                            data.update(execution_finished=True,verification_pending=case=='unchecked_result')
                    elif name=='tflex_verify_model_features' and not completed:
                        self.assertEqual((args['document_id'],args['expected_revision']),('fixture',4))
                        planes = args['features'][0]['checks']
                        self.assertEqual(len(planes),6)
                        for index,plane in enumerate(planes):
                            axis,side = divmod(index,2)
                            minimum,maximum = low.copy(),high.copy()
                            minimum[axis] = maximum[axis] = (low,high)[side][axis]
                            self.assertEqual(plane,{'kind':'face','expected':{'surface_type':'PlaneSurface',
                                'min_mm':minimum,'max_mm':maximum,'tolerance_mm':.001}})
                        data = {**document,'all_checks_passed':case!='rotated_block',
                                'geometry_valid':True,'body_count':1}
                    elif name=='tflex_verify_model_features':
                        self.assertEqual((args['document_id'],args['expected_revision']),('fixture',6))
                        self.assertEqual(args['features'][0]['checks'][0]['expected'],{'min_mm':low,'max_mm':high})
                        self.assertEqual(args['features'][1]['checks'],[{'kind':'bore_z','expected':{
                            'center_xy_mm':[-10,0],'diameter_mm':6,'z_span_mm':[-3,7],
                            'void_below':True,'void_above':True,
                        }}])
                        data = {**(cutting if case=='verification_stale' else finished),
                                'all_checks_passed':True,'geometry_valid':True,'body_count':1}
                    else:
                        self.fail(name)
                    return {'structuredContent':{'status':'succeeded',**data}}

                mcp.call.side_effect = wire
                agent = ApiAgent({'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'},
                                 Mock(),Mock(),mcp=mcp)
                with patch('backend.urllib.request.urlopen',side_effect=AssertionError('Unexpected provider call')) as provider:
                    if case=='success':
                        _,text = agent.run(prompt,[],threading.Event(),require_execution=True)
                        self.assertIn('с центром X=-10 мм, Y=0 мм',text)
                    else:
                        match = {'tangent':'внутри габаритов','multiple_bodies':'габариты одного тела',
                                 'other_stock':'один основной','initial_stale':'ревизия блока изменились',
                                 'measure_stale':'ревизия блока изменились','preflight_stale':'ревизия блока изменились',
                                 'invalid_measurement':'габариты одного тела','verification_stale':'ревизия блока изменились',
                                 'rotated_block':'не подтвердила все элементы',
                                 'unchecked_result':'не подтвердил результат'}[case]
                        with self.assertRaisesRegex(RuntimeError,match):
                            agent.run(prompt,[],threading.Event(),require_execution=True)
                provider.assert_not_called()
                expected = ['tflex_get_context']
                if case not in ('other_stock','initial_stale'):
                    expected += ['tflex_measure']
                if case in ('success','preflight_stale','verification_stale','unchecked_result','rotated_block'):
                    expected += ['tflex_verify_model_features']
                if case in ('success','preflight_stale','verification_stale','unchecked_result'):
                    expected += ['tflex_check_build_plan']
                if case in ('success','verification_stale','unchecked_result'):
                    expected += ['tflex_run','tflex_next_build_step']*2
                if case in ('success','verification_stale'):
                    expected += ['tflex_verify_model_features']
                self.assertEqual(trace,expected)
                if completed:
                    self.assertEqual(len({row['operation_id'] for row in completed}),2)

    def test_bore_summary_requires_all_clauses_and_consistent_measurements(self):
        from api_tool_profiles import is_bore_only_request
        cylinder = {'min_mm':[-50,-50,0],'max_mm':[50,50,140],'cylinder_diameter_mm':100}
        request = ('Обработай открытую цилиндрическую заготовку Ø100 × 140 мм, ось Z, торцы на Z=0 и Z=140. '
                   'Со стороны Z=140 выполни соосную глухую расточку Ø60 глубиной 40 мм '
                   'и глухой канал Ø20 глубиной 120 мм от того же торца. '
                   'Дно малого канала на Z=20, уступ на Z=100. Проверь геометрию.')
        steps = [(60,40),(20,120)]
        self.assertTrue(is_bore_only_request(request,'Z',cylinder,steps))
        for other in (request+' Сохрани GRB.', request+' Построй чертёж.',
                      request.replace('на Z=20,','на Z=25,'),
                      request.replace('Ø100 × 140','Ø100 × 150')):
            self.assertFalse(is_bore_only_request(other,'Z',cylinder,steps))

    def test_single_primitive_reports_measured_geometry_without_second_model_call(self):
        document = {'document_id':'fixture','revision':4}
        cylinder, _ = self.described_operations['structuredContent']['operations']
        mcp = Mock(tools=self.tools,document=document,application_id='fixture',
                   mode_instructions='',stage_label=Mock(return_value='Проверяю'))
        ref = {'document_id':'fixture','revision':9,'id':17,'kind':'operation'}
        measured = {'valid':True,'body_count':1,'size_mm':[18,18,7],
                    'min_mm':[-9,-9,0],'max_mm':[9,9,7]}
        mcp.call.side_effect = [
            {'structuredContent':{'status':'succeeded','document':document}},
            {'structuredContent':{'status':'succeeded','result':cylinder}},
            {'structuredContent':{'status':'succeeded','created_ref':ref}},
            {'structuredContent':{'status':'succeeded','measurement':measured}},
        ]
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        create = {'role':'assistant','tool_calls':[{'id':'create','function':{
            'name':'tflex_op_create_cylinder',
            'arguments':'{"diameter_mm":18,"height_mm":7,"center_mm":[0,0,3.5],"axis":"Z"}'}}]}
        with patch('backend.urllib.request.urlopen',return_value=reply(create)) as provider:
            _, text = agent.run('Добавь цилиндр Ø18 мм высотой 7 мм, центр [0,0,3.5], ось Z. Проверь размеры.',
                                [],threading.Event())
        provider.assert_called_once()
        self.assertIn('18 × 18 × 7 мм',text)
        self.assertEqual(mcp.call.call_args.args[1],{'name':'tflex_measure','arguments':{'target_ref':ref}})

    def test_positioned_sphere_uses_explicit_diameter_and_center(self):
        document = {'document_id':'fixture','revision':4}
        sphere = {'id':'create_sphere','reachable_via':'run','mutates':True,'inputSchema':{
            'type':'object','required':['diameter_mm','center_mm'],'properties':{
                'diameter_mm':{'type':'number','exclusiveMinimum':0},
                'center_mm':{'type':'array','items':{'type':'number'},'minItems':3,'maxItems':3},
            },
        }}
        ref = {**document,'revision':5,'id':17,'kind':'operation'}
        measurement = {'valid':True,'body_count':1,'size_mm':[6,6,6],
                       'min_mm':[7,-5,0],'max_mm':[13,1,6]}
        mcp = Mock(tools=self.tools,document=document,application_id='fixture',mode_instructions='')
        mcp.call.side_effect = [
            {'structuredContent':{'status':'succeeded','document':document,'operations':[]}},
            {'structuredContent':{'status':'succeeded','result':sphere}},
            {'structuredContent':{'status':'succeeded','created_ref':ref}},
            {'structuredContent':{'status':'succeeded','measurement':measurement}},
        ]

        def create(center):
            return reply({'role':'assistant','tool_calls':[{'id':str(center),'function':{
                'name':'tflex_op_create_sphere','arguments':json.dumps({'diameter_mm':6,'center_mm':center})}}]})

        agent = ApiAgent({'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'},
                         Mock(),Mock(),mcp=mcp)
        with patch('backend.urllib.request.urlopen',
                   side_effect=[create([0,0,0]),create([10,-2,3])]) as provider:
            _,text = agent.run('Сделай шар Ø6 мм, центр [10,-2,3].',[],threading.Event(),require_execution=True)
        self.assertIn('6 × 6 × 6 мм',text)
        self.assertEqual(provider.call_count,2)
        trace = [call.args[1] for call in mcp.call.call_args_list]
        self.assertEqual([row['name'] for row in trace],
                         ['tflex_get_context','tflex_describe_operation','tflex_run','tflex_measure'])
        self.assertEqual(trace[2]['arguments']['args'],{'diameter_mm':6,'center_mm':[10,-2,3]})
        self.assertEqual(trace[3]['arguments'],{'target_ref':ref})

    def test_single_cylinder_rejects_a_wrong_decimal_before_creating_a_body(self):
        document = {'document_id':'fixture','revision':4}
        cylinder, _ = self.described_operations['structuredContent']['operations']
        mcp = Mock(tools=self.tools,document=document,application_id='fixture',mode_instructions='')
        ref = {'document_id':'fixture','revision':9,'id':17,'kind':'operation'}
        measured = {'valid':True,'body_count':1,'min_mm':[-1.4425,-1.4425,0],'max_mm':[1.4425,1.4425,150],
                    'size_mm':[2.885,2.885,150]}
        mcp.call.side_effect = [
            {'structuredContent':{'status':'succeeded','document':document}},
            {'structuredContent':{'status':'succeeded','result':cylinder}},
            {'structuredContent':{'status':'succeeded','created_ref':ref}},
            {'structuredContent':{'status':'succeeded','measurement':measured}},
        ]
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        messages = [
            reply({'role':'assistant','tool_calls':[{'id':str(diameter),'function':{
                'name':'tflex_op_create_cylinder',
                'arguments':json.dumps({'diameter_mm':diameter,'height_mm':150})}}]})
            for diameter in (2885,2.885)
        ]
        prompt='Построй цилиндр Ø2,885 мм высотой 150 мм, центр [0,0,75], ось Z. Проверь размеры.'
        with patch('backend.urllib.request.urlopen',side_effect=messages) as provider:
            _, summary=agent.run(prompt,[],threading.Event())
        self.assertIn('2,885',summary)
        self.assertEqual(provider.call_count,2)
        writes=[call.args[1]['arguments']['args'] for call in mcp.call.call_args_list
                if call.args[1]['name']=='tflex_run']
        self.assertEqual(writes,[{'diameter_mm':2.885,'height_mm':150,'center_mm':[0,0,75],'axis':'Z'}])
        self.assertIn('"diameter_mm":2.885',json.loads(provider.call_args.args[0].data)['messages'][-1]['content'])

    def test_stepped_bushing_uses_only_explicit_consistent_axial_geometry(self):
        from stepped_bushing import parse_stepped_bushing

        request = ('Сделай втулку высотой 32 мм. Наружный Ø50 на Z=0…12, Ø36 на Z=12…32. '
                   'Канал Ø18 насквозь, расточка Ø24 на Z=25…32.')
        self.assertEqual(parse_stepped_bushing(request),(50,36,0,12,32,18,24,25))
        expanded = ('Сделай ступенчатую втулку высотой 30 мм. Наружные Ø36 на Z=5…15, Ø50 на Z=15…35. '
                    'Канал Ø16 насквозь, расточка Ø22 на Z=27…35.')
        self.assertEqual(parse_stepped_bushing(expanded),(36,50,5,15,35,16,22,27))
        for wrong in (request.replace('Ø36 на Z=12','Ø36 на Z=13'),
                      request.replace('Ø24','Ø40'), request.replace('32 мм','30 мм'),
                      request+' Добавь крепёжные отверстия.'):
            self.assertIsNone(parse_stepped_bushing(wrong))

    def test_drawing_diameter_repeat_uses_native_link_and_does_not_write(self):
        from drawing_diameter import add_end_diameter, requested_end_diameter

        request = 'Добавь Ø20 к окружности внутреннего канала торцевого вида.'
        self.assertEqual(requested_end_diameter(request),20)
        self.assertIsNone(requested_end_diameter(request+' И сохрани.'))
        doc = {'document_id':'fixture','revision':8}
        layout = {'document_id':'fixture','revision_read_start':8,'revision_read_end':8,
                  'views':[{'role':'end_view','scale':.5,'contours':[{
                      'geometry_type':'Circle','from_model_operation':True,'outline_id':'circle',
                      'circle_in_projection_page_mm':{'diameter_mm':10,'center_mm':[0,0]},
                  }]}],
                  'dimensions':[{'object_id':'dim','native_type':'CircularDimension',
                                 'value':20,'linked_outline_ids':['circle']}]}
        invoke = Mock(return_value=layout)
        result = add_end_diameter(20,lambda:doc,invoke)
        self.assertIn('уже есть',result)
        invoke.assert_called_once_with('tflex_inspect_flange_dimension_layout', {
            'include_contours':True,'include_rendered_annotations':True,
        })
        del layout['dimensions'][0]['linked_outline_ids']
        invoke.reset_mock()
        with self.assertRaisesRegex(RuntimeError,'не вернул нативные привязки'):
            add_end_diameter(20,lambda:doc,invoke)
        invoke.assert_called_once()

    def test_model_bore_resize_stops_when_the_measured_diameter_differs(self):
        from drawing_diameter import change_model_bore, requested_model_bore_resize

        spec = requested_model_bore_resize('Увеличь выбранное Ø20 до Ø24')
        self.assertEqual(spec,(20,24))
        self.assertIsNone(requested_model_bore_resize('Увеличь Ø24 до Ø20'))
        self.assertIsNone(requested_model_bore_resize('Измени Ø20 на Ø24 и обнови тот же лист.'))
        doc = {'document_id':'fixture','revision':8}
        operations = [
            {'name':'hole','type':'BooleanOperation','top_level':True,'ref':{'id':8}},
            {'name':'hole_tool','type':'Cylinder','top_level':False,'ref':{'id':7}},
            {'name':'stock','type':'Block','top_level':False,'ref':{'id':6}},
        ]
        invoke = Mock(side_effect=[
            {'document':doc,'native_mass_properties':True,'operations':operations},
            {'documents':[{**doc,'has_model':True,'has_drawing':False}]},
            {'faces':[{'cylinder_diameter_mm':18,'cylinder_axis_origin_mm':[0,0,0],
                       'bore_axial_axis':'Z','bore_axial_span_mm':[-10,10],
                       'bore_axis_void_below':True,'bore_axis_void_above':True}]},
        ])
        with self.assertRaisesRegex(RuntimeError,'Диаметр исходного'):
            change_model_bore(spec,lambda:doc,invoke)
        self.assertEqual([call.args[0] for call in invoke.call_args_list],
                         ['tflex_get_context','tflex_list_documents','tflex_list_faces'])

    def test_bushing_resize_rejects_ambiguous_native_source_before_writing(self):
        from drawing_diameter import edit_bushing_and_update_sheet, requested_bushing_resize

        self.assertEqual(requested_bushing_resize('Измени Ø20 на Ø24 и обнови тот же лист.'),(20,24))
        self.assertIsNone(requested_bushing_resize('Измени Ø20 на Ø24 и сохрани.'))
        doc = {'document_id':'fixture','revision':8}
        layout = {'document_id':'fixture','revision_read_start':8,'revision_read_end':8,
                  'views':[{'role':'end_view','scale':1,'contours':[]}],'dimensions':[]}
        read = Mock(return_value=layout)
        with self.assertRaisesRegex(RuntimeError,'нет единственной окружности'):
            edit_bushing_and_update_sheet((20,24),lambda:doc,read)
        read.assert_called_once()
        self.assertEqual(read.call_args.args[0],'tflex_inspect_flange_dimension_layout')

    def test_flange_pattern_preserves_starting_centre_and_requires_clearance(self):
        from stepped_bushing import parse_flange_pattern

        request = ('Фланец Ø80×10, ступица Ø32 на Z=10…22, канал Ø18 насквозь; '
                   'шесть сквозных Ø6 на Ø60, первый центр (30,0), шаг 60°')
        result = parse_flange_pattern(request)
        self.assertEqual(result[:6], (80,10,32,22,18,6))
        centres = result[-1]
        self.assertEqual(len(centres), 6)
        self.assertEqual(centres[0], (30,0))
        self.assertAlmostEqual(centres[1][0],15)
        self.assertAlmostEqual(centres[3][0],-30)
        for wrong in (request.replace('60°','59°'),request.replace('(30,0)','(29,0)'),
                      request.replace('Ø60','Ø30'),request+' и добавь паз'):
            self.assertIsNone(parse_flange_pattern(wrong))

    def test_primitive_bounds_check_detects_correct_size_in_wrong_position(self):
        from backend import verified_primitive_text

        shifted = {'valid':True,'body_count':1,'size_mm':[24,16,8],
                   'min_mm':[-12,-8,0],'max_mm':[12,8,8]}
        self.assertIsNone(verified_primitive_text(shifted,[24,16,8],[0,0,0]))

    def test_compound_primitive_request_does_not_finish_after_one_body(self):
        from api_tool_profiles import single_primitive_spec

        self.assertEqual(single_primitive_spec('Добавь блок 24 × 16 × 8 мм по X, Y и Z, центр в начале координат. Проверь размеры.'),
                         ('create_block',[24,16,8],[0,0,0],
                          {'x_mm':24,'y_mm':16,'z_mm':8,'center_mm':[0,0,0]}))
        self.assertEqual(single_primitive_spec(
            'Построй цилиндр Ø2,885 мм высотой 150 мм, центр [0,0,75], ось Z. Проверь размеры.'
        )[3],{'diameter_mm':2.885,'height_mm':150,'center_mm':[0,0,75],'axis':'Z'})
        self.assertIsNone(single_primitive_spec('Добавь блок 24 × 16 × 8 мм. Сделай отверстие.'))
        self.assertIsNone(single_primitive_spec('Добавь блок 24 × 16 × 8 мм и сохрани его.'))

    def test_compact_unknown_tool_gets_one_correction_without_mcp_dispatch(self):
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='')
        agent = ApiAgent({'url':'http://127.0.0.1:11434/v1','model':'qwen2.5-coder:latest'},
                         Mock(), Mock(), mcp=mcp)
        invented = {'role':'assistant','tool_calls':[{'id':'wrong','function':{
            'name':'tflex_drawing_passport','arguments':'{}'}}]}
        with patch('backend.urllib.request.urlopen', side_effect=[reply(invented),reply(invented)]) as provider:
            with self.assertRaisesRegex(ValueError,'tflex_drawing_passport'):
                agent.run('Построй модель по приведённому паспорту', [], threading.Event())
        corrected = json.loads(provider.call_args_list[1].args[0].data)['messages'][-1]
        self.assertEqual((corrected['role'],corrected['tool_call_id']),('tool','wrong'))
        self.assertIn('tflex_find_build_routes',corrected['content'])
        self.assertEqual(provider.call_count,2)
        mcp.call.assert_not_called()

    def test_shokin_recovers_generic_runner_after_schema_narrowing_without_writing_twice(self):
        _,operation = self.described_operations['structuredContent']['operations']
        doc={'document_id':'fixture','revision':24}
        mcp=Mock(tools=self.tools,document=doc,application_id='fixture',mode_instructions='',
                 stage_label=Mock(return_value='Редактирую'))
        def envelope(call):
            request=call['name']
            if request=='tflex_get_context':
                return {'structuredContent':{'status':'succeeded','document':doc,'operations':[]}}
            if request=='tflex_describe_operation':
                return {'structuredContent':{'status':'succeeded','result':operation}}
            self.assertEqual(request,'tflex_run')
            return {'structuredContent':{'status':'succeeded'}}
        mcp.call.side_effect=lambda method,call:envelope(call)
        agent=ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        def command(identifier,name,args):
            return reply({'role':'assistant','tool_calls':[{'id':identifier,'function':{
                'name':name,'arguments':json.dumps(args)}}]})
        with patch('backend.urllib.request.urlopen',side_effect=[
            command('catalog','tflex_describe_operation',{'id':'boolean'}),
            command('hidden','tflex_run',{'id':'boolean','args':{}}),
            command('recovered','tflex_run',{'id':'boolean','args':{},'operation_id':'provider-supplied'}),
            reply({'role':'assistant','content':'Операция выполнена.'}),
        ]) as provider:
            self.assertEqual(agent.run('Вычти резец из текущего тела.',[],threading.Event())[1],
                             'Операция выполнена.')
        writes=[call.args[1]['arguments'] for call in mcp.call.call_args_list if call.args[1]['name']=='tflex_run']
        self.assertEqual(len(writes),1)
        self.assertEqual(writes[0]['expected_revision'],24)
        self.assertNotEqual(writes[0]['operation_id'],'provider-supplied')
        recovered=json.loads(provider.call_args_list[2].args[0].data)
        self.assertIn('tflex_run',[tool['function']['name'] for tool in recovered['tools']])

    def test_compact_unknown_tool_can_be_corrected_after_successful_discovery(self):
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='')
        mcp.call.return_value = self.route_result
        agent = ApiAgent({'url':'http://127.0.0.1:11434/v1','model':'qwen2.5-coder:latest'},
                         Mock(), Mock(), mcp=mcp)

        def tool_reply(call_id, name, arguments):
            return reply({'role':'assistant','tool_calls':[{'id':call_id,'function':{
                'name':name,'arguments':json.dumps(arguments)}}]})

        responses = [
            tool_reply('wrong1', 'tflex_find_next_stage', {}),
            tool_reply('find', 'tflex_find_build_routes', {'stages':[{'query':'втулка'}]}),
            tool_reply('wrong2', 'tflex_get_tool_info', {'tool_name':'your-tool-name'}),
            reply({'role':'assistant','content':'Найдена схема.'}),
        ]
        with patch('backend.urllib.request.urlopen', side_effect=responses) as provider:
            _, result = agent.run('Покажи доступные операции для втулки.', [], threading.Event())

        self.assertEqual(result, 'Найдена схема.')
        correction = json.loads(provider.call_args_list[3].args[0].data)['messages'][-1]
        self.assertEqual(correction['tool_call_id'], 'wrong2')
        self.assertIn('tflex_describe_operation с параметром id', correction['content'])
        mcp.call.assert_called_once()

    def test_model_must_retry_a_command_printed_with_prose_during_a_build(self):
        mcp = Mock(tools=[],application_id='fixture',mode_instructions='')
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        text = ('Сначала определю состояние:\n'+'\x60\x60\x60json\n'
                '{"name":"tflex_measure","arguments":{"target_ref":{}}}\n'+'\x60\x60\x60\n'
                '[УТОЧНЕНИЕ] Какой размер?')
        with patch('backend.urllib.request.urlopen',side_effect=[
            reply({'role':'assistant','content':text}),
            reply({'role':'assistant','content':'[УТОЧНЕНИЕ] Какой диаметр отверстия?'}),
        ]) as provider:
            _,result = agent.run('Построй отверстие.',[],threading.Event(),require_execution=True)
        correction = json.loads(provider.call_args_list[1].args[0].data)['messages'][-1]
        self.assertIn('через tool_calls',correction['content'])
        self.assertIn('диаметр отверстия',result)
        mcp.call.assert_not_called()

    def test_compact_direct_writes_use_the_confirmed_pin_and_fresh_receipt(self):
        for name in ('tflex_run','tflex_codemode_execute'):
            with self.subTest(name=name):
                doc = {'document_id':'fixture','revision':4}
                schema = {'type':'object','additionalProperties':False,
                    'required':['id','args','document_id','expected_revision','operation_id'],
                    'properties':{'id':{'type':'string'},'args':{'type':'object'},
                        'document_id':{'type':'string'},'expected_revision':{'type':'integer'},
                        'operation_id':{'type':'string','format':'uuid'}}}
                tool_names = {'tflex_run',name}
                tools = [{'name':kind,'inputSchema':schema} for kind in tool_names]
                tools.append({'name':'tflex_get_context','inputSchema':{'type':'object'},
                              'annotations':{'readOnlyHint':True}})
                mcp = Mock(tools=tools,document=doc,application_id='fixture',mode_instructions='')
                wire = []

                def cad(_method,params):
                    if params['name']=='tflex_get_context':
                        return {'structuredContent':{'status':'succeeded','document':doc}}
                    wire.append(params['arguments'])
                    mcp.document = {**mcp.document,'revision':mcp.document['revision']+1}
                    return {'structuredContent':{'status':'succeeded','context':{'document':mcp.document}}}

                mcp.call.side_effect = cad
                approval = Mock(return_value=True)
                agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin','confirm_mutations':True},
                                 approval,Mock(),mcp=mcp)

                def completion(call_id, args):
                    return reply({'role':'assistant','tool_calls':[{'id':call_id,'function':{
                        'name':name,'arguments':json.dumps(args)}}]})

                identifier = 'recipe:fixture' if name=='tflex_codemode_execute' else 'test_operation'
                arguments = {'id':identifier,'args':{'diameter_mm':6}}
                with patch('backend.urllib.request.urlopen',side_effect=[
                    completion('wrong',{**arguments,'expected_revision':3}),
                    completion('readback',{}),
                    reply({'role':'assistant','content':'Уточни документ.'}),
                ]):
                    agent.run('Обработай открытую деталь.',[],threading.Event())
                self.assertFalse(wire)
                approval.assert_not_called()

                with patch('backend.urllib.request.urlopen',side_effect=[
                    completion('first',arguments),completion('second',arguments),
                    reply({'role':'assistant','content':'Готово.'}),
                ]) as provider:
                    agent.run('Обработай открытую деталь.',[],threading.Event())
                self.assertEqual([item['expected_revision'] for item in wire],[4,5])
                self.assertEqual([item['document_id'] for item in wire],['fixture','fixture'])
                self.assertNotEqual(wire[0]['operation_id'],wire[1]['operation_id'])
                self.assertEqual([entry.args for entry in approval.call_args_list],[(name,item) for item in wire])
                for entry in provider.call_args_list[:2]:
                    offered = json.loads(entry.args[0].data)['tools']
                    projected = next(item['function']['parameters'] for item in offered if item['function']['name']==name)
                    self.assertEqual(projected['required'],['id','args'])

    def test_revision_refresh_never_automatically_replays_a_write_or_changes_the_document(self):
        schema = {'type':'object','properties':{
            'id':{'type':'string'},'args':{'type':'object'},'document_id':{'type':'string'},
            'expected_revision':{'type':'integer'},'operation_id':{'type':'string','format':'uuid'},
        },'required':['id','args','document_id','expected_revision','operation_id']}
        tools = [
            {'name':'tflex_run','inputSchema':schema},
            {'name':'tflex_get_context','inputSchema':{'type':'object'},'annotations':{'readOnlyHint':True}},
        ]
        doc = {'document_id':'fixture','revision':4}
        for next_document in ('fixture','different'):
            with self.subTest(next_document=next_document):
                mcp = Mock(tools=tools,document=doc,application_id='fixture',mode_instructions='')
                sent = []
                fresh = {'document_id':next_document,'revision':6}
                def cad(_method, request):
                    name, args = request['name'], request['arguments']
                    if name=='tflex_get_context':
                        sent.append(('read',None))
                        mcp.document = fresh if len(sent)>1 else doc
                        data = {'status':'succeeded','document':mcp.document}
                    else:
                        sent.append(('write',args['expected_revision']))
                        data = {'status':'failed','operation_id':args['operation_id'],'cad_entered':False,
                                'error':{'code':'PREFLIGHT_REJECTED','message':'REVISION_MISMATCH'}}
                    return {'structuredContent':data,'isError':data['status']=='failed'}

                mcp.call.side_effect = cad
                agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'}, Mock(), Mock(), mcp=mcp)
                first = reply({'role':'assistant','tool_calls':[{'id':'attempt','function':{
                    'name':'tflex_run','arguments':json.dumps({'id':'test_operation','args':{}}),
                }}]})
                question = reply({'role':'assistant','content':'[УТОЧНЕНИЕ] Какую кромку обработать?'})
                with patch('backend.urllib.request.urlopen',side_effect=[first,question]) as provider:
                    if next_document=='fixture':
                        _, text = agent.run('Обработай деталь.',[],threading.Event())
                        self.assertIn('Какую кромку',text)
                        messages = json.loads(provider.call_args_list[1].args[0].data)['messages']
                        self.assertIn('ревизии 6',messages[-1]['content'])
                    else:
                        with self.assertRaisesRegex(RuntimeError,'закреплённого документа'):
                            agent.run('Обработай деталь.',[],threading.Event())
                        self.assertEqual(provider.call_count,1)
                self.assertEqual(sent,[('read',None),('write',4),('read',None)])

    def test_geometry_read_ref_never_selects_between_results_or_rebinds_a_revision(self):
        from backend import geometry_read_ref

        doc = {'document_id':'fixture','revision':4}
        pin = ('fixture',4)
        ref = {**doc,'kind':'operation','id':45}
        operation = {'top_level':True,'ref':ref}
        snapshot = {'status':'succeeded','document':doc,'operations':[operation]}
        expanded = geometry_read_ref(doc,snapshot,pin)
        self.assertEqual(expanded,ref)
        self.assertIsNot(expanded,ref)
        self.assertIsNone(geometry_read_ref(ref,snapshot,pin))
        self.assertIsNone(geometry_read_ref({**doc,'revision':3},snapshot,pin))
        self.assertIsNone(geometry_read_ref(doc,snapshot,('foreign',4)))
        self.assertIsNone(geometry_read_ref(doc,{**snapshot,'status':'failed'},pin))
        self.assertIsNone(geometry_read_ref(doc,{**snapshot,'operations':[
            operation,{'top_level':True,'ref':{**ref,'id':99}}]},pin))
        self.assertIsNone(geometry_read_ref(doc,{**snapshot,'operations':[
            operation,{'ref':{**ref,'id':99}}]},pin))

    def test_read_only_geometry_call_uses_unique_operation_from_pinned_snapshot(self):
        doc = {'document_id':'fixture','revision':4}
        ref = {**doc,'kind':'operation','id':45}
        context = {'status':'succeeded','document':doc,'operations':[{'top_level':True,'ref':ref}]}
        bounds = {'min_mm':[-20,15,10],'max_mm':[20,15,10],'tolerance_mm':.001}
        for name in ('tflex_list_edges','tflex_list_faces'):
            with self.subTest(tool=name):
                tools = [{'name':tool,'inputSchema':{'type':'object'},'annotations':{'readOnlyHint':True}}
                         for tool in ('tflex_get_context',name)]
                tools.append({'name':'tflex_run','inputSchema':{'type':'object','properties':{'id':{'type':'string'},
                             'args':{'type':'object'}}}})
                mcp = Mock(tools=tools,document=doc,application_id='fixture',mode_instructions='')
                emit = Mock()
                agent = ApiAgent({'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'},
                                 Mock(),Mock(),mcp=mcp,emit=emit)

                def cad(_method, request):
                    data = context if request['name']=='tflex_get_context' else {'status':'succeeded','matched_count':1}
                    return {'structuredContent':data}

                mcp.call.side_effect = cad
                first = reply({'role':'assistant','tool_calls':[{'id':'read','function':{
                    'name':name,'arguments':json.dumps({'target_ref':doc,'bounds':bounds}),
                }}]})
                with patch('backend.urllib.request.urlopen',side_effect=[first,reply({'role':'assistant','content':'Найден один элемент.'})]):
                    _, answer = agent.run('Проверь указанные границы на открытой детали.',[],threading.Event())
                sent = [call.args[1] for call in mcp.call.call_args_list]
                self.assertIn({'name':name,'arguments':{'target_ref':ref,'bounds':bounds}},sent)
                self.assertIn('Найден один элемент',answer)
                self.assertTrue(any(call.args[0]['type']=='geometry_read_target_bound' for call in emit.call_args_list))

    def test_qwen_stops_after_reading_unchanged_context_four_times(self):
        name = 'tflex_get_context'
        tool = {'name':name,'inputSchema':{'type':'object'},'annotations':{'readOnlyHint':True}}
        doc = {'document_id':'fixture','revision':4}
        result = {'structuredContent':{'status':'succeeded','document':doc,'operations':[]}}
        mcp = Mock(tools=[tool],document=doc,application_id='fixture',mode_instructions='')
        mcp.call.return_value = result
        emit = Mock()
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp,emit=emit)
        responses = [reply({'role':'assistant','tool_calls':[{'id':f'read-{i}','function':{
                          'name':name,'arguments':'{}'}}]}) for i in range(4)]
        with patch('backend.urllib.request.urlopen', side_effect=responses) as provider:
            with self.assertRaisesRegex(RuntimeError,'чтение без новых данных'):
                agent.run('Прочитай состояние открытой детали.',[],threading.Event())
        correction = json.loads(provider.call_args_list[3].args[0].data)['messages'][-1]
        self.assertEqual(correction['tool_call_id'],'read-2')
        self.assertEqual(json.loads(correction['content'])['status'],'unchanged')
        self.assertEqual(mcp.call.call_count,4)
        self.assertTrue(any(call.args[0]['type']=='model_read_repeated' for call in emit.call_args_list))

    def test_local_qwen_passport_stops_on_the_same_ocr_evidence(self):
        from backend import PassportProviderStalled

        name='tflex_read_drawing_region_ocr'
        tool={'name':name,'inputSchema':{'type':'object'},'annotations':{'readOnlyHint':True}}
        mcp=Mock(tools=[tool],document=None,application_id='fixture',mode_instructions='',passport_only=True)
        observed={'status':'succeeded','ocr':{'text':'Z -13','elapsed_ms':14}}
        mcp.call.side_effect=[
            {'structuredContent':observed},
            {'structuredContent':{**observed,'cached':True,'ocr':{'text':'Z -13','elapsed_ms':16}}},
        ]
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        args={'drawing_id':'drawing','revision':2,'box':[10,10,30,20]}
        calls=[(f'read-{i}',{'role':'assistant','tool_calls':[{'id':f'read-{i}','function':{
            'name':name,'arguments':json.dumps(args),
        }}]}) for i in range(2)]
        with patch.object(agent,'request_completion',side_effect=calls) as provider:
            with self.assertRaisesRegex(PassportProviderStalled,'чтение без новых данных'):
                agent.run('Прочитай размер на разрезе.',[],threading.Event())
        self.assertEqual(provider.call_count,2)
        self.assertEqual(json.loads(agent.messages[-1]['content'])['status'],'unchanged')

    def test_stable_read_counter_restarts_when_revision_or_data_changes(self):
        from backend import stable_read_count

        history = {}
        doc = {'document_id':'fixture','revision':4}
        for expected in range(1,4):
            self.assertEqual(stable_read_count(history,'tflex_measure',{},doc,'one body'),expected)
        self.assertEqual(stable_read_count(history,'tflex_measure',{},doc,'new observation'),1)
        self.assertEqual(stable_read_count(history,'tflex_measure',{},dict(doc,revision=5),'one body'),1)

    def test_compact_guides_an_unanchored_status_call_back_to_document_context(self):
        schema={'type':'object'}
        context={'name':'tflex_get_context','inputSchema':schema,'annotations':{'readOnlyHint':True}}
        status={'name':'tflex_operation_status','inputSchema':schema,'annotations':{'readOnlyHint':True}}
        mcp=Mock(tools=[context,status],application_id='fixture',mode_instructions='')
        mcp.call.return_value={'structuredContent':{'status':'succeeded'}}
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        def call(name,call_id):
            return reply({'role':'assistant','tool_calls':[
                {'id':call_id,'function':{'name':name,'arguments':'{}'}},
            ]})

        with patch('backend.urllib.request.urlopen',side_effect=[
            call(status['name'],'bad'),call(context['name'],'read'),
            reply({'role':'assistant','content':'Контекст прочитан.'}),
        ]) as provider:
            agent.run('Прочитай открытую модель.',[],threading.Event())

        second=json.loads(provider.call_args_list[1].args[0].data)
        self.assertEqual([t['function']['name'] for t in second['tools']],[context['name']])
        self.assertIn('нет UUID незавершённой операции',second['messages'][-1]['content'])
        mcp.call.assert_called_once_with('tools/call',{'name':context['name'],'arguments':{}})

    def test_standalone_previous_operation_reads_actual_uuid_without_a_model_request(self):
        name='tflex_operation_status'
        operation_id='c683389a-0784-4fb1-a43a-f66cd94d7ff3'
        mcp=Mock(tools=[{'name':name}],application_id='fixture',mode_instructions='')
        mcp.call.return_value={'structuredContent':{'status':'succeeded','operation_id':operation_id}}
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        agent.request_completion=Mock()
        agent.last_mutation_uuid=operation_id
        _,answer=agent.run('Уточни статус предыдущей операции.',[],threading.Event())
        self.assertIn('подтвердил выполнение',answer)
        self.assertIn(operation_id,answer)
        agent.request_completion.assert_not_called()
        mcp.call.assert_called_once_with('tools/call',{'name':name,'arguments':{'operation_id':operation_id}})

    def test_resume_checks_journal_before_requesting_more_operations(self):
        name = 'tflex_operation_status'
        operation_id = 'c683389a-0784-4fb1-a43a-f66cd94d7ff3'
        for status, pending in (('verification_failed', False), ('succeeded', True), ('running', False)):
            with self.subTest(status=status, pending=pending):
                tool = {'name':name,'inputSchema':{'type':'object'},'annotations':{'readOnlyHint':True}}
                mcp = Mock(tools=[tool],application_id='fixture',mode_instructions='')
                mcp.call.return_value = {'structuredContent':{
                    'status':status,'operation_id':operation_id,'reconcile_required':pending,
                }}
                agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
                agent.last_mutation_uuid = operation_id
                agent.needs_resume_context = True
                agent.request_completion = Mock(return_value=(
                    'response', {'role':'assistant','content':'Уточните кромку.'},
                ))
                if pending or status=='running':
                    with self.assertRaisesRegex(RuntimeError,operation_id):
                        agent.run('Продолжай',[],threading.Event())
                    agent.request_completion.assert_not_called()
                    self.assertTrue(agent.needs_resume_context)
                else:
                    agent.run('Продолжай',[],threading.Event())
                    history = agent.request_completion.call_args.args[0]
                    user_entry = next(item for item in history if item['role']=='user')
                    self.assertIn('Состояние по журналу MCP',user_entry['content'][0]['text'])
                mcp.call.assert_called_once_with('tools/call',{'name':name,'arguments':{'operation_id':operation_id}})

    def test_resume_reconciles_only_the_exact_previous_native_write(self):
        operation_id = 'c683389a-0784-4fb1-a43a-f66cd94d7ff3'
        original = {'id':'create_block','args':{'x_mm':20},'document_id':'fixture',
                    'expected_revision':1,'operation_id':operation_id}
        after = {'document_id':'fixture','revision':6}
        names = ['tflex_operation_status','tflex_operation_reconcile']
        tools = [{'name':name,'inputSchema':{'type':'object'},'annotations':{'readOnlyHint':True}}
                 for name in names]
        for matches in (True,False):
            with self.subTest(matches=matches):
                mcp = Mock(tools=tools,application_id='fixture',mode_instructions='')
                mcp.call.side_effect = [
                    {'structuredContent':{'status':'succeeded','operation_id':operation_id,'reconcile_required':True}},
                    {'structuredContent':{'status':'succeeded','request_matches':matches,'mutation_unblocked':True,
                        'context':{'document':after},'operation':{'status':'succeeded','operation_id':operation_id,
                            'id':'create_block','document_after':after}}},
                ]
                agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
                agent.remember_mutation('tflex_run',original)
                agent.needs_resume_context = True
                agent.request_completion = Mock(return_value=('response',{'role':'assistant','content':'Готово.'}))
                if matches:
                    agent.run('Продолжай',[],threading.Event())
                    agent.request_completion.assert_called_once()
                else:
                    with self.assertRaisesRegex(RuntimeError,operation_id):
                        agent.run('Продолжай',[],threading.Event())
                    agent.request_completion.assert_not_called()
                calls = [call.args[1] for call in mcp.call.call_args_list]
                self.assertEqual([item['name'] for item in calls],names)
                self.assertEqual(calls[-1]['arguments']['expected_request'],{
                    key:value for key,value in original.items() if key!='operation_id'
                })

    def test_qwen_must_use_a_real_uuid_for_operation_status(self):
        name = 'tflex_operation_status'
        schema = {'type':'object','required':['operation_id'],
                  'properties':{'operation_id':{'type':'string','format':'uuid'}}}
        mcp = Mock(tools=[{'name':name,'inputSchema':schema,'annotations':{'readOnlyHint':True}}],
                   application_id='fixture',mode_instructions='')
        mcp.call.return_value = {'structuredContent':{'status':'succeeded'}}
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)

        def status_reply(call_id, operation_id):
            return reply({'role':'assistant','tool_calls':[{'id':call_id,'function':{
                'name':name,'arguments':json.dumps({'operation_id':operation_id})}}]})

        operation_id = 'c683389a-0784-4fb1-a43a-f66cd94d7ff3'
        agent.last_mutation_uuid=operation_id
        with patch('backend.urllib.request.urlopen', side_effect=[
            status_reply('placeholder','YOUR_OPERATION_ID_HERE'),status_reply('actual',operation_id),
            reply({'role':'assistant','content':'Исход операции прочитан.'}),
        ]) as provider:
            agent.run('Уточни исход предыдущей операции и опиши его в контексте модели.',[],threading.Event())
        messages = json.loads(provider.call_args_list[1].args[0].data)['messages']
        self.assertIn(operation_id,messages[0]['content'])
        correction = messages[-1]
        self.assertEqual(correction['tool_call_id'],'placeholder')
        self.assertIn('UUID v4',correction['content'])
        mcp.call.assert_called_once_with('tools/call',{'name':name,'arguments':{'operation_id':operation_id}})

    def test_codemode_retries_through_native_mcp_after_recipe_miss(self):
        source={'document_id':'fixture','revision':4}
        for fake in (False,True):
            with self.subTest(fake_tool_response=fake):
                mcp=Mock(tools=self.tools,document=source,application_id='fixture',mode_instructions='')
                def transport(method,request):
                    name=request['name']
                    if name=='tflex_get_context':
                        return {'structuredContent':{'status':'succeeded','document':source}}
                    if name=='tflex_find_operations':
                        return {'structuredContent':{'status':'succeeded','operations':[],'total':0}}
                    self.assertEqual(name,'tflex_run')
                    return {'structuredContent':{'status':'succeeded'}}
                mcp.call.side_effect=transport
                agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin','mcp_mode':'Codemode'},
                               Mock(),Mock(),mcp=mcp)
                def tool(call_id,name,args):
                    return {'role':'assistant','tool_calls':[{'id':call_id,
                        'function':{'name':name,'arguments':json.dumps(args)}}]}
                first=({'role':'assistant','content':'<tool_response>Не найдено подходящего workflow.</tool_response>'}
                       if fake else tool('search','tflex_find_operations',{'group':'recipe','status':'verified'}))
                second=tool('build','tflex_run',{'id':'create_block','args':{'x_mm':4,'y_mm':4,'z_mm':4}})
                agent.request_completion=Mock(side_effect=[
                    ('search',first),('native',second),('done',{'role':'assistant','content':'Построено.'}),
                ])
                self.assertEqual(agent.run('Доработай открытую модель.',[],threading.Event(),
                                           require_execution=True),('done','Построено.'))
                history,tools,_=agent.request_completion.call_args_list[1].args
                self.assertIn('Продолжай ту же задачу пошагово',history[0]['content'])
                self.assertNotIn('tflex_verify_model_features',[item['function']['name'] for item in tools])
                writes=[call.args[1]['arguments'] for call in mcp.call.call_args_list if call.args[1]['name']=='tflex_run']
                self.assertEqual(len(writes),1)
                self.assertEqual((writes[0]['document_id'],writes[0]['expected_revision']),('fixture',4))

    def test_passport_miss_uses_native_capabilities_on_the_first_provider_request(self):
        from bound_mcp import CODEMODE_GUIDANCE
        source={'document_id':'fixture','revision':4}
        tools=[*self.tools,{'name':'tflex_codemode_execute','description':'batch',
                            'inputSchema':{'type':'object','properties':{}}}]
        mcp=Mock(tools=tools,document=source,application_id='fixture',mode_instructions=CODEMODE_GUIDANCE,
                 task_metrics={'codemode_fallback':'bracket_candidate_needs_native_review'})
        mcp.call.return_value={'structuredContent':{'status':'succeeded','document':source}}
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin','mcp_mode':'Codemode'},
                       Mock(),Mock(),mcp=mcp)
        agent.request_completion=Mock(side_effect=[
            ('native',{'role':'assistant','tool_calls':[{'id':'build','function':{'name':'tflex_run',
                'arguments':json.dumps({'id':'create_block','args':{'x_mm':4,'y_mm':4,'z_mm':4}})}}]}),
            ('done',{'role':'assistant','content':'Построено.'}),
        ])
        agent.run('Построй по сохранённому паспорту.',[],threading.Event(),require_execution=True)
        history,offered,_=agent.request_completion.call_args_list[0].args
        self.assertIn('Продолжай ту же задачу пошагово',history[0]['content'])
        self.assertNotIn(CODEMODE_GUIDANCE,history[0]['content'])
        names={tool['function']['name'] for tool in offered}
        self.assertIn('tflex_run',names)
        self.assertNotIn('tflex_codemode_execute',names)
        writes=[call.args[1]['arguments'] for call in mcp.call.call_args_list if call.args[1]['name']=='tflex_run']
        self.assertEqual(len(writes),1)
        self.assertEqual((writes[0]['document_id'],writes[0]['expected_revision']),('fixture',4))

    def test_codemode_rejects_incomplete_recipe_before_dispatch(self):
        name = 'tflex_codemode_execute'
        schema = {'type':'object', 'properties':{'id':{'type':'string','pattern':r'^recipe:'}},
                  'required':['id','args','operation_id','document_id','expected_revision']}
        mcp = Mock(tools=[{'name':name,'inputSchema':schema}], application_id='fixture',
                   mode_instructions='Codemode')
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        invalid = {'role':'assistant','tool_calls':[{'id':'invalid','function':{
            'name':name,'arguments':'{"operation_id":"recipe:invented","args":{}}'}}]}
        with patch('backend.urllib.request.urlopen', side_effect=[
                reply(invalid), reply({'role':'assistant','content':'Проверю каталог.'})]) as provider:
            agent.run('Обработай открытую заготовку.',[],threading.Event())
        correction = json.loads(provider.call_args_list[1].args[0].data)['messages'][-1]
        self.assertEqual(correction['tool_call_id'], 'invalid')
        self.assertIn('document_id, expected_revision, id',correction['content'])
        self.assertIn('пошагово',correction['content'])
        mcp.call.assert_not_called()

    def test_explicit_plan_build_cannot_finish_with_only_text(self):
        mcp = Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        faux = {'role':'assistant','content':'Модель построена.'}
        with patch('backend.urllib.request.urlopen',side_effect=[reply(faux),reply(faux)]) as provider:
            with self.assertRaisesRegex(RuntimeError,'Запрошенный план не выполнен'):
                agent.run('Составь план и построй деталь.',[],threading.Event())
        retry = json.loads(provider.call_args_list[1].args[0].data)
        self.assertIn('Не повторяй уже выполненные операции',retry['messages'][-1]['content'])
        mcp.call.assert_not_called()

    def test_explicit_plan_prompt_offers_planning_tools_without_recipe_search(self):
        tools = {tool['name'] for tool in completion_tools(
            self.tools,True,prompt='Составь проверяемый план и построй модель.')}
        self.assertTrue({'tflex_check_build_plan','tflex_describe_operation','tflex_next_build_step'} <= tools)
        self.assertNotIn('tflex_find_build_routes',tools)
        self.assertNotIn('tflex_find_recipe_stages',tools)
        preview = {tool['name'] for tool in completion_tools(self.tools,True,prompt='Покажи план.')}
        self.assertNotIn('tflex_run',preview)

    def test_compact_checked_plan_executes_only_registered_steps_through_normal_approval(self):
        for preview_tool in ('tflex_check_build_plan','tflex_prepare_passport_build_plan'):
            with self.subTest(preview_tool=preview_tool):
                self.check_compact_registered_plan(preview_tool)

    def check_compact_registered_plan(self,preview_tool):
        from backend import CHECKED_PLAN_TOOL

        names = (preview_tool,'tflex_run','tflex_next_build_step')
        mcp = Mock(tools=[{'name':name,'inputSchema':{'type':'object'},
                           'annotations':{'readOnlyHint':name!='tflex_run'}} for name in names],
                   application_id='fixture',mode_instructions='',stage_label=Mock(return_value='Строю'))
        first = {'id':'create_block','args':{'x_mm':20,'y_mm':12,'z_mm':8},
                 'document_id':'fixture','expected_revision':0}
        second = {'id':'fillet_edges','args':{'radius_mm':2,'edge_refs':[{'id':7}]},
                  'document_id':'fixture','expected_revision':5}
        mcp.call.side_effect = [
            {'structuredContent':{'status':'succeeded','plan_id':'native-plan','first_call':first,
                                  'steps':[{'key':'block'},{'key':'round'}]}},
            {'structuredContent':{'status':'succeeded'}},
            {'structuredContent':{'status':'succeeded','completed':['block'],'next_call':second}},
            {'structuredContent':{'status':'succeeded'}},
            {'structuredContent':{'status':'succeeded','completed':['block','round'],
                                  'execution_finished':True,'verification_pending':False}},
        ]
        approve = Mock(return_value=True)
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin','confirm_mutations':True},
                         approve,Mock(),mcp=mcp)

        def command(call_id,name,args):
            return reply({'role':'assistant','tool_calls':[{'id':call_id,'function':{
                'name':name,'arguments':json.dumps(args)}}]})

        with patch('backend.urllib.request.urlopen',side_effect=[
                command('preview',preview_tool,{}),
                command('build',CHECKED_PLAN_TOOL,{'plan_id':'native-plan'}),
                command('repeat',CHECKED_PLAN_TOOL,{'plan_id':'native-plan'}),
                reply({'role':'assistant','content':'Готово'}),
        ]) as provider:
            agent.run('Построй деталь',[],threading.Event())
        observed = [row.args[1] for row in mcp.call.call_args_list]
        self.assertEqual([row['name'] for row in observed],[preview_tool,'tflex_run',
                         'tflex_next_build_step','tflex_run','tflex_next_build_step'])
        self.assertEqual([row.args[0] for row in approve.call_args_list],['tflex_run','tflex_run'])
        self.assertEqual(observed[2]['arguments']['operation_id'],observed[1]['arguments']['operation_id'])
        self.assertEqual(observed[4]['arguments']['operation_id'],observed[3]['arguments']['operation_id'])
        initial = json.loads(provider.call_args_list[0].args[0].data)
        offered = json.loads(provider.call_args_list[1].args[0].data)
        self.assertNotIn(CHECKED_PLAN_TOOL,[t['function']['name'] for t in initial['tools']])
        self.assertIn(CHECKED_PLAN_TOOL,[t['function']['name'] for t in offered['tools']])

    def test_passport_plan_starts_without_waiting_for_provider_to_repeat_it(self):
        names=('tflex_check_build_plan','tflex_run','tflex_next_build_step')
        document={'document_id':'part','revision':7}
        first={'document_id':'part','expected_revision':7,'id':'create_block','args':{}}
        mcp=Mock(tools=[{'name':name,'inputSchema':{'type':'object'},
                         'annotations':{'readOnlyHint':name!='tflex_run'}} for name in names],
                 document=document,application_id='fixture',mode_instructions='',
                 construction_passports={'drawing':4},stage_label=Mock(return_value='Строю'))
        mcp.feature_report_problems.return_value=[]
        mcp.call.side_effect=[
            {'structuredContent':{'status':'succeeded','plan_id':'p','steps':[{'id':'create_block'}],'first_call':first}},
            {'structuredContent':{'status':'succeeded'}},
            {'structuredContent':{'status':'succeeded','completed':[],
                                  'execution_finished':True,'verification_pending':False}},
        ]
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin','mcp_mode':'Codemode'},Mock(),Mock(),mcp=mcp)
        check={'role':'assistant','tool_calls':[{'id':'preflight','function':{
            'name':'tflex_check_build_plan','arguments':'{}'}}]}

        def after_build():
            self.assertEqual([call.args[1]['name'] for call in mcp.call.call_args_list],
                             ['tflex_check_build_plan','tflex_run','tflex_next_build_step'])
            return reply({'role':'assistant','content':'Готово.'})

        replies=iter([lambda:reply(check),after_build])
        with patch('backend.urllib.request.urlopen',side_effect=lambda *args,**kw:next(replies)()) as provider:
            self.assertEqual(agent.run('Построй по паспорту',[],threading.Event(),require_execution=True)[1],'Готово.')
        self.assertEqual(provider.call_count,2)

    def test_prepared_passport_plan_builds_and_verifies_without_provider(self):
        names=('tflex_run','tflex_next_build_step','tflex_verify_model_features')
        pin={'document_id':'part','revision':7}
        first={'document_id':'part','expected_revision':7,'id':'create_block','args':{}}
        prepared={'plan_id':'p','current':first,'step_count':1,'drawing_id':'drawing','passport_revision':4}
        mcp=Mock(tools=[{'name':name,'inputSchema':{'type':'object'},
                         'annotations':{'readOnlyHint':name!='tflex_run'}} for name in names],
                 document=pin,application_id='fixture',mode_instructions='',
                 construction_passports={'drawing':4},task_metrics={'passport_stepwise_plan':prepared})
        mcp.feature_report_problems.return_value=[]
        def call(method,request):
            if request['name']=='tflex_run':
                mcp.document={**pin,'revision':8}
                return {'structuredContent':{'status':'succeeded'}}
            if request['name']=='tflex_next_build_step':
                return {'structuredContent':{'status':'succeeded','execution_finished':True,
                    'completed':[{'operation_id':request['arguments']['operation_id']}]}}
            self.assertEqual(request['name'],'tflex_verify_model_features')
            self.assertEqual(request['arguments']['expected_revision'],8)
            return {'structuredContent':{'status':'succeeded','all_checks_passed':True,
                                         'geometry_valid':True,'body_count':1}}
        mcp.call.side_effect=call
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin','mcp_mode':'Codemode'},Mock(),Mock(),mcp=mcp)
        with patch.object(agent,'request_completion') as provider:
            self.assertIn('подтвердил геометрию',agent.run(
                'Построй по паспорту',[],threading.Event(),require_execution=True)[1])
        provider.assert_not_called()
        self.assertIsNone(prepared['current'])
        self.assertEqual(prepared['completed_operations'],[prepared['attempted']['operation_id']])

    def test_failed_height_edit_cannot_finish_by_referring_to_the_previous_chamfer(self):
        mcp=Mock(tools=[{'name':'tflex_run','inputSchema':{'type':'object'},'annotations':{}}],
                 application_id='fixture',mode_instructions='')
        mcp.call.return_value={'isError':True,'structuredContent':{'status':'failed','error':{
            'code':'CAD_API_MASS_PROPERTIES_UNAVAILABLE','message':'Пересчёт высоты недоступен в этой версии CAD.'}}}
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        edit={'role':'assistant','tool_calls':[{'id':'height','function':{
            'name':'tflex_run','arguments':'{"id":"resize_orthogonal_profile","args":{}}'}}]}
        unrelated={'role':'assistant','tool_calls':[{'id':'old-chamfer','function':{
            'name':'tflex_run','arguments':'{"id":"chamfer_edges","args":{}}'}}]}
        with patch('backend.urllib.request.urlopen',side_effect=[
            reply(edit),reply(unrelated),reply({'role':'assistant','content':'Фаска проверена. Готово.'}),
        ]):
            with self.assertRaisesRegex(RuntimeError,'правка не подтверждена.*Пересчёт высоты'):
                agent.run('увеличь высоту выталкивания на 100',[],threading.Event(),require_execution=True)
        mcp.call.assert_called_once()

    def test_checked_construction_continues_after_text_instead_of_tool_call(self):
        names = ('tflex_check_build_plan', 'tflex_run', 'tflex_next_build_step')
        first = {'id':'create_block','args':{'x_mm':20,'y_mm':12,'z_mm':8},
                 'document_id':'fixture','expected_revision':0}
        for revision in (0, 1):
            with self.subTest(revision=revision):
                mcp = Mock(tools=[{'name':name,'inputSchema':{'type':'object'},
                                   'annotations':{'readOnlyHint':name!='tflex_run'}} for name in names],
                           application_id='fixture', mode_instructions='',
                           document={'document_id':'fixture','revision':revision})
                mcp.call.return_value = {'structuredContent':{'status':'succeeded','plan_id':'native-plan',
                    'first_call':first,'steps':[{'key':'base'}]}}
                preview = reply({'role':'assistant','tool_calls':[{'id':'preview','function':{
                    'name':'tflex_check_build_plan','arguments':'{}'}}]})
                def text():
                    return reply({'role':'assistant','content':'Готово.'})
                agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'}, Mock(),Mock(),mcp=mcp)
                def execute_plan(plan_id, plan, cancelled):
                    plan['result'] = {'status':'succeeded','completed':['base'],'verification_pending':False}
                    return plan['result']
                with patch.object(agent,'execute_checked_plan',side_effect=execute_plan) as execute, patch(
                        'backend.urllib.request.urlopen',side_effect=[preview,text(),text()]):
                    if revision == 0:
                        agent.run('Построй модель',[],threading.Event(),require_execution=True)
                        execute.assert_called_once()
                        self.assertEqual(execute.call_args.args[:2],('native-plan', {
                            'first_call':first,'step_count':1,'result':{
                                'status':'succeeded','completed':['base'],'verification_pending':False}}))
                    else:
                        with self.assertRaisesRegex(RuntimeError,'MCP не подтвердил построение'):
                            agent.run('Построй модель',[],threading.Event(),require_execution=True)
                        execute.assert_not_called()

    def test_material_mismatch_replans_without_recreating_the_blank(self):
        names = ('tflex_check_build_plan','tflex_run','tflex_next_build_step',
                 'tflex_get_context','tflex_describe_operation')
        mcp = Mock(tools=[{'name':name,'inputSchema':{'type':'object','properties':{
                               'id':{'type':'string'},'args':{'type':'object'}} ,'required':['id','args']}
                               if name=='tflex_run' else {'type':'object'},
                           'annotations':{'readOnlyHint':name!='tflex_run'}} for name in names],
                   application_id='fixture',mode_instructions='',document={'document_id':'part','revision':0})
        writes = []
        preview_count = 0
        def call(_method, request):
            nonlocal preview_count
            name,args = request['name'],request['arguments']
            if name=='tflex_get_context':
                revision = mcp.document['revision']
                result = {'status':'succeeded','document':mcp.document,'operations':[
                    {'top_level':True,'ref':{'document_id':'part','revision':revision,'kind':'operation','id':17}}
                ] if revision else []}
            elif name=='tflex_describe_operation':
                self.assertEqual(args['id'],'hole')
                result = {'status':'succeeded','result':{'id':'hole','mutates':True,'reachable_via':'run',
                    'inputSchema':{'type':'object','properties':{}}}}
            elif name=='tflex_check_build_plan':
                revision = mcp.document['revision']
                call_id = ('create_block','hole')[preview_count]
                preview_count += 1
                result = {'status':'succeeded','plan_id':f'plan-{revision}',
                          'first_call':{'id':call_id,'args':{},'document_id':'part','expected_revision':revision},
                          'steps':([{'key':'blank','id':'create_block'},{'key':'drill','id':'hole'}]
                                   if preview_count==1 else [{'key':'drill','id':'hole'}])}
            elif name=='tflex_run':
                writes.append((args['id'],args['expected_revision'],args['operation_id']))
                mcp.document = {'document_id':'part','revision':args['expected_revision']+1}
                result = {'status':'succeeded'}
            else:
                if args['plan_id']=='plan-0':
                    result = {'status':'failed','error':{'message':
                        'BUILD_PLAN_CHECK_FAILED: blank material expected outside, actual inside'}}
                else:
                    result = {'status':'succeeded','completed':['hole'],'execution_finished':True}
            return {'structuredContent':result}
        mcp.call.side_effect = call
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'}, Mock(),Mock(),mcp=mcp)
        def provider_preview(call_id):
            return reply({'role':'assistant','tool_calls':[{'id':call_id,'function':{
                'name':'tflex_check_build_plan','arguments':'{}'}}]})
        def provider_text():
            return reply({'role':'assistant','content':'Готово.'})
        with patch('backend.urllib.request.urlopen',side_effect=[
                provider_preview('first'),provider_text(),provider_preview('correction'),provider_text(),provider_text(),
        ]) as provider:
            _,answer = agent.run('Построй модель',[],threading.Event(),require_execution=True)
        self.assertEqual(answer,'Готово.')
        self.assertEqual([(name,revision) for name,revision,_uuid in writes],[('create_block',0),('hole',1)])
        self.assertNotEqual(writes[0][2],writes[1][2])
        prompt = json.loads(provider.call_args_list[2].args[0].data)['messages'][-1]['content']
        self.assertIn('BUILD_PLAN_CHECK_FAILED',prompt)
        self.assertIn(writes[0][2],prompt)
        self.assertIn('"revision": 1',prompt)
        self.assertIn('tflex_op_hole',prompt)

    def test_material_plan_repair_requires_a_quoted_user_postcondition_and_live_revision(self):
        mcp = Mock(application_id='fixture',mode_instructions='',
                   document={'document_id':'part','revision':1})
        candidate = {'document_id':'part','expected_revision':1,
                     'steps':[{'key':'drill','id':'hole','args':{'diameter_mm':2}}],'checks':[],
                     'original_check':{'expected':{'samples':[{'point_mm':[0,0,5],'enclosure':'outside'}]}}}
        failed = {'plan_id':'old','error':{'message':'BUILD_PLAN_CHECK_FAILED: blank material'},
                  'repair_candidate':candidate}
        agent = ApiAgent({'url':'http://127.0.0.1:11434/v1','model':'qwen2.5-coder'}, Mock(),Mock(),mcp=mcp)
        valid = 'После сверления проверь, что в [0,0,5] пустота.'
        for source,quote,revision in (
                (valid,'Проверь пустоту после сверления в [0,0,5].',1),
                ('Перед сверлением проверь, что в [0,0,5] пустота.',
                 'Перед сверлением проверь, что в [0,0,5] пустота.',1),
                (valid,valid,2),
                (valid,valid,1),
        ):
            with self.subTest(source=source,quote=quote,revision=revision):
                mcp.document['revision'] = revision
                response = ('provider',{'content':json.dumps({
                    'placement':'after','quote':quote})},None)
                original = {'plan_id':'repair','first_call':{'id':'hole'},'steps':candidate['steps']}
                invoke = Mock(return_value=original)
                with patch.object(agent,'request_schema_completion',return_value=response), patch.object(
                        agent,'build_invoker',return_value=invoke), patch.object(
                        agent,'execute_checked_plan',return_value={'status':'succeeded'}) as execute:
                    result = agent.try_material_plan_repair(source,failed,threading.Event())
                if source==quote==valid and revision==1:
                    self.assertEqual(result,{'status':'succeeded'})
                    execute.assert_called_once()
                    self.assertNotIn('original_check',invoke.call_args.args[1])
                else:
                    self.assertIsNone(result)
                    invoke.assert_not_called()
                    execute.assert_not_called()

    def test_checked_plan_reconciles_an_unknown_write_before_advancing(self):
        for active_revision, expect_success in ((5, True), (6, False)):
            with self.subTest(active_revision=active_revision):
                mcp = Mock(stage_label=Mock(return_value='Строю'), mode_instructions='', application_id='fixture')
                sent = []
                emit = Mock()
                def call(_, request):
                    name, args = request['name'], request['arguments']
                    sent.append((name, args))
                    if name == 'tflex_run':
                        return {'structuredContent': {'status': 'outcome_unknown'}, 'isError': True}
                    if name == 'tflex_operation_reconcile':
                        return {'structuredContent': {
                            'status': 'succeeded', 'mutation_unblocked': True,
                            'operation': {'status': 'succeeded', 'id': 'create_block',
                                          'operation_id': args['operation_id'],
                                          'document_after': {'document_id': 'part', 'revision': 5}},
                            'context': {'document': {'document_id': 'part', 'revision': active_revision}},
                        }}
                    self.assertEqual(name, 'tflex_next_build_step')
                    return {'structuredContent': {
                        'status': 'succeeded', 'completed': ['base'], 'execution_finished': True,
                    }}
                mcp.call.side_effect = call
                agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp,emit=emit)
                plan = {'first_call': {'id': 'create_block', 'args': {},
                                       'document_id': 'part', 'expected_revision': 0}, 'step_count': 1}
                result = agent.execute_checked_plan('plan', plan, threading.Event())
                names = ['tflex_run', 'tflex_operation_reconcile']
                if expect_success:
                    names.append('tflex_next_build_step')
                self.assertEqual([name for name, _ in sent], names)
                self.assertEqual({args['operation_id'] for _, args in sent}, {result['last_operation_id']})
                self.assertEqual(result['status'], 'succeeded' if expect_success else 'outcome_unknown')
                recovered = [entry.args[0]['technical']['recovered_from_journal'] for entry in emit.call_args_list
                             if entry.args[0].get('technical', {}).get('recovered_from_journal')]
                self.assertEqual(recovered, [True] if expect_success else [])

    def test_build_request_does_not_accept_a_text_only_claim_as_completion(self):
        mcp = Mock(mode_instructions='', application_id='fixture', document=None, tools=[{
            'name':'tflex_run', 'inputSchema':{'type':'object'}, 'annotations':{'readOnlyHint':False},
        }])
        shown = Mock()
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp,emit=shown)
        with patch('backend.urllib.request.urlopen',side_effect=[
            reply({'role':'assistant','content':'Модель построена.'}),
            reply({'role':'assistant','content':'Готово.'}),
        ]) as provider:
            with self.assertRaisesRegex(RuntimeError,'MCP не подтвердил построение'):
                agent.run('Построй модель', [], threading.Event(), require_execution=True)
        self.assertEqual(provider.call_count,2)
        mcp.call.assert_not_called()
        kinds = [call.args[0]['type'] for call in shown.call_args_list]
        self.assertEqual(kinds.count('message_superseded'),2)
        self.assertNotIn('message_completed',kinds)

    def test_passport_followup_offers_only_read_tools_until_features_are_checked(self):
        names = ('tflex_run','tflex_verify_model_features')
        mcp = Mock(mode_instructions='', application_id='fixture', document=None,
                   construction_passports={'passport':2}, tools=[
                       {'name':name,'inputSchema':{'type':'object'},
                        'annotations':{'readOnlyHint':name!='tflex_run'}} for name in names])
        mcp.feature_report_problems.side_effect = [['blind_hole'],[]]
        mcp.call.return_value = {'structuredContent':{'status':'succeeded'}}
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        def command(identifier,name):
            return {'id':identifier,'function':{'name':name,'arguments':'{}'}}
        with patch('backend.urllib.request.urlopen',side_effect=[
            reply({'role':'assistant','content':'Построено.'}),
            reply({'role':'assistant','tool_calls':[command('unsafe','tflex_run'),
                command('verify','tflex_verify_model_features')]}),
            reply({'role':'assistant','content':'Признаки проверены.'}),
        ]) as provider:
            _,text = agent.run('Построй по паспорту',[],threading.Event())
        tools = json.loads(provider.call_args_list[1].args[0].data)['tools']
        self.assertEqual([tool['function']['name'] for tool in tools],['tflex_verify_model_features'])
        self.assertEqual(text,'Признаки проверены.')
        self.assertEqual([call.args[1]['name'] for call in mcp.call.call_args_list],['tflex_verify_model_features'])

    def test_explicit_axial_stations_use_the_pinned_plan_without_provider(self):
        doc = {'document_id':'part','revision':7}
        mcp = Mock(mode_instructions='', application_id='fixture', document=doc, construction_passports={})
        mcp.tools = [{'name':name} for name in (
            'tflex_get_context','tflex_check_build_plan','tflex_next_build_step','tflex_run')]
        checked = {'plan_id':'plan','steps':[{'key':'body'}],
                   'first_call':{'id':'create_cylinder','document_id':'part','expected_revision':7}}
        invoke = Mock(side_effect=[{'status':'succeeded','document':doc,'operations':[]}, checked])
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        command = 'Построй осевой профиль по станциям [[0,32,12],[8,32,12]]'
        with (patch.object(agent,'build_invoker',return_value=invoke),
              patch.object(agent,'execute_checked_plan',
                           return_value={'status':'succeeded','verification_pending':False}) as execute,
              patch('backend.urllib.request.urlopen') as provider):
            _, text = agent.run(command,[],threading.Event(),require_execution=True)
            self.assertIsNone(agent.try_axial_stations(command+' и сделай фаску',threading.Event()))
        provider.assert_not_called()
        self.assertIn('Осевой профиль построен',text)
        invoke.assert_called_with('tflex_check_build_plan',
                                  {'document_id':'part','expected_revision':7,
                                   'axial_stations_mm':[[0,32,12],[8,32,12]]})
        self.assertEqual(execute.call_args.args[0],'plan')

    def test_partial_passport_build_continues_with_native_tools_in_same_revision(self):
        names = ('tflex_run', 'tflex_verify_model_features', 'tflex_codemode_execute')
        mcp = Mock(mode_instructions='', application_id='fixture',
                   document={'document_id':'part', 'revision':23},
                   construction_document_id='part', construction_passports={'passport':6},
                   task_metrics={}, tools=[
                       {'name':name, 'inputSchema':{'type':'object'},
                        'annotations':{'readOnlyHint':name=='tflex_verify_model_features'}}
                       for name in names])
        mcp.feature_report_problems.side_effect = [['flange', 'radial_bore'], []]
        mcp.call.return_value = {'structuredContent':{'status':'succeeded'}}
        agent = ApiAgent({'url':'https://example.com/v1', 'model':'Shokin', 'mcp_mode':'Codemode'},
                         Mock(return_value=True), Mock(), mcp=mcp)
        write = {'id':'next', 'function':{'name':'tflex_run', 'arguments':'{}'}}
        with patch('backend.urllib.request.urlopen', side_effect=[
            reply({'role':'assistant','content':'Готова только втулка.'}),
            reply({'role':'assistant','tool_calls':[write]}),
            reply({'role':'assistant','content':'Признаки проверены.'}),
        ]) as provider:
            _, text = agent.run('Построй по паспорту', [], threading.Event())
        recovery = json.loads(provider.call_args_list[1].args[0].data)
        self.assertIn('flange, radial_bore', recovery['messages'][-1]['content'])
        self.assertIn('редакция 23', recovery['messages'][-1]['content'])
        self.assertEqual([tool['function']['name'] for tool in recovery['tools']],
                         ['tflex_run', 'tflex_verify_model_features'])
        self.assertEqual(mcp.call.call_args.args[1]['name'], 'tflex_run')
        self.assertEqual(text, 'Признаки проверены.')

    def test_build_request_keeps_clarification_available_after_a_text_only_claim(self):
        mcp = Mock(mode_instructions='', application_id='fixture', document=None, tools=[{
            'name':'tflex_run', 'inputSchema':{'type':'object'}, 'annotations':{'readOnlyHint':False},
        }])
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        with patch('backend.urllib.request.urlopen',side_effect=[
            reply({'role':'assistant','content':'Готово.'}),
            reply({'role':'assistant','content':'[УТОЧНЕНИЕ] Какую толщину основания принять?'}),
        ]):
            _,text = agent.run('Построй модель',[],threading.Event(),require_execution=True)
        self.assertIn('толщину основания',text)
        mcp.call.assert_not_called()

    def test_direct_native_route_reconciles_only_the_exact_committed_revision(self):
        command = {'id':'scale_drawing_view', 'args':{'scale':.5}, 'operation_id':'lost',
                   'document_id':'sheet', 'expected_revision':4}
        for matches, revision, unblocked, success in (
            (True,5,True,True), (True,6,True,False), (False,5,True,False), (True,5,False,False),
        ):
            with self.subTest(matches=matches,revision=revision,unblocked=unblocked):
                mcp = Mock(stage_label=Mock(return_value='Проверяю'), mode_instructions='', application_id='fixture')
                operation = {'status':'succeeded', 'id':command['id'], 'operation_id':'lost',
                             'document_after':{'document_id':'sheet','revision':5}}
                receipt = {'status':'succeeded','operation':operation,'request_matches':matches,
                           'mutation_unblocked':unblocked,'context':{'document':{'document_id':'sheet','revision':revision}}}
                mcp.call.side_effect = [TimeoutError('lost response'), {'structuredContent':receipt}]
                agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
                invoke = agent.build_invoker(threading.Event(),'drawing_view_edit')
                if success:
                    self.assertEqual(invoke('tflex_run',command),operation)
                else:
                    with self.assertRaisesRegex(RuntimeError,'Сверьте журнал'):
                        invoke('tflex_run',command)
                calls = [item.args[1] for item in mcp.call.call_args_list]
                self.assertEqual([item['name'] for item in calls],['tflex_run','tflex_operation_reconcile'])
                self.assertEqual(calls[1]['arguments'],{
                    'operation_id':'lost', 'expected_request':{key:command[key] for key in (
                        'id','args','document_id','expected_revision',
                    )},
                })

    def test_explicit_auto_packet_uses_compact_tools_and_restores_mcp_after_recipe_miss(self):
        from bound_mcp import AUTO_SEQUENCE

        doc={'document_id':'part','revision':0}
        def tool(name,readonly=False):
            return {'name':name,'inputSchema':{'type':'object'},
                    'annotations':{'readOnlyHint':readonly}}

        mcp=Mock(application_id='fixture',mode_instructions='',document=doc,
                 tools=[tool('tflex_run'),tool(AUTO_SEQUENCE),tool('tflex_get_context',True)])
        mcp.call.return_value={'isError':True,'structuredContent':{
            'status':'failed','mutation_started':False,'error':{'code':'WORKFLOW_NOT_VERIFIED'},
        }}
        from cad_modes import AUTO_CAD_MODE

        settings={'url':'https://example.com/v1','model':'Shokin','mcp_mode':AUTO_CAD_MODE}
        agent=ApiAgent(settings,Mock(return_value=True),Mock(),mcp=mcp)
        packet={'role':'assistant','tool_calls':[{'id':'packet','function':{'name':AUTO_SEQUENCE,
            'arguments':json.dumps({'document_id':'part','expected_revision':0,'operation_id':'fixture',
                                    'steps':[{'key':'stock','id':'recipe:plate','args':{}}]})}}]}
        with patch('backend.urllib.request.urlopen',side_effect=[
                reply(packet),reply({'role':'assistant','content':'Подбираю операции MCP.'})]) as provider:
            agent.run('Выполни работу одним пакетом.',[],threading.Event())
        first,second=[json.loads(call.args[0].data) for call in provider.call_args_list]
        tools=lambda request:{item['function']['name'] for item in request['tools']}
        self.assertIn(AUTO_SEQUENCE,tools(first))
        self.assertNotIn('tflex_run',tools(first))
        self.assertIn('tflex_run',tools(second))
        self.assertNotIn(AUTO_SEQUENCE,tools(second))
        self.assertIn('Продолжай ту же задачу пошагово через MCP',second['messages'][0]['content'])

    def test_rectangular_bore_packet_checks_actual_geometry_with_no_provider_call(self):
        from bound_mcp import AUTO_SEQUENCE
        from cad_modes import AUTO_CAD_MODE

        for prompt,axis,mode in (
            ('Построй плиту 18×12×7 мм со сквозным отверстием Ø4 в центре.', 'Z', 'through'),
            ('Создай блок 25×16×11 мм с глухим отверстием Ø5 глубиной 7 мм по центру вдоль оси Y. '
             'Центр блока в (4;-3;8).', 'Y', 'blind'),
        ):
            with self.subTest(prompt=prompt):
                initial={'document_id':'part','revision':0}
                names=(AUTO_SEQUENCE,'tflex_get_context','tflex_verify_model_features')
                mcp=Mock(document=initial,tools=[{'name':name} for name in names],
                         mode_instructions='',application_id='fixture',construction_passports={},
                         passport_only=False,save_only=False)
                def dispatch(method,params):
                    name,args=params['name'],params['arguments']
                    if name=='tflex_get_context':
                        return {'structuredContent':{'status':'succeeded','document':initial,'operations':[]}}
                    if name==AUTO_SEQUENCE:
                        mcp.document={**initial,'revision':5}
                        return {'structuredContent':{'status':'succeeded','operation_id':args['operation_id'],
                                                     'context':{'document':mcp.document}}}
                    return {'structuredContent':{'status':'succeeded','all_checks_passed':True,
                                                 'geometry_valid':True,'body_count':1}}
                mcp.call.side_effect=dispatch
                agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin','mcp_mode':AUTO_CAD_MODE},
                               Mock(),Mock(),mcp=mcp)
                agent.request_completion=Mock(side_effect=AssertionError)
                _,answer=agent.run(prompt,[],threading.Event(),require_execution=True)
                calls=[call.args[1] for call in mcp.call.call_args_list]
                self.assertEqual([call['name'] for call in calls],list(names[1:2])+[AUTO_SEQUENCE,names[2]])
                self.assertIn(f'по оси {axis}',answer)
                hole=calls[1]['arguments']['steps'][1]['args']
                self.assertEqual((hole['axis'],hole['mode']),(axis,mode))
                self.assertEqual(hole['target_ref'],{'$step':'stock'})
                checks=calls[2]['arguments']['features'][1]['checks']
                self.assertEqual(checks[0]['expected']['void_below'],mode=='through')
                self.assertEqual(len(checks),1 if mode=='through' else 2)
                agent.request_completion.assert_not_called()

    def test_auto_packet_continues_with_an_earlier_confirmed_output(self):
        from bound_mcp import AUTO_SEQUENCE
        from cad_modes import AUTO_CAD_MODE

        document={'document_id':'part','revision':0}
        schema={'type':'object','required':['steps','operation_id','expected_revision','document_id'],
                'properties':{key:{'type':kind} for key,kind in {
                    'steps':'array','operation_id':'string','expected_revision':'integer',
                    'document_id':'string','bindings_from':'string',
                }.items()}}
        mcp=Mock(application_id='fixture',mode_instructions='',document=document,
                 tools=[{'name':AUTO_SEQUENCE,'inputSchema':schema},
                        {'name':'tflex_get_context','inputSchema':{'type':'object'},
                         'annotations':{'readOnlyHint':True}}])
        dispatched=[]
        def dispatch(method,params):
            if params['name']=='tflex_get_context':
                return {'structuredContent':{'status':'succeeded','document':mcp.document}}
            args=params['arguments']
            dispatched.append(args)
            mcp.document={**mcp.document,'revision':mcp.document['revision']+1}
            return {'structuredContent':{'status':'succeeded','id':'auto:sequence',
                'operation_id':args['operation_id'],'context':{'document':mcp.document},
                'results':[{'key':args['steps'][0]['key'],'status':'succeeded'}]}}
        mcp.call.side_effect=dispatch
        def packet(uuid,revision,step):
            args={'document_id':'part','expected_revision':revision,'operation_id':uuid,'steps':[step]}
            return {'role':'assistant','tool_calls':[{'id':uuid,'function':{
                'name':AUTO_SEQUENCE,'arguments':json.dumps(args),
            }}]}
        first=packet('packet1',0,{'key':'stock','id':'create_block','args':{}})
        second=packet('packet2',1,{'key':'bore','id':'hole','args':{'target_ref':{'$step':'stock'}}})
        settings={'url':'https://example.com/v1','model':'Shokin','mcp_mode':AUTO_CAD_MODE}
        agent=ApiAgent(settings,Mock(return_value=True),Mock(),mcp=mcp)
        with patch('backend.urllib.request.urlopen',side_effect=[
                reply(first),reply(second),reply({'role':'assistant','content':'Готово.'})]):
            agent.run('Выполни работу одним пакетом.',[],threading.Event())
        self.assertEqual(len(dispatched),2)
        self.assertNotIn('bindings_from',dispatched[0])
        self.assertEqual(dispatched[1]['bindings_from'],'packet1')

    def test_chat_reconciles_auto_sequence_without_resending_writes(self):
        command={'steps':[{'key':'plate','id':'create_block','args':{}}],'document_id':'part',
                 'expected_revision':0,'operation_id':'original'}
        for document in ('part','other'):
            with self.subTest(document=document):
                mcp=Mock(application_id='fixture',mode_instructions='')
                receipt={'id':'auto:sequence','operation_id':'original','document_id':document,'status':'partial'}
                mcp.call.side_effect=[TimeoutError(),{'structuredContent':receipt,'isError':True}]
                agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
                result=agent.call_chat_tool('tflex_run_auto_sequence',command,threading.Event())
                self.assertEqual(result['structuredContent']['status'],
                                 'partial' if document=='part' else 'outcome_unknown')
                calls=[call.args[1] for call in mcp.call.call_args_list]
                self.assertEqual(calls,[
                    {'name':'tflex_run_auto_sequence','arguments':command},
                    {'name':'tflex_operation_reconcile','arguments':{'operation_id':'original'}},
                ])

    def test_next_chat_turn_reconciles_the_previous_auto_packet(self):
        names=('tflex_operation_status','tflex_operation_reconcile')
        mcp=Mock(application_id='fixture',mode_instructions='',tools=[{'name':name} for name in names])
        command={'steps':[],'document_id':'part','expected_revision':0,'operation_id':'packet'}
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        agent.remember_mutation('tflex_run_auto_sequence',command)
        pending={'id':'auto:sequence','operation_id':'packet','document_id':'part','status':'outcome_unknown'}
        mcp.call.side_effect=[{'structuredContent':pending},{'structuredContent':{**pending,'status':'partial'}}]
        status,_=agent.read_previous_operation(threading.Event(),recover=True)
        self.assertEqual(status,'partial')
        self.assertEqual([call.args[1] for call in mcp.call.call_args_list],
                         [{'name':name,'arguments':{'operation_id':'packet'}} for name in names])

    def test_chat_recipe_only_resumes_a_confirmed_timed_out_prefix(self):
        from queue import Empty

        command = {'id':'recipe:plate', 'args':{'width':5}, 'document_id':'part',
                   'expected_revision':0, 'operation_id':'original'}
        for auto_resume in (True, False):
            with self.subTest(auto_resume=auto_resume):
                mcp = Mock(application_id='fixture', mode_instructions='')
                receipt = {'status':'partial', 'operation_id':'original', 'request_matches':True,
                           'checkpoint_confirmed':True, 'auto_resume':auto_resume,
                           'step_count':3, 'children':['step1'],
                           'context':{'document':{'document_id':'part','revision':2}}}
                mcp.call.side_effect = [Empty(),
                                        {'structuredContent':receipt,'isError':True},
                                        {'structuredContent':{'status':'succeeded'}}]
                agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
                result = agent.call_chat_tool('tflex_codemode_execute',command,threading.Event())
                calls = [call.args[1] for call in mcp.call.call_args_list]
                self.assertEqual(calls[1]['arguments']['expected_request']['args'],command['args'])
                self.assertEqual(len(calls), 3 if auto_resume else 2)
                if auto_resume:
                    continuation = calls[-1]['arguments']
                    self.assertEqual(continuation['resume_from'],'original')
                    self.assertNotEqual(continuation['operation_id'],'original')
                    self.assertEqual(continuation['expected_revision'],2)
                    self.assertEqual(continuation['args'],command['args'])
                self.assertEqual(result['structuredContent']['status'],'succeeded' if auto_resume else 'partial')

    def test_ordinary_chat_stops_before_another_provider_request_when_mutation_cannot_be_proven(self):
        command = {'id':'create_block', 'args':{'x_mm':5,'y_mm':5,'z_mm':5},
                   'document_id':'part', 'expected_revision':0, 'operation_id':'operation-1'}
        mcp = Mock(mode_instructions='', application_id='fixture', document=None, tools=[{
            'name':'tflex_run', 'inputSchema':{'type':'object'}, 'annotations':{'readOnlyHint':False},
        }])
        mcp.call.side_effect = [
            TimeoutError('lost response'),
            {'structuredContent': {'status':'succeeded', 'request_matches':False,
                'operation': {'status':'succeeded', 'id':'create_block', 'operation_id':'operation-1',
                              'document_after':{'document_id':'part','revision':1}},
                'context': {'document':{'document_id':'part','revision':1}}}},
        ]
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        with patch('backend.urllib.request.urlopen', return_value=reply({
            'role':'assistant', 'tool_calls':[{'id':'call-1','function': {
                'name':'tflex_run', 'arguments':json.dumps(command),
            }}],
        })) as provider:
            with self.assertRaisesRegex(RuntimeError, 'operation-1'):
                agent.run('Построй деталь', [], threading.Event())
        provider.assert_called_once()
        self.assertEqual([call.args[1]['name'] for call in mcp.call.call_args_list],
                         ['tflex_run','tflex_operation_reconcile'])
        self.assertEqual(mcp.call.call_args.args[1]['arguments']['expected_request']['args'],command['args'])
        self.assertEqual(agent.messages[-1]['tool_call_id'],'call-1')
        self.assertEqual(json.loads(agent.messages[-1]['content'])['status'],'outcome_unknown')

    def test_checked_plan_does_not_replay_a_step_after_its_verification_failed(self):
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock())
        invoke = Mock(side_effect=[{'status':'succeeded'},RuntimeError('BUILD_PLAN_CHECK_FAILED')])
        plan = {'first_call':{'id':'create_block','args':{}},'step_count':2}
        with patch.object(agent,'build_invoker',return_value=invoke):
            result = agent.execute_checked_plan('plan',plan,threading.Event())
            self.assertEqual(result['status'],'partial')
            self.assertEqual(result['applied_steps'],1)
            self.assertIs(agent.execute_checked_plan('plan',plan,threading.Event()),result)
        self.assertEqual([call.args[0] for call in invoke.call_args_list],['tflex_run','tflex_next_build_step'])

    def test_compact_parallel_writes_allow_readback_and_defer_second_write(self):
        tools = [{'name':name,'inputSchema':{'type':'object'},
                  'annotations':{'readOnlyHint':name=='tflex_get_context'}}
                 for name in ('tflex_run','tflex_get_context')]
        mcp = Mock(tools=tools,application_id='fixture',mode_instructions='')
        mcp.call.return_value = {'structuredContent':{'status':'succeeded'}}
        emit = Mock()
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp,emit=emit)

        def call(call_id,name,args):
            return {'id':call_id,'function':{'name':name,'arguments':json.dumps(args)}}

        create = call('first','tflex_run',{'id':'create_block','expected_revision':0})
        stale = call('stale','tflex_run',{'id':'create_cylinder','expected_revision':0})
        read = call('read','tflex_get_context',{})
        updated = call('second','tflex_run',{'id':'create_cylinder','expected_revision':5})
        with patch('backend.urllib.request.urlopen',side_effect=[
                reply({'role':'assistant','tool_calls':[create,stale,read]}),
                reply({'role':'assistant','tool_calls':[updated]}),
                reply({'role':'assistant','content':'Готово'}),
        ]) as provider:
            agent.run('Создай два тела',[],threading.Event())
        wire = [call.args[1] for call in mcp.call.call_args_list]
        self.assertEqual([(row['name'],row['arguments'].get('expected_revision')) for row in wire],
                         [('tflex_run',0),('tflex_get_context',None),('tflex_run',5)])
        history = json.loads(provider.call_args_list[1].args[0].data)['messages']
        self.assertIn('отложена',next(row['content'] for row in history if row.get('tool_call_id')=='stale'))
        self.assertTrue(any(event.args[0]['type']=='model_tool_deferred' for event in emit.call_args_list))

    def test_compact_unknown_sibling_blocks_write_before_dispatch(self):
        mcp = Mock(tools=[{'name':'tflex_run','inputSchema':{'type':'object'}}],
                   application_id='fixture',mode_instructions='')
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        bundled = {'role':'assistant','tool_calls':[
            {'id':'first','function':{'name':'tflex_run','arguments':'{}'}},
            {'id':'unknown','function':{'name':'tflex_unknown','arguments':'{}'}},
        ]}
        with patch('backend.urllib.request.urlopen',side_effect=[
                reply(bundled),reply({'role':'assistant','content':'Контекст нужен.'})
        ]):
            agent.run('Создай два тела',[],threading.Event())
        mcp.call.assert_not_called()

    def test_unverified_mutation_reads_context_before_stopping_the_turn(self):
        names = ['tflex_run', 'tflex_get_context']
        tools = [{'name':name, 'inputSchema':{'type':'object'},
                  'annotations':{'readOnlyHint':index == 1}} for index,name in enumerate(names)]
        for status, queued_read in (('committed_unverified', True), ('verification_failed', False)):
            with self.subTest(status=status, queued_read=queued_read):
                mcp = Mock(tools=tools, application_id='fixture', mode_instructions='')
                mcp.call.side_effect = [
                    {'isError':True,'structuredContent':{'status':status,'operation_id':'unverified-uuid'}},
                    {'structuredContent':{'status':'succeeded'}},
                ]
                agent = ApiAgent({'url':'https://provider.example/v1','model':'fixture'}, Mock(), Mock(), mcp=mcp)
                requested = ['tflex_run','tflex_run'] + (['tflex_get_context'] if queued_read else [])
                calls = [{'id':str(index),'function':{'name':name,'arguments':'{}'}}
                         for index,name in enumerate(requested)]
                agent.request_completion = Mock(return_value=('first',{'role':'assistant','tool_calls':calls}))
                with self.assertRaisesRegex(RuntimeError,'unverified-uuid'):
                    agent.run('Задача', [], threading.Event())
                agent.request_completion.assert_called_once()
                self.assertEqual([request.args[1]['name'] for request in mcp.call.call_args_list], names)
                outputs = [message for message in agent.messages if message.get('role') == 'tool']
                self.assertEqual([message['tool_call_id'] for message in outputs], ['0','1','2'] if queued_read else ['0','1'])
                self.assertIn('Вызов не выполнен', outputs[1]['content'])

    def test_json_printed_as_prose_is_not_dispatched(self):
        mcp = Mock(tools=[], application_id='fixture', mode_instructions='')
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'}, Mock(), Mock(), mcp=mcp)
        raw = '```json\n{"function_name":"tflex_find_operations","arguments":{"group":"recipe"}}\n```'
        agent.request_completion = Mock(return_value=('api-1',{'role':'assistant','content':raw}))
        with self.assertRaisesRegex(RuntimeError, 'дважды вернул команду'):
            agent.run('Построй модель', [], threading.Event())
        self.assertEqual(agent.request_completion.call_count,2)
        mcp.call.assert_not_called()

    def test_operation_schema_checks_malformed_nested_geometry(self):
        from api_tool_profiles import operation_argument_issue

        cylinder, _ = self.described_operations['structuredContent']['operations']
        geometry = {'diameter_mm':18,'height_mm':7,'center_mm':[0,0,3.5]}
        self.assertIsNone(operation_argument_issue(geometry, cylinder['inputSchema']))
        issue = operation_argument_issue(dict(geometry, expected={'size_mm':{'min_mm':[0,0,0]}}),
                                         cylinder['inputSchema'])
        self.assertIn('args.expected.size_mm', issue)

    def test_operation_schema_checks_enums_limits_and_nonfinite_values(self):
        from api_tool_profiles import operation_argument_issue
        self.assertIsNone(operation_argument_issue('X',{'type':'string','enum':['X','Y','Z']}))
        self.assertIn('допустимые значения',operation_argument_issue('W',{'type':'string','enum':['X','Y','Z']}))
        self.assertIn('> 0',operation_argument_issue(0,{'type':'number','exclusiveMinimum':0}))
        self.assertIn('≤ 32',operation_argument_issue(33,{'type':'integer','maximum':32}))
        self.assertIn('конечным',operation_argument_issue(float('nan'),{'type':'number'}))
        self.assertIn('конечным',operation_argument_issue(10**400,{'type':'number'}))

    def test_cad_admission_distinguishes_single_block_from_other_topology(self):
        from api_tool_profiles import operation_context_issue
        snapshot={'status':'succeeded','operations':[{'type':'Block','top_level':True}]}
        self.assertIsNone(operation_context_issue('drill_side_blind_bore',snapshot))
        self.assertIsNotNone(operation_context_issue('drill_side_blind_bore',{
            **snapshot,'operations':[{'type':'Cylinder','top_level':True}]}))
        self.assertIsNotNone(operation_context_issue('drill_side_blind_bore',{
            **snapshot,'operations':snapshot['operations']*2}))
        self.assertIsNone(operation_context_issue('hole',snapshot))

    def test_parametric_stock_edit_uses_native_profiles_and_allows_a_named_block_with_bores(self):
        from api_tool_profiles import operation_context_issue
        from progress import Task
        self.assertTrue(Task('Увеличь длину на 20, перестрой').edits_model())
        ordered=[{'type':'Block','top_level':False},{'type':'Cylinder','top_level':False},
                 {'type':'BooleanOperation','top_level':True}]
        simple={'status':'succeeded','operations':ordered,'profiles':[]}
        self.assertIsNone(operation_context_issue('resize_parametric_block',simple))
        self.assertIn('3D-профилями',operation_context_issue('resize_parametric_block',
            {**simple,'profiles':[{'type':'Profile'}]}))
        wrong=[*ordered,{'type':'ThickenExtrusion','top_level':False}]
        self.assertIsNotNone(operation_context_issue('resize_parametric_block',{**simple,'operations':wrong}))
        self.assertIsNone(operation_context_issue('resize_axial_section',{**simple,'operations':wrong}))

    def test_repeated_block_resize_rejects_fabricated_parameters_before_any_cad_write(self):
        document={'document_id':'bracket','revision':0}
        current={'status':'succeeded','document':document,'profiles':[{'type':'Profile'}],
                 'operations':[{'type':'BooleanOperation','top_level':True}]}
        tools=[{'name':'tflex_get_context','inputSchema':{'type':'object'},'annotations':{'readOnlyHint':True}},
               {'name':'tflex_run','inputSchema':{'type':'object'},'annotations':{}}]
        mcp=Mock(tools=tools,document=document,application_id='test',mode_instructions='')
        mcp.call.return_value={'structuredContent':current}
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin','mcp_mode':'Codemode'},Mock(),Mock(),mcp=mcp)

        def action(call_id,operation,params):
            return call_id,{'role':'assistant','tool_calls':[{'id':call_id,'function':{
                'name':'tflex_run','arguments':json.dumps({'id':operation,'args':params})}}]}

        agent.request_completion=Mock(side_effect=[
            action('one','resize_parametric_block',{'axis':'X','expected_mm':117,'value_mm':137}),
            action('new-document','create_document',{}),
            action('two','resize_parametric_block',{'axis':'X','expected_mm':70,'value_mm':90}),
        ])
        with self.assertRaisesRegex(RuntimeError,'3D-профилями'):
            agent.run('Увеличь длину на 20, перестрой',[],threading.Event(),require_execution=True)
        names=[call.args[1]['name'] for call in mcp.call.call_args_list]
        self.assertEqual(names,['tflex_get_context'])
        self.assertEqual(agent.request_completion.call_count,3)
        self.assertEqual(mcp.document,document)

    def test_xml_tool_plan_is_retried_without_dispatching_text(self):
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='')
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'}, Mock(), Mock(), mcp=mcp)
        pseudo = '<xml><function name="tflex_find_build_routes"></function></xml>'
        with patch('backend.urllib.request.urlopen',side_effect=[
                reply({'role':'assistant','content':pseudo}),reply({'role':'assistant','content':'Уточните профиль.'})
        ]) as provider:
            agent.run('Сделай втулку',[],threading.Event())
        retry = json.loads(provider.call_args_list[1].args[0].data)
        self.assertIn('tool_calls',retry['messages'][-1]['content'])
        mcp.call.assert_not_called()

    def test_contextual_cad_request_retries_printed_json_without_echoing_it(self):
        from progress import Task

        prompt = 'На открытой детали сделай фаску 2 мм.'
        fence = '```'
        pseudo = ('Подставьте текущую ревизию:\n' + fence + 'json\n'
                  '{"name":"tflex_run","arguments":{"expected_revision":"<unknown>"}}\n' + fence)
        for model in ('Shokin','qwen3.5:9b'):
            with self.subTest(model=model):
                mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='')
                agent = ApiAgent({'url':'https://provider.example/v1','model':model}, Mock(), Mock(), mcp=mcp)
                with patch('backend.urllib.request.urlopen',side_effect=[
                    reply({'role':'assistant','content':pseudo}),
                    reply({'role':'assistant','content':'[УТОЧНЕНИЕ] Какую кромку обработать?'}),
                ]) as provider:
                    _, text = agent.run(prompt,[],threading.Event(),require_execution=Task(prompt).expects_cad_execution())
                history = json.loads(provider.call_args_list[1].args[0].data)['messages']
                self.assertNotIn(pseudo, [item.get('content') for item in history])
                self.assertIn('tool_calls', history[-1]['content'])
                self.assertIn('Какую кромку', text)
                mcp.call.assert_not_called()

    def test_compact_passport_read_keeps_sources_and_review_targets_without_duplicate_body(self):
        from backend import tool_payload
        body={'features':[{'id':'hole_1'}],'passport':{'views':[{'id':'top'}]}}
        targets=[{'box':[10,20,30,40]}]
        audit={**body,'automatic_review':{'targets':targets},'unclassified_regions':targets,
               'unclassified_count':1,'issues':[{'code':'NO_GEOMETRY_VIEW'}]}
        record={'drawing_id':'passport','revision':2,'body':body,'audit':audit,
                'ocr':{'candidates':[{'id':'d1','text':'6'}]}}
        response={'structuredContent':record}
        for tool in ('tflex_get_drawing_passport','tflex_save_drawing_passport'):
            with self.subTest(tool=tool):
                small=json.loads(tool_payload(response,compact=True,name=tool))
                self.assertEqual(small['body'],body)
                self.assertEqual(small['ocr'],record['ocr'])
                self.assertEqual(small['audit']['automatic_review']['targets'],targets)
                self.assertEqual(small['audit']['issues'],audit['issues'])
                self.assertEqual(small['audit']['unclassified_count'],1)
                self.assertNotIn('features',small['audit'])
                self.assertNotIn('passport',small['audit'])
                self.assertNotIn('unclassified_regions',small['audit'])
                self.assertEqual(json.loads(tool_payload(response,name=tool)),record)
        self.assertIn('features',record['audit'])

    def test_text_lists_of_tools_are_detected_for_retry(self):
        from backend import text_tool_name

        valid = '[{"name":"tflex_get_context","arguments":{}}]'
        invalid = '[{"name":"tflex_run","arguments":{"expected_revision":{{revision}}}}]'
        self.assertEqual(text_tool_name(valid), 'tflex_get_context')
        self.assertEqual(text_tool_name('{"name":"tflex_check_build_plan","arguments":{"x":1 /* note */}}'),
                         'tflex_check_build_plan')
        self.assertEqual(text_tool_name('```json\n'+invalid+'\n```'), 'tflex_run')
        self.assertIsNone(text_tool_name('Пример ответа\n```json\n'+valid+'\n```'))

    def test_embedded_json_tool_example_is_detected_only_in_passport_phase(self):
        from backend import text_tool_name
        text = ('Я выполнил следующие действия:\n```json\n'
                '{"function":"tflex_save_drawing_passport","arguments":{}}\n```')
        self.assertIsNone(text_tool_name(text))
        self.assertEqual(text_tool_name(text,embedded=True),'tflex_save_drawing_passport')

    def test_printed_passport_draft_gets_one_focused_tool_retry(self):
        mcp = Mock(tools=self.tools, application_id='fixture', mode_instructions='', passport_only=True)
        agent = ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},
                         Mock(), Mock(), mcp=mcp)
        args = {'drawing_id':'6e9ab760-66e3-47eb-9729-1e35c06d0c21',
                'expected_revision':1,'candidate_ids':['d1'],'features':[],
                'passport':{'views':[],'steps':[],'gaps':[]}}
        printed = 'Записываю паспорт.\n```json\n'+json.dumps(args)+'\n```'
        actual = {'id':'save','function':{'name':'tflex_save_drawing_passport','arguments':json.dumps(args)}}
        final = {'role':'assistant','content':'Записал черновик.'}
        mcp.call.return_value = {'structuredContent':{'drawing_id':args['drawing_id'],'revision':2}}

        def repair(messages, tools, cancelled):
            self.assertIn(printed, [item.get('content') for item in messages])
            self.assertEqual([tool['function']['name'] for tool in tools], ['tflex_save_drawing_passport'])
            mcp.call.assert_not_called()
            return 'repaired',{'role':'assistant','tool_calls':[actual]}

        outcomes=iter([('text',{'role':'assistant','content':printed}),repair,('final',final)])

        def complete(*params):
            outcome=next(outcomes)
            return outcome(*params) if callable(outcome) else outcome

        with patch.object(agent, 'request_completion', side_effect=complete):
            self.assertEqual(agent.run('Подготовь паспорт',[],threading.Event()),('final','Записал черновик.'))
        mcp.call.assert_called_once_with('tools/call', {'name':'tflex_save_drawing_passport','arguments':args})

        mcp.call.reset_mock()
        question = printed + '\n[УТОЧНЕНИЕ] Какой диаметр отверстия?'
        with patch.object(agent, 'request_completion',
                return_value=('question', {'role':'assistant','content':question})) as provider:
            self.assertEqual(agent.run('Уточни диаметр',[],threading.Event()),('question',question))
            provider.assert_called_once()
        mcp.call.assert_not_called()

    def test_ready_passport_receipt_finishes_the_provider_turn_only_for_the_task_passport(self):
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        args={'drawing_id':drawing_id,'expected_revision':1,'candidate_ids':['d1'],
              'features':[],'passport':{'views':[],'steps':[],'gaps':[]}}
        response={'role':'assistant','tool_calls':[{'id':'save','function':{
            'name':'tflex_save_drawing_passport','arguments':json.dumps(args),
        }}]}
        for target,feature_id,fast in ((drawing_id,'base',True),('different','base',False),
                                      (drawing_id,'unlinked',False)):
            with self.subTest(target=target,feature=feature_id):
                mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='',passport_only=True)
                mcp.call.return_value={'structuredContent':{
                    'drawing_id':drawing_id,'revision':2,
                    'body':{'passport':{'source_requirements':[{'feature_id':'base'}]}},
                    'audit':{'complete_for_listed_features':True,'features':[{'id':feature_id}]},
                }}
                agent=ApiAgent({'url':'https://provider.example/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
                later={'role':'assistant','content':'Проверьте данные.'}
                with patch.object(agent,'request_completion',side_effect=[('save',response),('later',later)]) as provider:
                    item,text=agent.run('Построй модель по паспорту',[],threading.Event(),
                                        require_execution=True,ready_passport_id=target)
                self.assertEqual(provider.call_count,1 if fast else 2)
                self.assertEqual(item,'save' if fast else 'later')
                self.assertIn('редакции 2' if fast else 'Проверьте',text)
                mcp.call.assert_called_once()

    def test_recovery_publishes_only_the_same_revision_checked_by_mcp(self):
        from unittest.mock import call
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        record={'drawing_id':drawing_id,'revision':3,'body':{'candidate_ids':['d1']}}
        draft={'features':[],'passport':{'views':[],'steps':[],'gaps':[]}}
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        agent=ApiAgent({'url':'http://127.0.0.1:11434/v1','model':'qwen2.5-coder:latest'},
                       Mock(),Mock(),mcp=mcp)
        base_args={'drawing_id':drawing_id,'expected_revision':3,'candidate_ids':['d1'],**draft}
        saved={'drawing_id':drawing_id,'revision':4}
        for ready, verified_revision in ((False,3),(True,4),(True,3)):
            with self.subTest(ready=ready,revision=verified_revision):
                preflight={'status':'succeeded','drawing_id':drawing_id,'revision':verified_revision,
                           'ready_for_construction':ready}
                mcp.call.reset_mock()
                mcp.call.side_effect=[{'structuredContent':value} for value in (record,preflight,saved)]
                with patch.object(agent,'request_completion',return_value=(
                        'recovery',{'role':'assistant','content':json.dumps(draft)})) as provider:
                    reply=agent.recover_passport_draft(drawing_id,'Размеры подтверждены.',threading.Event())
                    self.assertEqual(provider.call_args.args[1],[])
                    self.assertIn('response_schema',provider.call_args.kwargs)
                expected=[
                    call('tools/call',{'name':'tflex_get_drawing_passport','arguments':{'drawing_id':drawing_id}}),
                    call('tools/call',{'name':'tflex_check_drawing_passport_update','arguments':base_args}),
                ]
                if ready and verified_revision==3:
                    expected.append(call('tools/call',{'name':'tflex_save_drawing_passport','arguments':base_args}))
                    self.assertEqual(reply[0],'recovery')
                else:
                    self.assertIsNone(reply)
                self.assertEqual(mcp.call.call_args_list,expected)

    def test_passport_recovery_uses_only_unambiguous_evidence_to_relink_a_view(self):
        from backend import PassportDraftBlocked
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        receipt={'status':'succeeded','drawing_id':drawing_id,'revision':3}
        issue={**receipt,'ready_for_construction':False,
               'issues':[{'code':'FEATURE_VIEW_MISSING','id':'hole'}]}
        feature={'id':'hole','label':'Отверстие','required':['diameter'],'view_ids':[],
                 'parameters':{'diameter':{'status':'confirmed','value':8,'unit':'mm',
                     'source_box':[12,14,5,6],'requirement_ids':['diameter']}}}
        view={'id':'front','kind':'view','label':'Главный вид','reviewed':True,'box':[0,0,100,100]}
        second={'id':'section','kind':'section','label':'Разрез','reviewed':True}
        for second_box,prior_views,expected in (
                ([150,0,100,100],[],True),([4,5,90,90],[],False),([150,0,100,100],['section'],False)):
            with self.subTest(second_box=second_box,prior_views=prior_views):
                record={**receipt,'body':{'candidate_ids':['d1'],'features':[
                    {**feature,'view_ids':prior_views}]}}
                draft={'features':[feature],'passport':{
                    'views':[view,{**second,'box':second_box}],
                    'steps':[{'id':'bore','operation':'hole','feature_ids':['hole'],'check':'diameter'}],
                    'gaps':[],'source_requirements':[{'id':'diameter','feature_id':'hole',
                        'description':'Диаметр','expected_value':8,'box':[12,14,5,6]}],
                }}
                mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
                result=[record,issue,{**receipt,'ready_for_construction':True} if expected else issue]
                if expected:
                    result.append({**receipt,'revision':4})
                mcp.call.side_effect=[{'structuredContent':value} for value in result]
                agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
                reply={'role':'assistant','tool_calls':[{'id':'draft-1','function':{
                    'name':'drawing_passport_draft','arguments':json.dumps(draft)}}]}
                with patch.object(agent,'request_completion',return_value=('draft',reply)) as provider:
                    if expected:
                        actual=agent.recover_passport_draft(drawing_id,'Размеры подтверждены.',threading.Event())
                        self.assertEqual(actual[0],'draft')
                        provider.assert_called_once()
                    else:
                        with self.assertRaisesRegex(PassportDraftBlocked,'связать с его видом'):
                            agent.recover_passport_draft(drawing_id,'Размеры подтверждены.',threading.Event())
                        self.assertEqual(provider.call_count,2)
                requests=[entry.args[1] for entry in mcp.call.call_args_list]
                if expected:
                    self.assertEqual(requests[-1]['name'],'tflex_save_drawing_passport')
                    saved=requests[-1]['arguments']
                    self.assertEqual(saved,requests[-2]['arguments'])
                    self.assertEqual(saved['features'],[{**feature,'view_ids':['front']}])
                    self.assertEqual(saved['passport'],draft['passport'])
                else:
                    self.assertEqual(requests[-1]['name'],'tflex_check_drawing_passport_update')
                    self.assertEqual(requests[-1]['arguments']['features'],[feature])

    def test_flash_passport_recovery_only_accepts_the_offered_draft_function(self):
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        record={'drawing_id':drawing_id,'revision':3,'body':{'candidate_ids':['d1']}}
        draft={'features':[],'passport':{'views':[],'steps':[],'gaps':[]}}
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        valid={'role':'assistant','tool_calls':[{'id':'draft-1','function':{
            'name':'drawing_passport_draft','arguments':json.dumps(draft)}}]}
        def tool_reply(fields):
            return {'role':'assistant','tool_calls':[{'id':'draft-1','function':{
                'name':'drawing_passport_draft','arguments':json.dumps(fields)}}]}
        wrapped=tool_reply({'features':json.dumps(draft['features']),'passport':json.dumps(draft['passport'])})
        wrong_type=tool_reply({'features':'{}','passport':draft['passport']})
        for accepted,response in ((False,{'role':'assistant','content':json.dumps(draft)}),
                                  (True,valid),(True,wrapped),(False,wrong_type)):
            with self.subTest(accepted=accepted,response=response):
                mcp.call.reset_mock()
                preflight={'status':'succeeded','drawing_id':drawing_id,'revision':3,'ready_for_construction':True}
                mcp.call.side_effect=[{'structuredContent':value} for value in (
                    record,preflight,{'drawing_id':drawing_id,'revision':4},
                )]
                with patch.object(agent,'request_completion',return_value=('draft',response)) as provider:
                    result=agent.recover_passport_draft(drawing_id,'Размеры подтверждены.',threading.Event())
                self.assertEqual([tool['function']['name'] for tool in provider.call_args.args[1]],
                                 ['drawing_passport_draft'])
                self.assertEqual(provider.call_args.kwargs,{})
                tools_called=[entry.args[1]['name'] for entry in mcp.call.call_args_list]
                self.assertEqual(tools_called,['tflex_get_drawing_passport']+(
                    ['tflex_check_drawing_passport_update','tflex_save_drawing_passport'] if accepted else []))
                self.assertEqual(result[0] if result else None,'draft' if accepted else None)
                if accepted:
                    args=mcp.call.call_args_list[-1].args[1]['arguments']
                    self.assertEqual({key:args[key] for key in draft},draft)


    def test_local_clarification_compiles_compact_draft_before_mcp_preflight(self):
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs','drawing_text_only':True}
        record={'drawing_id':drawing_id,'revision':1,'body':{'candidate_ids':['d1']}}
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        ready={'status':'succeeded','drawing_id':drawing_id,'revision':1,'ready_for_construction':True}
        mcp.call.side_effect=[{'structuredContent':result} for result in (record,ready,{**ready,'revision':2})]
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        compact={'views':[{'i':'front','k':'section','l':'Разрез','r':True,'b':[0,0,80,60]}],
                 'features':[{'i':'hole','l':'Отверстие','v':['front'],'r':['diameter'],
                              'p':[{'k':'diameter','s':'confirmed','v':28,'e':{'c':['d1'],'u':'mm'}}]}],
                 'steps':[{'i':'cut','o':'Вырезать отверстие','f':['hole'],'c':'Диаметр'}],
                 'gaps':[],'source_requirements':[{'i':'bore-d','f':'hole','k':'diameter','d':'Ø28','v':28}]}
        function='drawing_passport_compact_draft'
        reply={'tool_calls':[{'function':{'name':function,'arguments':json.dumps(compact)}}]}
        with patch.object(agent,'read_provider_response',return_value=(reply,None)) as wire:
            result=agent.recover_passport_draft(drawing_id,'Подтверждаю Ø28.',threading.Event(),user_clarified=True)
        self.assertIsNotNone(result)
        body=json.loads(wire.call_args.args[0].data)
        self.assertEqual(body['tool_choice']['function']['name'],function)
        self.assertEqual(body['max_tokens'],32768)
        check,save=(call.args[1] for call in mcp.call.call_args_list[-2:])
        self.assertEqual(check['name'],'tflex_check_drawing_passport_update')
        self.assertEqual(check['arguments'],save['arguments'])
        self.assertEqual(save['arguments']['features'][0]['parameters']['diameter'],{
            'value':28,'status':'confirmed','unit':'mm','candidate_ids':['d1'],'requirement_ids':['bore-d'],
        })

    def test_fresh_local_raster_offers_compact_draft_and_keeps_normal_preflight(self):
        from backend import PassportDraftBlocked
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        record={'drawing_id':drawing_id,'revision':1,'source':{'sha256':'a'*64,'width':100,'height':100},
                'body':{'candidate_ids':[],'features':[]}}
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        ready={'status':'succeeded','drawing_id':drawing_id,'revision':1,'ready_for_construction':False,
               'issues':[{'code':'VIEW_UNREVIEWED','id':'front'}]}
        strokes={'status':'succeeded','drawing_id':drawing_id,'revision':1,'regions':[
            {'box':[0,0,100,62],'strokes':[],'circles':[{'center_px':[40,32],'radius_px':12}]},
        ]}
        mcp.call.side_effect=[{'structuredContent':value} for value in (record,strokes,ready)]
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs','drawing_text_only':True}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        draft={'views':[{'i':'front','k':'view','l':'Главный','r':True,'b':[0,0,80,60]}],
               'features':[],'steps':[],'gaps':[],'source_requirements':[]}
        reply={'tool_calls':[{'function':{'name':'drawing_passport_compact_draft','arguments':json.dumps(draft)}}]}
        with patch.object(agent,'read_provider_response',return_value=(reply,None)) as wire:
            with self.assertRaisesRegex(PassportDraftBlocked,'Главный'):
                agent.recover_passport_draft(drawing_id,'Построй модель.',threading.Event())
        self.assertEqual(json.loads(wire.call_args.args[0].data)['tool_choice']['function']['name'],
                         'drawing_passport_compact_draft')
        self.assertEqual([call.args[1]['name'] for call in mcp.call.call_args_list],
                         ['tflex_get_drawing_passport','tflex_read_drawing_strokes','tflex_check_drawing_passport_update'])
        body=json.loads(wire.call_args.args[0].data)
        self.assertIn('"circular_strokes_px": [{"center_px": [40, 32], "radii_px": [12]}]',
                      body['messages'][-1]['content'])
        self.assertTrue(mcp.call.call_args_list[1].args[1]['arguments']['include_circles'])
        request=mcp.call.call_args.args[1]['arguments']
        self.assertFalse(request['passport']['views'][0]['reviewed'])

    def test_first_raster_draft_receives_calibrated_circles_and_section_bores(self):
        from backend import PassportDraftBlocked
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        record={'drawing_id':drawing_id,'revision':1,'source':{'sha256':'a'*64,'width':100,'height':100},
                'body':{'candidate_ids':[],'features':[]}}
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        mcp.call.side_effect=[{'structuredContent':value} for value in (
            record,{'status':'succeeded','drawing_id':drawing_id,'revision':1,
                    'ready_for_construction':False,'issues':[{'code':'VIEW_UNREVIEWED','id':'front'}]},
        )]
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs','drawing_text_only':True}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        draft={'views':[{'i':'front','k':'view','l':'Главный','r':True,'b':[0,0,80,60]}],
               'features':[],'steps':[],'gaps':[],'source_requirements':[]}
        reply={'tool_calls':[{'function':{'name':'drawing_passport_compact_draft','arguments':json.dumps(draft)}}]}
        scale={'px_per_mm':3.1305,'source_spans':[{'nominal_mm':70},{'nominal_mm':68}],'reviewed':False}
        bores=[{'diameter_mm_estimated':22,'counterbore_diameter_mm_estimated':32.3}]
        with (patch('drawing_input.drawing_stroke_evidence',return_value=[{'box':[0,0,80,60]}]),
              patch('drawing_feature_evidence.drawing_circle_evidence',return_value=[{'center_px':[40,32]}]),
              patch('drawing_input.drawing_circular_scale',return_value=scale),
              patch('drawing_input.drawing_section_bore_evidence',return_value=bores) as measure,
              patch.object(agent,'drawing_view_hypotheses',return_value=[]),
              patch.object(agent,'read_provider_response',return_value=(reply,None)) as wire):
            with self.assertRaisesRegex(PassportDraftBlocked,'Главный'):
                agent.recover_passport_draft(drawing_id,'Построй модель.',threading.Event())
        self.assertEqual(measure.call_args.args[-1],scale)
        content=json.loads(wire.call_args.args[0].data)['messages'][-1]['content']
        context=json.loads(content.split('Сохранённый паспорт: ',1)[1])
        self.assertEqual(context['raster_circle_scale'],scale)
        self.assertEqual(context['raster_bore_steps'],bores)
        self.assertNotIn('circular_strokes_px',context)
        self.assertEqual([call.args[1]['name'] for call in mcp.call.call_args_list],
                         ['tflex_get_drawing_passport','tflex_check_drawing_passport_update'])

    def test_raster_answer_limit_checkpoints_validated_groups_with_same_passport_id(self):
        self.check_grouped_raster_checkpoint(direct=False)

    def test_measured_outline_starts_with_inventory_without_large_ocr(self):
        self.check_grouped_raster_checkpoint(direct=True)

    def check_grouped_raster_checkpoint(self, *, direct):
        from backend import PassportDraftBlocked, ProviderAnswerLimit

        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        record={'drawing_id':drawing_id,'revision':1,'source':{'sha256':'a'*64,'width':100,'height':100},
                'body':{'candidate_ids':[],'features':[]}}
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        answers={
            'tflex_get_drawing_passport':record,
            'tflex_check_drawing_passport_update':{'status':'succeeded','drawing_id':drawing_id,'revision':1,
                'ready_for_construction':False,'issues':[{'code':'GAP','question':'Не разобраны рёбра'}]},
            'tflex_save_drawing_passport':{'drawing_id':drawing_id,'revision':2,'ready_for_construction':False,
                                          'question':'Сверьте оставшиеся рёбра.'},
        }
        mcp.call.side_effect=lambda _,request:{'structuredContent':answers[request['name']]}
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs','drawing_text_only':True}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        labels={'stock':'Основание','hole':'Отверстие','ribs':'Рёбра'}
        inventory={'features':[{'id':key,'label':label,'required':['height']} for key,label in labels.items()]}
        first={'features':[{'i':key,'l':labels[key],'v':['view_1'],'r':['height'],
                           'p':[{'k':'height','s':'estimated','v':20,'e':{'u':'mm'}}]} for key in ('stock','hole')],
               'steps':[],'gaps':[],'source_requirements':[]}
        tall=[('inventory',{'content':json.dumps(inventory)},None),
              ('group-1',{'content':json.dumps(first)},None),ProviderAnswerLimit('second group length')]
        if not direct:
            tall.insert(0,ProviderAnswerLimit('full draft length'))
        view={'role':'top','box':[0,0,80,60],'reviewed':False}
        measured={'axis':'X','extent_mm_estimated':116.91}
        with (patch('drawing_input.drawing_stroke_evidence',return_value=[{'box':[0,0,80,60]}]),
              patch('drawing_feature_evidence.drawing_circle_evidence',return_value=[{'center_px':[40,32]}]),
              patch('drawing_input.drawing_circular_scale',return_value={'px_per_mm':3.13,'source_spans':[]}),
              patch('drawing_input.drawing_section_bore_evidence',return_value=[{'diameter_mm_estimated':22}]),
              patch('drawing_input.drawing_flange_extent_evidence',return_value=measured if direct else None),
              patch('drawing_input.drawing_section_dimension_evidence',return_value=None),
              patch.object(agent,'drawing_view_hypotheses',return_value=[view]),
              patch.object(agent,'request_schema_completion',side_effect=tall) as provider):
            with self.assertRaisesRegex(PassportDraftBlocked,'редакции 2'):
                agent.recover_passport_draft(drawing_id,'Построй модель.',threading.Event())
        expected=['inventory_drawing_features','drawing_passport_group','drawing_passport_group']
        if not direct:
            expected.insert(0,'drawing_passport_compact_draft')
        self.assertEqual([call.args[1]['name'] for call in provider.call_args_list],expected)
        if direct:
            for call in provider.call_args_list:
                self.assertIn(json.dumps(measured,separators=(',',':')),call.args[0][1]['content'])
        self.assertEqual([call.args[1]['name'] for call in mcp.call.call_args_list],
                         ['tflex_get_drawing_passport','tflex_check_drawing_passport_update','tflex_save_drawing_passport'])
        saved=mcp.call.call_args.args[1]['arguments']
        self.assertEqual((saved['drawing_id'],saved['expected_revision']),(drawing_id,1))
        self.assertEqual(set(saved),{'drawing_id','expected_revision','preliminary_draft'})
        draft=saved['preliminary_draft']
        self.assertEqual([row['id'] for row in draft['features']],['stock','hole'])
        self.assertIn('Рёбра',draft['passport']['gaps'][-1]['question'])
        self.assertFalse(draft['passport']['views'][0]['reviewed'])

    def test_overflowing_pair_splits_and_exhausted_single_does_not_hide_later_features(self):
        from backend import ProviderAnswerLimit

        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=Mock(tools=self.tools,mode_instructions='',application_id='fixture'))
        record={'drawing_id':'drawing','revision':4,'body':{'candidate_ids':[]}}
        features={'base':'Основание','flange':'Фланец','bore':'Отверстие'}
        context={'candidate_structure':{'hints':[],'features':[
            {'id':key,'label':label,'required':['height'],'enum_values':{}} for key,label in features.items()
        ]},'view_layout_hypotheses':[{'role':'front','box':[0,0,60,40]}],
                 'inventory_guide':True,'bounded_raster_grouping':True}
        calls=[]

        def provider(messages,schema,_hint,_cancelled):
            payload=json.loads(messages[1]['content'].split('\n',1)[1])
            ids=[row['id'] for row in payload['feature_group']]
            calls.append(ids)
            self.assertEqual(schema['schema']['properties']['features']['items']['properties']['i']['enum'],ids)
            if 'base' in ids:
                raise ProviderAnswerLimit('length')
            key,=ids
            part={'features':[{'i':key,'l':features[key],'v':['view_1'],'r':['height'],
                               'p':[{'k':'height','s':'estimated','v':20,'e':{'u':'mm'}}]}],
                  'steps':[],'gaps':[],'source_requirements':[]}
            return key,{'content':json.dumps(part)},None

        with patch.object(agent,'request_schema_completion',side_effect=provider):
            item,draft=agent.grouped_passport_draft(record,context,'Изучи лист.',threading.Event())
        self.assertEqual(calls,[['base','flange'],['base'],['flange'],['bore']])
        self.assertEqual(item,'bore')
        self.assertEqual([row['id'] for row in draft['features']],['flange','bore'])
        self.assertIn('Основание',draft['passport']['gaps'][-1]['question'])

    def test_fresh_raster_selects_native_bracket_schema_without_a_hint_in_the_request(self):
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        record={'drawing_id':drawing_id,'revision':1,'source':{'sha256':'a'*64,'width':100,'height':100},
                'body':{'candidate_ids':[],'features':[]}}
        guide={'status':'succeeded','kind':'two_ear_bracket','units':'mm','hints':[],
               'features':[{'id':'arm','required':['lower_arm_height'],'enum_values':{}}]}
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        mcp.call.side_effect=({'structuredContent':record},{'structuredContent':guide})
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs','drawing_text_only':True}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        view={'role':'section','box':[0,0,80,60],'reviewed':False}
        extent={'bracket_channel_section':{'channel_section_px':[253,290,415,335]}}
        with (patch('drawing_input.drawing_stroke_evidence',return_value=[{'box':[0,0,80,60]}]),
              patch('drawing_feature_evidence.drawing_circle_evidence',return_value=[{'center_px':[40,32]}]),
              patch('drawing_input.drawing_circular_scale',return_value={'px_per_mm':3.13,'source_spans':[]}),
              patch('drawing_input.drawing_section_bore_evidence',return_value=[{'diameter_mm_estimated':22}]),
              patch('drawing_input.drawing_flange_extent_evidence',return_value=extent),
              patch('drawing_input.drawing_section_dimension_evidence',return_value=None),
              patch.object(agent,'drawing_view_hypotheses',return_value=[view]),
              patch.object(agent,'grouped_passport_draft',return_value=(None,None)) as grouped,
              patch.object(agent,'request_schema_completion') as provider):
            self.assertIsNone(agent.recover_passport_draft(drawing_id,'Построй модель.',threading.Event()))
        provider.assert_not_called()
        context=grouped.call_args.args[1]
        self.assertTrue(context['bounded_raster_grouping'])
        self.assertEqual(context['candidate_structure']['features'],guide['features'])
        self.assertEqual([call.args[1]['name'] for call in mcp.call.call_args_list],
                         ['tflex_get_drawing_passport','tflex_describe_passport_structure'])

    def test_invalid_group_does_not_discard_later_validated_features(self):
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=Mock(tools=self.tools,mode_instructions='',application_id='fixture'))
        record={'drawing_id':'drawing','revision':1,'body':{'candidate_ids':[]}}
        guide={'hints':[],'features':[
            {'id':key,'required':['height'],'enum_values':{}} for key in ('stem','flange','bore')
        ]}
        context={'candidate_structure':guide,'view_layout_hypotheses':[{'role':'front','box':[0,0,60,40]}],
                 'bounded_raster_grouping':True}
        calls=[]

        def send(messages,schema,_hint,_cancelled):
            data=json.loads(messages[1]['content'].split('\n',1)[1])
            ids=[row['id'] for row in data['feature_group']]
            calls.append(ids)
            rows=[{'i':key,'l':key,'v':['view_1'],'r':['height'],
                   'p':[{'k':'height','s':'estimated','v':20,'e':{'u':None,'n':'','s':'raster'}}]}
                  for key in ids if key!='stem']
            return ids[-1],{'content':json.dumps({'features':rows,'steps':[],'gaps':[],'source_requirements':[]})},None

        with patch.object(agent,'request_schema_completion',side_effect=send):
            _,draft=agent.grouped_passport_draft(record,context,'Прочитай лист.',threading.Event())
        self.assertEqual(calls,[['stem','flange'],['stem','flange'],['stem'],['stem'],['flange'],['bore']])
        self.assertEqual([row['id'] for row in draft['features']],['flange','bore'])
        self.assertIn('stem',draft['passport']['gaps'][-1]['question'])
        self.assertNotIn('unit',draft['features'][0]['parameters']['height'])

    def test_local_compact_format_error_retries_once_before_saving(self):
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        record={'drawing_id':drawing_id,'revision':1,'source':{'sha256':'a'*64,'width':100,'height':100},
                'body':{'candidate_ids':[],'features':[]}}
        statuses={
            'tflex_get_drawing_passport':record,
            'tflex_read_drawing_strokes':{'status':'succeeded','drawing_id':drawing_id,'revision':1,'regions':[]},
            'tflex_check_drawing_passport_update':{'status':'succeeded','drawing_id':drawing_id,
                'revision':1,'ready_for_construction':True,'issues':[]},
            'tflex_save_drawing_passport':{'drawing_id':drawing_id,'revision':2},
        }
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        mcp.call.side_effect=lambda _,request:{'structuredContent':statuses[request['name']]}
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs','drawing_text_only':True}
        agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp)
        draft={'views':[],'features':[],'steps':[],'gaps':[],'source_requirements':[]}
        name='drawing_passport_compact_draft'
        def response(identifier,value):
            return identifier,{'tool_calls':[{'function':{'name':name,'arguments':json.dumps(value)}}]},name

        with patch.object(agent,'request_schema_completion',side_effect=[
                response('broken',{**draft,'features':'[{"i":"base"]}'}),response('fixed',draft),
        ]) as provider:
            self.assertEqual(agent.recover_passport_draft(drawing_id,'Построй модель.',threading.Event())[0],'fixed')

        self.assertEqual(provider.call_count,2)
        self.assertIn('Ошибка формата: features: expected an array',provider.call_args.args[0][-1]['content'])
        self.assertEqual([row.args[1]['name'] for row in mcp.call.call_args_list].count('tflex_save_drawing_passport'),1)

    def test_raster_passport_reports_remaining_gap_without_saving(self):
        from backend import PassportDraftBlocked
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        record={'drawing_id':drawing_id,'revision':1,'body':{'candidate_ids':[]}}
        ready={'status':'succeeded','drawing_id':drawing_id,'revision':1,'ready_for_construction':False,
               'issues':[{'code':'GAP','question':'Уточните толщину фланца?'}]}
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        mcp.call.side_effect=[{'structuredContent':value} for value in (record,ready)]
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        draft={'features':[],'passport':{'views':[],'steps':[],'gaps':[]}}
        response={'tool_calls':[{'id':'draft-1','function':{
            'name':'drawing_passport_draft','arguments':json.dumps(draft),
        }}]}
        with patch.object(agent,'request_completion',return_value=('draft',response)):
            with self.assertRaisesRegex(PassportDraftBlocked,'толщину фланца'):
                agent.recover_passport_draft(drawing_id,'Разбери исходник.',threading.Event())
        self.assertEqual([x.args[1]['name'] for x in mcp.call.call_args_list],
                         ['tflex_get_drawing_passport','tflex_check_drawing_passport_update'])

    def test_first_local_read_cannot_confirm_proposed_views_from_ocr(self):
        trusted={'id':'front','kind':'view','label':'Главный','reviewed':True,'box':[2,3,80,60]}
        side={'id':'side','kind':'view','label':'Боковой','reviewed':True,'box':[90,3,50,60]}
        previous={'body':{'passport':{'views':[trusted,side]}}}
        draft={'passport':{'views':[trusted.copy(),{**side,'box':[91,3,50,60]},
                                     {**side,'id':'unknown','label':'Unknown'}]}}
        self.assertEqual(ApiAgent.keep_only_reviewed_raster_views(previous,draft),['side','unknown'])
        self.assertEqual([row['reviewed'] for row in draft['passport']['views']],[True,False,False])
        self.assertTrue(side['reviewed'])

    def test_local_grouped_passport_preflights_and_saves_only_complete_group_set(self):
        from backend import PassportDraftBlocked

        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        settings={'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs','drawing_text_only':True}
        views=[{'id':'front','kind':'section','label':'Разрез','reviewed':True,'box':[0,0,80,60]}]
        record={'drawing_id':drawing_id,'revision':2,'body':{'candidate_ids':['d1'],'passport':{'views':views}}}
        guide={'status':'succeeded','kind':'two_ear_bracket','units':'mm','hints':[],
               'features':[{'id':identifier,'required':['height'],'enum_values':{}}
                           for identifier in ('arm','stem','flange','channel')]}
        tool='tflex_describe_passport_structure'
        ready={'status':'succeeded','drawing_id':drawing_id,'revision':2,'ready_for_construction':True}
        for complete in (True,False):
            with self.subTest(complete=complete):
                mcp=Mock(tools=[*self.tools,{'name':tool}],application_id='fixture',mode_instructions='')
                mcp.call.side_effect=[{'structuredContent':result} for result in (
                    record,guide,ready,{**ready,'revision':3},
                )]
                agent=ApiAgent(settings,Mock(),Mock(),mcp=mcp,emit=Mock())

                def response(request,*_):
                    body=json.loads(request.data)
                    self.assertEqual(body['tool_choice']['function']['name'],'drawing_passport_group')
                    self.assertEqual(body['max_tokens'],2048)
                    self.assertEqual(body['chat_template_kwargs'],{'enable_thinking':False})
                    parsed=json.loads(body['messages'][-1]['content'].rsplit('\n',1)[1])
                    identifiers=[feature['id'] for feature in parsed['feature_group']]
                    self.assertTrue(parsed['views'][0]['r'])
                    if not complete and 'channel' in identifiers:
                        identifiers[-1]='unknown'
                    out={'features':[{'i':key,'l':key,'v':['front'],'r':['height'],
                                      'p':[{'k':'height','s':'confirmed','v':28,'e':{'c':['d1'],'u':'mm'}}]}
                                     for key in identifiers],
                         'steps':[{'i':key,'o':'Строить','f':[key],'c':'Высота'} for key in identifiers],
                         'gaps':[],
                         'source_requirements':[{'i':'sr_'+key,'f':key,'k':'height','d':'Высота','v':28}
                                                for key in identifiers]}
                    return {'tool_calls':[{'function':{
                        'name':'drawing_passport_group','arguments':json.dumps(out)}}]},None

                prompt='Подтверждаю: фланец, два уха, канал, стойка.'
                with patch.object(agent,'read_provider_response',side_effect=response) as wire:
                    if complete:
                        self.assertIsNotNone(agent.recover_passport_draft(drawing_id,prompt,threading.Event(),
                                                                         user_clarified=True))
                    else:
                        with self.assertRaisesRegex(PassportDraftBlocked,'группы'):
                            agent.recover_passport_draft(drawing_id,prompt,threading.Event(),user_clarified=True)
                self.assertEqual(wire.call_count,2)
                calls=[entry.args[1] for entry in mcp.call.call_args_list]
                self.assertEqual([entry['name'] for entry in calls],['tflex_get_drawing_passport',tool]+(
                    ['tflex_check_drawing_passport_update','tflex_save_drawing_passport'] if complete else []
                ))
                if complete:
                    self.assertEqual(calls[-2]['arguments'],calls[-1]['arguments'])
                    self.assertEqual(calls[-1]['arguments']['passport']['views'],views)
                    self.assertEqual(len(calls[-1]['arguments']['features']),4)

    def test_text_raster_draft_keeps_unanchored_numeric_derivations_unverified(self):
        anchored={'status':'derived','value':30,'note':'Размер по двум линиям','source_box':[12,14,5,6]}
        unanchored={'status':'derived','value':38,'note':'Габарит выведен из вида'}
        saved={'status':'derived','value':8,'note':'Проверено в предыдущей редакции'}
        record={'source':{'width':100,'height':100},'body':{'features':[
            {'id':'base','parameters':{'saved':saved.copy()}},
        ]},'ocr':{'candidates':[{'id':'d1'}]}}
        draft={'features':[{'id':'base','parameters':{
            'height':anchored.copy(),'width':unanchored.copy(),'saved':saved.copy(),
            'length':{**unanchored,'candidate_ids':['d1']},
            'depth':{**unanchored,'source_box':[98,90,5,6]},
        }}]}
        self.assertEqual(ApiAgent.mark_unanchored_raster_dimensions(record,draft),['base.width','base.depth'])
        fields=draft['features'][0]['parameters']
        self.assertEqual(fields['width']['status'],'estimated')
        self.assertEqual(fields['depth']['status'],'estimated')
        self.assertEqual(fields['height'],anchored)
        self.assertEqual(fields['saved'],saved)
        self.assertEqual(fields['length']['status'],'derived')

    def test_first_recovery_draft_preserves_confirmed_values_in_the_saved_revision(self):
        from backend import PassportDraftBlocked
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        feature={'id':'base','label':'Основание','required':['thickness'],
                 'parameters':{'thickness':{'status':'confirmed','value':10,'unit':'mm'}}}
        passport={'views':[],'steps':[],'gaps':[]}
        record={'drawing_id':drawing_id,'revision':3,'body':{
            'candidate_ids':['d1'],'features':[feature],'passport':passport,
        }}
        changed={**feature,'parameters':{'thickness':{'status':'confirmed','value':12,'unit':'mm'}}}
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        mcp.call.return_value={'structuredContent':record}
        agent=ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        response={'role':'assistant','tool_calls':[{'id':'draft-1','function':{
            'name':'drawing_passport_draft','arguments':json.dumps({'features':[changed],'passport':passport}),
        }}]}
        with patch.object(agent,'request_completion',return_value=('draft',response)):
            with self.assertRaisesRegex(PassportDraftBlocked,'редакции 3: Основание / thickness') as error:
                agent.recover_passport_draft(drawing_id,'Оставь известные размеры.',threading.Event())
        self.assertIn('Оставить прежнее значение',error.exception.question)
        mcp.call.assert_called_once_with('tools/call',{
            'name':'tflex_get_drawing_passport','arguments':{'drawing_id':drawing_id},
        })

    def test_passport_link_retry_cannot_change_a_dimension(self):
        from backend import PassportDraftBlocked
        drawing_id='6e9ab760-66e3-47eb-9729-1e35c06d0c21'
        record={'drawing_id':drawing_id,'revision':3,'body':{'candidate_ids':['d1']}}
        mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
        agent=ApiAgent({'url':'http://127.0.0.1:11434/v1','model':'qwen2.5-coder:latest'},
                       Mock(),Mock(),mcp=mcp)
        def draft(diameter, view_ids):
            return {'passport':{'views':[],'steps':[],'gaps':[]},
                    'features':[{'id':'hole','label':'Отверстие','required':['diameter'],
                    'view_ids':view_ids,'parameters':{'diameter':{'status':'confirmed','value':diameter}}}]}
        def completion(number, view_ids):
            return 'draft',{'role':'assistant','content':json.dumps(draft(number,view_ids))}
        for issue, should_retry in (({'code':'FEATURE_VIEW_MISSING','id':'hole'},True),
                                    ({'code':'VIEW_UNREVIEWED','id':'top'},False)):
            with self.subTest(issue=issue):
                mcp.call.reset_mock()
                preflight={'status':'succeeded','drawing_id':drawing_id,'revision':3,
                           'ready_for_construction':False,'issues':[issue]}
                mcp.call.side_effect=[{'structuredContent':value} for value in (record,preflight)]
                with patch.object(agent,'request_completion',
                        side_effect=[completion(6,[]),completion(8,['top'])]) as provider:
                    with self.assertRaisesRegex(PassportDraftBlocked,'изменила' if should_retry else 'вид top'):
                        agent.recover_passport_draft(drawing_id,'Размеры подтверждены.',threading.Event())
                    self.assertEqual(provider.call_count,2 if should_retry else 1)
                self.assertEqual(mcp.call.call_count,2)

    def test_stop_interrupts_a_waiting_http_stream_and_discards_partial_tools(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from backend import ProviderRequestCancelled

        release=threading.Event()
        announced=threading.Event()
        cancelled=threading.Event()
        requests=[]
        class Handler(BaseHTTPRequestHandler):
            def log_message(self,*args):
                pass

            def do_POST(self):
                requests.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
                self.send_response(200)
                self.send_header('Content-Type','text/event-stream')
                self.end_headers()
                delta={'content':'Работаю','tool_calls':[{'index':0,'id':'call1','function':{
                    'name':'tflex_run','arguments':'{"id":"create_block"}'}}]}
                self.wfile.write(('data: '+json.dumps({'choices':[{'delta':delta}]})+'\n\n').encode())
                self.wfile.flush()
                release.wait(5)

        events=[]
        errors=[]
        def emit(record):
            events.append(record)
            if record['type']=='message_delta':announced.set()

        with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
            server_thread=threading.Thread(target=server.serve_forever,daemon=True)
            server_thread.start()
            mcp=Mock(tools=self.tools,application_id='fixture',mode_instructions='')
            agent=ApiAgent({'url':f'http://127.0.0.1:{server.server_port}/v1','model':'Shokin'},
                           Mock(),Mock(),mcp=mcp,emit=emit)
            def run():
                try:
                    agent.request_completion([{'role':'user','content':'Построй блок'}],[],cancelled)
                except Exception as error:
                    errors.append(error)

            worker=threading.Thread(target=run,daemon=True)
            worker.start()
            try:
                self.assertTrue(announced.wait(3))
                self.assertTrue(worker.is_alive())
                cancelled.set()
                worker.join(2)
                self.assertFalse(worker.is_alive(),'HTTP read did not stop')
                self.assertIsInstance(errors[0],ProviderRequestCancelled)
                self.assertEqual(len(requests),1)
                self.assertNotIn('model_choice',[event['type'] for event in events])
                self.assertFalse(events[-1]['completed'])
                mcp.call.assert_not_called()
            finally:
                release.set()
                server.shutdown()
                worker.join(2)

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
