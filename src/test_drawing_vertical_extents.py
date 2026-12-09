import unittest

from drawing_vertical_extents import (
    vertical_arrow_boxes, vertical_extent_arrows, vertical_extent_marks, vertical_extent_nominal, vertical_label_crops,
)


class VerticalExtentTest(unittest.TestCase):
    def setUp(self):
        self.step={'section_box_px':[145,97,380,296],'throat_diameter_witness':{'exit_y_px':358}}
        self.flange={'section_top_y_px':107}
        self.source={'width':1315,'height':933}

    def test_base_dimension_uses_outside_wall_and_not_blind_floor(self):
        region={'horizontal':[[96,264,312,264],[98,358,312,358],[135,343,162,343]],
                'vertical':[[152,264,152,360],[130,264,130,344],[100,313,100,359],[100,264,100,281]]}
        bar,=vertical_extent_marks('base_height',region,self.step,self.flange)
        self.assertEqual(bar,(100,264,358))
        self.assertFalse(vertical_extent_marks('base_height',{**region,'vertical':region['vertical'][1:]},self.step,self.flange))
        crops=vertical_label_crops(bar)
        read={'text':'30','angle':90,'box':[75,302,17,18]}
        self.assertEqual(vertical_extent_nominal(bar,[(crops[0][0],[read])],3.1305)['nominal_mm_candidate'],30)
        self.assertIsNone(vertical_extent_nominal(bar,[(crops[0][0],[{**read,'text':'25'}])],3.1305))

    def test_overall_dimension_requires_both_projected_outer_levels_and_arrowheads(self):
        region={'horizontal':[[583,108,931,108],[570,164,931,164],[581,358,859,358]],
                'vertical':[[930,107,930,165],[857,163,857,360],[585,108,585,223],[585,251,585,336]]}
        bar,=vertical_extent_marks('overall_height',region,self.step,self.flange)
        self.assertEqual(bar,(585,108,358))
        without_top={**region,'horizontal':region['horizontal'][1:]}
        self.assertFalse(vertical_extent_marks('overall_height',without_top,self.step,self.flange))
        boxes=vertical_arrow_boxes(bar,self.source)
        masks=[]
        for box,tip,direction in zip(boxes,bar[1:],(1,-1)):
            rows=[0]*24
            center=bar[0]-box[0]
            tip_index=tip-box[1]
            for delta in range(1,19):
                rows[tip_index+direction*delta]=(0b111 if delta<9 else 0b111111)<<(center-1)
            masks.append({'box':box,'glyph_rows':rows})
        self.assertTrue(vertical_extent_arrows(bar,boxes,masks))
        self.assertFalse(vertical_extent_arrows(bar,boxes,masks[:1]))
        read={'text':'80','angle':90,'box':[560,221,19,23]}
        box=vertical_label_crops(bar)[1][0]
        self.assertEqual(vertical_extent_nominal(bar,[(box,[read])],3.1305)['nominal_mm_candidate'],80)
