import unittest

from dwg_axial import closed_line_loops, dwg_axial_stock


def axial_vectors():
    profile=[(0,28),(12,28),(12,20),(30,20),(30,11),(23,11),(23,8),(0,8)]
    outlines=[]
    for sign in (-1,1):
        points=[[100+z,50+sign*radius] for z,radius in profile]
        for start,end in zip(points,points[1:]+points[:1]):
            outlines.append({'object_id':str(len(outlines)), 'start':start,'end':end})
    for radius in (28,20,11,8):
        outlines.append({'object_id':str(len(outlines)), 'center':[40,50],'diameter':2*radius})
    return {'solid_vectors_only':True,'coordinate_space':'tflex_unscaled_model','outlines':outlines}


class DwgAxialSectionTests(unittest.TestCase):
    def test_extracts_depth_from_the_section_and_checks_the_other_view(self):
        source=axial_vectors()
        self.assertEqual(dwg_axial_stock(source)['slabs_mm'],
                         [(0,12,8,28),(12,23,8,20),(23,30,11,20)])
        source['outlines'][-1]['diameter']=17
        self.assertIsNone(dwg_axial_stock(source))

    def test_rejects_a_replaced_dimension_label(self):
        source=axial_vectors()
        source['dimensions']=[{'value':30,'value_text':'30'}]
        self.assertIsNotNone(dwg_axial_stock(source))
        source['dimensions'][0]['value_text']='31'
        with self.assertRaisesRegex(ValueError,'расходится'):
            dwg_axial_stock(source)

    def test_rejects_duplicate_or_unconnected_line_segments(self):
        lines=[([0,0],[0,1]),([0,1],[2,1]),([2,1],[2,0]),([2,0],[0,0])]
        self.assertEqual(len(closed_line_loops(lines)),1)
        self.assertEqual(closed_line_loops(lines[:-1]),[])
        self.assertEqual(closed_line_loops(lines+[lines[0]]),[])
