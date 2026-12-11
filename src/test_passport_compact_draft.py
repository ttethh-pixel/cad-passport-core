import copy
import json
import unittest

from passport_compact_draft import COMPACT_PASSPORT_DRAFT_SCHEMA, compile_compact_passport_draft


def compile_tuple_draft(draft, **kwargs):
    return compile_compact_passport_draft(draft, allow_tuple_rows=True, **kwargs)


def compact_draft():
    return {
        'views': [['section', 'section', 'Разрез А–А', False, [12, 22, 100, 65]]],
        'features': [
            ['bore', 'Отверстие', ['section'], ['diameter', 'axis', 'depth'], [
                ['diameter', 'confirmed', 28, {'b': [15, 24, 7, 8], 'c': ['d5'],
                                              'u': 'mm', 'q': 'length', 'f': .93}],
                ['axis', 'confirmed', 'Z', {'b': [12, 22, 100, 65], 's': 'Разрез', 'l': 'А–А'}],
                ['depth', 'ambiguous', None, {'n': 'Размер требуется подтвердить.'}],
                ['literal', 'estimated', '{"v":7}'],
            ]],
        ],
        'steps': [['drill', 'Просверлить', ['bore'], 'Обмер цилиндрической стенки']],
        'gaps': [['Какова глубина?', [20, 25, 12, 8]]],
        'source_requirements': [
            ['r-dia', 'bore', 'diameter', 'Номинал Ø28', 28, [15, 24, 7, 8]],
            ['r-axis', 'bore', 'axis', 'Мировая ось', 'Z'],
            ['r-depth', 'bore', 'depth', 'Глубина', None, [20, 25, 12, 8]],
        ],
    }


