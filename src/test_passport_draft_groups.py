import copy
import unittest

from passport_compact_draft import COMPACT_PASSPORT_DRAFT_SCHEMA
from passport_draft_groups import (
    compile_grouped_passport_draft,
    partition_passport_features,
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


if __name__ == '__main__':
    unittest.main()
