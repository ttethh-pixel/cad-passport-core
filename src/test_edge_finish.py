import unittest
from unittest.mock import Mock

from edge_finish import finish_edge, parse_edge_finish


class EdgeFinishTests(unittest.TestCase):
    def test_rounding_and_chamfer_are_clarified_when_the_request_mixes_them(self):
        from edge_finish import edge_finish_clarification, edge_finish_starter
        self.assertIn('R2 или фаску 2',edge_finish_clarification('добавь фаску с радиусом 2'))
        self.assertIsNone(edge_finish_starter('добавь фаску с радиусом 2'))
        self.assertEqual(edge_finish_starter('добавь скругление R2 на этом ребре'),'fillet_edges')
        self.assertIsNotNone(parse_edge_finish('добавь фаску 2 × 45° на кромке Y=max, Z=max'))

    def test_short_edge_commands_keep_the_selected_edge_and_distinguish_the_geometry(self):
        from edge_finish import edge_finish_clarification, edge_finish_starter, selected_edge_finish
        selected = {'total':1,'items':[{'kind':'edge','ref':{'id':3}}]}
        for prompt,kind,size in (
            ('Поставь фаску 2 мм на выбранном ребре','chamfer',2),
            ('Скругли радиусом 1,5 мм на выделенном ребре','fillet',1.5),
            ('Скругли выделенное ребро радиусом 8 мм, обработай только эту кромку.','fillet',8),
            ('Скругли только выбранную кромку R3','fillet',3),
            ('Скругли R2 на выделенном ребре, только это ребро','fillet',2),
        ):
            with self.subTest(prompt=prompt):
                self.assertEqual(((kind,size,None),{'id':3}),selected_edge_finish(prompt,selected))
        for prompt in ('Поставь фаску с радиусом 2 мм','Добавь фаску R2 на выбранном ребре'):
            with self.subTest(prompt=prompt):
                self.assertIsNone(selected_edge_finish(prompt,selected))
                self.assertIsNone(edge_finish_starter(prompt))
                self.assertIn('скругление R2 или фаску 2',edge_finish_clarification(prompt))

    def test_ambiguous_finish_retains_a_single_selected_edge(self):
        from edge_finish import edge_finish_clarification
        selected={'total':1,'items':[{'kind':'edge','ref':{'id':3}}]}
        prompt='На открытой модели сделай фаску на выделенном ребре R1,5'
        question=edge_finish_clarification(prompt,selected)
        self.assertEqual(question,'Вы имеете в виду скругление R1,5 или фаску 1,5 × 45°?')
        self.assertIn('Какую кромку',edge_finish_clarification(prompt))
        self.assertIsNone(edge_finish_clarification('Сними фаску 2 × 45° и скругли соседнюю кромку R1,5.'))

    def test_selected_edge_shortcut_does_not_drop_other_requested_actions(self):
        from edge_finish import selected_edge_finish
        selected={'total':1,'items':[{'kind':'edge','ref':{'id':3}}]}
        prompt='Скругли выделенное ребро радиусом 8 мм'
        self.assertIsNone(selected_edge_finish(prompt+' и просверли отверстие.',selected))
        self.assertIsNone(selected_edge_finish(prompt+' и сохрани GRB.',selected))
        self.assertIsNone(selected_edge_finish(prompt,dict(selected,total=2)))

    def test_parses_explicit_world_sides_in_any_order(self):
        self.assertEqual(parse_edge_finish('Сними фаску 0,5×45° на кромке Z=max, X=max.'),
                         ('chamfer', .5, {2:'max', 0:'max'}))
        self.assertEqual(parse_edge_finish('Сделай скругление R1,25 на кромке X=min, Y=min.'),
                         ('fillet', 1.25, {0:'min', 1:'min'}))
        self.assertIsNone(parse_edge_finish('Сними фаску 0,5×30° на кромке Z=max, X=max.'))

    def test_rejects_two_sides_of_the_same_axis(self):
        with self.assertRaisesRegex(RuntimeError, 'две разные'):
            parse_edge_finish('Скругли R1 на кромке X=min, X=max.')

    def test_two_world_endpoints_define_a_straight_edge(self):
        prompt='На открытой детали сделай фаску 2 мм под 45 градусов на ребре между [-20,15,6] и [20,15,6].'
        self.assertEqual(parse_edge_finish(prompt),('chamfer',2,([-20,15,6],[20,15,6])))
        with self.assertRaisesRegex(RuntimeError,'одну прямую'):
            parse_edge_finish(prompt.replace('[20,15,6]','[20,15,5]'))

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
