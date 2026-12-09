import json
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from bound_mcp import AUTO_SEQUENCE
from cad_modes import AUTO_CAD_MODE
from sheet_development import sheet_development, sheet_request


PROMPT = r'Сделай развёртку открытой листовой детали. Толщина 1,5 мм, K=0,4. Сохрани в «C:\Owned\sheet.grb».'
OPS = ('create_sheet_neutral_surface', 'create_sheet_development_profile', 'create_sheet_flat_body', 'save_document')


class SheetDevelopmentTests(unittest.TestCase):
    def agent(self, fail=None, verified=False):
        calls = []
        mcp = SimpleNamespace(
            document={'document_id':'fixture','revision':0},
            connection={'structuredContent':{'sheet_development':True}},
        )

        def call(_method, params):
            if params['name'] == 'tflex_find_operations':
                return {'structuredContent': {'status':'succeeded', 'operations':[
                    {'id':'recipe:u_sheet_development','status':'verified'}] if verified else []}}
            if params['name'] == 'tflex_get_context':
                return {'structuredContent':{'status':'succeeded','document':mcp.document,'operations':[
                    {'type':'Bend','top_level':True,'ref':{**mcp.document,'kind':'operation','id':1}}]}}
            if params['name'] == 'tflex_measure':
                return {'structuredContent':{'status':'succeeded','measurement':{
                    'size_mm':[84.168,60,1.5],'volume_mm3':7516.2200001,'valid':True,'body_count':1}}}
            args = params['arguments']
            calls.append(args)
            if args['id'] == fail:
                return {'isError':True,'structuredContent':{'status':'outcome_unknown'}}
            assert args['expected_revision'] == mcp.document['revision']
            mcp.document = {**mcp.document, 'revision':mcp.document['revision']+1}
            return {'structuredContent':{
                'status':'succeeded','result_evidence':{'verified':True},
                'created_ref':{**mcp.document,'id':1+mcp.document['revision'],
                               'kind':'profile' if args['id']==OPS[1] else 'operation'},
                'sheet_flat_measurement':{'size_mm':[84.168,60,1.5],'volume_mm3':7516.22},
            }}

        def completion(_history, tools, _cancelled, *, exact_tool):
            assert exact_tool
            name = tools[0]['function']['name']
            args = {
                OPS[0]:{'thickness_mm':1.5,'k_factor':.4}, OPS[1]:{},
                OPS[2]:{'thickness_mm':1.5}, OPS[3]:{'path':r'C:\Owned\sheet.grb'},
            }
            return 'answer', {'tool_calls':[{'function':{'name':name,'arguments':json.dumps(args[name])}}]}

        mcp.call = call
        return SimpleNamespace(mcp=mcp, settings={}, approve=Mock(), log=Mock(),
            messages=[], emit=Mock(), request_completion=Mock(side_effect=completion)), calls

    def test_each_model_turn_can_confirm_only_one_bound_operation(self):
        agent, calls = self.agent()
        sheet_development(agent,PROMPT,threading.Event())
        self.assertEqual([c['id'] for c in calls], list(OPS))
        self.assertEqual(len({c['operation_id'] for c in calls}),4)
        self.assertEqual([c['expected_revision'] for c in calls],[0,1,2,3])
        self.assertEqual(calls[1]['args']['target_ref']['id'],2)
        self.assertEqual(calls[2]['args']['profile_ref']['id'],3)
        self.assertEqual([len(args[1]) for args, _ in agent.request_completion.call_args_list],[1,1,1,1])

    def test_refuses_revision_change_before_mutation(self):
        agent, calls = self.agent()
        original = agent.request_completion.side_effect

        def stale(*args, **kwargs):
            agent.mcp.document = {**agent.mcp.document,'revision':1}
            return original(*args, **kwargs)

        agent.request_completion.side_effect = stale
        with self.assertRaisesRegex(RuntimeError, 'ревизия'):
            sheet_development(agent,PROMPT,threading.Event())
        self.assertEqual(calls,[])

    def test_unknown_outcome_stops_at_original_uuid(self):
        agent, calls = self.agent(fail=OPS[1])
        with self.assertRaisesRegex(RuntimeError, 'UUID') as error:
            sheet_development(agent,PROMPT,threading.Event())
        self.assertEqual([call['id'] for call in calls], list(OPS[:2]))
        self.assertIn(calls[-1]['operation_id'], str(error.exception))

    def test_missing_required_input_uses_normal_route(self):
        self.assertIsNone(sheet_request('Сделай развёртку детали. K=0,4.'))
        self.assertIsNone(sheet_request(PROMPT + ' Затем создай чертёж.'))

    def test_codemode_falls_back_only_without_verified_recipe(self):
        agent, calls = self.agent()
        agent.settings['mcp_mode']='Codemode'
        agent.mcp.task_metrics={}
        _, summary = sheet_development(agent,PROMPT,threading.Event())
        self.assertIn('пошагово через MCP',summary)
        self.assertEqual(agent.mcp.task_metrics['execution_route'],'sheet_development_fallback')
        self.assertEqual([call['id'] for call in calls],list(OPS))

        agent, calls = self.agent(verified=True)
        agent.settings['mcp_mode']='Codemode'
        self.assertIsNone(sheet_development(agent,PROMPT,threading.Event()))
        self.assertEqual(calls,[])
        agent.request_completion.assert_not_called()

    def test_auto_cad_runs_one_packet_and_reads_verified_flat_body_before_save(self):
        agent,_ = self.agent()
        agent.settings['mcp_mode'] = AUTO_CAD_MODE
        agent.mcp.tools = [{'name':name} for name in (AUTO_SEQUENCE,'tflex_operation_status','tflex_measure')]
        agent.mcp.task_metrics = {}
        invoked = []
        flat = {'body_count':1,'valid':True,'size_mm':[84.168,60,1.5],'volume_mm3':7516.22}

        def invoke(name,args,validate=None):
            invoked.append((name,args))
            if name==AUTO_SEQUENCE:
                self.assertEqual(args['expected_revision'],0)
                self.assertEqual([row['id'] for row in args['steps']],list(OPS[:3]))
                self.assertEqual(args['steps'][2]['args']['profile_ref'],{'$step':'development'})
                agent.mcp.document = {'document_id':'fixture','revision':3}
                response = {'operation_id':args['operation_id'],'document_id':'fixture',
                            'context':{'document':agent.mcp.document},'results':[
                                {'key':row['key'],'status':'succeeded','operation_id':str(index)}
                                for index,row in enumerate(args['steps'])]}
                self.assertIsNone(validate(response))
                return response
            if name=='tflex_operation_status':
                self.assertEqual(args['operation_id'],'2')
                return {'operation_id':'2','id':OPS[2],'result_evidence':{'verified':True},
                        'created_ref':{**agent.mcp.document,'kind':'operation','id':9},
                        'sheet_flat_measurement':flat}
            if name=='tflex_measure':
                return {'measurement':flat}
            self.assertEqual(args['expected_revision'],3)
            self.assertEqual(args['id'],'save_document')
            return {'status':'succeeded'}

        agent.build_invoker = Mock(return_value=invoke)
        _, text = sheet_development(agent,PROMPT,threading.Event())
        self.assertIn('пакетным вызовом',text)
        self.assertEqual([name for name,_ in invoked],
                         [AUTO_SEQUENCE,'tflex_operation_status','tflex_measure','tflex_run'])
        self.assertEqual(agent.mcp.task_metrics['execution_route'],'sheet_development_auto')
        agent.request_completion.assert_not_called()
