import unittest

from drawing_rounded_profile import rounded_end_candidates, rounded_end_witness


class RoundedPlanViewTest(unittest.TestCase):
    def test_requires_two_rails_and_three_consistent_arc_readings(self):
        scale={'source_spans':[{'axis':'X','span_px':[202,421],'kind':'center_spacing'}],
               'circles':[{'center_px':[202,545]},{'center_px':[421,545]}]}
        region={'box':[133,402,376,364],'horizontal':[[184,481,366,481],[183,610,365,610]]}
        candidate,=rounded_end_candidates(scale,[region])
        self.assertFalse(list(rounded_end_candidates(scale,[{**region,'horizontal':region['horizontal'][:1]}])))
        unrelated={**scale,'circles':[{'center_px':[202,545]},{'center_px':[421,551]}]}
        self.assertFalse(list(rounded_end_candidates(unrelated,[region])))
        traces=[{'samples':[[r,17 if lo<=r<=hi else 0,17 if lo<=r<=hi else 0]
                            for r in range(56,74)]} for lo,hi in ((64,66),(64,66),(65,67))]
        result=rounded_end_witness(candidate,traces,3.1305)
        self.assertAlmostEqual(result['radius_mm_estimated'],21,delta=.3)
        self.assertEqual(result['outside_extremum_px'],[137,545])
        self.assertFalse(result['reviewed'])
        self.assertIsNone(rounded_end_witness(candidate,traces[:2],3.1305))
        self.assertIsNone(rounded_end_witness(candidate,[*traces[:2],{'samples':[[64,2,2]]}],3.1305))
