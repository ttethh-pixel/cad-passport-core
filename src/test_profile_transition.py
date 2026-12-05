import math
import unittest
from unittest.mock import Mock

from profile_transition import _matches_rim, loft_existing_sections, requests_profile_transition


class ProfileTransitionTests(unittest.TestCase):
    def test_requires_the_explicit_transition_scope(self):
        self.assertTrue(requests_profile_transition('Построй переход между кругами исходника в порядке их сечений.'))
        self.assertFalse(requests_profile_transition('Построй переход между кругами исходника и сделай отверстие.'))

    def test_rejects_square_outline_even_if_its_bounds_match_a_circle(self):
        document = {'document_id':'loft','revision':4}
        invoke = Mock(side_effect=[
            {'document':document,'operations':[],'profiles':[
                {'type':'AreaProfile','ref':{'id':1}},{'type':'AreaProfile','ref':{'id':2}}]},
            {'measurement':{'valid':True,'min_mm':[-2,-2,0],'max_mm':[2,2,0],'area_profile_outline':'other'}},
        ])
        with self.assertRaisesRegex(RuntimeError,'штатный круговой контур'):
            loft_existing_sections(document,invoke)
        self.assertEqual([call.args[0] for call in invoke.call_args_list],['tflex_get_context','tflex_measure'])

    def test_closed_samples_need_to_make_one_turn_at_the_expected_height(self):
        points = [[2*math.cos(math.tau*i/64),2*math.sin(math.tau*i/64),6] for i in range(65)]
        self.assertTrue(_matches_rim({'curve_samples_mm':points},[0,0,6],2))
        self.assertFalse(_matches_rim({'curve_samples_mm':[points[0]]*65},[0,0,6],2))
        self.assertFalse(_matches_rim({'curve_samples_mm':points},[0,0,7],2))
        self.assertFalse(_matches_rim({'circle_center_mm':[0,0,6], 'circle_radius_mm':2,
                                       'curve_samples_mm':points[:32]},[0,0,6],2))
