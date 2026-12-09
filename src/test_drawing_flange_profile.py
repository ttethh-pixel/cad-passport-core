import unittest

from drawing_flange_profile import build_flange_profile, flange_attachment_steps, measured_flange_profile


class FlangeProfileTests(unittest.TestCase):
    def test_closed_profile_keeps_caps_blends_and_a_single_flat(self):
        result=build_flange_profile([-90,-60,60,90,180],['cap','flat','cap','base','base'],
            pitch_mm=35,base_radius_mm=33,ear_radius_mm=6,blend_radius_mm=6,flat_x_mm=26.5)
        self.assertEqual(len(result['segments']),18)
        self.assertEqual(result['min_mm'],[-41,-41])
        self.assertEqual(result['max_mm'],[26.5,41])
        self.assertAlmostEqual(result['area_mm2'],3825.0780604,places=5)
        flat, = [row for row in result['segments'] if 'via_mm' not in row]
        self.assertEqual(flat['start_mm'][0],26.5)

    def test_candidate_requires_evidence_for_every_pair_in_the_source(self):
        left,top,upper,lower,bottom=[537,805],[802,542],[933,576],[934,1035],[800,1070]
        centers=[left,top,upper,lower,bottom]
        pattern={
            'center_px':[802,805.2],
            'holes_observed':centers,
            'ear_arc_observations':[{'center_px':p,'radius_mm_estimated':6} for p in centers],
            'ear_cap_observations':[{'ear_centers_px':p,'radius_mm_estimated':41}
                                    for p in ([top,upper],[lower,bottom])],
            'ear_transition_observations':[{'ear_center_px':p,'side':side,'radius_mm_estimated':6}
                                           for p,side in ((left,-1),(left,1),(top,-1),
                                                          (upper,1),(lower,-1),(bottom,1))],
            'flat_offset_evidence':{'side_in_pixels':'right','nominal_mm_estimated':26.5,
                                    'joins':{'supported_rays':4}},
            'diameter_label_evidence':{'nominal_mm_candidate':70},
            'outer_arc_label_evidence':{'nominal_mm_candidate':66},
        }
        candidate=measured_flange_profile(pattern)
        self.assertEqual(candidate['status'],'candidate')
        self.assertEqual(candidate['dimensions']['links'],['base','cap','flat','cap','base'])
        self.assertEqual(candidate['segment_count'],18)
        self.assertIsNone(measured_flange_profile({**pattern,'ear_cap_observations':[]}))
        self.assertIsNone(measured_flange_profile({
            **pattern,'ear_transition_observations':pattern['ear_transition_observations'][:-1],
        }))
        self.assertIsNone(measured_flange_profile({**pattern,'flat_offset_evidence':{}}))

    def test_flange_joint_trims_at_the_seam_and_rejects_colliding_holes(self):
        profile=build_flange_profile([-90,-60,60,90,180],['cap','flat','cap','base','base'],
            pitch_mm=35,base_radius_mm=33,ear_radius_mm=6,blend_radius_mm=6,flat_x_mm=26.5)
        body={'kind':'operation','id':1}
        dimensions={'start_mm':64,'end_mm':67,'body_radius_mm':27,'throat_diameter_mm':42}
        steps=flange_attachment_steps(profile,body,holes=[(0,35,5),(-35,0,6.5)],**dimensions)
        trim=steps[0]['args']
        self.assertEqual(trim['center_mm'][2]-trim['z_mm']/2,64)
        self.assertEqual(steps[1]['args']['target_ref'],body)
        self.assertEqual(steps[3]['args']['start_mm'],64)
        self.assertEqual(steps[4]['args']['diameter_mm'],42)
        self.assertEqual(steps[-1]['args'],{
            'target_ref':{'$step':'trimmed_body'},'tool_ref':{'$step':'drilled_flange'},'type':'Unite',
        })
        with self.assertRaisesRegex(ValueError,'terminal land'):
            flange_attachment_steps(profile,body,holes=[(0,27,5)],**dimensions)
        with self.assertRaisesRegex(ValueError,'overlap'):
            flange_attachment_steps(profile,body,holes=[(0,35,5),(1,35,5)],**dimensions)
