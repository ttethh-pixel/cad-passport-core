import json
import unittest
from threading import Event
from unittest.mock import Mock

from backend import ApiAgent

from structured_build_plan import TOOLS, explicit_parameters, plan_schema, plan_steps, planned_operations


class StructuredBuildPlanTests(unittest.TestCase):
    settings = {'url': 'http://127.0.0.1:11434/v1', 'model': 'qwen2.5-coder:latest'}
    prompt = ('Составь проверяемый план и затем построй блок 20 × 12 × 8 мм с центром в нуле, '
              'скругли R2 ребро от [-10,6,4] до [10,6,4].')
    operations = ('create_block', 'fillet_edges')

    def test_route_requires_explicit_build_and_edge_coordinates(self):
        self.assertEqual(planned_operations(self.settings, self.prompt), self.operations)
        self.assertIsNone(planned_operations(self.settings, 'Покажи план построения блока и скругления.'))
        self.assertIsNone(planned_operations(self.settings, 'Составь план и построй блок со скруглением.'))
        self.assertIsNone(planned_operations(self.settings, self.prompt+' Сохрани как GRB.'))
        flash_next={'url':'https://provider.example/v1','model':'Qwen/Qwen3.8-Flash-Next'}
        self.assertEqual(planned_operations(flash_next,self.prompt),self.operations)
        self.assertEqual(planned_operations({**flash_next,'model':'Shokin'},self.prompt),self.operations)
        self.assertIsNone(planned_operations({**flash_next,'model':'qwen2.5-coder'},self.prompt))

    def test_schema_and_input_use_native_parameters_and_symbolic_edges(self):
        radius = {'type': 'number', 'exclusiveMinimum': 0}
        base = {'type': 'object', 'properties': {'x_mm': radius}, 'required': ['x_mm']}
        edge = {'type': 'object', 'properties': {'radius_mm': radius, 'edge_refs': {'type':'array'}},
                'required': ['radius_mm', 'edge_refs']}
        catalogue = [{'id': identifier, 'reachable_via': 'run', 'inputSchema': schema}
                     for identifier, schema in zip(self.operations, (base, edge))]
        schema = plan_schema(self.operations, catalogue)['schema']['properties']
        self.assertEqual(schema['base'], base)
        self.assertEqual(schema['edge']['properties']['radius_mm'], radius)
        bounds = {'min_mm': [-10,6,4], 'max_mm': [10,6,4]}
        model_plan = {'complete': True, 'base': {'x_mm': 20}, 'edge': {'radius_mm': 2, 'edge_refs': [bounds]}}
        steps = plan_steps({'content': json.dumps(model_plan)}, self.operations)
        self.assertEqual(steps[1]['args']['edge_refs'], [
            {'$select': {'kind':'edge', 'target': {'$step':'base'}, 'bounds': bounds}},
        ])
        model_plan['complete'] = False
        self.assertIsNone(plan_steps({'content': json.dumps(model_plan)}, self.operations))

    def test_model_cannot_replace_dimensions_in_the_checked_request(self):
        base, edge = explicit_parameters(self.prompt, 'fillet_edges')
        self.assertEqual(base, {'x_mm': 20, 'y_mm': 12, 'z_mm': 8, 'center_mm': [0, 0, 0]})
        self.assertEqual(edge['radius_mm'], 2)
        wrong = {'complete': True, 'base': base, 'edge': {**edge, 'radius_mm': 3}}
        self.assertIsNone(plan_steps({'content': json.dumps(wrong)}, self.operations, (base, edge)))
        correct = {'complete': True, 'base': base, 'edge': edge}
        self.assertIsNotNone(plan_steps({'content': json.dumps(correct)}, self.operations, (base, edge)))

    def test_flash_next_requires_the_offered_function_and_exact_user_parameters(self):
        explicit=explicit_parameters(self.prompt,'fillet_edges')
        base,edge=explicit
        function_name='tflex_primitive_edge_plan'
        correct={'complete':True,'base':base,'edge':edge}
        def call(name,plan):
            return {'function':{'name':name,'arguments':json.dumps(plan)}}
        def steps(*calls):
            return plan_steps({'tool_calls':list(calls)},self.operations,explicit,function_name=function_name)
        self.assertIsNotNone(steps(call(function_name,correct)))
        for calls in (
            (),
            (call('invented',correct),),
            (call(function_name,correct),call(function_name,correct)),
            (call(function_name,{**correct,'edge':{**edge,'radius_mm':1.9}}),),
            (call(function_name,{**correct,'base':{**base,'name':'unexpected'}}),),
        ):
            self.assertIsNone(steps(*calls))

    def test_invalid_full_edge_is_rejected_before_requesting_a_model_plan(self):
        agent = Mock(settings=self.settings)
        snapshot = {'document': {'document_id':'part','revision':0}, 'operations': []}
        invalid = self.prompt.replace('[-10,6,4]', '[-9,6,4]')
        with self.assertRaisesRegex(RuntimeError, 'Блок не создан'):
            ApiAgent.try_structured_plan(agent, invalid, snapshot, TOOLS, Event())
        agent.build_invoker.assert_not_called()
        agent.request_completion.assert_not_called()

    def test_native_completion_does_not_prove_the_edge_was_modified(self):
        base, edge = explicit_parameters(self.prompt, 'fillet_edges')
        agent = Mock(settings=self.settings, messages=[])
        agent.request_schema_completion.side_effect = lambda *args: ApiAgent.request_schema_completion(agent,*args)
        snapshot = {'document': {'document_id':'part','revision':0}, 'operations': []}
        target = {'kind':'operation','id':12,'document_id':'part','revision':2}
        schema = {'type':'number'}
        operations = [
            {'id': name, 'reachable_via':'run', 'inputSchema':{
                'properties': {key:schema for key in values}, 'required': list(values),
            }}
            for name,values in zip(self.operations, (base, edge))
        ]
        replies = {
            'tflex_describe_operations': {'operations': operations},
            'tflex_check_build_plan': {'plan_id':'plan','first_call':{'id':'create_block'}},
            'tflex_measure': {'measurement': {
                'valid':True,'body_count':1,'size_mm':[20,12,8],
                'min_mm':[-10,-6,-4],'max_mm':[10,6,4],'volume_mm3':1920,
            }},
            'tflex_list_faces': {'faces': [{}]*6},
            'tflex_list_edges': {'edges': [{}]*12},
        }
        invoke = Mock(side_effect=lambda name,args: replies[name])
        agent.build_invoker.return_value = invoke
        agent.request_completion.return_value = (
            'msg', {'content':json.dumps({'complete':True,'base':base,'edge':edge})},
        )
        agent.execute_checked_plan.return_value = {
            'status':'succeeded','completed':[{'key':'edge','created_ref':target}],
        }
        for mass_available in (True, False):
            with self.subTest(mass_available=mass_available):
                snapshot['native_mass_properties'] = mass_available
                with self.assertRaisesRegex(RuntimeError, 'обработку ровно одной кромки'):
                    ApiAgent.try_structured_plan(agent, self.prompt, snapshot, TOOLS, Event())
        invoke.assert_any_call('tflex_list_faces', {'target_ref':target,'include_bore_evidence':True})
        self.assertEqual(agent.messages, [])
