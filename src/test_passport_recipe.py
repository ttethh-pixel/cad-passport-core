import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from PIL import Image, ImageDraw
from annotated_plate import annotated_plate_hole_question, annotated_plate_update
from threading import Event
from unittest.mock import Mock, patch
from passport_recipe import (_add_passport_entry_chamfer, confirmed_plate_update, recover_recipe_timeout, run_passport_recipe,
                             save_confirmed_plate_clarification)


def response(**fields):
    return {'structuredContent': {'status': 'succeeded', **fields}}


class AnnotatedPlateTests(unittest.TestCase):
    def test_requires_a_single_rectangle_and_two_circles_that_match_the_labels(self):
        annotations=[
            {'text':'40 х 30 тт Thickness 10 тт','box':[9,9,175,18],'candidate_ids':['a','b','c']},
            {'text':'THRU 6 тт Х -10, УО','box':[9,205,110,18],'candidate_ids':['d','e']},
            {'text':'Сквозное Ø8 мм X=10, Y=0','box':[133,205,110,18],'candidate_ids':['f','g']},
        ]
        record={'drawing_id':'sheet','revision':1,'ocr':{'annotations':annotations},
                'source':{'layout_candidates':[[19,39,203,153],[149,94,42,42]]},
                'body':{'candidate_ids':list('abcdefg'),'features':[],'passport':{'views':[]}}}
        raster=Image.new('L',(260,240),255)
        draw=ImageDraw.Draw(raster)
        draw.rectangle([20,40,220,190],outline=0)
        draw.ellipse([55,100,85,130],outline=0)
        draw.ellipse([150,95,190,135],outline=0)
        with TemporaryDirectory() as folder:
            path=Path(folder)/'plate.png'
            raster.save(path)
            update=annotated_plate_update(record,path)
            self.assertEqual(update['candidate_ids'],record['body']['candidate_ids'])
            self.assertEqual(update['features'][2]['parameters']['diameter']['value'],8)
            self.assertEqual(update['features'][2]['parameters']['diameter']['candidate_ids'],['f','g'])

            original=annotations[1]['text']
            annotations[1]['text']=original.replace(' 6 ',' @6 ')
            annotations.append({'text':'THRU 68 тт X=10, Y=0','box':[133,205,110,18],'candidate_ids':['f','g']})
            self.assertIsNotNone(annotated_plate_update(record,path))
            annotations[-1]['text']='THRU 7 mm X=10, Y=0'
            self.assertIsNone(annotated_plate_update(record,path))
            annotations[-1]['text']='THRU 68 тт X=10, Y=0'
            annotations[-1]['box']=[124,185,110,18]
            self.assertIsNone(annotated_plate_update(record,path))
            annotations.pop()
            annotations[1]['text']=original

            second=annotations[-1]
            original=second['text']
            second['text']=original.replace('Ø8','Ø10')
            self.assertIsNone(annotated_plate_update(record,path))
            second['text']=original

            for change in (lambda pen:pen.ellipse([103,145,119,161],outline=0),
                           lambda pen:pen.line([30,235,65,235],fill=0,width=2)):
                edited=raster.copy()
                change(ImageDraw.Draw(edited))
                edited.save(path)
                self.assertIsNone(annotated_plate_update(record,path))

            raster.save(path)
            annotations.pop()
            record['body']['candidate_ids']=list('abcde')
            question=annotated_plate_hole_question(record)
            self.assertIn('прочитаны размеры плиты 40 × 30 мм',question)
            self.assertIn('контур без подписи',question)
            new=annotated_plate_update(record,path,answer='Сквозное Ø8 мм, X=10, Y=0.')
            self.assertEqual(new['features'][0]['parameters']['length']['candidate_ids'],['a','b','c'])
            self.assertEqual(new['features'][2]['parameters']['diameter']['value'],8)
            self.assertNotIn('candidate_ids',new['features'][2]['parameters']['diameter'])
            for answer in ('Ø8','Сквозное Ø10 мм, X=10, Y=0','Сквозное Ø8 мм, X=12, Y=0'):
                self.assertIsNone(annotated_plate_update(record,path,answer=answer))


    def test_three_stock_dimensions_and_diameter_first_with_offset_holes(self):
        labels=['54 x 34 x 8 mm','Ø6 mm THRU X=-12, Y=3','Ø8 mm Through; X=13, Y=-5']
        annotations=[{'text':label,'box':[8,15+i*15,210,12],'candidate_ids':[f'd{i}']}
                     for i,label in enumerate(labels)]
        record={'drawing_id':'new','revision':1,'ocr':{'annotations':annotations},
                'source':{'layout_candidates':[[19,69,273,173]]},
                'body':{'candidate_ids':['d0','d1','d2'],'features':[],'passport':{'views':[]}}}
        raster=Image.new('L',(320,260),255)
        draw=ImageDraw.Draw(raster)
        draw.rectangle([20,70,290,240],outline=0)
        draw.ellipse([80,125,110,155],outline=0)
        draw.ellipse([200,160,240,200],outline=0)
        with TemporaryDirectory() as folder:
            path=Path(folder)/'plate.png'
            raster.save(path)
            update=annotated_plate_update(record,path)
            self.assertEqual(update['features'][0]['parameters']['thickness']['value'],8)
            holes=[feat['parameters'] for feat in update['features'][1:]]
            self.assertEqual([(hole['x']['value'],hole['y']['value']) for hole in holes],[(-12,3),(13,-5)])
            for invalid in ('Ø8 mm Blind; X=13, Y=-5','Ø8 THRU; X=13, Y=-5','Ø8 mm Through; X=13, Y=5'):
                with self.subTest(invalid=invalid):
                    annotations[2]['text']=invalid
                    self.assertIsNone(annotated_plate_update(record,path))


