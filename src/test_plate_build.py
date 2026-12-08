import io
import json
import threading
import unittest
from unittest.mock import Mock, patch
from uuid import UUID

from backend import ApiAgent
from plate_build import (PLATE_TOOL, corner_plate_plan, parse_compound_plate, parse_plate_prompt,
                         parse_rectangular_cut_plate, rectangular_cut_checks)


PROMPT = (
    'Построй в текущем открытом пустом 3D-документе одну плиту 80 × 60 × 12 мм. '
    'Все координаты мировые, в миллиметрах. Плита занимает X от −40 до +40, Y от −30 до +30, Z от 0 до 12. '
    'Сделай два сквозных отверстия по Z на всю толщину: Ø8 с центром X=−26, Y=−12 и Ø12 с центром X=23, Y=11. '
    'Сверху выполни глухой прямоугольный карман 20 × 15 мм глубиной 5 мм: '
    'X от −12 до 8, Y от −9 до 6, верхняя поверхность Z=12, дно Z=7. '
    'Проверь оба отверстия и карман отдельно.'
)
COMPOUND_PROMPT = (
    'Построй плиту 90 × 60 × 12 мм, центр [0,0,6]. '
    'Сделай три сквозных отверстия вдоль Z: Ø4 с центром [−35,−18], Ø6 с центром [0,−18] и Ø8 с центром [35,−18]. '
    'Сделай карман 18 × 12 мм с центром [−20,12], глубина 4 мм. '
    'Вырежи сквозное окно 16 × 10 мм с центром [20,12]. Проверь геометрию.'
)
ORDINAL_BORE_PROMPT = (
    'Построй блок 40 × 30 × 10 мм, центр в начале координат. '
    'Через блок по оси Z просверли два независимых сквозных отверстия. '
    'Первое Ø6 мм с центром X=-10 мм, Y=0 мм. Второе Ø8 мм с центром X=10 мм, Y=0 мм.'
)
SHORT_PROMPT = (
    'Создай прямоугольную плиту 42 × 28 × 8 мм, центр [10,−4,7]. '
    'Просверли два сквозных отверстия по оси Z: Ø3 с центром [−4,−3] и Ø5 с центром [23,−5]. '
    'Вырежи сверху центральный карман 10 × 6 мм глубиной 2,5 мм. Проверь геометрию.'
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
            for ref in [body['target_ref'],*body.get('tool_refs',[body.get('tool_ref')])]:
                number = ref['id']
                assert ref == self.ref(number)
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

    def test_compound_plate_checks_every_cut_and_subtracts_in_one_call(self):
        spec = parse_compound_plate(COMPOUND_PROMPT)
        self.assertEqual(spec.bores,[(-35,-18,4),(0,-18,6),(35,-18,8)])
        self.assertEqual([(cut.through,cut.floor) for cut in spec.cuts],[(False,8),(True,0)])
        mcp, approve = PlateMcp(), Mock(return_value=True)
        with patch('backend.urllib.request.urlopen') as provider:
            self.agent(mcp,approval=approve).run(COMPOUND_PROMPT,[],threading.Event(),require_execution=True)
            provider.assert_not_called()
        mutations = [args for name,args in mcp.calls if name=='tflex_run']
        self.assertEqual([args['id'] for args in mutations],
            ['create_block','create_cylinder','create_cylinder','create_cylinder',
             'create_block','create_block','boolean'])
        self.assertEqual(len(mutations[-1]['args']['tool_refs']),5)
        self.assertEqual(approve.call_count,7)
        verify = mcp.calls[-1][1]
        self.assertEqual([row['feature_id'] for row in verify['features']],
                         ['stock','bore_1','bore_2','bore_3','cut_1','cut_2'])
        self.assertIsNone(parse_compound_plate(COMPOUND_PROMPT.replace('три сквозных','два сквозных')))
        self.assertIsNone(parse_compound_plate(COMPOUND_PROMPT.replace('[20,12]','[−18,12]')))
        self.assertIsNone(parse_compound_plate(COMPOUND_PROMPT.replace('[35,−18]','[−20,12]')))
        self.assertIsNone(parse_compound_plate(COMPOUND_PROMPT.replace('глубина 4','глубина 12')))
        self.assertIsNone(parse_compound_plate(COMPOUND_PROMPT+' Добавь фаску.'))

    def test_ordinal_bores_use_the_verified_compound_plate_executor(self):
        spec = parse_compound_plate(ORDINAL_BORE_PROMPT)
        self.assertEqual(spec.low, [-20,-15,-5])
        self.assertEqual(spec.high, [20,15,5])
        self.assertEqual(spec.bores, [(-10,0,6),(10,0,8)])
        mcp = PlateMcp()
        with patch('backend.urllib.request.urlopen') as provider:
            self.agent(mcp).run(ORDINAL_BORE_PROMPT, [], threading.Event(), require_execution=True)
            provider.assert_not_called()
        mutations = [args for name,args in mcp.calls if name=='tflex_run']
        self.assertEqual([args['id'] for args in mutations],
                         ['create_block','create_cylinder','create_cylinder','boolean'])
        self.assertEqual([args['args']['center_mm'] for args in mutations[1:3]], [[-10,0,0],[10,0,0]])
        self.assertEqual(len(mutations[-1]['args']['tool_refs']), 2)
        self.assertEqual([row['feature_id'] for row in mcp.calls[-1][1]['features']],
                         ['stock','bore_1','bore_2'])

    def test_ordinal_bores_accept_three_or_four_explicit_centers(self):
        third = ' Третье отверстие Ø4 с центром X=0, Y=10.'
        fourth = ' Четвёртое Ø5 мм с центром Х=0 мм, У=−10 мм.'
        for word, tail, extra in (
                ('три', third, [(0,10,4)]),
                ('четыре', third+fourth, [(0,10,4),(0,-10,5)])):
            with self.subTest(word=word):
                spec = parse_compound_plate(ORDINAL_BORE_PROMPT.replace('два',word)+tail)
                self.assertEqual(spec.bores, [(-10,0,6),(10,0,8)]+extra)

    def test_ordinal_bores_reject_unsupported_or_incomplete_geometry(self):
        for before, after in (
                ('оси Z', 'оси X'),
                ('X=10 мм, Y=0 мм', 'X=-9 мм, Y=0 мм'),
                ('X=10 мм, Y=0 мм', 'X=17 мм, Y=0 мм'),
                ('X=10 мм, Y=0 мм', 'X=10 мм'),
                ('X=10 мм, Y=0 мм', 'Y=0 мм'),
                ('два независимых', 'три независимых'),
                ('Первое Ø6', 'Второе Ø6'),
                ('центр в начале координат', 'центр по умолчанию'),
                (', центр в начале координат', '')):
            with self.subTest(before=before,after=after):
                self.assertIsNone(parse_compound_plate(ORDINAL_BORE_PROMPT.replace(before,after)))
        self.assertIsNone(parse_compound_plate(ORDINAL_BORE_PROMPT+' Добавь фаску.'))

    def test_short_plate_converts_world_coordinates_and_rejects_uncovered_features(self):
        spec = parse_plate_prompt(SHORT_PROMPT)
        self.assertTrue(spec.compact_input)
        self.assertEqual(spec.geometry['stock_min_mm'],[-11,-18,3])
        self.assertEqual(spec.geometry['stock_max_mm'],[31,10,11])
        self.assertEqual(spec.geometry['pocket_min_xy_mm'],[5,-7])
        self.assertEqual(spec.geometry['pocket_max_xy_mm'],[15,-1])
        self.assertEqual(spec.geometry['pocket_floor_z_mm'],8.5)
        self.assertIsNone(parse_plate_prompt(SHORT_PROMPT+' Добавь ещё отверстие.'))
        self.assertIsNone(parse_plate_prompt(SHORT_PROMPT.replace('[−4,−3]','[4.5,−3]')))
        self.assertIsNone(parse_plate_prompt(SHORT_PROMPT.replace('2,5 мм','8 мм')))

    def test_short_plate_falls_back_to_the_explicit_dimensions_if_provider_changes_them(self):
        mcp, approve = PlateMcp(), Mock(return_value=True)
        agent = self.agent(mcp,approval=approve)
        spec = parse_plate_prompt(SHORT_PROMPT)
        wrong = {**spec.geometry,'first_hole_diameter_mm':7}
        with patch.object(agent,'request_schema_completion',return_value=(
                'api-plate',{'content':json.dumps(wrong)},None)) as provider:
            agent.run(SHORT_PROMPT,[],threading.Event(),require_execution=True)
        provider.assert_called_once()
        mutations = [args for name,args in mcp.calls if name=='tflex_run']
        self.assertEqual(mutations[0]['args'],{'x_mm':42,'y_mm':28,'z_mm':8,'center_mm':[10,-4,7]})
        self.assertEqual(mutations[1]['args']['diameter_mm'],3)
        self.assertEqual(mutations[3]['args']['diameter_mm'],5)
        self.assertEqual(approve.call_count,7)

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
