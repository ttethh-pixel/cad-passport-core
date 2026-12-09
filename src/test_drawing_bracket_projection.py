import unittest

from drawing_bracket_projection import bracket_channel_section, bracket_channel_window, retain_measured_arm_width, retain_read_arm_height


class BracketProjectionTest(unittest.TestCase):
    def setUp(self):
        self.extent={'axis':'X','rim_center_px':[421,545],
                     'transverse_extent':{'axis':'Y','ear_centers_px':[[421,439],[422,652]]},
                     'section_heights':{'base_height':{'bar_px':[100,264,358]},'overall_height':{'bar_px':[585,108,358]}}}
        self.rounded={'center_px':[202,545],'outward':-1}
        self.scale={'px_per_mm':3.1305,'circles':[
            {'center_px':[202,545],'diameters_mm_estimated':[28.1]},
            {'center_px':[421,545],'diameters_mm_estimated':[22.4,31.9]},
            {'center_px':[421,439],'diameters_mm_estimated':[10.2]},
            {'center_px':[422,652],'diameters_mm_estimated':[10.2]}]}
        self.step={'depth_axis_px':'Y','truncation':False,'axis_in_section_px':436.5,'section_box_px':[145,97,380,296],
                   'throat_diameter_witness':{'nominal_mm_candidate':22},
                   'counterbore_diameter_witness':{'nominal_mm_candidate':32}}

    def test_requires_one_rounded_end_two_ears_and_two_linked_passage_walls(self):
        window=bracket_channel_window(self.extent,self.rounded,self.scale,self.step)
        self.assertEqual(window['section_centers_px'],[217.5,436.5])
        region={'horizontal':[[253,290,415,290],[253,335,415,335],[203,343,264,343]],
                'vertical':[[255,288,255,338],[413,289,413,338],[437,269,437,307]]}
        result=bracket_channel_section(window,region,self.step,3.1305)
        self.assertEqual(result['channel_section_px'],[253,290,415,335])
        self.assertAlmostEqual(result['floor_height_mm_estimated'],7.35)
        self.assertFalse(result['reviewed'])
        self.assertIsNone(bracket_channel_section(window,{**region,'vertical':region['vertical'][:1]},self.step,3.1305))
        self.assertIsNone(bracket_channel_window(self.extent,self.rounded,{**self.scale,'circles':self.scale['circles'][:3]},self.step))
        circles=[*self.scale['circles'][:3],{'center_px':[422,652],'diameters_mm_estimated':[10,20]}]
        self.assertIsNone(bracket_channel_window(self.extent,self.rounded,{**self.scale,'circles':circles},self.step))

    def test_flange_width_is_replaced_only_when_its_label_was_assigned_to_the_arm(self):
        context={'raster_outline_extent':{'bracket_channel_section':{'found':True},
                                          'flange_width':{'nominal_width_mm_candidate':52,'source_box':[427,55,22,20]}},
                 'raster_rounded_ends':[{'radius_from_rails_px':64.5,'view_box':[133,402,376,364]}],
                 'raster_circle_scale':self.scale}
        arm={'k':'arm_width','s':'confirmed','v':52,'e':{'b':[427,55,22,20]}}
        draft={'features':[{'i':'arm','p':[arm]}],'source_requirements':[]}
        self.assertTrue(retain_measured_arm_width(draft,context))
        self.assertEqual(arm['v'],41.21)
        self.assertEqual(arm['s'],'estimated')
        arm.update(v=52,s='confirmed',e={'b':[80,160,22,20]})
        self.assertFalse(retain_measured_arm_width(draft,context))
        self.assertEqual(arm['v'],52)


    def test_read_base_height_fills_an_unknown_arm_slot_without_replacing_an_independent_value(self):
        context={'raster_outline_extent':{'bracket_channel_section':{'found':True},
                     'section_heights':{'base_height':{'nominal_mm_candidate':30,'source_box':[75,302,17,18]}}}}
        arm={'k':'lower_arm_height','s':'ambiguous'}
        req={'i':'height','f':'arm','k':'lower_arm_height','d':'Проверить высоту.'}
        draft={'features':[{'i':'arm','p':[arm]}],'source_requirements':[req]}
        self.assertTrue(retain_read_arm_height(draft,context))
        self.assertEqual((arm['v'],arm['s'],req['b']),(30,'confirmed',[75,302,17,18]))
        arm.pop('v')
        req['v']=31
        self.assertFalse(retain_read_arm_height(draft,context))
        self.assertNotIn('v',arm)