class PlateClarificationTests(unittest.TestCase):
    answer=('Прямоугольная плита 40 × 30 мм, толщина 10 мм. В центре плиты X=0, Y=0. '
            'Сквозные отверстия идут по Z. Ø6 мм x=-10, y=0, Ø8 мм x=10, y=0. Других элементов нет.')

    def passport(self):
        return {'drawing_id':'existing','revision':1,
                'source':{'layout_candidates':[[197,96,407,310],[454,204,91,91]]},
                'body':{'candidate_ids':['d1','d2'],'features':[],
                        'passport':{'views':[],'steps':[],'gaps':[]}}}

    def test_explicit_dimensions_are_preserved_and_checked_before_writing(self):
        record=self.passport()
        transport=Mock()
        transport.call.side_effect=[response(ready_for_construction=True,drawing_id='existing',revision=1),
                                    response(drawing_id='existing',revision=2)]
        saved=save_confirmed_plate_clarification(transport,record,self.answer,Event())
        self.assertEqual(saved['revision'],2)
        check,write=(call.args[1] for call in transport.call.call_args_list)
        self.assertEqual(check['name'],'tflex_check_drawing_passport_update')
        self.assertEqual(write['name'],'tflex_save_drawing_passport')
        self.assertEqual(write['arguments'],check['arguments'])
        update=write['arguments']
        self.assertEqual((update['drawing_id'],update['expected_revision'],update['candidate_ids']),
                         ('existing',1,['d1','d2']))
        self.assertEqual([(f['id'],len(f['parameters'])) for f in update['features']],
                         [('base',4),('hole_1',5),('hole_2',5)])
        self.assertEqual(update['features'][1]['parameters']['x']['value'],-10)

    def test_falls_back_when_the_description_or_the_view_is_ambiguous(self):
        for answer in (self.answer.replace('Других элементов нет.',''), self.answer+' Есть паз.',
                       self.answer.replace('x=10','x=-10'), self.answer.replace('40 × 30','34 × 30'),
                       self.answer.replace('Сквозные','Глухие')):
            with self.subTest(answer=answer):
                self.assertIsNone(confirmed_plate_update(self.passport(),answer))
        record=self.passport()
        record['source']['layout_candidates'].append([3,3,40,40])
        self.assertIsNone(confirmed_plate_update(record,self.answer))
        record=self.passport()
        record['revision']=2
        self.assertIsNone(confirmed_plate_update(record,self.answer))
        transport=Mock()
        transport.call.return_value=response(ready_for_construction=False,drawing_id='existing',revision=1)
        self.assertIsNone(save_confirmed_plate_clarification(transport,self.passport(),self.answer,Event()))
        transport.call.assert_called_once()


