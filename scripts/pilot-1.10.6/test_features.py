"""Synthetic tests. Optional CAD_PACKAGES tests read only reference STEP files."""
import json
import os
import unittest
from collections import Counter
from pathlib import Path
import cadquery as cq
from features import features, compare, _rotations


def cylinder(d, z0, z1, x=0, y=0):
    return cq.Solid.makeCylinder(d/2, z1-z0, cq.Vector(x,y,z0))


def stock():
    return cq.Workplane('XY').box(50,40,10).val()


def hole(x, y, d=4):
    return dict(kind='through',side='both',axis='Z',center_mm=[x,y,0],depth_mm=10,diameter_mm=d)


class FeatureTests(unittest.TestCase):
    def test_diagnostic_tolerance_is_not_strict(self):
        a,b=[hole(0,0,6)],[hole(.1,0,5.927)]
        self.assertFalse(compare(a,b)['exact'])
        self.assertTrue(compare(a,b,near=True)['exact'])
        self.assertFalse(compare(a,[hole(.6,0,6)],near=True)['exact'])
        self.assertFalse(compare(a,[dict(b[0],kind='blind')],near=True)['exact'])
    def test_split_depth(self):
        s = stock().cut(cylinder(5,-7,7)).cut(cylinder(10,2,7))
        items = features(s)
        self.assertEqual([(f['kind'],f['depth_mm'],f['diameter_mm']) for f in items],
                         [('through',7,5),('through',3,10)])

    def test_opposite_drills(self):
        s = stock().cut(cylinder(6,-7,-1)).cut(cylinder(6,2,7))
        items = features(s)
        self.assertEqual([(f['kind'],f['depth_mm'],f['side']) for f in items],
                         [('blind',4,'min'),('blind',3,'max')])
        self.assertEqual(compare(items,features(stock().cut(cylinder(6,-7,7))))['tp'],0)

    def test_translation_and_axis_rotation(self):
        s = cylinder(20,0,12).cut(cylinder(4,5,15,2,3))
        transformed = s.rotate((0,0,0),(1,0,0),90).translate((14,-6,17))
        result = compare(features(s),features(transformed))
        self.assertTrue(result['exact'])
        self.assertEqual(result['tp'],2)
        self.assertEqual(len(list(_rotations())),24)
        json.dumps(result)

    def test_non_mirrored_pattern(self):
        s = [hole(5,6,4),hole(-3,2,6),hole(0,0,2)]
        for f in s:
            f.update(kind='blind',side='min')
        other = [dict(f,center_mm=[-f['center_mm'][0],f['center_mm'][1],0]) for f in s]
        self.assertFalse(compare(s,other)['exact'])

    def test_geometry_is_not_reused(self):
        x = hole(0,0)
        result = compare([x,x],[x])
        self.assertEqual((result['tp'],result['fp'],result['fn']),(1,0,1))
        self.assertAlmostEqual(result['f1'],2/3)
        # Greedy nearest pairing would lose the second item.
        self.assertEqual(compare([x,hole(.015,0)],[x,hole(-.016,0)])['tp'],2)

    def test_center_depth_and_diameter(self):
        f = hole(5,8)
        for bad in [hole(5,8.021),hole(5,8,4.03),dict(f,depth_mm=9.9)]:
            self.assertEqual(compare([f],[bad])['tp'],0)
        self.assertTrue(compare([f],[hole(5,8.02)])['exact'])
        self.assertEqual(compare([f],[])['fn'],1)
        self.assertFalse(compare([],[])['exact'])

    def test_planar_support(self):
        tool = cq.Workplane('XY').box(10,12,3).translate((7,1,6.5)).val()
        boss = features(stock().fuse(tool))
        pocket = features(stock().cut(tool.translate((0,0,-3))))
        self.assertEqual([(v['kind'],v['size_mm'],v['depth_mm']) for v in boss+pocket],
                         [('boss',[10,12,0],3),('pocket',[10,12,0],3)])
        self.assertFalse(compare(boss,pocket)['exact'])

    def test_quarter_round_not_diameter(self):
        s = cq.Workplane('XY').box(20,10,5).edges('|Z').fillet(1).val()
        self.assertEqual(features(s),[])

    @unittest.skipUnless(os.getenv('CAD_PACKAGES'),'set CAD_PACKAGES for STEP audit')
    def test_reference_step(self):
        expected = {
            1003:dict(through=4),
            1022:dict(through=3,outer=1),
            1038:dict(outer=2,blind=1),
            1007:dict(through=4,pocket=1),
            1029:dict(through=2,blind=1,boss=1),
            1055:dict(through=4),
            2004:dict(blind=6,outer=3),
            2011:dict(blind=4,outer=4,pocket=1),
            1053:dict(through=15,pocket=4),
            2006:dict(through=5,outer=1)}
        for i,counts in expected.items():
            with self.subTest(i=i):
                path = Path(os.environ['CAD_PACKAGES'])/str(i)/'reference.step'
                shape = cq.importers.importStep(str(path)).val()
                items = features(shape)
                self.assertEqual(Counter(f['kind'] for f in items),counts)
                self.assertTrue(compare(items,items)['exact'])
                self.assertTrue(compare(items,features(shape.rotate((0,0,0),(1,0,0),90)))['exact'])


if __name__=='__main__':
    unittest.main()
