import unittest
from unittest.mock import Mock

from side_blind_bore import drill_side_blind_bore, parse_side_blind_bore


class SideBlindBoreTests(unittest.TestCase):
    def test_parses_signed_coordinate_direction_and_decimal_dimensions(self):
        spec = parse_side_blind_bore(
            'На боковой грани X=42 просверли глухое отверстие Ø6,5×11 с центром Y=−8, Z=11, внутрь −X'
        )
        self.assertEqual(spec, ('X', -1, [42, -8, 11], 6.5, 11))

    def test_rejects_direction_on_another_axis(self):
        with self.assertRaisesRegex(RuntimeError, 'направление вдоль оси грани'):
            parse_side_blind_bore('На боковой грани Y=0 сделай глухое Ø5×8 с центром X=20, Z=6, внутрь +X')

    def test_leaves_a_combined_request_for_normal_planning(self):
        self.assertIsNone(parse_side_blind_bore(
            'На боковой грани Y=0 сделай глухое Ø5×8 с центром X=20, Z=6, внутрь +Y и сохрани'
        ))

    def test_rejects_outward_direction_before_any_write(self):
        document = {'document_id': 'bore', 'revision': 4}
        invoke = Mock(side_effect=[
            {'document': document, 'operations': [{'type': 'Block', 'top_level': True, 'ref': {'id': 1}}]},
            {'measurement': {'valid': True, 'body_count': 1, 'min_mm': [0, 0, 0], 'max_mm': [60, 40, 10]}},
        ])
        with self.assertRaisesRegex(RuntimeError, 'направлено внутрь'):
            drill_side_blind_bore(('Y', -1, [20, 0, 6], 5, 8), document, invoke)
        self.assertEqual([call.args[0] for call in invoke.call_args_list], ['tflex_get_context', 'tflex_measure'])
