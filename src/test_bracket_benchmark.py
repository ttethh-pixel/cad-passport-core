import runpy
import unittest
from pathlib import Path


BENCHMARK = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts' / 'compare-chat-modes.py'))


class BracketBenchmarkTests(unittest.TestCase):
    def test_model_bounds_do_not_substitute_for_internal_channel(self):
        solid = {'valid': True, 'body_count': 1, 'min_mm': [-21, -44, 0], 'max_mm': [96, 44, 80]}
        left_bore = {'cylinder_axis_origin_mm': [0, 0, 0], 'cylinder_diameter_mm': 28,
                     'bore_axial_span_mm': [5, 30], 'bore_axis_void_below': False,
                     'bore_axis_void_above': True}
        channel_floor = {'min_mm': [12, -8, 7], 'max_mm': [62, 8, 7],
                         'planar_void_axis': 2, 'planar_void_side': 1}
        check = BENCHMARK['check_bracket']
        accepted = check(solid, [left_bore, channel_floor])
        self.assertTrue(accepted['left_blind'])
        self.assertTrue(accepted['channel_floor'])
        self.assertFalse(accepted['channel_ceiling'])
        truncated = dict(channel_floor, max_mm=[50, 8, 7])
        self.assertFalse(check(solid, [left_bore, truncated])['channel_floor'])
        self.assertFalse(check(solid, [dict(left_bore, bore_axis_void_below=True)])['left_blind'])
        with self.assertRaisesRegex(ValueError, 'position and bounds'):
            check(dict(solid, min_mm=[0, 0, 0]), [left_bore])

    def test_execution_uses_successful_model_calls_excluding_save(self):
        events = [{'kind': 'provider_request'}]

        def add(tool, identity, status):
            call_id = str(len(events))
            events.extend((
                {'kind': 'mcp_request', 'tool': tool, 'arguments': {'id': identity}, 'call_id': call_id},
                {'kind': 'mcp_response', 'call_id': call_id, 'status': status},
            ))

        summary = BENCHMARK['summarize_live_events']
        add('tflex_codemode_execute', 'recipe:bracket', 'failed')
        add('tflex_run', 'save_document', 'succeeded')
        self.assertEqual(summary(events, 'Codemode')['execution'], 'unverified')
        add('tflex_run', 'create_block', 'succeeded')
        self.assertEqual(summary(events, 'MCP')['execution'], 'stepwise')
        self.assertEqual(summary(events, 'Codemode')['execution'], 'stepwise_fallback')
        add('tflex_codemode_execute', 'recipe:bracket', 'succeeded')
        self.assertEqual(summary(events, 'Codemode'), {
            'execution': 'mixed', 'provider_requests': 1,
            'successful_stepwise_calls': 1, 'successful_batch_calls': 1,
        })
