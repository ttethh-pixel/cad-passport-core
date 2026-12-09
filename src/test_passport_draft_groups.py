import copy
import unittest

from passport_compact_draft import COMPACT_PASSPORT_DRAFT_SCHEMA
from passport_draft_groups import (
    anchor_axial_inventory_numbers,
    axial_bore_diameter_witnesses,
    compile_grouped_passport_draft,
    confirm_axial_bore_diameters,
    confirm_rounded_right_bore_depth,
    confirm_terminal_flange_thickness,
    normalize_inventory_group,
    ocr_for_passport_group,
    partition_passport_features,
    passport_inventory_guide,
    passport_group_schema,
)


def fixture():
    guide = {'features': [
        {'id':'stock', 'required':['shape','width'], 'enum_values':{'shape':'block'}},
        {'id':'left', 'required':['diameter'], 'enum_values':{}},
        {'id':'right', 'required':['diameter'], 'enum_values':{}},
    ]}
    views = [
        {'i':'front','k':'section','l':'А–А','r':True,'b':[12,22,100,65]},
        {'i':'top','k':'view','l':'Сверху','r':False,'b':[12,101,100,85]},
    ]
    responses = [
        {
            'features': [
                {'i':'stock','l':'Основание','v':['front','top'],'r':['width','shape'],'p':[
                    {'k':'shape','s':'confirmed','v':'block','e':{'b':[12,22,100,65]}},
                    {'k':'width','s':'derived','v':42,'e':{'u':'mm','n':'По размерной цепочке'}},
                ]},
                {'i':'left','l':'Левое отверстие','v':['front'],'r':['diameter'],'p':[
                    {'k':'diameter','s':'confirmed','v':28,'e':{'u':'mm','c':['d5']}},
                ]},
            ],
            'steps': [{'i':'base','o':'Построить','f':['stock','left'],'c':'Сверить ширину и Ø28'}],
            'gaps': [],
            'source_requirements': [
                {'i':'width-source','f':'stock','k':'width','d':'Ширина 42','v':42},
                {'i':'left-source','f':'left','k':'diameter','d':'Левое Ø28','v':28},
            ],
        },
        {
            'features': [
                {'i':'right','l':'Правое отверстие','v':['top'],'r':['diameter'],'p':[
                    {'k':'diameter','s':'ambiguous','e':{'n':'Размер пока неизвестен'}},
                ]},
            ],
            'steps': [],
            'gaps': [{'q':'Каков диаметр?', 'b':[13,25,18,9]}],
            'source_requirements': [
                {'i':'right-source','f':'right','k':'diameter','d':'Правое отверстие','b':[13,25,18,9]},
            ],
        },
    ]
    return guide,views,responses


