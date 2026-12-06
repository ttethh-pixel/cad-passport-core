import math
import unittest

from step_axial import mounting_ring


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
