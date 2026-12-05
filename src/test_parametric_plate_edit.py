import unittest
from unittest.mock import Mock

from parametric_plate_edit import change_parametric_width, parse_parametric_plate_edit


class ParametricPlateEditTests(unittest.TestCase):
    def test_recognizes_dimension_change_only_with_preserved_right_constraint(self):
        self.assertEqual(parse_parametric_plate_edit(
            'Измени ширину 60 на 75, сохрани правую привязку отверстия.'),(60,75))
        self.assertEqual(parse_parametric_plate_edit(
            'Увеличь ширину плиты с 75 до 80 мм и сохрани привязку отверстия к правому торцу.'),(75,80))
        self.assertIsNone(parse_parametric_plate_edit('Измени ширину 60 на 75.'))

    def test_legacy_api_and_too_narrow_plate_are_rejected_before_a_write(self):
        document = {'document_id':'plate','revision':5}
        state = {'document':document,'operations':[{'top_level':True,'ref':{'id':10}}],
                 'profiles':[{'ref':{'id':7}}]}
        old = Mock(return_value={**state,'native_mass_properties':False})
        with self.assertRaisesRegex(RuntimeError,'точный обмер'):
            change_parametric_width((60,75),document,old)
        old.assert_called_once_with('tflex_get_context',{})
        invoke = Mock(side_effect=[
            state,
            {'measurement':{'valid':True,'body_count':1,'min_mm':[0,0,0],'max_mm':[60,30,10]}},
            {'faces':[{'cylinder_diameter_mm':6,'cylinder_axis_origin_mm':[50,15,0],
                       'bore_axis_void_below':True,'bore_axis_void_above':True}]},
        ])
        with self.assertRaisesRegex(RuntimeError,'выйдет за контур'):
            change_parametric_width((60,12),document,invoke)
        self.assertEqual([item.args[0] for item in invoke.call_args_list],
                         ['tflex_get_context','tflex_measure','tflex_list_faces'])