class PassportDraftGroupTests(unittest.TestCase):
    def test_axial_estimates_bind_their_own_scope_even_at_equal_diameter(self):
        boxes = [[11.2,44,8,20],[149.4,44,8,20]]
        walls = [{'side_in_pixels':side,'box':box,'nominal_mm_candidate':42,'radial_hatch':{'kind':'bore_wall'},
                  'reading':{'candidate_id':cid,'source_box':box}}
                 for side,cid,box in zip(('at_min_pixel','at_max_pixel'),('d15','d19'),boxes)]
        rows = [{'id':'a','label':'Расточка A','required':['diameter'],'bore_end':'at_min_pixel'},
                {'id':'b','label':'Расточка B','required':['diameter'],'bore_end':'at_max_pixel'},
                {'id':'f','label':'Фланец','required':['diameter','count']}]
        prior = [{'id':'a','label':'Расточка A','required':['diameter'],
                  'parameters':{'diameter':{'candidate_ids':['d15']}}}]
        witnesses = axial_bore_diameter_witnesses(walls)
        guide = passport_inventory_guide({'features':rows},prior,witnesses=witnesses)
        group = partition_passport_features(guide,max_features=3)[0]
        features = [{'i':identifier,'l':identifier,'v':['section'],'p':[{'k':'diameter','s':'confirmed','v':42,
                     'e':{'c':[candidate]}}]} for identifier,candidate in [('b','d15'),('a','d19')]]
        flange = {'i':'f','p':[{'k':'diameter','s':'confirmed','v':42,'e':{'b':[11,44,8,20]}},
                              {'k':'count','s':'confirmed','v':4}]}
        requirements = [{'f':'f','k':'diameter','v':42,'b':[11,44,8,20]}]
        reply = {'features':[flange,*features],'source_requirements':requirements}
        views = [{'i':'section','k':'section','b':[0,0,170,78]},
                 {'i':'end','k':'view','b':[0,0,170,78]}]
        wrong_view = copy.deepcopy(reply)
        wrong_view['features'][1]['v'] = ['end']
        self.assertEqual(anchor_axial_inventory_numbers(group,wrong_view,witnesses,views),['a.diameter'])
        self.assertNotIn('v',wrong_view['features'][1]['p'][0])
        self.assertEqual(anchor_axial_inventory_numbers(group,reply,witnesses,views),['b.diameter','a.diameter'])
        self.assertEqual([feature['p'][0]['e']['c'] for feature in features],[['d19'],['d15']])
        self.assertEqual([feature['p'][0]['s'] for feature in features],['estimated','estimated'])
        self.assertNotIn('v',flange['p'][0])
        self.assertNotIn('v',requirements[0])
        self.assertEqual(flange['p'][1]['s'],'estimated')
        rows[2]['bore_end'] = 'at_min_pixel'
        contested = passport_inventory_guide({'features':rows},prior,witnesses=witnesses)
        self.assertEqual(contested['unresolved_bore_ends'],['f'])
        self.assertEqual(contested['features'][0]['bore_end'],'at_min_pixel')
        unanchored = passport_inventory_guide({'features':rows},witnesses=witnesses)
        self.assertEqual(unanchored['unresolved_bore_ends'],['a','f'])
        rows[0]['bore_end'] = 'at_max_pixel'
        with self.assertRaisesRegex(ValueError,'меняет сторону'):
            passport_inventory_guide({'features':rows},prior,witnesses=witnesses)
        self.assertEqual(set(axial_bore_diameter_witnesses([*walls,walls[0]])),{'at_max_pixel'})

    def test_inventory_preserves_saved_feature_and_rejects_duplicate_ids(self):
        rows = [{'id':'left','label':'Левая полость','required':['diameter']},
                {'id':'right','label':'Правая полость','required':['diameter']}]
        known = [{'id':'left','label':'Левая расточка','required':['depth']}]
        guide = passport_inventory_guide({'features':rows},known)
        groups = partition_passport_features(guide)
        self.assertEqual(groups[0][0]['required'],['depth','diameter'])
        self.assertEqual(groups[0][0]['label'],'Левая расточка')
        with self.assertRaisesRegex(ValueError,'Повтор'):
            passport_inventory_guide({'features':[rows[0],rows[0]]},known)
        with self.assertRaisesRegex(ValueError,'пропустил признаки'):
            passport_inventory_guide({'features':rows},[{**known[0],'id':'other'}])

    def test_preserves_local_flange_reading_as_a_locator_not_a_global_ocr_id(self):
        region_id = 'region:2226:475:54:31'
        box = [2247,481,14,20]
        item = {'k':'thickness','s':'estimated','v':3,
                'e':{'b':box,'c':[region_id],'s':'drawing','u':'mm'}}
        reply = {'features':[{'i':'flange','l':'Фланец','v':['section'],'p':[item]}],
                 'steps':[],'gaps':[],'source_requirements':[]}
        group = [{'id':'flange','required':['thickness']}]
        view = {'i':'section','k':'section','b':[2000,350,400,250]}
        proof = {'ocr_candidate_id':region_id,'source_box':box,'thickness_mm_candidate':3}
        normalize_inventory_group(group,reply,[view],candidate_ids=['d4'],
                                  terminal_flange={**proof,'source_box':[1,2,3,4]})
        self.assertEqual(item['e']['c'],[region_id])
        normalize_inventory_group(group,reply,[view],candidate_ids=['d4'],terminal_flange=proof)
        self.assertNotIn('c',item['e'])
        self.assertEqual(item['e']['l'],'terminal_flange')
        self.assertEqual(item['e']['b'],box)
        self.assertEqual(item['v'],3)

    def test_repairs_only_exact_group_aliases_and_defers_competing_estimates(self):
        _,views,replies = fixture()
        group = [{'id':'right','label':'Правое отверстие','required':['diameter','depth'],'enum_values':{}}]
        reply = replies[1]
        feature = reply['features'][0]
        feature.update(i='g5_right',r=['diameter','depth'],p=[
            {'k':'diameter','s':'ambiguous','e':{'l':'d5','n':'Отметка относится к другому отверстию.'}},
            {'k':'depth','s':'estimated','v':17,'e':{'u':'mm','l':'d10','n':'Чтение размера.'}},
            {'k':'diameter','s':'estimated','v':42,'e':{'u':'mm','l':'d19'}},
            {'k':'depth','s':'estimated','v':17,'e':{'u':'mm','l':'d10','n':'Оценка глубины.'}},
        ])
        reply['steps'] = [{'i':'g5_step','o':'Проверить','f':['g5_right'],'c':'Сверить'}]
        source = reply['source_requirements'][0]
        source.update(f='g5_right',v=42)
        normalize_inventory_group(group,reply,views,group_prefix='g4_')
        self.assertEqual(feature['i'],'g5_right')
        self.assertEqual(len(feature['p']),4)
        normalize_inventory_group(group,reply,views,group_prefix='g5_')
        self.assertEqual(reply['steps'][0]['f'],['right'])
        self.assertEqual(source['f'],'right')
        self.assertNotIn('v',source)
        canonical = compile_grouped_passport_draft([group],[reply],views)
        params = canonical['features'][0]['parameters']
        self.assertEqual(params['diameter']['status'],'ambiguous')
        self.assertNotIn('value',params['diameter'])
        self.assertEqual(params['depth']['value'],17)
        self.assertIn('Оценка глубины.',params['depth']['note'])
        self.assertIn('diameter',canonical['passport']['gaps'][0]['question'])

    def test_does_not_merge_different_confirmed_dimensions_or_alias_collisions(self):
        _,views,replies = fixture()
        group = [{'id':'right','label':'Правое отверстие','required':['diameter']}]
        reply = replies[1]
        feature = reply['features'][0]
        feature['p'] = [{'k':'diameter','s':'confirmed','v':diameter} for diameter in (20,21)]
        alias = {**feature,'i':'g5_right'}
        reply['features'].append(alias)
        normalize_inventory_group(group,reply,views,group_prefix='g5_')
        self.assertEqual(alias['i'],'g5_right')
        self.assertEqual(len(feature['p']),2)

    def test_retry_keeps_prior_groups_and_retains_unresolved_dimension(self):
        import json
        import threading
        from unittest.mock import Mock, patch
        from backend import ApiAgent

        guide,views,drafts = fixture()
        for feature in guide['features']:
            feature['label'] = feature['id']
        before = copy.deepcopy(drafts)
        invalid = copy.deepcopy(drafts[1])
        invalid['source_requirements'][0]['v'] = 45
        invalid['features'][0]['p'][0]['v'] = 17
        replies = [('first',drafts[0]),('invalid',invalid),('retried',drafts[1])]
        agent = ApiAgent({'url':'http://127.0.0.1:8080/v1','model':'qwen3.8-flash-next-iq2_xs'},
                         Mock(),Mock(),mcp=Mock(mode_instructions='',application_id='fixture'),emit=Mock())
        record = {'drawing_id':'test','revision':4,'body':{'candidate_ids':['d5'],'passport':{'views':[
            {'id':row['i'],'kind':row['k'],'label':row['l'],'reviewed':row['r'],'box':row['b']} for row in views]}}}
        calls = []
        def reply(messages,schema,description,cancelled):
            calls.append(copy.deepcopy(messages))
            name = schema['name']
            item,arguments = replies[len(calls)-1]
            return item,{'tool_calls':[{'id':item,'function':{'name':name,'arguments':json.dumps(arguments)}}]},name

        context = {'candidate_structure':{**guide,'hints':[]},'inventory_guide':True,
                   'preliminary_draft':{'features':[{'id':'left','parameters':{'depth':12}}]}}
        with patch.object(agent,'request_schema_completion',side_effect=reply):
            item,draft = agent.grouped_passport_draft(record,context,'Построй деталь',threading.Event())
        self.assertEqual(item,'retried')
        self.assertEqual([len(messages) for messages in calls],[2,2,3])
        self.assertEqual(calls[1],calls[2][:2])
        self.assertIn('prior_features',calls[0][1]['content'])
        self.assertNotIn('prior_features',calls[1][1]['content'])
        self.assertIn('right.diameter (requirement 45, parameter 17)',calls[2][-1]['content'])
        self.assertEqual(compile_grouped_passport_draft(partition_passport_features(guide),before,views,
                                                      candidate_ids=['d5']),draft)
        self.assertNotIn('value',draft['features'][-1]['parameters']['diameter'])
        self.assertEqual([call.args[0]['status'] for call in agent.emit.call_args_list
                          if call.args[0]['type']=='passport_draft_group'],
                         ['started','parsed','started','retrying','parsed'])
        calls.clear()
        replies[-1] = ('still_invalid',invalid)
        with patch.object(agent,'request_schema_completion',side_effect=reply):
            _,draft = agent.grouped_passport_draft(record,context,'Построй деталь',threading.Event())
        self.assertEqual([len(messages) for messages in calls],[2,2,3])
        self.assertEqual(draft['features'][:2],compile_grouped_passport_draft(
            partition_passport_features(guide),before,views,candidate_ids=['d5'])['features'][:2])
        parameter = draft['features'][-1]['parameters']['diameter']
        self.assertEqual(parameter['status'],'ambiguous')
        self.assertNotIn('value',parameter)
        self.assertNotIn('expected_value',draft['passport']['source_requirements'][-1])
        self.assertIn('Правое отверстие',draft['passport']['gaps'][0]['question'])

    def test_each_source_rectangle_has_to_fit_the_sheet(self):
        guide,views,drafts = fixture()
        groups = partition_passport_features(guide)
        sheet = {'width':120,'height':190}
        compile_grouped_passport_draft(groups,drafts,views,source=sheet)
        views[0]['b'] = [12,22,120,65]
        drafts[0]['features'][0]['p'][0]['e']['b'] = [104,30,20,10]
        drafts[1]['gaps'][0]['b'] = [99,21,25,4]
        drafts[1]['source_requirements'][0]['b'] = [14,100,30,100]
        with self.assertRaises(ValueError) as error:
            compile_grouped_passport_draft(groups,drafts,views,source=sheet)
        for field in ('views.front.box','features.stock.shape.source_box','gaps[0].box',
                      'source_requirements.right-source.box'):
            self.assertIn(field,str(error.exception))

    def test_normalizes_only_duplicate_questions_and_unused_empty_fields(self):
        guide,views,responses = fixture()
        groups = partition_passport_features(guide)
        reply = responses[1]
        feature = reply['features'][0]
        feature['gaps'] = copy.deepcopy(reply['gaps'])
        feature['p'][0]['e'].update(q='diameter',u='mm')
        feature['p'].append({'k':'length','s':'ambiguous'})
        normalize_inventory_group(groups[1],reply)
        self.assertNotIn('gaps',feature)
        self.assertEqual(feature['p'][0]['e']['q'],'length')
        self.assertEqual([row['k'] for row in feature['p']],['diameter'])
        self.assertTrue(reply['gaps'])
        question = 'Какова глубина?'
        reply['gaps'].append({'q':question,'b':[12,101,100]})
        normalize_inventory_group(groups[1],reply,views)
        self.assertEqual(reply['gaps'][-1],{'q':question,'b':[12,101,100,85]})
        self.assertEqual(reply['gaps'][0]['b'],[13,25,18,9])
        feature['p'].append({'k':'length','s':'estimated','v':4})
        normalize_inventory_group(groups[1],reply)
        self.assertRaises(ValueError,compile_grouped_passport_draft,groups,responses,views)


    def test_inventory_repairs_misplaced_crop_and_unresolved_ocr_locator_without_inventing_values(self):
        guide,views,drafts=fixture()
        groups=partition_passport_features(guide)
        left=drafts[0]['features'][1]['p'][0]
        left['b']=[13,25,18,9]
        normalize_inventory_group(groups[0],drafts[0],views,candidate_ids=['d5'])
        self.assertNotIn('b',left)
        self.assertEqual(left['e']['b'],[13,25,18,9])

        right=drafts[1]['features'][0]['p'][0]
        requirement=drafts[1]['source_requirements'][0]
        right['e'].update(u='mm',l='d5')
        requirement['v']='d5'
        unrecognized=copy.deepcopy(drafts[1])
        normalize_inventory_group(groups[1],unrecognized,views,candidate_ids=['d6'])
        self.assertEqual(unrecognized['source_requirements'][0]['v'],'d5')
        normalize_inventory_group(groups[1],drafts[1],views,candidate_ids=['d5'])
        self.assertNotIn('v',requirement)
        canonical=compile_grouped_passport_draft(groups,drafts,views,candidate_ids=['d5'])
        saved=canonical['features'][2]['parameters']['diameter']
        self.assertNotIn('value',saved)
        self.assertEqual(saved['status'],'ambiguous')
        self.assertEqual(saved['locator'],'d5')
        self.assertEqual(canonical['passport']['gaps'],[{'question':'Каков диаметр?','box':[13,25,18,9]}])

        left['b']=[14,25,18,9]
        normalize_inventory_group(groups[0],drafts[0],views,candidate_ids=['d5'])
        with self.assertRaisesRegex(ValueError,'unknown row field'):
            compile_grouped_passport_draft(groups,drafts,views,candidate_ids=['d5'])

    def test_partition_is_ordered_bounded_and_independent(self):
        guide,_,_ = fixture()
        groups = partition_passport_features(guide)
        self.assertEqual([[row['id'] for row in group] for group in groups], [['stock','left'],['right']])
        self.assertEqual(len(partition_passport_features(guide,max_features=3)), 1)
        groups[0][0]['required'].clear()
        self.assertEqual(guide['features'][0]['required'], ['shape','width'])
        with self.assertRaisesRegex(ValueError, 'two or three'):
            partition_passport_features(guide,max_features=4)
        guide['features'].append(guide['features'][0])
        with self.assertRaisesRegex(ValueError, 'Duplicate guide feature'):
            partition_passport_features(guide)

    def test_schema_reserves_shared_views_and_restricts_each_group(self):
        guide,_,_ = fixture()
        groups = partition_passport_features(guide)
        source = copy.deepcopy(COMPACT_PASSPORT_DRAFT_SCHEMA)
        schema = passport_group_schema(groups[0],view_ids=['front','top'])
        sections = schema['properties']
        self.assertEqual(set(sections), {'features','steps','gaps','source_requirements'})
        self.assertFalse(schema['additionalProperties'])
        features = sections['features']
        self.assertEqual((features['minItems'],features['maxItems']), (2,2))
        fields = features['items']['properties']
        self.assertEqual(fields['i']['enum'], ['stock','left'])
        self.assertEqual(fields['v']['items']['enum'], ['front','top'])
        self.assertEqual(fields['r']['items']['enum'], ['diameter','shape','width'])
        self.assertEqual(fields['p']['items']['properties']['k']['enum'], ['diameter','shape','width'])
        self.assertEqual(sections['steps']['items']['properties']['f']['items']['enum'], ['stock','left'])
        self.assertEqual(sections['source_requirements']['items']['properties']['f']['enum'], ['stock','left'])
        self.assertEqual(COMPACT_PASSPORT_DRAFT_SCHEMA, source)

    def test_merges_every_group_without_inventing_values_or_evidence(self):
        guide,views,drafts = fixture()
        canonical = compile_grouped_passport_draft(partition_passport_features(guide),drafts,views,candidate_ids=['d5'])
        passport = canonical['passport']
        self.assertEqual([(row['id'],row['reviewed']) for row in passport['views']],
                         [('front',True),('top',False)])
        self.assertEqual([row['id'] for row in canonical['features']], ['stock','left','right'])
        self.assertEqual([row['id'] for row in passport['source_requirements']],
                         ['width-source','left-source','right-source'])
        self.assertEqual(canonical['features'][2]['parameters']['diameter'], {
            'status':'ambiguous','note':'Размер пока неизвестен','requirement_ids':['right-source'],
        })
        self.assertNotIn('requirement_ids', canonical['features'][0]['parameters']['shape'])
        self.assertEqual(passport['gaps'], [{'question':'Каков диаметр?','box':[13,25,18,9]}])

    def test_rejects_missing_group_and_changed_or_foreign_view(self):
        guide,views,drafts = fixture()
        groups = partition_passport_features(guide)
        with self.assertRaisesRegex(ValueError, 'Missing or extra'):
            compile_grouped_passport_draft(groups,drafts[:1],views)
        drafts[1]['views'] = [{**views[0],'r':False}]
        with self.assertRaisesRegex(ValueError, 'expected only features'):
            compile_grouped_passport_draft(groups,drafts,views)
        del drafts[1]['views']
        drafts[1]['features'][0]['v'] = ['foreign']
        with self.assertRaisesRegex(ValueError, 'unknown view'):
            compile_grouped_passport_draft(groups,drafts,views)

    def test_rejects_missing_foreign_and_conflicting_feature_slots(self):
        for mutation,error in [
            (lambda drafts: drafts[1]['features'].clear(), 'unknown requirement feature'),
            (lambda drafts: (drafts[1]['features'].clear(),drafts[1]['source_requirements'].clear()),
             'missing or foreign feature'),
            (lambda drafts: drafts[0]['features'][0]['r'].append('extra'), 'required slots do not match'),
            (lambda drafts: drafts[0]['features'][0]['p'].pop(0), 'required slots do not match'),
            (lambda drafts: drafts[0]['features'][0]['p'][0].update(v='circle'), 'conflicting value'),
            (lambda drafts: drafts[0]['features'][0].update(v=[]), 'no view link'),
            (lambda drafts: drafts[1]['features'].append(drafts[0]['features'][0]), 'invalid features array'),
        ]:
            with self.subTest(error=error):
                guide,views,drafts = fixture()
                mutation(drafts)
                with self.assertRaisesRegex(ValueError,error):
                    compile_grouped_passport_draft(partition_passport_features(guide),drafts,views)

    def test_rejects_duplicate_or_foreign_step_and_requirement_ids(self):
        for mutation,error in [
            (lambda drafts: drafts[1]['steps'].append({'i':'base','o':'x','f':['right'],'c':'x'}),
             'duplicate identifier base'),
            (lambda drafts: drafts[1]['steps'].append({'i':'other','o':'x','f':['stock'],'c':'x'}),
             'foreign or empty step feature links'),
            (lambda drafts: drafts[1]['source_requirements'][0].update(i='left-source'),
             'duplicate identifier left-source'),
            (lambda drafts: drafts[1]['source_requirements'][0].update(f='left'),
             'foreign requirement feature'),
            (lambda drafts: drafts[0]['steps'][0].pop('i'), 'missing required row field'),
            (lambda drafts: drafts[1]['source_requirements'][0].pop('i'), 'missing required row field'),
        ]:
            with self.subTest(error=error):
                guide,views,drafts = fixture()
                mutation(drafts)
                with self.assertRaisesRegex(ValueError,error):
                    compile_grouped_passport_draft(partition_passport_features(guide),drafts,views)


