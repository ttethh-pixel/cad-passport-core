import unittest
from unittest.mock import Mock

from profile_sweep import requests_straight_sweep, sweep_existing_profile


class ExistingProfileSweepTests(unittest.TestCase):
    def test_command_does_not_claim_curved_paths_or_additional_edits(self):
        self.assertTrue(requests_straight_sweep('Проведи заданный замкнутый профиль по прямой траектории эталона.'))
        self.assertFalse(requests_straight_sweep('Проведи замкнутый профиль по кривой траектории.'))
        self.assertFalse(requests_straight_sweep('Протяни замкнутый профиль по прямой направляющей и сделай резьбу.'))

    def test_ambiguous_guide_and_nonstraight_measurement_are_rejected_before_mutation(self):
        document = {'document_id':'part','revision':4}
        profile = {'ref':{'id':1,'kind':'profile'},'type':'AreaProfile'}
        path = {'ref':{'id':2,'kind':'path'}}
        state = {'document':document,'profiles':[profile],'paths':[path,path]}
        invoke = Mock(return_value=state)
        with self.assertRaisesRegex(RuntimeError,'одной направляющей'):
            sweep_existing_profile(document,invoke)
        invoke.assert_called_once_with('tflex_get_context',{})

        invoke = Mock(side_effect=[
            {**state,'paths':[path]},
            {'measurement':{'valid':True,'min_mm':[-2,-2,0],'max_mm':[2,2,0]}},
            {'measurement':{'valid':True,'wire_count':1,'min_mm':[0,0,0],'max_mm':[0,0,12],'length_mm':14}},
        ])
        with self.assertRaisesRegex(RuntimeError,'прямая направляющая'):
            sweep_existing_profile(document,invoke)
        self.assertEqual([item.args[0] for item in invoke.call_args_list],
                         ['tflex_get_context','tflex_measure','tflex_measure'])
