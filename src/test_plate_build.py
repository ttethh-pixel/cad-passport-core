import io
import json
import threading
import unittest
from unittest.mock import Mock, patch
from uuid import UUID

from backend import ApiAgent
from plate_build import (PLATE_TOOL, corner_plate_plan, parse_plate_prompt,
                         parse_rectangular_cut_plate, rectangular_cut_checks)


PROMPT = (
    'Построй в текущем открытом пустом 3D-документе одну плиту 80 × 60 × 12 мм. '
    'Все координаты мировые, в миллиметрах. Плита занимает X от −40 до +40, Y от −30 до +30, Z от 0 до 12. '
    'Сделай два сквозных отверстия по Z на всю толщину: Ø8 с центром X=−26, Y=−12 и Ø12 с центром X=23, Y=11. '
    'Сверху выполни глухой прямоугольный карман 20 × 15 мм глубиной 5 мм: '
    'X от −12 до 8, Y от −9 до 6, верхняя поверхность Z=12, дно Z=7. '
    'Проверь оба отверстия и карман отдельно.'
)
SAVE = r' Сохрани готовую деталь в «G:\fixtures\plate.grb».'
PINNED = ' Выполни все действия в текущем закреплённом документе.'


def completion(args=None):
    message = {'role':'assistant','content':'Построение завершено.'}
    if args is not None:
        message['tool_calls'] = [{'id':'first-call','function':{'name':PLATE_TOOL,'arguments':json.dumps(args)}}]
        message['content'] = None
    reply = io.BytesIO(json.dumps({'choices':[{'message':message}]}).encode())
    reply.headers = {'Content-Type':'application/json'}
    return reply


class CornerPlateTests(unittest.TestCase):
    def test_reflected_corner_uses_the_given_position_bottom_and_six_native_checks(self):
        query = ('Создай плиту 40 × 30 × 8 мм, низ Z=−5, начало контура (10,20), '
                 'вырежи угол X=10…17, Y=43…50.')
        steps, checks = corner_plate_plan(query)
        points = steps[0]['args']['points_mm']
        self.assertEqual({(-x,-y) for x,y in points}, {(10,20),(50,20),(50,50),(17,50),(17,43),(10,43)})
        self.assertEqual(steps[1]['args'], {'profile_ref':{'$step':'outline'},'depth_mm':8,'start_mm':-5})
        self.assertEqual(len(checks),7)
        self.assertTrue(all(test['selector']['bounds']['min_mm'][2]==-5 for test in checks[1:]))
        self.assertIsNone(corner_plate_plan(query.replace('X=10…17','X=12…17')))
        self.assertIsNone(corner_plate_plan(query+' Добавь отверстие.'))


class RectangularCutPlateTests(unittest.TestCase):
    def test_explicit_cut_list_uses_stock_coordinates_and_distinguishes_window_from_pocket(self):
        query = ('Из плиты 40×30×8 с низом Z=-3, начало контура (10,20) вычти '
                 'карман X=12…20, Y=22…26 глубиной 2 мм сверху и окно X=28…35, Y=34…38 насквозь.')
        low,high,cuts = parse_rectangular_cut_plate(query)
        self.assertEqual((low,high),([10,20,-3],[50,50,5]))
        self.assertEqual([(cut.floor,cut.through) for cut in cuts],[(3,False),(-3,True)])
        pocket, window = cuts
        self.assertEqual(rectangular_cut_checks(pocket.low,pocket.high,pocket.floor,5)[-1]['kind'],'face')
        self.assertEqual([check['kind'] for check in rectangular_cut_checks(
            window.low,window.high,window.floor,5,through=True)][-2:],['face_absent','face_absent'])
        self.assertIsNone(parse_rectangular_cut_plate(query.replace('X=28…35, Y=34…38','X=19…35, Y=24…38')))
        self.assertIsNone(parse_rectangular_cut_plate(query.replace('глубиной 2 мм','глубиной 8 мм')))