class PassportRecipeTests(unittest.TestCase):
    def setUp(self):
        self.mcp=Mock()
        self.mcp.document={'document_id':'new-doc','revision':4}
        self.recipe={'id':'recipe:plate','source_sha256':'reviewed-hash','revision':2,
                     'title':'Плита','args':{'x':40},'size':[40,30,10],'volume':10000,
                     'bores':[{'feature_id':'hole_1','x':-10,'y':0,'d':6,'top':10},
                              {'feature_id':'hole_2','x':10,'y':0,'d':8,'top':10}]}
        self.publish=Mock()
        self.metrics={}

    @staticmethod
    def verified_features():
        return response(document_id='new-doc',revision=4,drawing_id='passport',passport_revision=2,
                        body_count=1,all_checks_passed=True,geometry_valid=True,
                        features=[{'feature_id':name,'status':'checks_passed'} for name in ('base','hole_1','hole_2')])

    def run_recipe(self):
        return run_passport_recipe(self.mcp,'passport','new-doc',Event(),self.publish,self.metrics)

    def test_prebuilt_flange_reuse_requires_same_geometry_and_same_stations(self):
        from passport_recipe import continue_reviewed_axial_base
        base={'verified':True,'stations_mm':[[0,32,12],[20,32,12]],
              'drawing_id':'passport','document_id':'new-doc','document_revision':4}
        route={'kind':'axial_section','stations_mm':base['stations_mm'],'drawing_id':'passport',
               'revision':3,'partial':True,'flange':{'feature_id':'flange'}}
        for same in (False,True):
            with self.subTest(same=same):
                self.mcp.call.side_effect=[response(document=self.mcp.document),
                    response(stepwise={**route,'stations_mm':route['stations_mm'] if same else [[0,40,12],[20,40,12]]})]
                with patch('passport_recipe.build_passport_stepwise') as build:
                    continue_reviewed_axial_base(self.mcp,dict(base),3,Event(),self.publish,self.metrics)
                if same:
                    build.assert_called_once()
                    self.assertEqual(build.call_args.args[1]['kind'],'reviewed_base_features')
                else:
                    build.assert_not_called()

    def test_prebuilt_axial_base_adds_radial_bores_in_the_same_document_once(self):
        from passport_recipe import continue_reviewed_axial_base
        base={'verified':True,'stations_mm':[[0,40,32],[20,40,32]],
              'drawing_id':'passport','document_id':'new-doc','document_revision':4}
        route={'kind':'axial_section','stations_mm':base['stations_mm'],'drawing_id':'passport',
               'revision':3,'partial':True,'radial':{'feature_id':'radial'}}
        self.mcp.call.side_effect=[response(document=self.mcp.document),response(stepwise=route)]*2
        with patch('passport_recipe.build_passport_stepwise') as build:
            for _ in range(2):
                continue_reviewed_axial_base(self.mcp,base,3,Event(),self.publish,self.metrics)
        self.assertTrue(base['radial_started'])
        build.assert_called_once()
        self.assertEqual(build.call_args.args[1]['radial'],route['radial'])
        self.assertEqual(build.call_args.args[2:4],('passport',3))

    def test_reviewed_axial_dispatches_mounting_only_from_the_matching_passport_revision(self):
        from passport_recipe import continue_reviewed_axial_base

        base={'verified':True,'stations_mm':[[0,32,12],[20,32,12]],
              'drawing_id':'passport','document_id':'new-doc','document_revision':4}
        route={'kind':'axial_section','stations_mm':base['stations_mm'],'drawing_id':'passport',
               'revision':3,'partial':True}
        stage={'scope':'mounting_bores','feature_id':'mounting_bores','drawing_id':'passport','revision':3}
        for stages, expected in (([stage],True),([{**stage,'revision':2}],False),([stage,stage],False)):
            self.mcp.call.side_effect=[response(document=self.mcp.document),
                response(stepwise=route,scoped_stages=stages)]
            with patch('passport_recipe.build_passport_stepwise') as build:
                continue_reviewed_axial_base(self.mcp,dict(base),3,Event(),self.publish,self.metrics)
            self.assertEqual(build.called,expected)
            if expected:
                self.assertEqual(build.call_args.args[1]['mounting'],stage)

    def test_reviewed_mounting_group_builds_once_and_keeps_existing_holes(self):
        from passport_recipe import _add_passport_mounting_bores

        passport={'drawing_id':'passport','passport_revision':3}
        stage={'scope':'mounting_bores','feature_id':'mounting_bores','drawing_id':'passport','revision':3}
        record={'drawing_id':'passport','revision':3,'body':{'features':[
            {'id':identifier,'parameters':{'shape':{'value':'mounting_bore'}}} for identifier in ('hole_1','hole_2')]}}
        def proof(first,second):
            return {**passport,'document_id':'new-doc','revision':4,'geometry_valid':True,'body_count':1,
                    'features':[{'feature_id':identifier,'status':status}
                                for identifier,status in zip(('hole_1','hole_2'),(first,second))]}
        cases=(('mismatch','mismatch',True,['hole_1','hole_2']),
               ('checks_passed','checks_passed',False,['hole_1','hole_2']),
               ('checks_passed','mismatch',False,['hole_1']))
        for first, second, build, ids in cases:
            with self.subTest(first=first,second=second):
                self.mcp.call.return_value={'structuredContent':record}
                invoke=Mock(side_effect=[proof(first,second),proof('checks_passed','checks_passed')])
                metrics={}
                with patch('passport_recipe._execute_axial_stage') as execute:
                    _add_passport_mounting_bores(self.mcp,stage,lambda:self.mcp.document,invoke,passport,metrics)
                self.assertEqual(execute.called,build)
                if build:
                    self.assertEqual(execute.call_args.kwargs['expected_feature_ids'],{'hole_1','hole_2'})
                self.assertEqual(metrics['passport_mounting_bores'],ids)

    def test_stepwise_mode_cannot_execute_a_returned_batch(self):
        self.mcp.call.return_value=response(match=self.recipe)
        result=run_passport_recipe(self.mcp,'passport','new-doc',Event(),self.publish,self.metrics,
                                   expected_passport_revision=2,stepwise_only=True)
        self.assertIsNone(result)
        self.mcp.call.assert_called_once_with('tools/call', {
            'name':'tflex_match_passport_recipe','arguments':{'drawing_id':'passport','stepwise_only':True},
        })

    def test_passport_blocker_summary_reports_total_when_only_first_fields_are_shown(self):
        from passport_recipe import construction_passport_blockers
        fields=[{'feature_id':'body','parameter':f'parameter_{i}'} for i in range(12)]
        blockers=construction_passport_blockers({'revision':7,
            'body':{'passport':{'source_requirements':[{'feature_id':'body'}]}},
            'audit':{'uncertain':fields,'issues':[],'features':[{'id':'body'}]}})
        self.assertEqual(blockers['uncertain'],fields[:3])
        self.assertEqual(blockers['total_by_kind'],{'uncertain':12})

    def test_one_pinned_mutation_then_geometry_check(self):
        self.mcp.call.side_effect=[
            response(match=self.recipe),response(source_sha256='reviewed-hash',
                context={'operations':[{'top_level':True,'ref':{'id':1}}]}),
            response(measurement={'valid':True,'body_count':1,'size_mm':[40,30,10],'volume_mm3':10000}),
            self.verified_features()]
        self.assertIn('Построена модель',self.run_recipe())
        requests=[args.args[1] for args in self.mcp.call.call_args_list]
        self.assertEqual([request['name'] for request in requests],
                         ['tflex_match_passport_recipe','tflex_codemode_execute','tflex_measure','tflex_verify_model_features'])
        args=requests[1]['arguments']
        self.assertEqual((args['document_id'],args['expected_revision']),('new-doc',4))
        self.assertEqual(args['passport_source'],{'drawing_id':'passport','revision':2})
        self.assertEqual(self.metrics['selected_recipe'],'recipe:plate')
        self.assertIn('recipe_verify_s',self.metrics)

    def test_hex_support_batch_uses_audit_derived_geometry_checks(self):
        feature_ids = ['base', 'boss', 'ribs', 'mount_pattern', 'hex_socket', 'pilot_bore', 'relief']
        recipe = {**self.recipe, 'kind':'rounded_hex_support', 'verify_features':feature_ids,
                  'title':'Опора с шестигранным гнездом', 'size':[120,60,70], 'volume':181843.248}
        for valid in (True, False):
            with self.subTest(valid=valid):
                self.mcp.reset_mock()
                self.mcp.call.side_effect = [
                    response(match=recipe),
                    response(source_sha256='reviewed-hash', context={'operations':[{'top_level':True,'ref':{'id':1}}]}),
                    response(document_id='new-doc',revision=4,drawing_id='passport',passport_revision=2,
                             body_count=1,all_checks_passed=True,geometry_valid=valid,
                             features=[{'feature_id':name,'status':'checks_passed'} for name in feature_ids]),
                ]
                if valid:
                    self.assertIn('7 элементов', self.run_recipe())
                else:
                    with self.assertRaisesRegex(RuntimeError, 'Мост не подтвердил'):
                        self.run_recipe()
                requests = [entry.args[1] for entry in self.mcp.call.call_args_list]
                self.assertEqual([request['name'] for request in requests],
                                 ['tflex_match_passport_recipe','tflex_codemode_execute','tflex_verify_model_features'])
                self.assertEqual(requests[-1]['arguments']['features'], [])
                self.assertEqual(requests[-1]['arguments']['passport_revision'], 2)

    def test_faceted_batch_leaves_only_deferred_features_for_continuation(self):
        recipe={**self.recipe,'kind':'faceted_lobed_stock','drawing_id':'passport',
                'verify_features':['base','slot'],'deferred_features':['outline']}
        document_after={'document_id':'new-doc','revision':8}
        rows=[{'feature_id':'base','status':'checks_passed'},
              {'feature_id':'slot','status':'checks_passed'},
              {'feature_id':'outline','status':'unverified'}]
        proof={'document_id':'new-doc','revision':8,'drawing_id':'passport','passport_revision':2,
               'body_count':1,'geometry_valid':True,'all_checks_passed':False,'features':rows}

        def complete(*_):
            self.mcp.document=document_after
            return response(source_sha256='reviewed-hash',context={'document':document_after})

        self.mcp.call.side_effect=lambda _,request:{
            'tflex_match_passport_recipe':lambda _:response(match=recipe),
            'tflex_codemode_execute':complete,
            'tflex_verify_model_features':lambda _:response(**proof),
        }[request['name']](request)
        self.metrics['passport_scoped_stages']=[{'scope':'lobed_top_slot'}]
        self.assertIsNone(self.run_recipe())
        self.assertEqual(self.metrics['passport_lobed_completed'],['base','slot'])
        self.assertNotIn('passport_scoped_stages',self.metrics)
        self.assertEqual(self.mcp.document,document_after)
        requests=[entry.args[1] for entry in self.mcp.call.call_args_list]
        self.assertEqual([request['name'] for request in requests],
            ['tflex_match_passport_recipe','tflex_codemode_execute','tflex_verify_model_features'])
        self.assertEqual(requests[-1]['arguments'],{
            'document_id':'new-doc','expected_revision':8,'drawing_id':'passport',
            'passport_revision':2,'features':[],
        })
        message=self.publish.call_args.kwargs['text']
        self.assertIn('outline',message)
        self.assertIn('Проверено признаков паспорта — 2',message)

    def test_faceted_batch_rejects_unexpected_or_stale_native_proofs(self):
        recipe={**self.recipe,'kind':'faceted_lobed_stock','drawing_id':'passport',
                'verify_features':['base'],'deferred_features':['outline']}
        built={'feature_id':'base','status':'checks_passed'}
        deferred={'feature_id':'outline','status':'unverified'}
        for change in (
            {'features':[built]}, {'features':[built,deferred,deferred]}, {'features':None},
            {'features':[built,{'status':'unverified'}]},
            {'features':[built,{'feature_id':'outline','status':'mismatch'}]},
            {'features':[built,{'feature_id':'extra','status':'unverified'}]},
            {'document_id':'other-doc'},{'revision':5},{'drawing_id':'other-passport'},
            {'passport_revision':3},{'body_count':2},{'geometry_valid':False},{'all_checks_passed':True},
        ):
            with self.subTest(change=change):
                proof={'document_id':'new-doc','revision':4,'drawing_id':'passport','passport_revision':2,
                       'body_count':1,'geometry_valid':True,'all_checks_passed':False,
                       'features':[built,deferred],**change}
                self.mcp.call.side_effect=[response(match=recipe),response(source_sha256='reviewed-hash'),
                                           response(**proof)]
                with self.assertRaisesRegex(RuntimeError,'Мост не подтвердил'):
                    self.run_recipe()
                self.assertNotIn('passport_lobed_completed',self.metrics)

    def test_fully_verified_faceted_batch_returns_completion(self):
        recipe={**self.recipe,'kind':'faceted_lobed_stock','drawing_id':'passport',
                'verify_features':['base'],'deferred_features':[]}
        self.mcp.call.side_effect=[response(match=recipe),response(source_sha256='reviewed-hash'),
            response(document_id='new-doc',revision=4,drawing_id='passport',passport_revision=2,
                     body_count=1,geometry_valid=True,all_checks_passed=True,
                     features=[{'feature_id':'base','status':'checks_passed'}])]
        self.assertIn('Модель построена',self.run_recipe())
        self.assertNotIn('passport_lobed_completed',self.metrics)

    def test_faceted_batch_rejects_overlapping_requirements_before_mutation(self):
        recipe={**self.recipe,'kind':'faceted_lobed_stock','drawing_id':'passport',
                'verify_features':['base'],'deferred_features':['base']}
        self.mcp.call.return_value=response(match=recipe)
        with self.assertRaisesRegex(RuntimeError,'Мост не подтвердил состав'):
            self.run_recipe()
        self.mcp.call.assert_called_once()

    def test_faceted_batch_uses_stepwise_fallback_only_before_writing(self):
        recipe={**self.recipe,'kind':'faceted_lobed_stock','drawing_id':'passport',
                'verify_features':['base'],'deferred_features':['outline']}
        stepwise={'kind':'tangent_lobed_base','drawing_id':'passport','revision':2}
        for started in (False,True):
            with self.subTest(started=started):
                self.mcp.reset_mock()
                failure=response(status='failed',mutation_started=started,
                                 error={'code':'WORKFLOW_DEPENDENCIES_CHANGED'})
                self.mcp.call.side_effect=[response(match=recipe),failure,response(stepwise=stepwise)]
                with patch('passport_recipe.build_passport_stepwise',return_value='Построено через MCP') as fallback:
                    if started:
                        with self.assertRaisesRegex(RuntimeError,'Проверьте исход операции'):
                            self.run_recipe()
                        fallback.assert_not_called()
                        self.assertEqual(self.mcp.call.call_count,2)
                    else:
                        self.assertEqual(self.run_recipe(),'Построено через MCP')
                        fallback.assert_called_once()
                        self.assertEqual(fallback.call_args.args[1:4],(stepwise,'passport',2))

    def test_unavailable_recipe_falls_back_without_mutating(self):
        self.mcp.call.return_value=response(match=None,reason='workflow_not_verified')
        self.assertIsNone(self.run_recipe())
        self.mcp.call.assert_called_once()

    def test_unknown_recipe_outcome_is_not_retried(self):
        self.mcp.call.side_effect=[response(match=self.recipe), TimeoutError('Unknown outcome'),
                                   {'isError':True,'structuredContent':{'status':'outcome_unknown'}}]
        with self.assertRaisesRegex(RuntimeError,'Проверьте исход операции'):
            self.run_recipe()
        self.assertEqual([call.args[1]['name'] for call in self.mcp.call.call_args_list],
                         ['tflex_match_passport_recipe','tflex_codemode_execute','tflex_operation_reconcile'])

    def test_only_explicit_preflight_failure_allows_fallback(self):
        for started in (False, None, True):
            with self.subTest(started=started):
                self.mcp.reset_mock()
                self.mcp.call.side_effect=[response(match=self.recipe), {
                    'isError': True, 'structuredContent': {
                        'status': 'failed', 'mutation_started': started,
                        'error': {'code': 'CAD_API_MASS_PROPERTIES_UNAVAILABLE'}}},response(match=None)]
                if started is False:
                    self.assertIsNone(self.run_recipe())
                    self.assertEqual(self.mcp.call.call_args.args[1],{
                        'name':'tflex_match_passport_recipe',
                        'arguments':{'drawing_id':'passport','stepwise_only':True},
                    })
                else:
                    with self.assertRaisesRegex(RuntimeError, 'Проверьте исход операции'):
                        self.run_recipe()
                self.assertEqual(self.mcp.call.call_count, 3 if started is False else 2)

    def test_recipe_losing_qualification_refreshes_the_same_passport_before_fallback(self):
        stepwise={'kind':'rectangular_plate_two_through_holes','drawing_id':'passport','revision':2}
        rejected={'isError':True,'structuredContent':{
            'status':'failed','mutation_started':False,'error':{'code':'WORKFLOW_DEPENDENCIES_CHANGED'},
        }}
        self.mcp.call.side_effect=[response(match=self.recipe),rejected,response(match=None,stepwise=stepwise)]
        with patch('passport_recipe.build_passport_stepwise',return_value='Построено пошагово') as fallback:
            self.assertEqual(self.run_recipe(),'Построено пошагово')
        self.assertEqual(self.metrics['recipe_fallback'],'workflow_dependencies_changed')
        self.assertEqual([call.args[1]['name'] for call in self.mcp.call.call_args_list],
                         ['tflex_match_passport_recipe','tflex_codemode_execute','tflex_match_passport_recipe'])
        self.assertEqual(fallback.call_args.args[1:4],(stepwise,'passport',2))

    def test_late_mass_property_limit_uses_the_current_native_stepwise_plan(self):
        route={'kind':'rectangular_plate_two_through_holes','drawing_id':'passport','revision':2}
        self.mcp.call.side_effect=[
            response(match=self.recipe),
            {'isError':True,'structuredContent':{'status':'failed','mutation_started':False,
             'error':{'code':'CAD_API_MASS_PROPERTIES_UNAVAILABLE'}}},
            response(match=None,stepwise=route),
        ]
        with patch('passport_recipe.build_passport_stepwise',return_value='Построено пошагово') as fallback:
            self.assertEqual(self.run_recipe(),'Построено пошагово')
        self.assertEqual(self.metrics['recipe_fallback'],'cad_api_mass_properties_unavailable')
        self.assertEqual(fallback.call_args.args[1:4],(route,'passport',2))
        self.assertEqual(self.mcp.call.call_args.args[1]['arguments'],
                         {'drawing_id':'passport','stepwise_only':True})

    def test_lost_qualification_cannot_continue_on_a_new_passport_revision(self):
        self.mcp.call.side_effect=[
            response(match=self.recipe),
            {'isError':True,'structuredContent':{'status':'failed','mutation_started':False,
             'error':{'code':'WORKFLOW_DEPENDENCIES_CHANGED'}}},
            response(match=None,stepwise={'kind':'rectangular_plate_two_through_holes','drawing_id':'passport','revision':3}),
        ]
        with self.assertRaisesRegex(RuntimeError,'Ревизия паспорта изменилась'):
            self.run_recipe()
        self.assertEqual(self.mcp.call.call_count,3)

    def test_stale_stepwise_passport_is_rejected_before_any_write(self):
        stepwise={'kind':'rectangular_plate_two_through_holes','drawing_id':'passport','revision':3}
        self.mcp.call.return_value=response(match=None,reason='workflow_not_verified',stepwise=stepwise)
        with self.assertRaisesRegex(RuntimeError, 'Ревизия паспорта изменилась'):
            run_passport_recipe(self.mcp,'passport','new-doc',Event(),self.publish,self.metrics,
                                expected_passport_revision=2)
        self.mcp.call.assert_called_once()

    def test_lobed_stock_stages_follow_verified_order_and_leave_unmeasured_features_pending(self):
        from passport_recipe import build_passport_stepwise

        stages=[{'scope':scope,'feature_id':feature} for scope,feature in (
            ('lobed_top_boss','boss'),('double_counterbore','bore'),('lobed_top_slot','slot'),
            ('underside_relief','relief'),('mounting_bores','mounting_bores'),
        )]
        built=['base','boss','bore','slot','relief','mount']
        route={'kind':'tangent_lobed_base','drawing_id':'passport','revision':2,'feature_id':'base',
               'partial':True,'ordered_stages':stages,'built_features':built}
        for passed in (True,False):
            with self.subTest(passed=passed):
                self.mcp.call.side_effect=[
                    response(geometry_valid=True,features=[{'feature_id':'base','status':'checks_passed'}]),
                    response(geometry_valid=True,body_count=1,all_checks_passed=False,features=[
                        {'feature_id':key,'status':'mismatch' if key=='slot' and not passed else 'checks_passed'}
                        for key in built] + [{'feature_id':'outline','status':'unverified'}]),
                ]
                metrics={'passport_scoped_stages':stages}
                with patch('passport_recipe._execute_axial_stage') as stage:
                    if passed:
                        result=build_passport_stepwise(self.mcp,route,'passport',2,Event(),self.publish,metrics)
                        self.assertIsNone(result)
                        self.assertEqual(metrics['passport_lobed_completed'],built)
                        self.assertNotIn('passport_scoped_stages',metrics)
                    else:
                        with self.assertRaisesRegex(RuntimeError,'не подтвердил все построенные признаки'):
                            build_passport_stepwise(self.mcp,route,'passport',2,Event(),self.publish,metrics)
                        self.assertNotIn('passport_lobed_completed',metrics)
                self.assertEqual([entry.args[3]['scope'] for entry in stage.call_args_list],
                                 ['tangent_lobed_base',*[item['scope'] for item in stages]])
                self.assertTrue(all(entry.args[3]['passport_revision']==2 for entry in stage.call_args_list))

    def test_stepwise_timeout_does_not_continue_after_a_mismatched_native_receipt(self):
        from passport_recipe import build_passport_stepwise
        command={'id':'create_block','args':{'x_mm':40},'operation_id':'original',
                 'document_id':'new-doc','expected_revision':4}
        after={'document_id':'new-doc','revision':5}
        self.mcp.call.side_effect=[
            TimeoutError('lost reply'),
            response(request_matches=False,operation={
                'id':'create_block','operation_id':'original','status':'succeeded','document_after':after,
            },context={'document':after}),
        ]
        route={'kind':'rectangular_plate_two_through_holes','drawing_id':'passport','revision':2,'args':{
            'l':40,'w':30,'t':10,'a_x':-10,'a_y':0,'a_d':6,'b_x':10,'b_y':0,'b_d':8,
        }}
        with patch('passport_recipe.execute_plate',side_effect=lambda spec, doc, invoke, **kwargs:
                   invoke('tflex_run',command)):
            with self.assertRaisesRegex(RuntimeError,'операции original'):
                build_passport_stepwise(self.mcp,route,'passport',2,Event(),self.publish,self.metrics)
        requests=[entry.args[1] for entry in self.mcp.call.call_args_list]
        self.assertEqual([request['name'] for request in requests],['tflex_run','tflex_operation_reconcile'])
        self.assertEqual(requests[1]['arguments']['expected_request'],
                         {key:value for key,value in command.items() if key!='operation_id'})
        self.assertNotIn('passport_steps_recovered',self.metrics)

    def test_timeout_resumes_only_confirmed_remaining_steps(self):
        calls=[]
        def transport(_method, request):
            calls.append(request)
            name=request['name']
            args=request['arguments']
            if name=='tflex_match_passport_recipe':
                return response(match=self.recipe)
            if name=='tflex_codemode_execute' and 'resume_from' not in args:
                raise TimeoutError('Response lost after dispatch')
            if name=='tflex_operation_reconcile':
                previous=calls[-2]['arguments']
                self.assertEqual(args['operation_id'],previous['operation_id'])
                self.assertEqual(args['expected_request'],{k:v for k,v in previous.items() if k!='operation_id'})
                if 'resume_from' in previous:
                    self.mcp.document={'document_id':'new-doc','revision':6}
                    context={'document':self.mcp.document}
                    return response(operation_id=args['operation_id'],source_sha256='reviewed-hash',
                                    step_count=2,children=['first','last'],context=context,
                                    request_matches=True,checkpoint_confirmed=True,
                                    child_statuses=[{'operation_id':'first','status':'succeeded'},
                                                    {'operation_id':'last','status':'succeeded','context':context}])
                self.mcp.document={'document_id':'new-doc','revision':5}
                context={'document':self.mcp.document}
                return {'isError':True,'structuredContent':{
                    'operation_id':args['operation_id'],'status':'partial','source_sha256':'reviewed-hash',
                    'step_count':2,'children':['child'],'context':context,
                    'request_matches':True,'checkpoint_confirmed':True,'auto_resume':True,
                    'child_statuses':[{'operation_id':'child','status':'succeeded','context':context}],
                }}
            if name=='tflex_codemode_execute':
                original=calls[1]['arguments']
                self.assertEqual(args['resume_from'],original['operation_id'])
                self.assertNotEqual(args['operation_id'],original['operation_id'])
                self.assertEqual(args['expected_revision'],5)
                self.assertEqual(args['passport_source'],original['passport_source'])
                raise TimeoutError('Response lost after the last commit')
            if name=='tflex_measure':
                return response(measurement={'valid':True,'body_count':1,'size_mm':[40,30,10],'volume_mm3':10000})
            self.assertEqual(name,'tflex_verify_model_features')
            report=self.verified_features()
            report['structuredContent']['revision']=self.mcp.document['revision']
            return report

        self.mcp.call.side_effect=transport
        self.assertIn('Построена модель',self.run_recipe())
        self.assertEqual(len(calls),7)
        self.assertEqual(sum(call['name']=='tflex_codemode_execute' for call in calls),2)
        self.assertTrue(self.metrics['recipe_timeout_reconciled'])

    def test_timeout_refuses_unverified_or_changed_document(self):
        for status, revision in (('committed_unverified',5),('running',5),('succeeded',6)):
            with self.subTest(status=status,revision=revision):
                self.mcp.reset_mock()
                self.mcp.document={'document_id':'new-doc','revision':revision}
                self.mcp.call.return_value={'isError':True,'structuredContent':{
                    'operation_id':'parent','status':'partial','source_sha256':'hash','step_count':2,
                    'request_matches':True,'checkpoint_confirmed':True,'auto_resume':True,
                    'children':['child'],'context':{'document':self.mcp.document},
                    'child_statuses':[{'operation_id':'child','status':status,
                                       'context':{'document':{'document_id':'new-doc','revision':5}}}],
                }}
                args={'operation_id':'parent','document_id':'new-doc','expected_revision':4}
                self.assertEqual(recover_recipe_timeout(self.mcp,args,'hash',Event()),(None,None))
                self.mcp.call.assert_called_once()

    def test_partial_receipt_requires_exact_request_checkpoint_and_resume_permission(self):
        self.mcp.document={'document_id':'new-doc','revision':5}
        context={'document':self.mcp.document}
        for blocked in ('request_matches','checkpoint_confirmed','auto_resume'):
            with self.subTest(blocked=blocked):
                valid={'request_matches':True,'checkpoint_confirmed':True,'auto_resume':True}
                valid[blocked]=False
                self.mcp.call.return_value={'structuredContent':{
                    **valid,'operation_id':'parent','status':'partial','source_sha256':'hash','step_count':2,
                    'children':['child'],'context':context,
                    'child_statuses':[{'operation_id':'child','status':'succeeded','context':context}],
                }}
                args={'operation_id':'parent','document_id':'new-doc','expected_revision':4}
                self.assertEqual(recover_recipe_timeout(self.mcp,args,'hash',Event()),(None,None))

    def test_user_stop_performs_no_automatic_recovery(self):
        cancelled=Event()
        cancelled.set()
        self.assertEqual(recover_recipe_timeout(self.mcp,{},'hash',cancelled),(None,None))
        self.mcp.call.assert_not_called()

    def test_timeout_at_last_step_returns_verified_journal_without_another_write(self):
        self.mcp.document={'document_id':'new-doc','revision':5}
        context={'document':self.mcp.document}
        terminal=response(operation_id='parent',source_sha256='hash',step_count=1,
                          request_matches=True,checkpoint_confirmed=True,
                          children=['child'],context=context,
                          child_statuses=[{'operation_id':'child','status':'succeeded','context':context}])
        self.mcp.call.return_value=terminal
        args={'operation_id':'parent','document_id':'new-doc','expected_revision':4}
        self.assertEqual(recover_recipe_timeout(self.mcp,args,'hash',Event()),(terminal,None))
        self.mcp.call.assert_called_once_with('tools/call',{'name':'tflex_operation_reconcile',
            'arguments':{'operation_id':'parent','expected_request':{'document_id':'new-doc','expected_revision':4}}})


