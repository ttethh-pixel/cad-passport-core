import json
import unittest

from structured_build_plan import explicit_parameters, plan_schema, plan_steps, planned_operations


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
