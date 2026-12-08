import unittest

from recovery import recovery
from progress import tool_failure


class RecoveryTests(unittest.TestCase):
    def test_shokin_post_commit_status_takes_precedence(self):
        identifier = '3b3b6c76-d678-417e-8da2-d2fe5178c9dd'
        kind, _, action = recovery('MODEL_GEOMETRY_INVALID', status='committed_unverified',
                                   operation_id=identifier)
        self.assertEqual(kind, 'reconcile')
        self.assertIn(identifier, action)
        self.assertIn('tflex_operation_reconcile', action)

    def test_missing_native_geometry_has_specific_recovery_only_before_a_write(self):
        result = {'structuredContent':{
            'status':'failed','error_code':'MODEL_GEOMETRY_INVALID',
            'error':{'message':'MODEL_GEOMETRY_INVALID'},
            'before':{'valid':False,'geometry_diagnostics':[{'state':13803}]},
        }}
        kind, _, action = recovery(tool_failure(result))
        self.assertEqual(kind,'geometry_unavailable')
        self.assertIn('отдельном сеансе T-FLEX',action)
        result['structuredContent']['status']='committed_unverified'
        self.assertEqual(recovery(tool_failure(result),status='committed_unverified')[0],'reconcile')
        result['structuredContent']['status']='failed'
        result['structuredContent']['before']['geometry_diagnostics'][0]['state']=1
        self.assertEqual(recovery(tool_failure(result))[0],'geometry')

    def test_stock_bore_resize_has_specific_geometry_guidance(self):
        kind,summary,action = recovery('PARAMETRIC_BLOCK_RESIZE_WOULD_INTERSECT_BORE')
        self.assertEqual(kind,'bore_clearance')
        self.assertIn('не изменён',summary)
        self.assertIn('положение отверстия',action)
        self.assertEqual(recovery('PARAMETRIC_BLOCK_BORE_THICKNESS_CHANGE_REQUIRES_REBUILD')[0],
                         'bore_thickness')

    def test_offset_bore_route_preserves_existing_stock_and_never_overrides_reconciliation(self):
        import json
        from backend import tool_payload

        result = {'structuredContent':{
            'status':'failed','error':{'message':'PARAMETRIC_SKETCH_ORTHOGONAL_EXTRUSION_REQUIRED'},
        }}
        args = {'id':'hole','args':{'center_xy_mm':[10,0]}}
        payload = json.loads(tool_payload(result,name='tflex_run',args=args))
        self.assertEqual(payload['recovery']['kind'],'offset_bore_route')
        self.assertIn('существующую заготовку',payload['recovery']['action'])
        self.assertIn('boolean Subtract',payload['recovery']['action'])
        result['structuredContent']['status']='outcome_unknown'
        payload = json.loads(tool_payload(result,name='tflex_run',args=args))
        self.assertEqual(payload['recovery']['kind'],'reconcile')

    def test_partial_and_stale_document_have_different_actions(self):
        self.assertEqual(recovery('', status='partial')[0], 'partial')
        self.assertEqual(recovery('reference_stale')[0], 'document')

    def test_known_recovery_paths_return_an_action(self):
        cases = [
            ('PASSPORT_REVISION_MISMATCH', 'passport_conflict'),
            ('SOURCE_REQUIREMENTS_MISSING', 'passport_contents'),
            ('user rejected MCP tool call', 'permission'),
            ('CAD_PROCESS_EXIT', 'process_exit'),
            ('ATTACHMENT_NOT_FOUND', 'input'),
            ('STALE_INSTANCE', 'connection'),
            ('REFERENCE_STALE', 'document'),
            ('Метод не найден: BaseBody.EvalMassProperty', 'compatibility'),
            ('WORKFLOW_NOT_VERIFIED', 'recipe'),
            ('Ошибка открытия файла прототипа', 'file'),
            ('HTTP Error 401: Unauthorized', 'auth'),
            ('HTTP Error 429: Too Many Requests', 'provider'),
            ('Ответ API оборвался.', 'provider'),
            ('SECTION_BETWEEN_UNCONFIRMED', 'geometry'),
            ('Неверные аргументы JSON.', 'arguments'),
            ('Сбой без кода', 'unknown'),
        ]
        for error, expected in cases:
            with self.subTest(error=error):
                kind, reason, action = recovery(error)
                self.assertEqual(kind, expected)
                self.assertTrue(reason)
                self.assertTrue(action)
