import unittest
from unittest.mock import Mock

from edge_finish import finish_edge, parse_edge_finish


class EdgeFinishTests(unittest.TestCase):
    def test_parses_explicit_world_sides_in_any_order(self):
        self.assertEqual(parse_edge_finish('Сними фаску 0,5×45° на кромке Z=max, X=max.'),
                         ('chamfer', .5, {2:'max', 0:'max'}))
        self.assertEqual(parse_edge_finish('Сделай скругление R1,25 на кромке X=min, Y=min.'),
                         ('fillet', 1.25, {0:'min', 1:'min'}))
        self.assertIsNone(parse_edge_finish('Сними фаску 0,5×30° на кромке Z=max, X=max.'))

    def test_rejects_two_sides_of_the_same_axis(self):
        with self.assertRaisesRegex(RuntimeError, 'две разные'):
            parse_edge_finish('Скругли R1 на кромке X=min, X=max.')

    def test_ambiguous_native_edges_prevent_a_write(self):
        document = {'document_id':'block', 'revision':3}
        invoke = Mock(side_effect=[
            {'document':document, 'operations':[{'type':'Block', 'top_level':True, 'ref':{'id':1}}]},
            {'measurement':{'valid':True,'body_count':1,'min_mm':[-5,-4,-3],'max_mm':[5,4,3]}},
            {'matched_count':2, 'total_edges':12, 'edges':[{'ref':{'id':1}}, {'ref':{'id':2}}]},
        ])
        with self.assertRaisesRegex(RuntimeError, 'одна прямая'):
            finish_edge(('chamfer', .5, {2:'max', 0:'max'}), document, invoke)
        self.assertEqual([item.args[0] for item in invoke.call_args_list],
                         ['tflex_get_context', 'tflex_measure', 'tflex_list_edges'])
        self.assertEqual(invoke.call_args.args[1]['bounds'], {'min_mm':[5,-4,3], 'max_mm':[5,4,3]})