class TerminalFlangeConfirmationTests(unittest.TestCase):
    def setUp(self):
        source_hash = 'a'*64
        box = [85,42,12,8]
        section = [15,25,100,90]
        self.record = {'source':{'sha256':source_hash},'section_evidence':{'section_box':section,
            'source_sha256':source_hash,'role_review':{'view_id':'cut','box':section,
                'source_sha256':source_hash,'geometry_role':'axial_section'}}}
        self.proof = {'source_sha256':source_hash,'source_box':box,'thickness_mm_candidate':3}
        diameter = {'value':66,'status':'estimated'}
        thickness = {'value':3,'status':'estimated','unit':'mm','quantity':'length','source':'drawing',
                     'locator':'terminal_flange','source_box':box,'requirement_ids':['wall']}
        self.draft = {'features':[{'id':'flange','label':'Фланец','required':['diameter','thickness'],
            'view_ids':['cut','face'],'parameters':{'thickness':thickness,'diameter':diameter}}],
            'passport':{'views':[{'id':'cut','kind':'section','box':section,'reviewed':False},
                                 {'id':'face','kind':'view','box':[130,30,60,70],'reviewed':False}],
                'source_requirements':[{'id':'wall','feature_id':'flange','expected_value':3,'box':box}],
                'gaps':[{'question':'Какова фактическая толщина фланца?','box':box},
                        {'question':'Толщина фланца и диаметр?','box':box},
                        {'question':'Каков габаритный диаметр фланца?','box':box}]}}

    def test_promotes_the_exact_field_without_reviewing_views_or_other_requirements(self):
        before = copy.deepcopy(self.draft)
        self.assertEqual(confirm_terminal_flange_thickness(self.record,self.draft,self.proof),'flange.thickness')
        self.assertEqual(self.draft['features'][0]['parameters']['thickness']['status'],'confirmed')
        self.assertEqual(self.draft['features'][0]['parameters']['diameter'],
                         before['features'][0]['parameters']['diameter'])
        for key in ('views','source_requirements'):
            self.assertEqual(self.draft['passport'][key],before['passport'][key])
        self.assertEqual(self.draft['passport']['gaps'],before['passport']['gaps'][1:])

    def test_requires_same_raster_exact_box_linked_section_and_no_competing_flange(self):
        original = copy.deepcopy(self.draft)
        for mutation in (
            lambda draft: draft['features'][0].update(view_ids=['face']),
            lambda draft: draft['features'][0]['parameters']['thickness'].update(value=3.5),
            lambda draft: draft['features'][0]['parameters']['thickness'].update(source_box=[86,42,12,8]),
            lambda draft: draft['features'][0]['parameters']['thickness'].update(source='user_instruction'),
            lambda draft: draft['passport']['source_requirements'][0].update(expected_value=3.5),
            lambda draft: draft['features'][0]['parameters']['diameter'].update(source_box=[85,42,12,8]),
            lambda draft: draft['features'].append({**draft['features'][0],'id':'left','label':'Левый фланец'}),
        ):
            draft = copy.deepcopy(original)
            mutation(draft)
            changed = copy.deepcopy(draft)
            self.assertIsNone(confirm_terminal_flange_thickness(self.record,draft,self.proof))
            self.assertEqual(draft,changed)
        self.assertIsNone(confirm_terminal_flange_thickness(self.record,self.draft,
                                                           {**self.proof,'source_sha256':'b'*64}))
        self.assertEqual(self.draft,original)


