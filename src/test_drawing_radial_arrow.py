import unittest

from drawing_radial_arrow import (outward_arrow_band, pitch_arrow_request, pitch_label_windows,
                                  radial_contour_witness, relative_glyph_similarity)


def trace(widths):
    return [[220+i,width,width] for i,width in enumerate(widths)]


class RadialArrowTests(unittest.TestCase):
    def test_taper_accepts_single_intersection_in_the_guard(self):
        widths = [1]*11+[6,7,5,5,7,4,5,4,3,3,4,3,3,3]+[2,1,2,1,9,2,0,1]+[1]*9
        self.assertEqual(outward_arrow_band(trace(widths)),
                         {'shoulder_radius_px':[231,238],'tip_band_px':[245,252]})

    def test_crossing_flat_end_reversed_arrow_and_missing_guard_are_rejected(self):
        arrow = [1]*11+[6,7,5,5,7,4,5,4,3,3,4,3,3,3]+[1]*14
        bad = ([1]*11+[12]+[1]*27, [1]*11+[6]*8+[1]*27, arrow[::-1],arrow[:28])
        for widths in bad:
            with self.subTest(widths=widths):
                self.assertIsNone(outward_arrow_band(trace(widths)))

    def test_two_arrow_shapes_and_discontinuous_radii_are_ambiguous(self):
        widths = [1]*11+[6,7,5,5,7,4,5,4,3,3,4,3,3,3]+[1]*14
        self.assertIsNone(outward_arrow_band(trace(widths*2)))
        missing = trace(widths)
        missing.pop(2)
        self.assertIsNone(outward_arrow_band(missing))

    def test_label_must_be_explicit_and_bind_to_one_unclipped_shelf(self):
        pattern = {'view_box':[487,492,526,783],'pitch_diameter_mm_estimated':70.02}
        source = {'width':3183,'height':2249}
        mark = {'text':'ф 70','candidate_ids':['diameter'],'box':[483,1021,38,22]}
        ocr = {'annotations':[mark],'candidates':[{'id':'diameter','text':'70','angle':0}]}
        window, = pitch_label_windows(pattern,ocr,source)
        band = {'axis':'horizontal','start_px':[478,1044],'end_px':[537,1044],'thickness_px':1}
        expected = {'center_px':[802,805],'toward_px':[537,1044],'radius_range_px':[220,310]}
        self.assertEqual(pitch_arrow_request({'strokes':[band]},window,[802,805.2],265),expected)
        self.assertIsNone(pitch_arrow_request({'strokes':[band],'truncated':True},window,[802,805.2],265))
        competing = {**band,'end_px':[534,1044]}
        self.assertIsNone(pitch_arrow_request({'strokes':[band,competing]},window,[802,805.2],265))
        clipped = {**band,'start_px':[window['box'][0],1044]}
        self.assertIsNone(pitch_arrow_request({'strokes':[clipped]},window,[802,805.2],265))
        for text in ('70','R70','Ø66','Ø70 x2'):
            with self.subTest(text=text):
                self.assertEqual(pitch_label_windows(pattern,{**ocr,'annotations':[{**mark,'text':text}]},source),[])

    def test_contour_requires_off_axis_support_and_excludes_pitch(self):
        widths = [1]*11+[6,7,5,5,7,4,5,4,3,3,4,3,3,3]+[1]*20
        traces = [{'ink_radii_px':[248,249]} for _ in range(12)]
        data = {'samples':trace(widths),'off_axis_ink':traces}
        self.assertEqual(radial_contour_witness(data,265),
                         {'arc_radius_px_estimated':248.5,'tip_band_px':[245,252]})
        self.assertIsNone(radial_contour_witness(data,249))
        missing = [{'ink_radii_px':[]}]*3+traces[3:]
        self.assertIsNone(radial_contour_witness({**data,'off_axis_ink':missing},265))
        competing = [{'ink_radii_px':[245,253]} for _ in range(12)]
        self.assertIsNone(radial_contour_witness({**data,'off_axis_ink':competing},265))

    def test_similar_glyph_requires_actual_ink_and_can_shift_slightly(self):
        target = [0,0,8,4,2,17,17,17,25,6,0,0]
        shifted = [0]+[row<<1 for row in target[:-1]]
        self.assertEqual(relative_glyph_similarity(target,shifted),1)
        self.assertLess(relative_glyph_similarity(target,[31]*12),.75)
        self.assertEqual(relative_glyph_similarity(target,[0]*12),0)
