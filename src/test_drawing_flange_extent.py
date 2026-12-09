import unittest

from drawing_flange_extent import (
    flange_extent_result, flange_rim_on_rounded_axis, flange_width_reading, section_flange_mark,
    mounting_ear_probes, transverse_flange_extent,
)


class FlangeProfileTest(unittest.TestCase):
    def test_section_width_and_rounded_end_form_an_outline_only_with_the_rim_arc(self):
        step={'evidence_px':{'seat':[386,487,107,181]},'center_in_round_view_px':[421,545]}
        region={'horizontal':[[333,108,520,108],[355,81,499,81],[502,80,520,80],
                              [355,164,372,164],[502,164,520,164]],
                'vertical':[[355,105,355,165],[519,85,519,166]]}
        mark=section_flange_mark(step,region)
        self.assertEqual(mark['bar_px'],[355,80,519])
        self.assertIsNone(section_flange_mark(step,{**region,'horizontal':region['horizontal'][:-1]}))
        reading={'text':'52','angle':0,'box':[427,55,22,20]}
        width=flange_width_reading(mark,[reading],3.1305)
        self.assertEqual(width['nominal_width_mm_candidate'],52)
        self.assertIsNone(flange_width_reading(mark,[{**reading,'text':'58'}],3.1305))
        end={'axis':'X','outward':-1,'center_px':[202,545],'outside_extremum_px':[137,545]}
        source={'width':1315,'height':933}
        rim,rays=flange_rim_on_rounded_axis(step,end,width,3.1305,source)
        self.assertEqual(len(rays),3)
        off_axis={**step,'center_in_round_view_px':[421,555]}
        self.assertEqual(flange_rim_on_rounded_axis(off_axis,end,width,3.1305,source),(None,[]))
        traces=[{'samples':[[81,17,17],[82,17,17],[83,17,17]]}]*3
        result=flange_extent_result(width,rim,traces,end,3.1305)
        self.assertEqual(result['extent_endpoints_px'],[137,503])
        self.assertAlmostEqual(result['extent_mm_estimated'],117,delta=.25)
        self.assertIsNone(flange_extent_result(width,rim,traces[:2],end,3.1305))


    def test_transverse_outline_requires_both_outward_arcs_on_one_mounting_axis(self):
        extent={'axis':'X','rim_center_px':[421,545],'flange_width':{'nominal_width_mm_candidate':52}}
        scale={'px_per_mm':3.1305,'source_spans':[{'axis':'Y','kind':'center_spacing','span_px':[439,652]}],
               'circles':[{'center_px':[421,439],'diameters_mm_estimated':[10.2]},
                          {'center_px':[422,652],'diameters_mm_estimated':[10.2]}]}
        view=[133,402,376,364]
        source={'width':1315,'height':933}
        ears=mounting_ear_probes(extent,scale,view,source)
        self.assertEqual([ear['outward'] for ear,_,_ in ears],[-1,1])
        self.assertEqual([len(rays) for _,rays,_ in ears],[3,3])
        arc={'samples':[[30,12,16],[31,17,17],[32,16,16]]}
        result=transverse_flange_extent(ears,[[arc]*3,[arc]*3],3.1305)
        self.assertEqual(result['extent_endpoints_px'],[408,683])
        self.assertAlmostEqual(result['extent_mm_estimated'],88,delta=.2)
        self.assertIsNone(transverse_flange_extent(ears,[[arc]*3,[]],3.1305))
        different={'samples':[[35,12,16],[36,17,17],[37,16,16]]}
        self.assertIsNone(transverse_flange_extent(ears,[[arc]*3,[different]*3],3.1305))
        stacked={**scale,'circles':[scale['circles'][0],{'center_px':[422,652],'diameters_mm_estimated':[10.2,20]}]}
        self.assertEqual(mounting_ear_probes(extent,stacked,view,source),[])