class OppositeEntryChamferTests(unittest.TestCase):
    def setUp(self):
        self.mcp=Mock()
        self.pin={'document_id':'housing','revision':9}
        self.passport={'drawing_id':'source','passport_revision':4}
        self.metrics={}
        self.proof={
            'document_id':'housing','revision':9,**self.passport,'geometry_valid':True,'body_count':1,
            'features':[{'feature_id':'entry_min','status':'mismatch'},
                        {'feature_id':'entry_max','status':'checks_passed'}],
        }

    def add(self,feature,invoke):
        _add_passport_entry_chamfer(self.mcp,{'feature_id':feature},lambda:self.pin,invoke,
                                    self.passport,self.metrics)

    def test_only_the_missing_entry_is_built_and_verified_on_its_new_revision(self):
        after={**self.proof,'revision':10,'features':[
            {'feature_id':'entry_min','status':'checks_passed'},{'feature_id':'entry_max','status':'checks_passed'}]}
        invoke=Mock(side_effect=[self.proof,self.proof,after])
        with patch('passport_recipe._execute_axial_stage',
                   side_effect=lambda *args,**kwargs:self.pin.update(revision=10)) as stage:
            self.add('entry_max',invoke)
            self.add('entry_min',invoke)
        stage.assert_called_once()
        self.assertEqual(stage.call_args.args[3]['feature_id'],'entry_min')
        self.assertEqual(invoke.call_args.args[1]['expected_revision'],10)
        self.assertEqual(self.metrics['passport_bore_entry_chamfers'],['entry_max','entry_min'])

    def test_stale_or_unverified_entry_proof_cannot_trigger_a_mutation(self):
        for proof in (
            {**self.proof,'revision':8},
            {**self.proof,'document_id':'another-model'},
            {**self.proof,'passport_revision':3},
            {**self.proof,'features':[{'feature_id':'entry_min','status':'unverified'}]},
        ):
            with self.subTest(proof=proof), patch('passport_recipe._execute_axial_stage') as stage:
                with self.assertRaises(RuntimeError):
                    self.add('entry_min',Mock(return_value=proof))
                stage.assert_not_called()