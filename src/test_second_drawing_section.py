import unittest
from unittest.mock import Mock

from second_drawing_section import _perpendicular, add_second_section, find_section_position, requests_second_section


class SecondDrawingSectionTests(unittest.TestCase):
    def setUp(self):
        self.end = {'sheet_bounds_candidate':{'bounds_mm':[260,135,300,175]}}
        self.layout = {
            'frame_bounds_candidate':{'bounds_mm':[20,5,415,292]},
            'title_block_bounds_candidate':{'bounds_mm':[230,5,415,60]},
            'views':[self.end], 'dimensions':[],
        }

    def test_reserves_space_for_caption_and_avoids_dimensions(self):
        self.assertEqual(find_section_position(self.layout,self.end), [280,220])
        self.layout['dimensions'].append({'sheet_bounds_candidate':{'bounds_mm':[265,247,290,254]}})
        self.assertEqual(find_section_position(self.layout,self.end), [345,155])

    def test_stops_if_the_bounds_of_an_obstacle_are_missing(self):
        self.layout['dimensions'].append({})
        self.assertIsNone(find_section_position(self.layout,self.end))

    def test_recognizes_one_drawing_edit_and_checks_actual_trace_angle(self):
        prompt = 'Добавь второй осевой разрез через плоскость под 90° к исходной и сохрани исходный разрез и размеры.'
        self.assertTrue(requests_second_section(prompt))
        self.assertFalse(requests_second_section(prompt+' Затем сохрани PDF.'))
        first = {'points_mm':[[280,120],[280,190]]}
        self.assertTrue(_perpendicular(first, {'points_mm':[[240,155],[320,155]]}))
        self.assertFalse(_perpendicular(first, {'points_mm':[[240,155],[320,163]]}))

    def test_missing_native_volume_prevents_section_write(self):
        document = {'document_id':'sheet','revision':4}
        invoke = Mock(return_value={'document':document,'native_mass_properties':False})
        with self.assertRaisesRegex(RuntimeError,'точный обмер объёма'):
            add_second_section(lambda:document,invoke)
        invoke.assert_called_once_with('tflex_get_context',{})
