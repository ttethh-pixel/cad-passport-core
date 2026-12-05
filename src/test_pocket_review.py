import unittest
from unittest.mock import Mock

from api_tool_profiles import completion_tools
from pocket_review import repair_passport_pocket, requested_pocket_review, review_pocket_depth


class PocketReviewTests(unittest.TestCase):
    def setUp(self):
        self.document={'document_id':'plate','revision':4}
        self.target={**self.document,'kind':'operation','id':1}
        self.pocket={**self.document,'kind':'operation','id':2}
        self.calls=[]
        self.chain={'target_ref':self.target,'pocket_ref':self.pocket,'bores':[]}
        self.failure=False
        self.publish=Mock()

    def invoke(self,name,args):
        self.calls.append((name,args))
        return {
            'tflex_get_context':lambda:{'document':self.document,'operations':[{
                'top_level':True,'ref':self.target}],'plate_cut_chain':self.chain},
            'tflex_measure':lambda:{'measurement':{'valid':True,'body_count':1,
                                                  'min_mm':[0,0,0],'max_mm':[80,60,12]}},
            'tflex_list_faces':lambda:{'faces':[{'surface_type':'PlaneSurface','planar_void_axis':2,
                                               'planar_void_side':1,'min_mm':[20,20,9],'max_mm':[40,35,9]}]},
            'tflex_run':self.write,
            'tflex_verify_model_features':lambda:{'all_checks_passed':True},
        }[name]()

    def write(self):
        if self.failure:
            raise RuntimeError('Исход операции неизвестен')
        return {'context':{'document':{**self.document,'revision':5}},
                'pocket_depth_evidence':{'verified':True}}

    def test_corrects_once_and_rechecks_changed_revision(self):
        depth=requested_pocket_review('Проверь глубину прямоугольного кармана и исправь до 5 мм')
        report=review_pocket_depth(depth,self.document,self.invoke,self.publish)
        self.assertIn('Нативный обмер показал 3 мм',report.message)
        write,verify=self.calls[-2:]
        self.assertEqual(write[1]['args']['expected_floor_z_mm'],9)
        self.assertEqual(verify[1]['expected_revision'],5)
        self.assertEqual(len(verify[1]['features'][1]['checks']),5)

    def test_missing_edit_preserves_draft_and_does_not_write(self):
        self.chain=None
        review_pocket_depth(5,self.document,self.invoke,self.publish)
        self.assertNotIn('tflex_run',[name for name,_ in self.calls])
        self.assertEqual(self.publish.call_args.kwargs['outcome'],'draft')

    def test_unknown_write_stops_without_retrying_or_claiming_verification(self):
        self.failure=True
        with self.assertRaisesRegex(RuntimeError,'Исход операции'):
            review_pocket_depth(5,self.document,self.invoke,self.publish)
        self.assertEqual(sum(name=='tflex_run' for name,_ in self.calls),1)
        self.assertNotIn('tflex_verify_model_features',[name for name,_ in self.calls])

    def test_text_only_provider_gets_native_geometry_tools_without_preview(self):
        tools=[{'name':name} for name in ('tflex_preview_model','tflex_measure','tflex_verify_model_features')]
        for compact in (False,True):
            self.assertEqual(completion_tools(tools,compact),tools)
            self.assertEqual(completion_tools(tools,compact,text_only=True),tools[1:])

    def test_passport_repair_requires_the_same_passport_and_only_one_mismatch(self):
        pocket={'feature_id':'pocket','min_xy_mm':[20,20],'max_xy_mm':[40,35],
                'top_z_mm':12,'floor_z_mm':7}
        request={'drawing_id':'drawing','passport_revision':2,'document_id':'plate',
                 'expected_revision':4,'features':[{'feature_id':'stock'},{'feature_id':'pocket'}]}
        report={'drawing_id':'drawing','passport_revision':2,**self.document,'geometry_valid':True,
                'body_count':1,'features':[{'feature_id':'stock','status':'checks_passed'},
                                          {'feature_id':'pocket','status':'mismatch'}]}
        stale={**report,'passport_revision':1}
        self.assertIsNone(repair_passport_pocket(pocket,request,stale,lambda:self.document,
                                               self.invoke,self.publish))
        both={**report,'features':[{'feature_id':'stock','status':'mismatch'},report['features'][1]]}
        self.assertIsNone(repair_passport_pocket(pocket,request,both,lambda:self.document,
                                               self.invoke,self.publish))
        self.assertEqual(self.calls,[])
        proof=repair_passport_pocket(pocket,request,report,lambda:self.document,self.invoke,self.publish)
        self.assertTrue(proof['all_checks_passed'])
        self.assertEqual(self.calls[-1][1],{**request,'expected_revision':5})

    def test_passport_repair_does_not_move_a_misplaced_pocket(self):
        pocket={'feature_id':'pocket','min_xy_mm':[22,20],'max_xy_mm':[42,35],
                'top_z_mm':12,'floor_z_mm':7}
        result=review_pocket_depth(5,self.document,self.invoke,self.publish,
                                   passport={'drawing_id':'drawing','passport_revision':2},pocket=pocket)
        self.assertIsNone(result.verification)
        self.assertNotIn('tflex_run',[name for name,_ in self.calls])
