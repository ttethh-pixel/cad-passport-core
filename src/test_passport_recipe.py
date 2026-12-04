import unittest
from threading import Event
from unittest.mock import Mock
from passport_recipe import run_passport_recipe


def response(**fields):
    return {'structuredContent': {'status': 'succeeded', **fields}}


class PassportRecipeTests(unittest.TestCase):
    def setUp(self):
        self.mcp=Mock()
        self.mcp.document={'document_id':'new-doc','revision':4}
        self.recipe={'id':'recipe:plate','source_sha256':'reviewed-hash','revision':2,
                     'title':'Плита','args':{'x':40},'size':[40,30,10],'volume':10000,
                     'holes':[{'min_mm':[-3,-3,0],'max_mm':[3,3,10]}]}
        self.publish=Mock()
        self.metrics={}

    def run_recipe(self):
        return run_passport_recipe(self.mcp,'passport','new-doc',Event(),self.publish,self.metrics)

    def test_one_pinned_mutation_then_geometry_check(self):
        self.mcp.call.side_effect=[
            response(match=self.recipe),response(source_sha256='reviewed-hash',
                context={'operations':[{'top_level':True,'ref':{'id':1}}]}),
            response(measurement={'valid':True,'body_count':1,'size_mm':[40,30,10],'volume_mm3':10000}),
            response(faces=self.recipe['holes'])]
        self.assertIn('Построена модель',self.run_recipe())
        requests=[args.args[1] for args in self.mcp.call.call_args_list]
        self.assertEqual([request['name'] for request in requests],
                         ['tflex_match_passport_recipe','tflex_codemode_execute','tflex_measure','tflex_list_faces'])
        args=requests[1]['arguments']
        self.assertEqual((args['document_id'],args['expected_revision']),('new-doc',4))
        self.assertEqual(args['passport_source'],{'drawing_id':'passport','revision':2})
        self.assertEqual(self.metrics['selected_recipe'],'recipe:plate')
        self.assertIn('recipe_verify_s',self.metrics)

    def test_unavailable_recipe_falls_back_without_mutating(self):
        self.mcp.call.return_value=response(match=None,reason='workflow_not_verified')
        self.assertIsNone(self.run_recipe())
        self.mcp.call.assert_called_once()

    def test_unknown_recipe_outcome_is_not_retried(self):
        self.mcp.call.side_effect=[response(match=self.recipe),TimeoutError('Unknown outcome')]
        with self.assertRaisesRegex(RuntimeError,'Проверьте исход операции'):
            self.run_recipe()
        self.assertEqual(self.mcp.call.call_count,2)

    def test_only_explicit_preflight_failure_allows_fallback(self):
        for started in (False, None, True):
            with self.subTest(started=started):
                self.mcp.reset_mock()
                self.mcp.call.side_effect=[response(match=self.recipe), {
                    'isError': True, 'structuredContent': {
                        'status': 'failed', 'mutation_started': started,
                        'error': {'code': 'CAD_API_MASS_PROPERTIES_UNAVAILABLE'}}}]
                if started is False:
                    self.assertIsNone(self.run_recipe())
                else:
                    with self.assertRaisesRegex(RuntimeError, 'Проверьте исход операции'):
                        self.run_recipe()
                self.assertEqual(self.mcp.call.call_count, 2)

    def test_stale_stepwise_passport_is_rejected_before_any_write(self):
        stepwise={'kind':'rectangular_plate_two_through_holes','drawing_id':'passport','revision':3}
        self.mcp.call.return_value=response(match=None,reason='workflow_not_verified',stepwise=stepwise)
        with self.assertRaisesRegex(RuntimeError, 'Ревизия паспорта изменилась'):
            run_passport_recipe(self.mcp,'passport','new-doc',Event(),self.publish,self.metrics,
                                expected_passport_revision=2)
        self.mcp.call.assert_called_once()