class PlateMcp:
    application_id = 'fixture'
    tools = [{'name':name,'inputSchema':{'type':'object'}} for name in
             ('tflex_run','tflex_list_documents','tflex_get_context','tflex_verify_model_features')]

    def __init__(self):
        self.document = {'document_id':'plate-doc','revision':5}
        self.task_metrics = {}
        self.calls = []
        self.operations = {}
        self.verify_passed = True
        self.transport_failure = None

    def ref(self, number):
        return {**self.document, 'kind':'operation', 'id':number}

    def call(self, method, request):
        assert method == 'tools/call'
        name, args = request['name'], request['arguments']
        self.calls.append((name,args))
        if name == 'tflex_list_documents':
            return {'structuredContent':{'status':'succeeded','documents':[
                {**self.document,'has_model':False,'has_drawing':False}]}}
        if name == 'tflex_get_context':
            return {'structuredContent':{'status':'succeeded','document':self.document,
                'operations':[{'top_level':top,'ref':self.ref(number)}
                              for number,top in self.operations.items()]}}
        if name == 'tflex_verify_model_features':
            assert args['document_id'] == self.document['document_id']
            assert args['expected_revision'] == self.document['revision']
            report = {**self.document, 'status':'succeeded', 'body_count':1, 'geometry_valid':True,
                      'all_checks_passed':self.verify_passed,
                      'features':[{'feature_id':feature['feature_id'],'status':'checks_passed'}
                                  for feature in args['features']]}
            return {'structuredContent':report}

        operation = args['id']
        assert name == 'tflex_run'
        assert args['document_id'] == self.document['document_id']
        assert args['expected_revision'] == self.document['revision']
        if operation == self.transport_failure:
            raise OSError('transport fixture')
        body = args['args']
        if operation == 'boolean':
            for key in ('target_ref','tool_ref'):
                number = body[key]['id']
                assert body[key] == self.ref(number)
                assert self.operations[number]
                self.operations[number] = False
        if operation == 'save_document':
            return {'structuredContent':{'status':'succeeded','context':{'document':self.document}}}
        number = len(self.operations)+1
        self.operations[number] = True
        self.document = {**self.document, 'revision':self.document['revision']+1}
        return {'structuredContent':{'status':'succeeded','context':{'document':self.document},
                                     'created_ref':self.ref(number)}}


