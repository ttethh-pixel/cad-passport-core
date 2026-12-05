import unittest
from unittest.mock import Mock

from step_stock_edit import drill_imported_stock, parse_imported_stock_hole


class StepStockEditTests(unittest.TestCase):
    def test_requires_explicit_axis_diameter_and_relative_corner(self):
        self.assertEqual(parse_imported_stock_hole(
            'В открытой копии STEP добавь сквозное Ø8 по Z в точке (20,15) от угла заготовки.'),
            (None,8,20,15))
        self.assertEqual(parse_imported_stock_hole(
            'Импортируй STEP из «G:/тест/stock.step» и добавь сквозное Ø8 по Z в точке (20,15) от угла заготовки.'),
            ('G:/тест/stock.step',8,20,15))
        self.assertIsNone(parse_imported_stock_hole(
            'В открытой копии STEP добавь сквозное Ø8 по Z в точке (20,15).'))

    def test_rejects_nonimported_workpiece_without_editing(self):
        document = {'document_id':'part','revision':4}
        invoke = Mock(return_value={'document':document,'operations':[{'type':'Block','top_level':True}]})
        with self.assertRaisesRegex(RuntimeError,'одним импортированным телом'):
            drill_imported_stock((None,8,20,15),lambda:document,invoke)
        invoke.assert_called_once_with('tflex_get_context',{})
