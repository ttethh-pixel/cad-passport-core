import json
import threading
import unittest
from unittest.mock import Mock, patch

from plate_edit import edit_plate_pocket_and_bore, move_datum_plate_bore, parse_datum_bore_move


class AnchoredPlateEditTests(unittest.TestCase):
    def test_bore_move_with_overlapping_old_axis_uses_verified_native_result(self):
        request = ('Перенеси второе отверстие из (48,10) в (52,13), оставь сквозным '
                   'и сохрани привязку к нижней плоскости и исходным базовым рёбрам')
        spec = parse_datum_bore_move(request)
        self.assertEqual(spec,([48,10],[52,13]))
        self.assertIsNone(parse_datum_bore_move(request+'. Сохрани GRB.'))
        doc = {'document_id':'plate','revision':7}
        target,tool = {'id':1},{'id':4}
        before = {'bounds_mm':[0,0,0,60,40,10],'floor_z_mm':5,'pocket_faces':[],
                  'neighbor_bores':[{'cylinder_diameter_mm':10,'cylinder_axis_origin_mm':[48,10,0],
                                     'bore_axial_span_mm':[0,10]}]}
        result = {'context':{'document':{**doc,'revision':8}},'bore_move_evidence':{
            'verified':True,'datum_binding':{'verified':True},'before':before}}
        invoke = Mock(side_effect=[result,{'all_checks_passed':True}])
        with patch('plate_edit._current_plate',return_value=(doc,target,{},tool,5,[48,10],10,True,10)):
            summary = move_datum_plate_bore(spec,doc,invoke)
        self.assertIn('X=52, Y=13',summary)
        mutate,verify = [call.args for call in invoke.call_args_list]
        self.assertEqual(mutate[1]['args']['expected_center_xy_mm'],[48,10])
        self.assertTrue(mutate[1]['args']['require_stock_datums'])
        self.assertEqual(verify[1]['expected_revision'],8)
        self.assertEqual(verify[1]['features'][1]['checks'][0]['expected']['center_xy_mm'],[52,13])

    def setup_agent(self, mode, *, bore_count=1, unanchored=False):
        doc = {'document_id':'plate', 'active':True, 'revision':7}
        updated = dict(doc, revision=8)
        final = dict(doc, revision=9)
        datum = {'verified':True, 'stock_id':'0x2', 'offsets_mm':[48,10,5]}
        operations = [{'type':kind,'top_level':index==1,'ref':{
            'id':index,'kind':'operation','document_id':'plate','revision':7}, **extra}
            for index,kind,extra in [(1,'BooleanOperation',{}),(2,'Block',{}),(3,'Block',{}),
                                     (4,'Cylinder',{'datum_binding':datum})]]
        context = {'document':doc,'operations':operations}
        if unanchored:
            operations[-1].pop('datum_binding')
            context['plate_cut_chain'] = {'target_ref':operations[0]['ref'],'pocket_ref':operations[2]['ref'],
                'bores':[{'tool_ref':operations[3]['ref'],'diameter_mm':10}]}
            final['revision'] = 10
        bore = {'bore_axis_void_below':True,'bore_axis_void_above':True,
                'cylinder_diameter_mm':10,'cylinder_axis_origin_mm':[48,10,0]}
        data = {
            'tflex_get_context':context,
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
            if args['id']=='test_regenerate_plate_for_bore_move':
                return {'context':{'document':dict(doc,revision=9)},'plate_refresh_after':{'floor_z_mm':5}}
            return {'context':{'document':final},'bore_move_evidence':{**proof,'datum_binding':datum if not unanchored else None}}
        agent=Mock(settings={'mcp_mode':mode},messages=[])
        agent.mcp.document=doc
        agent.mcp.task_metrics={}
        agent.build_invoker.return_value=Mock(side_effect=invoke)
        agent.request_completion.return_value=('answer',{'tool_calls':[{'id':'edit','function':{
            'name':'edit_plate_pocket_and_bore','arguments':json.dumps({
                'depth_mm':5,'diameter_mm':10,'x_mm':53,'y_mm':14})}}]})
        return agent

    def test_same_document_uses_fresh_references_for_second_edit(self):
        for mode, route in [('MCP','stepwise_native'),('Codemode','stepwise_fallback')]:
            with self.subTest(mode=mode):
                agent=self.setup_agent(mode)
                answer=edit_plate_pocket_and_bore(agent,'Углуби карман до 5 мм и перенеси отверстие Ø10 в X53 Y14.',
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

    def test_unanchored_bore_refreshes_plate_without_switching_document(self):
        agent=self.setup_agent('Codemode',unanchored=True)
        answer=edit_plate_pocket_and_bore(agent,'Углуби карман до 5 мм и перенеси отверстие Ø10 в X53 Y14.',
                                   threading.Event())
        self.assertEqual(answer[0],'answer')
        calls=[call.args[1] for call in agent.build_invoker.return_value.call_args_list if call.args[0]=='tflex_run']
        self.assertEqual([call['id'] for call in calls],
            ['test_resize_pocket_depth','test_regenerate_plate_for_bore_move','test_move_plate_bore'])
        self.assertEqual([call['expected_revision'] for call in calls],[7,8,9])
        self.assertTrue(all(call['document_id']=='plate' for call in calls))
        self.assertFalse(calls[-1]['args']['require_stock_datums'])
        self.assertEqual(calls[-1]['args']['tool_ref']['revision'],9)
    def test_retries_invalid_model_parameters_before_mutating_the_plate(self):
        agent=self.setup_agent('MCP',unanchored=True)
        accepted=agent.request_completion.return_value
        agent.request_completion.side_effect=[('invalid',{'content':'Готово'}),accepted]
        answer=edit_plate_pocket_and_bore(agent,'Углуби карман до 5 мм и перенеси отверстие Ø10 в X53 Y14.',
                                          threading.Event())
        self.assertEqual(answer[0],'answer')
        self.assertEqual(agent.request_completion.call_count,2)
        self.assertEqual(sum(call.args[0]=='tflex_run' for call in agent.build_invoker.return_value.call_args_list),3)
    def test_ambiguous_diameter_leaves_plate_unchanged(self):
        agent=self.setup_agent('MCP',bore_count=2)
        result=edit_plate_pocket_and_bore(agent,'Углуби карман до 5 мм и перенеси отверстие Ø10 в X53 Y14.',threading.Event())
        self.assertIsNone(result)
        agent.request_completion.assert_not_called()
        self.assertFalse(any(call.args[0]=='tflex_run' for call in agent.build_invoker.return_value.call_args_list))
