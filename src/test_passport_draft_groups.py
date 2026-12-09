import copy
import unittest

from passport_compact_draft import COMPACT_PASSPORT_DRAFT_SCHEMA
from passport_draft_groups import (
    anchor_axial_inventory_numbers,
    axial_bore_diameter_witnesses,
    compile_grouped_passport_draft,
    confirm_terminal_flange_thickness,
    normalize_inventory_group,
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


if __name__ == '__main__':
    unittest.main()