class CompactPassportDraftTests(unittest.TestCase):
    def test_flat_visual_facts_keep_owners_and_normalize_only_numeric_requirements(self):
        from passport_compact_draft import unwrap_visual_passport_draft
        box=[10,10,60,70]
        draft={'views':[{'i':'top','k':'view','l':'Top','r':True,'b':box}],
               'features':[{'i':'base','l':'Plate','v':['top'],'r':['length','coordinate_basis','x_min']},
                           {'i':'hole_1','l':'Hole','v':['top'],'r':['diameter']}],
               'facts':[{'f':'base','k':'length','s':'confirmed','v':80,'e':{'b':box,'u':'mm'}},
                        {'f':'base','k':'coordinate_basis','s':'derived','v':'world_xyz','e':{'n':'Datum at origin'}},
                        {'f':'base','k':'x_min','s':'derived','v':0,'e':{'n':'Datum at origin'}},
                        {'f':'hole_1','k':'diameter','s':'confirmed','v':12,'e':{'b':box,'u':'mm'}}],
               'source_requirements':[{'i':'n1','f':'base','k':'length','d':'Length 80','v':'80','b':box},
                                      {'i':'n2','f':'hole_1','k':'diameter','d':'Ø12 THRU','v':'Ø12 THRU','b':box}],
               'steps':[{'i':'stock','o':'Stock','f':['base'],'c':'Extent'},
                        {'i':'bore','o':'Bore','f':['hole_1'],'c':'Diameter'},
                        {'i':'cut','o':'Cut','f':['other_cut'],'c':'Depth'}]}
        wire=unwrap_visual_passport_draft(draft,mcp_visual=True)
        result=compile_compact_passport_draft(wire,mcp_visual=True)
        self.assertEqual(result['features'][0]['parameters']['x_min']['unit'],'mm')
        self.assertEqual(result['features'][1]['parameters']['diameter']['requirement_ids'],['n2'])
        self.assertEqual([row['expected_value'] for row in result['passport']['source_requirements']],[80,12])
        self.assertEqual([row['id'] for row in result['passport']['steps']],['stock','bore'])
        self.assertIn('other_cut',result['passport']['gaps'][0]['question'])
        draft['source_requirements'][0]['v']='81'
        with self.assertRaisesRegex(ValueError,'base.length'):
            compile_compact_passport_draft(unwrap_visual_passport_draft(draft,mcp_visual=True),mcp_visual=True)

    def test_visual_nominals_with_one_broadcast_ocr_list_remain_estimates(self):
        from passport_compact_draft import unwrap_visual_passport_draft
        box=[10,10,60,70]
        dims={'length':80,'width':50,'thickness':8}
        draft={'views':[{'i':'top','k':'view','l':'Top','r':True,'b':box}],
               'features':[{'i':'base','l':'Plate','v':['top'],'r':list(dims)}],
               'facts':[{'f':'base','k':key,'s':'confirmed','v':value,
                         'e':{'b':box,'u':'mm','c':['d1','d2','d3']}} for key,value in dims.items()]}
        result=compile_compact_passport_draft(unwrap_visual_passport_draft(draft,mcp_visual=True),
                                             mcp_visual=True,candidate_ids=['d1','d2','d3'])
        for key,parameter in result['features'][0]['parameters'].items():
            self.assertEqual(parameter['status'],'estimated')
            self.assertEqual(parameter['value'],dims[key])
            self.assertNotIn('candidate_ids',parameter)

    def test_focused_nominal_review_binds_diameter_to_its_view_and_exact_mark(self):
        from drawing_passport_review import apply_review, nominal_review_targets
        box=[10,10,60,50]
        evidence={'status':'confirmed','value':12,'unit':'mm','candidate_ids':['bad'],'source_box':[30,20,8,9]}
        record={'drawing_id':'id','revision':2,'source':{'width':100,'height':100},
                'body':{'features':[{'id':'bore','required':['diameter'],'view_ids':['top'],
                                     'parameters':{'diameter':evidence}}],
                        'passport':{'views':[{'id':'top','label':'TOP','kind':'view','reviewed':True,'box':box}],
                                    'source_requirements':[]}}}
        targets=nominal_review_targets(record)
        row={'feature_id':'bore','parameter':'diameter','view_id':'top','value_mm':12,'mark':'Ø12 THRU','box':[30,20,8,9]}
        self.assertIsNone(apply_review(record,[],{'nominals':[{**row,'mark':'R12'}]},nominal_targets=targets))
        self.assertIsNone(apply_review(record,[],{'nominals':[{**row,'value_mm':14}]},nominal_targets=targets))
        self.assertIsNone(apply_review(record,[],{'nominals':[{**row,'box':[0,0,100,100]}]},nominal_targets=targets))
        result=apply_review(record,[],{'nominals':[row]},nominal_targets=targets)
        parameter=result['features'][0]['parameters']['diameter']
        self.assertEqual(parameter['source_box'],row['box'])
        self.assertEqual(parameter['locator'],'top')
        self.assertNotIn('candidate_ids',parameter)
        requirement=result['passport']['source_requirements'][0]
        self.assertEqual((requirement['feature_id'],requirement['expected_value']),('bore',12))
        self.assertEqual(evidence['candidate_ids'],['bad'])

    def test_expands_canonical_draft_without_changing_evidence(self):
        compact = compact_draft()
        original = copy.deepcopy(compact)
        result = compile_tuple_draft(compact, candidate_ids=['d5', 'd6'])
        self.assertEqual(result, {
            'features': [{
                'id': 'bore', 'label': 'Отверстие', 'view_ids': ['section'],
                'required': ['diameter', 'axis', 'depth'],
                'parameters': {
                    'diameter': {'status': 'confirmed', 'value': 28, 'unit': 'mm', 'quantity': 'length',
                                 'source_box': [15, 24, 7, 8], 'candidate_ids': ['d5'], 'confidence': .93,
                                 'requirement_ids': ['r-dia']},
                    'axis': {'status': 'confirmed', 'value': 'Z', 'source_box': [12, 22, 100, 65],
                             'source': 'Разрез', 'locator': 'А–А', 'requirement_ids': ['r-axis']},
                    'depth': {'status': 'ambiguous', 'note': 'Размер требуется подтвердить.',
                              'requirement_ids': ['r-depth']},
                    'literal': {'status': 'estimated', 'value': '{"v":7}'},
                },
            }],
            'passport': {
                'views': [{'id': 'section', 'kind': 'section', 'label': 'Разрез А–А',
                           'reviewed': False, 'box': [12, 22, 100, 65]}],
                'steps': [{'id': 'drill', 'operation': 'Просверлить', 'feature_ids': ['bore'],
                           'check': 'Обмер цилиндрической стенки'}],
                'gaps': [{'question': 'Какова глубина?', 'box': [20, 25, 12, 8]}],
                'source_requirements': [
                    {'id': 'r-dia', 'feature_id': 'bore', 'description': 'Номинал Ø28',
                     'expected_value': 28, 'box': [15, 24, 7, 8]},
                    {'id': 'r-axis', 'feature_id': 'bore', 'description': 'Мировая ось', 'expected_value': 'Z'},
                    {'id': 'r-depth', 'feature_id': 'bore', 'description': 'Глубина', 'box': [20, 25, 12, 8]},
                ],
            },
        })
        result['features'][0]['parameters']['diameter']['candidate_ids'].append('new')
        result['passport']['views'][0]['box'][0] = 0
        self.assertEqual(compact, original)

    def test_compact_visual_draft_defers_incompatible_through_bores_on_one_axis(self):
        draft=compact_draft()
        draft['source_requirements']=[]
        draft['gaps']=[]
        for diameter, identifier, x in ((28,'first',0),(40,'second',0),(10,'side',50)):
            draft['features'].append([identifier,identifier,['section'],['diameter','axis','mode','x','y'],[
                ['diameter','confirmed',diameter],['axis','confirmed','Z'],['mode','confirmed','through'],
                ['x','derived',x],['y','derived',0],
            ]])
        result=compile_tuple_draft(draft,reject_pixel_extents=True)
        parts={part['id']:part['parameters'] for part in result['features']}
        for identifier, diameter in (('first',28),('second',40)):
            self.assertEqual(parts[identifier]['diameter']['value'],diameter)
            self.assertEqual(parts[identifier]['mode']['status'],'ambiguous')
            self.assertNotIn('value',parts[identifier]['mode'])
        self.assertEqual(parts['side']['mode']['value'],'through')
        self.assertIn('Ø28, Ø40',result['passport']['gaps'][0]['question'])
        self.assertEqual(result['passport']['gaps'][0]['box'],[12,22,100,65])

    def test_review_rebinds_dimension_to_full_bar_from_the_same_view(self):
        from drawing_passport_review import apply_review

        saved={
            'drawing_id':'sheet','revision':2,
            'source':{'width':500,'height':300},
            'ocr':{'candidates':[{'id':'d4','text':'50','box':[88,157,15,10]}]},
            'body':{'candidate_ids':['d4'],'features':[{'id':'base','view_ids':['plan'],
                'parameters':{'length':{'status':'confirmed','unit':'mm','value':120,
                    'source_box':[88,157,15,10],'candidate_ids':['d4'],'requirement_ids':['r1']}}}],
                'passport':{'views':[{'id':'plan','label':'Главный вид','kind':'view','reviewed':True,
                    'box':[18,30,270,220]}],'source_requirements':[{'id':'r1','feature_id':'base',
                    'expected_value':120,'box':[88,157,15,10]}]}},
            'audit':{'issues':[{'code':'OCR_VALUE_MISMATCH','feature_id':'base','parameter':'length','candidate_id':'d4'}]},
        }
        strokes=[{'box':[18,30,270,220],'horizontal':[[46,173,146,173],[20,226,260,226]],
                  'vertical':[[46,96,46,177],[146,70,146,177],[20,63,20,230],[260,63,260,230]]}]
        update=apply_review(saved,strokes,{'views':[{'id':'plan','label':'Вид сверху','kind':'view'}]})
        revised=update['features'][0]['parameters']['length']
        self.assertEqual((revised['value'],revised['status'],revised['locator']),(120,'derived','plan'))
        self.assertNotIn('candidate_ids',revised)
        self.assertEqual(revised['source_box'],update['passport']['source_requirements'][0]['box'])
        self.assertEqual(update['passport']['views'][0]['label'],'Вид сверху')
        self.assertEqual(saved['body']['features'][0]['parameters']['length']['candidate_ids'],['d4'])
        self.assertIsNone(apply_review(saved,[{**strokes[0],'vertical':[]}],{'views':[]}))
        duplicate={**strokes[0],
            'horizontal':[*strokes[0]['horizontal'],[20,237,260,237]],
            'vertical':[strokes[0]['vertical'][0],strokes[0]['vertical'][1],[20,63,20,241],[260,63,260,241]]}
        self.assertIsNone(apply_review(saved,[duplicate],{'views':[]}))

    def test_does_not_invent_links_values_or_review(self):
        compact = compact_draft()
        compact['features'][0][3].append('wall')
        compact['source_requirements'] = []
        result = compile_tuple_draft(compact)
        self.assertFalse(result['passport']['views'][0]['reviewed'])
        self.assertEqual(result['passport']['source_requirements'], [])
        feature = result['features'][0]
        self.assertNotIn('requirement_ids', feature['parameters']['diameter'])
        self.assertNotIn('wall', feature['parameters'])
        self.assertIn('wall', feature['required'])
        self.assertNotIn('value', feature['parameters']['depth'])

    def test_visual_provider_can_return_a_partial_nested_draft_as_json(self):
        from passport_compact_draft import unwrap_visual_passport_draft

        compact=compact_draft()
        partial={'features':compact['features'],'passport':{'views':compact['views']}}
        canonical=compile_tuple_draft(unwrap_visual_passport_draft(json.dumps(partial)),candidate_ids=['d5'])
        self.assertEqual(canonical['features'][0]['parameters']['diameter']['value'],28)
        self.assertFalse(canonical['passport']['views'][0]['reviewed'])
        self.assertEqual(canonical['passport']['steps'],[])
        self.assertEqual(canonical['passport']['source_requirements'],[])

    def test_visual_provider_accepts_full_feature_key_names_without_overrides(self):
        from passport_compact_draft import unwrap_visual_passport_draft

        feature=dict(id='bore',label='Отверстие',view_ids=[],required=['diameter'],parameters=[])
        draft=unwrap_visual_passport_draft({'features':[feature]})
        self.assertEqual(draft['features'],[{'i':'bore','l':'Отверстие','v':[],'r':['diameter'],'p':[]}])
        with self.assertRaisesRegex(ValueError,'duplicate feature field i'):
            unwrap_visual_passport_draft({'features':[{**feature,'i':'other'}]})

    def test_visual_provider_lifts_sections_nested_inside_feature_rows(self):
        from passport_compact_draft import unwrap_visual_passport_draft

        view={'i':'front','k':'view','l':'Front','r':True,'b':[0,0,100,100]}
        step={'i':'drill','o':'hole','f':['bore'],'c':'measure diameter'}
        gap={'q':'Is the hole through?','b':[20,20,10,10]}
        requirement={'i':'diameter','f':'bore','k':'diameter','d':'Diameter 12 mm','v':12}
        feature={'i':'bore','l':'Hole','v':['front'],'r':['diameter'],
                 'p':[{'k':'diameter','s':'confirmed','v':12}],
                 'steps':[step],'gaps':[gap],'source_requirements':[requirement]}
        normalized=unwrap_visual_passport_draft({'views':[view],'features':[feature],'steps':[step]})
        self.assertEqual(normalized['steps'],[step])
        self.assertEqual(normalized['gaps'],[gap])
        result=compile_compact_passport_draft(normalized)
        self.assertEqual(result['features'][0]['parameters']['diameter']['value'],12)
        self.assertEqual(result['passport']['source_requirements'][0]['expected_value'],12)

    def test_visual_provider_accepts_only_the_current_revision_inside_feature_rows(self):
        from passport_compact_draft import unwrap_visual_passport_draft

        draft={'features':[{'i':'base','p':[],'expected_revision':2}]}
        self.assertEqual(unwrap_visual_passport_draft(draft,expected_revision=2)['features'],
                         [{'i':'base','p':[]}])
        for current in (1,3):
            with self.assertRaisesRegex(ValueError,'passport revision changed'):
                unwrap_visual_passport_draft(draft,expected_revision=current)

    def test_visual_provider_does_not_override_sections_or_accept_unknown_data(self):
        from passport_compact_draft import unwrap_visual_passport_draft

        with self.assertRaisesRegex(ValueError,'disjoint'):
            unwrap_visual_passport_draft({'views':[], 'passport':{'views':[]}})
        with self.assertRaisesRegex(ValueError,'unknown compact sections: geometry'):
            unwrap_visual_passport_draft({'views':[], 'geometry':[]})

    def test_local_provider_can_encode_one_section_as_json_without_relaxing_row_validation(self):
        draft=compact_draft()
        wrapped={**draft,'features':json.dumps(draft['features'])}
        actual=compile_compact_passport_draft(wrapped,allow_tuple_rows=True,allow_json_sections=True)
        self.assertEqual(actual,compile_tuple_draft(draft))
        doubled={**wrapped,'features':json.dumps(wrapped['features'])}
        with self.assertRaisesRegex(ValueError,'expected an array'):
            compile_compact_passport_draft(doubled,allow_tuple_rows=True,allow_json_sections=True)
        wrong={**wrapped,'features':'[{}]'}
        with self.assertRaisesRegex(ValueError,'missing required row field'):
            compile_compact_passport_draft(wrong,allow_tuple_rows=True,allow_json_sections=True)

    def test_optional_unit_can_be_null_for_a_categorical_parameter(self):
        draft={'views':[{'i':'top','k':'view','l':'Top','r':True,'b':[1,2,30,40]}],
               'features':[{'i':'base','l':'Base','v':['top'],'r':['shape'],'p':[
                   {'k':'shape','s':'confirmed','v':'rectangle','e':{'u':None,'b':[1,2,30,40]}}]}],
               'steps':[],'gaps':[],'source_requirements':[]}
        parameter=compile_compact_passport_draft(draft)['features'][0]['parameters']['shape']
        self.assertEqual(parameter,{'status':'confirmed','value':'rectangle','source_box':[1,2,30,40]})
        draft['features'][0]['p'][0]['v']=80
        with self.assertRaisesRegex(ValueError,'expected nonempty text'):
            compile_compact_passport_draft(draft)

    def test_local_provider_can_pack_flat_parameter_evidence_without_merging_conflicts(self):
        draft={'views':[{'i':'side','k':'view','l':'Side','r':False,'b':[1,2,30,40]}],
               'features':[{'i':'body','l':'Body','v':['side'],'r':['length'],'p':[
                   {'k':'length','s':'assumed','v':380,'u':'mm','q':'length','f':.5,
                    'l':'view','n':'Plausible from view extent'}]}],
               'steps':[],'gaps':[],'source_requirements':[]}
        row=draft['features'][0]['p'][0]
        with self.assertRaisesRegex(ValueError,'unknown row field'):
            compile_compact_passport_draft(draft)
        result=compile_compact_passport_draft(draft,allow_json_sections=True)
        parameter=result['features'][0]['parameters']['length']
        self.assertEqual(parameter,{'status':'assumed','value':380,'unit':'mm','quantity':'length',
                                   'confidence':.5,'locator':'view','note':'Plausible from view extent'})
        self.assertFalse(result['passport']['views'][0]['reviewed'])
        self.assertEqual(row['u'],'mm')
        self.assertNotIn('e',row)
        row['e']={'u':'mm'}
        repeated=compile_compact_passport_draft(draft,allow_json_sections=True)
        self.assertEqual(repeated,result)
        row['e']={'u':'cm'}
        with self.assertRaisesRegex(ValueError,'duplicate parameter evidence field'):
            compile_compact_passport_draft(draft,allow_json_sections=True)
        del row['e']
        row['unexpected']='value'
        with self.assertRaisesRegex(ValueError,'unknown row field'):
            compile_compact_passport_draft(draft,allow_json_sections=True)
        del row['unexpected']
        row['c']=['d-missing']
        with self.assertRaisesRegex(ValueError,'unknown OCR candidate'):
            compile_compact_passport_draft(draft,candidate_ids=['d5'],allow_json_sections=True)

    def test_visual_draft_keeps_geometry_when_ocr_citation_is_unknown(self):
        from passport_compact_draft import unwrap_visual_passport_draft

        box=[1,2,30,40]
        draft=unwrap_visual_passport_draft({
            'views':[{'i':'top','k':'view','l':'Top','r':True,'b':box}],
            'features':[{'i':'boss','l':'Boss','v':['top'],'r':['diameter','height'],'p':[
                {'k':'diameter','s':'confirmed','v':60,'e':{'b':box,'u':'mm','c':['d1','d13'],'f':.9}},
                {'k':'height','s':'confirmed','v':25,'e':{'b':box,'u':'mm','c':['d1']}},
            ]}],
        },mcp_visual=True)
        with self.assertRaisesRegex(ValueError,'unknown OCR candidate'):
            compile_compact_passport_draft(draft,candidate_ids=['d1'])
        result=compile_compact_passport_draft(draft,candidate_ids=['d1'],mcp_visual=True)
        parameters=result['features'][0]['parameters']
        self.assertEqual(parameters['diameter']['candidate_ids'],['d1'])
        self.assertEqual(parameters['diameter']['status'],'estimated')
        self.assertNotIn('confidence',parameters['diameter'])
        self.assertEqual(parameters['height']['status'],'confirmed')
        self.assertEqual(result['passport']['views'][0]['id'],'top')

    def test_omits_empty_unit_only_for_a_text_parameter(self):
        compact=compact_draft()
        compact['features'][0][4][1][3]['u']=''
        result=compile_tuple_draft(compact,candidate_ids=['d5'])
        self.assertNotIn('unit',result['features'][0]['parameters']['axis'])
        compact['features'][0][4][0][3]['u']=''
        with self.assertRaisesRegex(ValueError,'expected nonempty text'):
            compile_tuple_draft(compact,candidate_ids=['d5'])

    def test_unpacks_a_complete_nested_feature_without_changing_its_parameters_or_links(self):
        base={'i':'base','l':'Blank','v':['side'],'r':['width'],'p':[{'k':'width','s':'confirmed','v':40}]}
        bore={'i':'bore','l':'Bore','v':['side'],'r':['diameter'],'p':[{'k':'diameter','s':'confirmed','v':3}]}
        draft={'views':[{'i':'side','k':'view','l':'Side','r':True,'b':[1,2,30,40]}],
               'features':[base,bore],'steps':[],'gaps':[],
               'source_requirements':[{'i':'diameter','f':'bore','k':'diameter','d':'Ø3','v':3}]}
        normal=compile_compact_passport_draft(draft)
        nested={**draft,'features':[{**base,'p':[*base['p'],bore]}]}
        self.assertEqual(compile_compact_passport_draft(nested),normal)
        recursive={**nested,'features':[{**base,'p':[*base['p'],{**bore,'p':[*bore['p'],base]}]}]}
        with self.assertRaises(ValueError):
            compile_compact_passport_draft(recursive)
        duplicate={**draft,'features':[{**base,'p':[*base['p'],{**bore,'i':'base'}]}]}
        with self.assertRaisesRegex(ValueError,'duplicate identifier'):
            compile_compact_passport_draft(duplicate)

    def test_rejects_duplicate_ids_and_unknown_references(self):
        compact = compact_draft()
        for section in ('views', 'features', 'steps', 'source_requirements'):
            with self.subTest(section=section):
                repeated = {**compact, section: compact[section] * 2}
                with self.assertRaisesRegex(ValueError, 'duplicate identifier'):
                    compile_tuple_draft(repeated)
        params = compact['features'][0][4]
        params.append(params[0])
        with self.assertRaisesRegex(ValueError, 'duplicate identifier diameter'):
            compile_tuple_draft(compact)
        params.pop()
        with self.assertRaisesRegex(ValueError, 'unknown OCR candidate'):
            compile_tuple_draft(compact, candidate_ids=['d8'])
        compact['features'][0][2].append('absent')
        with self.assertRaisesRegex(ValueError, 'unknown view'):
            compile_tuple_draft(compact)
        compact['features'][0][2].pop()
        compact['steps'][0][2].append('absent')
        with self.assertRaisesRegex(ValueError, 'unknown step feature'):
            compile_tuple_draft(compact)

    def test_rejects_conflicting_requirements_and_wrapped_fields(self):
        compact = compact_draft()
        row = compact['source_requirements'][0]
        for column, wrong, error in [
            (1, 'absent', 'unknown requirement feature'),
            (2, 'absent', 'unknown requirement parameter'),
            (4, '28', 'requirement value conflicts'),
            (4, 29, 'requirement value conflicts'),
        ]:
            with self.subTest(column=column, wrong=wrong):
                broken = copy.deepcopy(compact)
                broken['source_requirements'][0][column] = wrong
                with self.assertRaisesRegex(ValueError, error):
                    compile_tuple_draft(broken)
        with self.assertRaisesRegex(ValueError, 'expected an array'):
            compile_tuple_draft({**compact, 'features': '[]'})
        with self.assertRaisesRegex(ValueError, 'expected a short-key row object'):
            compile_tuple_draft({**compact, 'source_requirements': [str(row)]})
        compact['features'][0][4][0][3]['requirement_ids'] = ['forged']
        with self.assertRaisesRegex(ValueError, 'invalid parameter evidence'):
            compile_tuple_draft(compact)

    def test_status_arity_and_numeric_checks(self):
        for replacement, error in [
            (['diameter', 'reviewed', 28], 'unknown parameter status'),
            (['diameter', 'estimated', float('nan')], 'finite number'),
            (['diameter', 'estimated', True], 'finite number'),
            (['diameter', 'estimated', {'value': 28}], 'finite number'),
            (['diameter', 'confirmed', 28, {'b': [0, 0, 1, 0]}], 'positive dimensions'),
            (['diameter', 'confirmed', 28, {'f': 2}], 'invalid confidence'),
        ]:
            with self.subTest(replacement=replacement):
                draft = compact_draft()
                draft['features'][0][4][0] = replacement
                with self.assertRaisesRegex(ValueError, error):
                    compile_tuple_draft(draft)

    def test_short_key_objects_preserve_multiple_views_and_features(self):
        draft = {
            'views': [
                {'i':'front','k':'section','l':'А–А','r':True,'b':[12,22,100,65]},
                {'i':'top','k':'view','l':'Сверху','r':False,'b':[12,101,100,85]},
            ],
            'features': [
                {'i':'bore','l':'Отверстие','v':['front','top'],'r':['diameter','depth'],'p':[
                    {'k':'diameter','s':'confirmed','v':28,'e':{'u':'mm','c':['d5']}},
                    {'k':'depth','s':'ambiguous','e':{'n':'Глубина неизвестна'}},
                ]},
                {'i':'stock','l':'Основание','v':['top'],'r':['width'],'p':[
                    {'k':'width','s':'derived','v':42,'e':{'u':'mm','n':'По размерной цепочке'}},
                ]},
            ],
            'steps': [
                {'i':'blank','o':'Построить основание','f':['stock'],'c':'Сверить ширину'},
                {'i':'drill','o':'Просверлить','f':['bore'],'c':'Сверить Ø28'},
            ],
            'gaps': [{'q':'Какова глубина?','b':[20,25,12,8]}],
            'source_requirements': [
                {'i':'diam','f':'bore','k':'diameter','d':'Ø28','v':28},
                {'i':'depth','f':'bore','k':'depth','d':'Глубина','b':[20,25,12,8]},
                {'i':'width','f':'stock','k':'width','d':'Ширина 42','v':42},
            ],
        }
        result = compile_compact_passport_draft(draft, candidate_ids=['d5'])
        self.assertEqual([(v['id'],v['reviewed']) for v in result['passport']['views']],
                         [('front',True),('top',False)])
        self.assertEqual([f['id'] for f in result['features']], ['bore','stock'])
        bore,stock = result['features']
        self.assertEqual(bore['view_ids'], ['front','top'])
        self.assertEqual(bore['parameters']['depth'], {
            'status':'ambiguous','note':'Глубина неизвестна','requirement_ids':['depth'],
        })
        self.assertEqual(stock['parameters']['width']['requirement_ids'], ['width'])
        self.assertEqual(result['passport']['source_requirements'][1], {
            'id':'depth','feature_id':'bore','description':'Глубина','box':[20,25,12,8],
        })
        self.assertEqual([step['feature_ids'] for step in result['passport']['steps']], [['stock'],['bore']])

        view = draft['views'][0]
        for wrong,error in [
            (view, 'expected an array'),
            (list(view.values()), 'expected a short-key row object'),
            ([list(view.values())], 'expected a short-key row object'),
            (['{"i":"front"}'], 'expected a short-key row object'),
            ([{**view,'label':'лишнее поле'}], 'unknown row field'),
            ([{k:v for k,v in view.items() if k!='l'}], 'missing required row field'),
        ]:
            with self.subTest(wrong=wrong):
                with self.assertRaisesRegex(ValueError,error):
                    compile_compact_passport_draft({**draft,'views':wrong})
        for wrong,error in [
            ({'k':'depth','s':'ambiguous','v':None}, 'omit unknown optional fields'),
            ({'k':'depth','s':'ambiguous','value':25}, 'unknown row field'),
            ({'k':'depth','s':'ambiguous','e':{'source_box':[1,2,3,4]}}, 'invalid parameter evidence fields'),
            ({'k':'depth','s':'ambiguous','e':'{}'}, 'invalid parameter evidence fields'),
        ]:
            with self.subTest(wrong=wrong):
                broken = copy.deepcopy(draft)
                broken['features'][0]['p'][1] = wrong
                with self.assertRaisesRegex(ValueError,error):
                    compile_compact_passport_draft(broken)

    def test_local_provider_keeps_evidence_for_an_explicit_unknown_value(self):
        parameter={'k':'depth','s':'ambiguous','v':None,'e':{'n':'Глубина неизвестна'}}
        draft={'views':[],'steps':[],'gaps':[],'source_requirements':[],
               'features':[{'i':'bore','l':'Отверстие','v':[],'r':['depth'],'p':[parameter]}]}
        result=compile_compact_passport_draft(draft,allow_json_sections=True)
        result_parameter=result['features'][0]['parameters']['depth']
        self.assertEqual(result_parameter['status'],'ambiguous')
        self.assertEqual(result_parameter['note'],'Глубина неизвестна')
        self.assertNotIn('value',result_parameter)
        self.assertIn('v',parameter)
        parameter['s']='confirmed'
        with self.assertRaisesRegex(ValueError,'omit unknown optional fields'):
            compile_compact_passport_draft(draft,allow_json_sections=True)

    def test_wire_schema_declares_independent_requirements(self):
        schema = COMPACT_PASSPORT_DRAFT_SCHEMA
        self.assertEqual(set(schema['required']), set(compact_draft()))
        rows = schema['properties']['source_requirements']
        self.assertEqual(rows['maxItems'], 500)
        self.assertEqual(rows['items']['required'], ['i','f','k','d'])
        for group in schema['properties'].values():
            element = group['items']
            self.assertEqual(element['type'], 'object')
            self.assertFalse(element['additionalProperties'])
            self.assertTrue(all(field.get('description') for field in element['properties'].values()))
        params = schema['properties']['features']['items']['properties']['p']['items']
        self.assertEqual(params['required'], ['k','s'])
        self.assertTrue(all(field.get('description') for field in params['properties'].values()))


    def test_ambiguous_raw_ocr_holds_one_size_and_preserves_original_mark(self):
        compact=compact_draft()
        compact['source_requirements'][0][4]='O8'
        observed={'id':'d5','text':'O8','box':[561.9,222.8,16,20.4]}
        result=compile_tuple_draft(compact,candidate_ids=['d5'],raster_ocr=[observed])
        parameter=result['features'][0]['parameters']['diameter']
        self.assertEqual(parameter['status'],'ambiguous')
        self.assertNotIn('value',parameter)
        requirement=result['passport']['source_requirements'][0]
        self.assertNotIn('expected_value',requirement)
        self.assertIn('d5: O8',requirement['description'])
        self.assertEqual(requirement['box'],observed['box'])
        self.assertEqual(result['features'][0]['parameters']['axis']['value'],'Z')
        with self.assertRaisesRegex(ValueError,'requirement value conflicts'):
            compile_tuple_draft(compact,candidate_ids=['d5'],raster_ocr=[{**observed,'id':'d6'}])
        compact['features'][0][4][0][1:3]=['ambiguous','O8']
        result=compile_tuple_draft(compact,candidate_ids=['d5'],raster_ocr=[observed])
        self.assertNotIn('value',result['features'][0]['parameters']['diameter'])
        self.assertNotIn('expected_value',result['passport']['source_requirements'][0])

    def test_raster_source_aliases_remain_observations(self):
        compact=compact_draft()
        for source in ('layout','raster_strokes_px','view section'):
            with self.subTest(source=source):
                compact['features'][0][4].append(['start_x',source,202,{'u':'mm'}])
                result=compile_tuple_draft(compact,raster_ocr=[])
                entry=result['features'][0]['parameters']['start_x']
                self.assertEqual(entry['status'],'ambiguous')
                self.assertNotIn('value',entry)
                with self.assertRaisesRegex(ValueError,'unknown parameter status'):
                    compile_tuple_draft(compact)
                compact['features'][0][4].pop()
        compact['features'][0][4].append(['start_x','view missing',202])
        with self.assertRaisesRegex(ValueError,'unknown parameter status'):
            compile_tuple_draft(compact,raster_ocr=[])

    def test_center_spacings_do_not_supply_missing_overall_extents(self):
        compact=compact_draft()
        compact['features'][0][4].extend((['length','assumed',70],['width','assumed',68],
                                          ['mounting_spacing','derived',68]))
        box=[305,735,18,16]
        compact['source_requirements'].append(['r-length','bore','length','Размерная линия X',70,box])
        scale={'source_spans':[{'kind':'center_spacing','nominal_mm':70,'box':[305.2,735,17.6,16.4]},
                               {'kind':'center_spacing','nominal_mm':68}]}
        result=compile_tuple_draft(compact,reject_pixel_extents=True,raster_scale=scale)
        requirement=result['passport']['source_requirements'][-1]
        self.assertNotIn('expected_value',requirement)
        self.assertIn('расстояние 70 мм',requirement['description'])
        parameters=result['features'][0]['parameters']
        self.assertNotIn('value',parameters['length'])
        self.assertNotIn('value',parameters['width'])
        self.assertEqual(parameters['mounting_spacing']['value'],68)
        self.assertIn('между центрами',parameters['width']['note'])
        compact['source_requirements'][-1][-1]=[10,10,5,5]
        different=compile_tuple_draft(compact,reject_pixel_extents=True,raster_scale=scale)
        self.assertEqual(different['features'][0]['parameters']['length']['value'],70)

    def test_one_extent_cannot_reuse_a_center_spacing_with_the_same_source_box(self):
        compact=compact_draft()
        compact['features'][0][4].extend((['length','estimated',116.91],['width','estimated',68],
                                          ['mounting_spacing','confirmed',68]))
        scale={'source_spans':[{'kind':'center_spacing','nominal_mm':68,'box':[517,534,18,22]}]}
        compact['source_requirements'].append(['r-width','bore','width','Отметка Y',68,[517,534,18,22]])
        result=compile_tuple_draft(compact,reject_pixel_extents=True,raster_scale=scale)
        parameters=result['features'][0]['parameters']
        self.assertEqual(parameters['length']['value'],116.91)
        self.assertEqual(parameters['mounting_spacing']['value'],68)
        self.assertEqual(parameters['width']['status'],'ambiguous')
        self.assertNotIn('value',parameters['width'])
        compact['source_requirements'].append(['r-independent','bore','width','Независимый габарит',68,[80,60,15,12]])
        result=compile_tuple_draft(compact,reject_pixel_extents=True,raster_scale=scale)
        self.assertEqual(result['features'][0]['parameters']['width']['value'],68)

    def test_raster_view_extents_require_a_source_before_becoming_mm(self):
        compact=compact_draft()
        features=compact['features'][0][4]
        features.extend((['length','assumed',100,{'u':'mm'}],['width','derived',65,{'u':'mm'}],
                         ['radius','assumed',44,{'s':'circular_strokes_px','u':'mm'}],
                         ['start_x','assumed',202,{'s':'raster_strokes_px','u':'mm'}]))
        result=compile_tuple_draft(compact,reject_pixel_extents=True)
        parameters=result['features'][0]['parameters']
        for name in ('length','width','radius','start_x'):
            self.assertEqual(parameters[name]['status'],'ambiguous')
            self.assertNotIn('value',parameters[name])
        self.assertEqual(parameters['diameter']['value'],28)
        self.assertIn('Пиксельные обмеры',result['passport']['gaps'][0]['question'])

        compact['source_requirements'].append(['r-length','bore','length','Явная отметка 100 мм',100])
        result=compile_tuple_draft(compact,reject_pixel_extents=True)
        self.assertEqual(result['features'][0]['parameters']['length']['value'],100)
        self.assertNotIn('value',result['features'][0]['parameters']['width'])


if __name__ == '__main__':
    unittest.main()
