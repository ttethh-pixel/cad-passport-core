import math
import unittest

from step_axial import (axial_dimension_request, circular_bore_request, independent_mounting_holes,
                        mounting_ring, resize_axial_stock)


class MountingRingTests(unittest.TestCase):
    def test_nonuniform_centers_on_a_circle_are_not_a_native_array(self):
        def holes(angles):
            return [([30*math.cos(math.radians(angle)),30*math.sin(math.radians(angle))],3.5,[0,10])
                    for angle in angles]

        slabs = [(0,10,9.5,40),(10,24,9.5,21)]
        ring = mounting_ring(holes([18,108,198,288]),[0,0],[0,10,24],slabs)
        self.assertEqual(ring['count'],4)
        self.assertAlmostEqual(ring['pitch_diameter_mm'],60)
        self.assertIsNone(mounting_ring(holes([18,108,203,288]),[0,0],[0,10,24],slabs))

    def test_mounting_cutter_cannot_exit_radially_through_flange(self):
        holes = [([30,0],3.5,[0,10]),([0,30],3.5,[0,10]),([-30,0],3.5,[0,10]),([0,-30],3.5,[0,10])]
        narrow = [(0,10,9.5,32),(10,24,9.5,21)]
        self.assertIsNone(mounting_ring(holes,[0,0],[0,10,24],narrow))

    def test_independent_holes_keep_centers_and_diameters(self):
        slabs = [(0, 10, 9.5, 40), (10, 24, 9.5, 21)]
        levels = [0, 10, 24]
        holes = [([27, 12], 4, [0, 10]), ([-28, -9], 3.5, [0, 10])]
        result = independent_mounting_holes(holes, [0, 0], levels, slabs)
        self.assertEqual(result, {
            'span_mm': [0, 10],
            'bores': [{'center_mm': [-28, -9], 'diameter_mm': 7},
                      {'center_mm': [27, 12], 'diameter_mm': 8}],
        })
        for invalid in (([39, 0], 4, [0, 10]), ([28, 12], 4, [0, 10]), ([-28, -9], 3.5, [0, 8])):
            with self.subTest(invalid=invalid):
                self.assertIsNone(independent_mounting_holes([holes[0], invalid], [0, 0], levels, slabs))

    def test_change_count_keeps_an_explicit_expected_count(self):
        self.assertEqual(circular_bore_request(
            'Измени число крепёжных отверстий на фланце с четырех на шесть'),(4,6))
        self.assertEqual(circular_bore_request('Измени количество отверстий в массиве до 8'),(None,8))
        self.assertIsNone(circular_bore_request('Построй шесть отверстий на фланце'))

class AxialHeightRequestTests(unittest.TestCase):
    def test_accepts_common_height_wording(self):
        self.assertEqual(axial_dimension_request('Измени общую высоту до 39 мм'), ('height', 39))
        self.assertEqual(axial_dimension_request('Увеличь общую высоту втулки до 39,5 мм.'), ('height', 39.5))
        self.assertIsNone(axial_dimension_request('Измени высоту этого ребра до 39 мм'))

    def test_height_shortcut_defers_when_there_is_no_unique_native_rotation(self):
        document = {'document_id': 'active', 'revision': 3}
        rotation = {'top_level': True, 'type': 'Rotation', 'taper_parameters': {'TaperZ1': 0}}
        block = {'top_level': True, 'type': 'Block'}
        for operations in ([block], [rotation, block]):
            with self.subTest(operations=operations):
                def invoke(tool, args):
                    self.assertEqual((tool, args), ('tflex_get_context', {}))
                    return {'document': document, 'operations': operations}

                self.assertIsNone(resize_axial_stock(('height', 39), lambda: document, invoke))