class PlateAdapterTests(unittest.TestCase):
    def agent(self, mcp, *, mode='MCP', approval=None):
        return ApiAgent({'url':'http://127.0.0.1:11434/v1','model':'qwen2.5-coder:latest',
                         'mcp_mode':mode,'confirm_mutations':approval is not None},
                        approval, Mock(), mcp=mcp)

    def test_plate_first_call_uses_exact_geometry_and_distinguishes_stepwise_codemode(self):
        for mode in ('MCP','Codemode'):
            with self.subTest(mode=mode):
                mcp, approve = PlateMcp(), Mock(return_value=True)
                agent = self.agent(mcp,mode=mode,approval=approve)
                task = PROMPT+SAVE+PINNED
                spec = parse_plate_prompt(task)
                with patch('backend.urllib.request.urlopen',return_value=completion(spec.geometry)) as provider:
                    _,text = agent.run(task+'\nСлужебное указание интерфейса.',[],threading.Event(),
                                       plate_prompt=task)
                request = json.loads(provider.call_args.args[0].data)
                self.assertEqual(len(request['tools']),1)
                function = request['tools'][0]['function']
                self.assertEqual(function['name'],PLATE_TOOL)
                self.assertTrue(function['strict'])
                self.assertFalse(function['parameters']['additionalProperties'])
                self.assertEqual(set(function['parameters']['required']),set(spec.geometry))
                mutations = [args for name,args in mcp.calls if name=='tflex_run']
                self.assertEqual([args['id'] for args in mutations],
                    ['create_block','create_cylinder','boolean','create_cylinder','boolean',
                     'create_block','boolean','save_document'])
                self.assertEqual([args['expected_revision'] for args in mutations],list(range(5,13)))
                self.assertEqual(len({row['operation_id'] for row in mutations}),8)
                self.assertTrue(all(UUID(row['operation_id']).version == 4 for row in mutations))
                self.assertEqual(approve.call_count,8)
                self.assertEqual(mutations[0]['args'],{'x_mm':80,'y_mm':60,'z_mm':12,'center_mm':[0,0,6]})
                self.assertEqual(mutations[1]['args'],{'diameter_mm':8,'height_mm':14,'center_mm':[-26,-12,6],'axis':'Z'})
                self.assertEqual(mutations[3]['args'],{'diameter_mm':12,'height_mm':14,'center_mm':[23,11,6],'axis':'Z'})
                self.assertEqual(mutations[5]['args'],{'x_mm':20,'y_mm':15,'z_mm':6,'center_mm':[-2,-1.5,10]})
                self.assertEqual(mcp.calls[-2][0],'tflex_verify_model_features')
                verification = mcp.calls[-2][1]['features']
                self.assertEqual([len(feature['checks']) for feature in verification],[1,1,1,5])
                self.assertEqual(verification[1]['checks'][0]['expected']['center_xy_mm'],[-26,-12])
                self.assertEqual(verification[2]['checks'][0]['expected']['center_xy_mm'],[23,11])
                self.assertEqual(verification[3]['checks'][0]['expected']['min_mm'],[-12,-9,7])
                self.assertEqual(mutations[-1]['args']['path'],r'G:\fixtures\plate.grb')
                self.assertEqual(mcp.task_metrics['execution_route'],'stepwise_native')
                self.assertEqual('В режиме Codemode' in text,mode=='Codemode')

    def test_complete_variant_uses_its_own_offset_dimensions_and_leaves_model_unsaved(self):
        variant = (
            'Создай прямоугольную плиту. X=0..60, Y=0..40, Z=2..12. '
            'Выполни два сквозных отверстия по оси Z: Ø6 с центром X=12, Y=10 и Ø10 с центром X=48, Y=10. '
            'Вырежи глухой прямоугольный карман глубиной 3 мм: X=22..38, Y=20..32.'
        )
        spec,mcp = parse_plate_prompt(variant),PlateMcp()
        self.assertEqual(spec.geometry['pocket_floor_z_mm'],9)
        with patch('backend.urllib.request.urlopen',return_value=completion(spec.geometry)):
            self.agent(mcp).run(variant,[],threading.Event())
        mutations = [a for n,a in mcp.calls if n=='tflex_run']
        self.assertEqual(len(mutations),7)
        self.assertEqual(mutations[0]['args']['center_mm'],[30,20,7])
        self.assertEqual(mutations[3]['args']['center_mm'],[48,10,7])
        self.assertEqual(mutations[5]['args']['center_mm'],[30,26,11])
        self.assertEqual(mcp.calls[-1][0],'tflex_verify_model_features')

    def test_incomplete_contradictory_or_multiple_feature_prompts_have_no_plate_adapter(self):
        for prompt in ('Построй плиту', 'Не '+PROMPT, PROMPT+' Добавь ещё один паз.',
                       PROMPT.replace('20 × 15','20 × 16'),
                       PROMPT.replace('X=23, Y=11','X=0, Y=0'),
                       PROMPT.replace('дно Z=7','дно Z=6'),
                       PROMPT.replace('80 × 60 × 12','81 × 60 × 12')):
            with self.subTest(prompt=prompt):
                self.assertIsNone(parse_plate_prompt(prompt))
        mcp = PlateMcp()
        with patch('backend.urllib.request.urlopen',return_value=completion()) as provider:
            self.agent(mcp).run('Построй плиту',[],threading.Event())
        self.assertEqual(mcp.calls,[('tflex_get_context', {})])
        self.assertNotIn(PLATE_TOOL, [t['function']['name'] for t in json.loads(provider.call_args.args[0].data)['tools']])

    def test_bad_model_arguments_have_one_correction_and_cannot_mutate(self):
        mcp = PlateMcp()
        wrong = {**parse_plate_prompt(PROMPT).geometry,'first_hole_diameter_mm':9}
        for rounds in ((completion(wrong),completion()), (completion(),completion(wrong))):
            with patch('backend.urllib.request.urlopen',side_effect=rounds) as provider:
                with self.assertRaisesRegex(RuntimeError,'CAD не изменён'):
                    self.agent(mcp).run(PROMPT,[],threading.Event())
            self.assertEqual(provider.call_count,2)
            self.assertEqual(mcp.calls,[])

    def test_file_save_requires_geometric_verification(self):
        mcp = PlateMcp()
        mcp.verify_passed = False
        with patch('backend.urllib.request.urlopen',return_value=completion(parse_plate_prompt(PROMPT).geometry)):
            with self.assertRaisesRegex(RuntimeError,'Нативная проверка'):
                self.agent(mcp).run(PROMPT+SAVE,[],threading.Event())
        self.assertEqual(mcp.calls[-1][0],'tflex_verify_model_features')
        self.assertFalse(any(args.get('id')=='save_document' for _,args in mcp.calls))

    def test_decline_phase_and_unknown_outcome_never_advance_or_retry(self):
        geometry = parse_plate_prompt(PROMPT).geometry
        mcp,approve = PlateMcp(),Mock(side_effect=(True,False))
        with patch('backend.urllib.request.urlopen',return_value=completion(geometry)):
            with self.assertRaisesRegex(RuntimeError,'Пользователь отменил'):
                self.agent(mcp,approval=approve).run(PROMPT,[],threading.Event())
        self.assertEqual([a['id'] for n,a in mcp.calls if n=='tflex_run'],['create_block'])

        mcp = PlateMcp()
        mcp.transport_failure = 'boolean'
        with patch('backend.urllib.request.urlopen',return_value=completion(geometry)):
            with self.assertRaisesRegex(RuntimeError,'Сверьте журнал перед продолжением'):
                self.agent(mcp).run(PROMPT,[],threading.Event())
        writes = [a for n,a in mcp.calls if n=='tflex_run']
        self.assertEqual([a['id'] for a in writes],['create_block','create_cylinder','boolean'])
        reads = [a for n,a in mcp.calls if n=='tflex_operation_reconcile']
        self.assertTrue(reads)
        self.assertEqual({a['operation_id'] for a in reads},{writes[-1]['operation_id']})
        self.assertEqual(reads[0]['expected_request']['args'],writes[-1]['args'])

    def test_missing_verifier_stops_before_provider_or_cad_calls(self):
        mcp = PlateMcp()
        mcp.tools = [tool for tool in mcp.tools if tool['name']!='tflex_verify_model_features']
        with patch('backend.urllib.request.urlopen') as provider:
            with self.assertRaisesRegex(RuntimeError,'MCP не поддерживает'):
                self.agent(mcp).run(PROMPT,[],threading.Event())
        provider.assert_not_called()
        self.assertEqual(mcp.calls,[])

    def test_nonempty_pinned_document_or_changed_revision_stops_before_mutation(self):
        geometry = parse_plate_prompt(PROMPT).geometry
        mcp = PlateMcp()
        mcp.operations = {1:True}
        with patch('backend.urllib.request.urlopen',return_value=completion(geometry)):
            with self.assertRaisesRegex(RuntimeError,'пустой закреплённый'):
                self.agent(mcp).run(PROMPT,[],threading.Event())
        self.assertEqual([name for name,_ in mcp.calls],['tflex_list_documents','tflex_get_context'])

        mcp = PlateMcp()
        def provider(*_args,**_kwargs):
            mcp.document['revision']+=1
            return completion(geometry)
        with patch('backend.urllib.request.urlopen',side_effect=provider):
            with self.assertRaisesRegex(RuntimeError,'документ изменился'):
                self.agent(mcp).run(PROMPT,[],threading.Event())
        self.assertEqual(mcp.calls,[])
