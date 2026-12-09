import math
import unittest

from drawing_section_depth import rounded_corner_connected, rounded_right_depth_candidates


class RightBoreDepthTests(unittest.TestCase):
    def test_rounded_corner_requires_connected_ink_between_both_tangents(self):
        box = [98,198,20,20]
        radius = 15
        curve = [0]*20
        for angle in range(91):
            phi = math.radians(angle)
            x = round(radius-radius*math.cos(phi))+2
            y = round(radius-radius*math.sin(phi))+2
            curve[y] |= 1<<x
        self.assertTrue(rounded_corner_connected(curve,box,100,200,radius,1))
        chord = [0]*20
        for x in range(radius+1):
            chord[radius-x+2] = 1<<(x+2)
        self.assertFalse(rounded_corner_connected(chord,box,100,200,radius,1))
        curve[7] = 0
        curve[8] = 0
        self.assertFalse(rounded_corner_connected(curve,box,100,200,radius,1))

    def test_selects_depth_bar_at_rounded_shoulder_not_the_next_step(self):
        bore = {'walls_px':[[2107,711,2224,711],[2107,1030,2224,1030]]}
        chain = {'dimensions':[{'nominal_mm_candidate':67,'bar_px':[1714,200,2221]}],
                 'px_per_mm_estimated':7.5693}
        section = {'horizontal':[[2091,814,2221,814],[2061,860,2221,860]],
                   'vertical':[[2092,727,2092,1017],[2062,809,2062,1005]]}
        labels = [{'id':'depth','text':'17','angle':0,'box':[2147,784,21,21]},
                  {'id':'other','text':'21','angle':0,'box':[2128,830,24,20]}]
        observed, = rounded_right_depth_candidates(chain,bore,section,labels)
        self.assertEqual(observed['candidate_id'],'depth')
        self.assertEqual(observed['nominal_mm_candidate'],17)
        self.assertEqual(rounded_right_depth_candidates(chain,bore,{**section,'truncated':True},labels),[])
        self.assertEqual(rounded_right_depth_candidates(chain,bore,{**section,'vertical':section['vertical'][1:]},labels),[])