class AxialBoreConfirmationTests(unittest.TestCase):
    def setUp(self):
        source = 'a'*64
        view = {'id':'cut','kind':'section','box':[10,10,210,100],'reviewed':False}
        self.draft = {'features':[],'passport':{'views':[view],'source_requirements':[],'gaps':[
            {'question':'Какова глубина правой расточки?','box':[140,28,40,65]}]}}
        self.guide = {'features':[]}
        self.walls = []
        self.record = {'source':{'sha256':source},'ocr':{'candidates':[]}}
        pair = {'nominal_mm_candidate':42,'readings':[]}
        role = {'source_sha256':source,'geometry_role':'axial_section','box':view['box'],'view_id':view['id'],'walls':[]}
        self.record['section_evidence']={'source_sha256':source,'role_review':role,'section_box':view['box'],
                                         'paired_diameters':[pair]}
        for index,side in enumerate(('at_min_pixel','at_max_pixel'),1):
            name,cid,req = f'bore_{index}',f'd{index}',f'req{index}'
            x = 20+120*(index-1)
            ocr_box,wall_box = [x,50,8,20],[x,25,35,63]
            literal = 'Ф42Н7' if index==1 else '42'
            lines = [[x,31,x+32,31],[x,75,x+32,75]]
            reading = {'candidate_id':cid,'source_box':ocr_box,'literal':literal}
            pair['readings'].append(reading)
            role['walls'].append({'box':wall_box,'lines':lines})
            self.record['ocr']['candidates'].append({'id':cid,'box':ocr_box,'text':literal})
            self.walls.append({'side_in_pixels':side,'box':wall_box,'walls_px':lines,'reading':reading,
                               'nominal_mm_candidate':42,'radial_hatch':{'kind':'bore_wall'}})
            self.guide['features'].append({'id':name,'bore_end':side})
            parameter = {'value':42,'status':'estimated','unit':'mm','quantity':'length',
                         'candidate_ids':[cid],'source_box':ocr_box,'requirement_ids':[req]}
            self.draft['features'].append({'id':name,'label':name,'view_ids':[view['id']],
                'required':['diameter','depth'],'parameters':{'diameter':parameter,
                                                            'depth':{'status':'estimated','value':15}}})
            self.draft['passport']['source_requirements'].append(
                {'id':req,'feature_id':name,'box':ocr_box,'expected_value':42})
        self.record['preliminary_draft'] = {'source_sha256':source,'draft':copy.deepcopy(self.draft)}

    def test_confirms_both_diameters_without_changing_depths_or_passport(self):
        before = copy.deepcopy(self.draft)
        changed = confirm_axial_bore_diameters(self.record,self.draft,self.guide,self.walls)
        self.assertEqual(changed,['bore_1.diameter','bore_2.diameter'])
        self.assertEqual(self.draft['passport'],before['passport'])
        for after,prior in zip(self.draft['features'],before['features']):
            self.assertEqual(after['parameters']['depth'],prior['parameters']['depth'])
            self.assertEqual(after['parameters']['diameter']['status'],'confirmed')

    def test_mismatched_wall_or_prior_label_keeps_that_bore_unresolved(self):
        self.walls[0] = {**self.walls[0],'walls_px':[[10,31,45,31],[10,75,45,75]]}
        self.record['preliminary_draft']['draft']['features'][1]['label']='Другой торец'
        self.assertEqual(confirm_axial_bore_diameters(self.record,self.draft,self.guide,self.walls),[])

    def test_equal_numeric_values_on_swapped_sides_do_not_confirm(self):
        numbers = [row['parameters']['diameter'] for row in self.draft['features']]
        swapped=[parameter['candidate_ids'].copy() for parameter in reversed(numbers)]
        for parameter,identifiers in zip(numbers,swapped):
            parameter['candidate_ids'] = identifiers
        self.assertEqual(confirm_axial_bore_diameters(self.record,self.draft,self.guide,self.walls),[])



    def test_recovers_depth_from_same_requirement_when_view_box_replaces_local_crop(self):
        self.record['section_evidence']['px_per_mm_estimated']=5
        bore = self.draft['features'][1]
        bore['label']='Правая расточка Ø42'
        bore['parameters']['depth']={'status':'estimated','value':15,'source':'section_inner_intervals',
                                    'unit':'mm','requirement_ids':['depth']}
        self.record['body']={'candidate_ids':['mark']}
        self.record['ocr']['candidates'].append({'id':'mark','box':[164,45,8,9],'text':'17'})
        self.draft['passport']['source_requirements'].append(
            {'id':'depth','feature_id':bore['id'],'expected_value':15,'box':[140,28,75,65]})
        archive = self.record['preliminary_draft']
        archive['draft'] = copy.deepcopy(self.draft)
        view_box = self.draft['passport']['views'][0]['box']
        requirement = self.draft['passport']['source_requirements'][-1]
        requirement['box'] = view_box
        unrelated = {'question':'Какова глубина левой расточки?','box':view_box}
        self.draft['passport']['gaps'] = [
            {'question':'Фактическая глубина правой расточки не подтверждена.','box':view_box}, unrelated]
        proof = {'source_sha256':self.record['source']['sha256'],'candidate_id':'mark',
                 'source_box':[164,45,8,9],'literal':'17','diameter_candidate_id':'d2',
                 'bar_px':[130,50,215],'tangent_x_px':140,'nominal_mm_candidate':17}
        before = copy.deepcopy(self.draft)
        prior_requirement = archive['draft']['passport']['source_requirements'][-1]
        archive['source_sha256'] = 'another image'
        self.assertIsNone(confirm_rounded_right_bore_depth(self.record,self.draft,['bore_2.diameter'],proof))
        archive['source_sha256'] = self.record['source']['sha256']
        prior_requirement['expected_value'] = 14
        self.assertIsNone(confirm_rounded_right_bore_depth(self.record,self.draft,['bore_2.diameter'],proof))
        self.assertEqual(self.draft,before)
        prior_requirement['expected_value'] = 15
        self.assertEqual(confirm_rounded_right_bore_depth(self.record,self.draft,['bore_2.diameter'],proof),'bore_2.depth')
        self.assertEqual(requirement['expected_value'],17)
        self.assertEqual(self.draft['passport']['gaps'],[unrelated])
        self.assertEqual(prior_requirement['box'],[140,28,75,65])

        self.draft = copy.deepcopy(before)
        depth = self.draft['features'][1]['parameters']['depth']
        depth.update(source='ocr_candidate',value=17,source_box=proof['source_box'],locator='wrong')
        self.draft['passport']['source_requirements'][-1].update(expected_value=17,box=proof['source_box'])
        self.assertIsNone(confirm_rounded_right_bore_depth(self.record,self.draft,['bore_2.diameter'],proof))
        depth['locator'] = proof['candidate_id']
        self.assertEqual(confirm_rounded_right_bore_depth(self.record,self.draft,['bore_2.diameter'],proof),'bore_2.depth')
        self.assertEqual(depth['status'],'confirmed')

    def test_measured_depth_preserves_an_explicit_user_depth(self):
        self.record['section_evidence']['px_per_mm_estimated']=5
        bore = self.draft['features'][1]
        bore['label']='Правая расточка'
        bore['parameters']['depth']={'status':'estimated','value':15,'source':'section_inner_intervals',
                                    'unit':'mm','requirement_ids':['depth']}
        prior = self.record['preliminary_draft']['draft']['features'][1]
        prior.update(label=bore['label'],parameters=copy.deepcopy(bore['parameters']))
        self.draft['passport']['source_requirements'].append(
            {'id':'depth','feature_id':bore['id'],'expected_value':15,'box':[140,28,75,65]})
        self.record['body']={'candidate_ids':['mark']}
        self.record['ocr']['candidates'].append({'id':'mark','box':[164,45,8,9],'text':'17'})
        proof = {'source_sha256':self.record['source']['sha256'],'candidate_id':'mark',
                 'source_box':[164,45,8,9],'literal':'17','diameter_candidate_id':'d2',
                 'bar_px':[130,50,215],'tangent_x_px':140,'nominal_mm_candidate':17}
        result = confirm_rounded_right_bore_depth(self.record,self.draft,['bore_2.diameter'],proof)
        self.assertEqual(result,'bore_2.depth')
        self.assertEqual(bore['parameters']['depth']['value'],17)
        bore['parameters']['depth'].update(status='derived',source='user_instruction',value=16)
        self.assertIsNone(confirm_rounded_right_bore_depth(self.record,self.draft,['bore_2.diameter'],proof))
        self.assertEqual(bore['parameters']['depth']['value'],16)



