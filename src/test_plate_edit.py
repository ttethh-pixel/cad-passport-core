import json
import threading
import unittest
from unittest.mock import Mock

from plate_edit import edit_anchored_plate


class AnchoredPlateEditTests(unittest.TestCase):
    def setup_agent(self, mode, *, bore_count=1):
        doc = {'document_id':'plate', 'active':True, 'revision':7}
        updated = dict(doc, revision=8)
        final = dict(doc, revision=9)
        datum = {'verified':True, 'stock_id':'0x2', 'offsets_mm':[48,10,5]}
        operations = [{'type':kind,'top_level':index==1,'ref':{
            'id':index,'kind':'operation','document_id':'plate','revision':7}, **extra}
            for index,kind,extra in [(1,'BooleanOperation',{}),(2,'Block',{}),(3,'Block',{}),
                                     (4,'Cylinder',{'datum_binding':datum})]]
        bore = {'bore_axis_void_below':True,'bore_axis_void_above':True,
                'cylinder_diameter_mm':10,'cylinder_axis_origin_mm':[48,10,0]}
        data = {
            'tflex_get_context':{'document':doc,'operations':operations},
            'tflex_verify_model_features':{'all_checks_passed':True},
            'tflex_list_documents':{'documents':[dict(doc,has_model=True,has_drawing=False)]},
            'tflex_measure':{'measurement':{'valid':True,'body_count':1,'min_mm':[0,0,0],'max_mm':[60,40,10]}},
            'tflex_list_faces':{'faces':[{'planar_void_axis':2,'planar_void_side':1,'min_mm':[22,20,7]}]+[bore]*bore_count},
        }
        def invoke(name, args):
            if name != 'tflex_run':
                return data[name]
            proof={'verified':True,'after_commit':{'floor_z_mm':5}}
            if args['id']=='test_resize_pocket_depth':
                before={'bounds_mm':[0,0,0,60,40,10],'floor_z_mm':7,'neighbor_bores':[
                    {**bore,'bore_axial_span_mm':[0,10]}],'pocket_faces':[{'min_mm':[22,20,7],
                        'max_mm':[38,32,7],'planar_void_axis':2,'planar_void_side':1}]}
                return {'context':{'document':updated},'pocket_depth_evidence':{**proof,'before':before}}
            return {'context':{'document':final},'bore_move_evidence':{**proof,'datum_binding':datum}}
        agent=Mock(settings={'mcp_mode':mode},messages=[])
        agent.mcp.document=doc
        agent.mcp.task_metrics={}
        agent.build_invoker.return_value=Mock(side_effect=invoke)
        agent.request_completion.return_value=('answer',{'tool_calls':[{'id':'edit','function':{
            'name':'edit_anchored_plate','arguments':json.dumps({
                'depth_mm':5,'diameter_mm':10,'x_mm':53,'y_mm':14})}}]})
        return agent

    def test_same_document_uses_fresh_references_for_second_edit(self):
        for mode, route in [('MCP','stepwise_native'),('Codemode','stepwise_fallback')]:
            with self.subTest(mode=mode):
                agent=self.setup_agent(mode)
                answer=edit_anchored_plate(agent,'Углуби карман до 5 мм и перенеси отверстие Ø10 в X53 Y14.',
                                           threading.Event())
                self.assertEqual(answer[0],'answer')
                self.assertEqual(agent.mcp.task_metrics['execution_route'],route)
                calls=[call.args[1] for call in agent.build_invoker.return_value.call_args_list if call.args[0]=='tflex_run']
                self.assertEqual([call['id'] for call in calls],['test_resize_pocket_depth','test_move_plate_bore'])
                self.assertEqual([call['expected_revision'] for call in calls],[7,8])
                self.assertEqual([call['document_id'] for call in calls],['plate','plate'])
                self.assertEqual(calls[1]['args']['tool_ref']['id'],4)
                self.assertEqual(calls[1]['args']['tool_ref']['revision'],8)
                self.assertTrue(calls[1]['args']['require_stock_datums'])

    def test_ambiguous_diameter_leaves_plate_unchanged(self):
        agent=self.setup_agent('MCP',bore_count=2)
        result=edit_anchored_plate(agent,'Углуби карман до 5 мм и перенеси отверстие Ø10 в X53 Y14.',threading.Event())
        self.assertIsNone(result)
        agent.request_completion.assert_not_called()
        self.assertFalse(any(call.args[0]=='tflex_run' for call in agent.build_invoker.return_value.call_args_list))
