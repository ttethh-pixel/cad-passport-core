import unittest

from drawing_section_bores import axial_bore_observations


class SectionBoreTest(unittest.TestCase):
    def setUp(self):
        self.scale={'px_per_mm':3.1305,'circles':[
            {'center_px':[421,545],'diameters_mm_estimated':[22.4,31.9]},
            {'center_px':[202,545],'diameters_mm_estimated':[28.1]},
        ]}
        self.section={'box':[345,89,187,292],
            'vertical':[[403,179,403,297],[472,179,472,380],[386,107,386,182],[487,107,487,181],
                        [371,163,371,266],[503,163,503,360]],
            'horizontal':[[345,179,489,179],[345,108,520,108],[345,358,505,358]]}

    def test_section_resolves_two_rings_into_seat_depth_and_throat_separately(self):
        step,=axial_bore_observations(self.scale,[self.section])
        self.assertEqual(step['depth_axis_px'],'Y')
        self.assertEqual(step['axis_in_section_px'],436.5)
        self.assertEqual(step['throat_diameter_mm_estimated'],22.)
        self.assertEqual(step['counterbore_diameter_mm_estimated'],32.3)
        self.assertEqual(step['counterbore_depth_mm_estimated'],23.3)
        self.assertEqual(step['counterbore_side_in_pixels'],'at_min_pixel')
        self.assertFalse(step['reviewed'])

    def test_does_not_infer_bore_from_rings_or_without_both_sides_of_shoulder(self):
        self.assertEqual(axial_bore_observations(self.scale,[]),[])
        one_side={**self.section,'horizontal':[[386,179,403,179]]}
        self.assertEqual(axial_bore_observations(self.scale,[one_side]),[])
        offset={**self.section,'vertical':[
            [x+8,y,a+8,b] if x in (386,487) else [x,y,a,b]
            for x,y,a,b in self.section['vertical']
        ]}
        self.assertEqual(axial_bore_observations(self.scale,[offset]),[])

    def test_reversed_axis_identifies_opposite_seat_without_claiming_world_side(self):
        def rotate(line):
            x,y,a,b=line
            return [400-b,x,400-y,a] if x==a else [400-y,x,400-b,a]
        rotated={'box':[0,345,311,187],
                 'vertical':[rotate(line) for line in self.section['horizontal']],
                 'horizontal':[rotate(line) for line in self.section['vertical']]}
        step,=axial_bore_observations(self.scale,[rotated])
        self.assertEqual(step['depth_axis_px'],'X')
        self.assertEqual(step['counterbore_side_in_pixels'],'at_max_pixel')
        self.assertEqual(step['counterbore_depth_mm_estimated'],23.3)