class GroupOcrScopeTests(unittest.TestCase):
    def test_keeps_nearby_dimensions_and_off_view_source_links(self):
        ocr={
            'engine':'test',
            'candidates':[
                ['d1','42',90,115,110,12,22],
                ['d2','28',0,240,120,15,8],
                ['d3','12',0,450,110,22,9],
                ['d4','300',0,500,100,28,9],
            ],
            'annotations':[
                ['linked leader',['d1','d2'],240,118,30,9],
                ['unrelated title',['d4'],500,100,32,9],
            ],
        }
        views=[{'i':'cut','b':[100,100,80,80]}]
        prior=[{'view_ids':['cut'],'parameters':{'depth':{'candidate_ids':['d3']}}}]
        scoped=ocr_for_passport_group(ocr,prior,views)
        self.assertEqual([row[0] for row in scoped['candidates']],['d1','d2','d3'])
        self.assertEqual(scoped['annotations'],ocr['annotations'][:1])
        self.assertEqual(len(ocr['candidates']),4)
        self.assertIs(ocr_for_passport_group(ocr,[{'view_ids':['detail']}],views),ocr)
        self.assertIs(ocr_for_passport_group(ocr,[{'view_ids':[]}],views),ocr)


if __name__ == '__main__':
    unittest.main()


class DirectedBoreInventoryTests(unittest.TestCase):
    def test_all_eight_world_axis_fields_survive_group_inventory(self):
        from passport_draft_groups import passport_inventory_schema
        from passport_recipe import DIRECTED_BORE_PASSPORT_FIELDS

        bore={'id':'angled','label':'Наклонный канал','required':list(DIRECTED_BORE_PASSPORT_FIELDS)}
        blank={'id':'stock','label':'Заготовка','required':['width']}
        inventory={'features':[blank,bore]}
        guide=passport_inventory_guide(inventory)
        self.assertEqual(next(item['required'] for item in guide['features'] if item['id']=='angled'),bore['required'])
        required=passport_inventory_schema()['properties']['features']['items']['properties']['required']
        self.assertEqual(required['maxItems'],len(bore['required']))
        with self.assertRaises(ValueError):
            passport_inventory_guide({'features':[blank,{**bore,'required':bore['required']+['extra']}]})
