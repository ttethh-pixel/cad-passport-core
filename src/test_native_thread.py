import threading
import unittest
from unittest.mock import Mock, patch

from backend import ApiAgent
from native_thread import (TOOLS, apply_native_blind_thread, edit_native_thread_depth,
                           explicit_native_thread, explicit_thread_depth_edit)


class NativeThreadTests(unittest.TestCase):
    prompt = 'Добавь нативную резьбу M6×1 длиной 6 мм к глухому отверстию Ø5 с центром (65,15).'
    document = {'document_id':'part','revision':9,'active':True}
    ref = {'id':23,'kind':'operation','document_id':'part','revision':9}

    def test_literal_scope_requires_blind_bore_and_explicit_length(self):
        self.assertEqual(explicit_native_thread(self.prompt),(6,1,6,5,(65,15)))
        self.assertIsNone(explicit_native_thread(self.prompt.replace('глухому','сквозному')))
        self.assertIsNone(explicit_native_thread(self.prompt.replace('длиной 6 мм ','')))

    def test_thread_depth_commands_preserve_the_explicit_thread_length(self):
        deeper = 'Углуби выбранное глухое Ø5 с 9 до 10, оставь резьбу M6×1 глубиной 6'
        through = 'Сделай тот же подготовительный канал сквозным, резьбу оставь на глубину 6'
        self.assertEqual(explicit_thread_depth_edit(deeper),10)
        self.assertEqual(explicit_thread_depth_edit(through),12)
        self.assertIsNone(explicit_thread_depth_edit(deeper.replace('глубиной 6','глубиной 8')))
        self.assertIsNone(explicit_thread_depth_edit(through+'. Сохрани GRB.'))

    def test_depth_edit_rejects_a_cutter_from_another_revision_before_dispatch(self):
        cutter = {**self.ref,'id':24,'revision':8}
        invoke = Mock(side_effect=[
            {'document':self.document,'native_mass_properties':True},
            {'document_id':'part','revision':9,'threads':[{
                'depth_edit_source':{'target_ref':self.ref,'tool_ref':cutter}}]},
        ])
        with self.assertRaisesRegex(RuntimeError,'исходным резцом'):
            edit_native_thread_depth(10,self.document,invoke)
        self.assertEqual([row.args[0] for row in invoke.call_args_list],
                         ['tflex_get_context','tflex_inspect_model_threads'])

    def test_old_bridge_is_rejected_before_mcp_receives_a_mutation(self):
        mcp = Mock(application_id='fixture',mode_instructions='',passport_only=False,save_only=False,
                   tools=[{'name':name} for name in TOOLS],document=self.document,
                   connection={'structuredContent':{'drawing_annotations_version':49,
                               'versions':{'tflex_version':'17.1.33.0'}}})
        agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin'},Mock(),Mock(),mcp=mcp)
        with patch.dict('os.environ',{'TFLEX_RESEARCH_MODE':'1'}):
            with self.assertRaisesRegex(RuntimeError,'актуальный тестовый мост'):
                agent.run(self.prompt,[],threading.Event())
        mcp.call.assert_not_called()

    def test_no_duplicate_annotation_on_an_existing_thread_and_no_write_to_a_through_bore(self):
        wall = {'ref':{**self.ref,'kind':'face','face_index':8},
                'cylinder_axis_origin_mm':[65,15,0],'cylinder_diameter_mm':5,
                'bore_axial_span_mm':[3,12],'bore_axis_void_below':False,'bore_axis_void_above':True}
        baseline = [
            {'document':self.document,'operations':[{'ref':self.ref,'top_level':True}]},
            {'measurement':{'valid':True,'body_count':1,'max_mm':[80,50,12]}},
        ]
        spec = explicit_native_thread(self.prompt)
        invoke = Mock(side_effect=[*baseline, {'faces':[wall]}, {'threads':[{
            'support_operation_ids':[self.ref['id']],'walls':[{'center_mm':[65,15,8]}],
        }]}, {'all_checks_passed':True}])
        result = apply_native_blind_thread(spec,self.document,invoke)
        self.assertTrue(result['all_checks_passed'])
        self.assertNotIn('tflex_run',[call.args[0] for call in invoke.call_args_list])
        invoke = Mock(side_effect=[*baseline, {'faces':[{**wall,'bore_axis_void_below':True}]}])
        with self.assertRaisesRegex(RuntimeError,'глухую стенку'):
            apply_native_blind_thread(spec,self.document,invoke)
        self.assertNotIn('tflex_run',[call.args[0] for call in invoke.call_args_list])
