import unittest
from unittest.mock import Mock

from pathlib import Path

from step_stock_edit import (drill_imported_stock, parse_imported_stock_hole, step_action,
                             step_attachment, stock_dimension_request)


class StepStockEditTests(unittest.TestCase):
    def test_step_dispatch(self):
        model = Path('stock.stp')
        cases = [('Импортируй STEP как деталь','import'),('Сделай модель','model'),
                 ('Сделай чертёж по STEP','drawing'),('Сделай модель и чертёж','drawing')]
        for prompt,action in cases:
            with self.subTest(prompt=prompt):
                self.assertEqual(step_attachment(prompt,[model]),model)
                self.assertEqual(step_action(prompt),action)
        self.assertIsNone(step_attachment('Построй модель',[Path('drawing.png')]))
        with self.assertRaises(ValueError):
            step_attachment('Сделай модель',[model,Path('drawing.png')])

    def test_resize_dispatch_preserves_relative_intent(self):
        self.assertEqual(stock_dimension_request('Увеличь толщину заготовки до 12,5 мм'),('Z',12.5))
        self.assertEqual(stock_dimension_request('Измени габарит по X на 64 мм'),('X',64))
        self.assertIsNone(stock_dimension_request('Увеличь ширину на 14 мм'))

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
