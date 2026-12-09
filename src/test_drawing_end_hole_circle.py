import unittest

from drawing_end_hole_circle import (end_view_cap_observation, end_view_cap_rays, end_view_ear_arc,
                                     end_view_ear_rays, end_view_flat_bars, end_view_flat_join_observation,
                                     end_view_flat_join_rays,
                                     end_view_flat_nominal, end_view_flat_offset,
                                     end_view_hole_circle, end_view_transition_observation, end_view_transition_rays,
                                     measured_end_view_id, symmetric_hole_search_windows)


class EndHoleCircleTests(unittest.TestCase):
    def setUp(self):
        self.section={'role_review':{'geometry_role':'axial_section'},'px_per_mm_estimated':7.5693,
                      'paired_diameters':[{'nominal_mm_candidate':42}]}
        self.anchor={'center_px':[802,805.2],'radii_px':[158.2,165.7]}
        self.holes=[{'center_px':point,'radii_px':[radius]} for point,radius in (
            ([536.7,805.2],24.1),([933.1,576.3],24.1),([800.5,1070.2],18.1),([802,541.7],18.1),
        )]

    def test_estimate_uses_centers_instead_of_any_detected_hole_diameter(self):
        extra=[{'center_px':[767.3,672.7],'radii_px':[9.0]},{'center_px':[809.5,1077.7],'radii_px':[10.6]}]
        pattern=end_view_hole_circle([self.anchor,*self.holes,*extra],self.section)
        self.assertFalse(pattern['reviewed'])
        self.assertEqual(len(pattern['holes_observed']),4)
        self.assertAlmostEqual(pattern['pitch_diameter_mm_estimated'],70,delta=.15)
        self.assertEqual(pattern['section_diameter_mm'],42)
        crops=symmetric_hole_search_windows(pattern,[487,492,526,783])
        self.assertTrue(any(x<934<x+w and y<1036<y+h for x,y,w,h in crops))

        observed={'center_px':[934,1036],'radii_px':[24]}
        refined=end_view_hole_circle([self.anchor,*self.holes,*extra,observed],self.section)
        self.assertEqual(len(refined['holes_observed']),5)
        self.assertIn(observed['center_px'],[hole['center_px'] for hole in refined['holes_observed']])

    def test_competing_circle_families_or_unverified_section_leave_pitch_unknown(self):
        self.assertIsNone(end_view_hole_circle([self.anchor,*self.holes],{**self.section,'role_review':{}}))
        self.assertIsNone(end_view_hole_circle([self.anchor,*self.holes[:2]],self.section))
        other=[{'center_px':point,'radii_px':[20]} for point in ([802,585.2],[1022,805.2],[582,805.2])]
        self.assertIsNone(end_view_hole_circle([self.anchor,*self.holes,*other],self.section))
        second={**self.anchor,'center_px':[799,808]}
        self.assertIsNone(end_view_hole_circle([self.anchor,second,*self.holes],self.section))

    def test_flat_offset_requires_both_extensions_and_the_contour_at_the_center(self):
        pattern={'center_px':[802,805.2],'central_ring_radius_px':158.2}
        region={'horizontal':[[801,1221,1002,1221],[592,1204,703,1204]],
                'vertical':[[801,1080,801,1271],[1002,984,1002,1228]]}
        bar, = end_view_flat_bars(pattern,region)
        self.assertEqual(bar,[801,1221,1002])
        self.assertEqual(end_view_flat_bars(pattern,{**region,'vertical':region['vertical'][1:]}),[])
        self.assertIsNone(end_view_flat_offset(pattern,bar,region,7.5693))
        roots={'vertical':[[1002,715,1002,1228]]}
        proof=end_view_flat_offset(pattern,bar,roots,7.5693)
        self.assertAlmostEqual(proof['offset_mm_estimated'],26.555,places=3)
        self.assertEqual(end_view_flat_nominal(265,proof),{
            'nominal_mm_estimated':26.5,'reading_mode':'possible_lost_decimal'})
        self.assertEqual(end_view_flat_nominal(26.5,proof),{
            'nominal_mm_candidate':26.5,'reading_mode':'direct'})
        self.assertEqual(end_view_flat_nominal(65,proof),{})

    def test_ear_arc_requires_agreement_outside_the_fastener_bore(self):
        pattern={'center_px':[802,805.2],'central_ring_radius_px':158.2}
        hole={'center_px':[537,806],'radii_px':[24.1]}
        rays=end_view_ear_rays(pattern,hole,{'width':3183,'height':2249})
        self.assertEqual(len(rays),3)
        self.assertTrue(all(ray['radius_range_px'][0]>max(hole['radii_px']) for ray in rays))
        self.assertTrue(all(ray['toward_px'][0]<537 for ray in rays))

        def trace(ray, radii):
            return {**ray,'off_axis_ink':[{'ink_radii_px':radii} for _ in range(12)]}
        clear=[trace(rays[0],[45,46]),trace(rays[1],[44,45]),trace(rays[2],[58,59])]
        proof=end_view_ear_arc(clear,7.5693)
        self.assertEqual(proof['center_px'],[537,806])
        self.assertAlmostEqual(proof['radius_mm_estimated'],6,delta=.1)
        self.assertEqual(len(proof['sample_directions_px']),2)
        self.assertIsNone(end_view_ear_arc([trace(ray,[36,45,58]) for ray in rays],7.5693))
        self.assertIsNone(end_view_ear_arc([trace(ray,[39+9*i]) for i,ray in enumerate(rays)],7.5693))

    def test_a_transition_needs_raster_support_on_both_sides_of_the_tangency_midpoint(self):
        pattern={'center_px':[802,805.2],'outer_arc_label_evidence':{'nominal_mm_candidate':66},
                 'ear_arc_observations':[{'center_px':[537,805],'radius_px_estimated':45.5}]}
        proposals=end_view_transition_rays(pattern,{'width':3183,'height':2249},7.5693)
        self.assertEqual([row['trace']['center_px'] for row in proposals],[[521,894],[521,715]])
        proposal=proposals[1]
        clear={'ink_radii_px':[45,46]}
        broken={'ink_radii_px':[44,46]}
        stroke={**proposal['trace'],'off_axis_ink':[clear]*5+[broken]+[clear]*6}
        proof=end_view_transition_observation(proposal,stroke,7.5693)
        self.assertEqual(proof['supported_samples'],11)
        self.assertAlmostEqual(proof['radius_mm_estimated'],6,delta=.1)
        self.assertIsNone(end_view_transition_observation(
            proposal,{**stroke,'off_axis_ink':[clear]*4+[broken]*2+[clear]*6},7.5693))

    def test_concentric_cap_requires_a_matching_band_in_all_three_sections(self):
        pattern={'center_px':[802,805.2],'ear_arc_observations':[
            {'center_px':[802,542],'radius_px_estimated':45.62},
            {'center_px':[933,576],'radius_px_estimated':44.75},
            {'center_px':[537,805],'radius_px_estimated':45.5},
        ]}
        source={'width':3183,'height':2249}
        candidates=end_view_cap_rays(pattern,source)
        candidate=next(item for item in candidates if item['ear_centers_px']==[[802,542],[933,576]])
        self.assertAlmostEqual(candidate['sweep_deg'],30,delta=.5)
        samples=[{'offset_deg':angle,'ink_radii_px':[308,309]} for angle in (-5,-3,3,5)]
        traces=[{**ray,'off_axis_ink':samples} for ray in candidate['rays']]
        result=end_view_cap_observation(candidate,traces,7.5693)
        self.assertAlmostEqual(result['radius_mm_estimated'],41,delta=.3)
        self.assertEqual(result['supported_samples'],12)
        traces[1]['off_axis_ink']=[{**row,'ink_radii_px':[318]} for row in samples]
        self.assertIsNone(end_view_cap_observation(candidate,traces,7.5693))

    def test_flat_joins_require_both_curves_on_both_sides(self):
        pattern={'center_px':[802,805.2],'flat_offset_evidence':{'dimension_bar_px':[801,1221,1002]},
                 'outer_arc_label_evidence':{'nominal_mm_candidate':66}}
        guess=end_view_flat_join_rays(pattern,{'width':3183,'height':2249},7.5693)
        left,right=guess['join_points_px_estimated']
        self.assertEqual(left[0],right[0])
        self.assertAlmostEqual(left[1],655.36,places=2)
        self.assertAlmostEqual(right[1],954.64,places=2)
        traces=[{**ray,'samples':[[sum(ray['radius_range_px'])//2,2,2]]} for ray in guess['rays']]
        self.assertEqual(end_view_flat_join_observation(guess,traces)['supported_rays'],4)
        traces[3]['samples']=[[sum(traces[3]['radius_range_px'])//2,0,0]]
        self.assertIsNone(end_view_flat_join_observation(guess,traces))

    def test_end_view_gate_keeps_scope_tied_to_source_and_unique_view(self):
        source = 'a'*64
        section_box,end_box = [1249,246,1254,1149],[487,492,526,783]
        section = {**self.section,'source_sha256':source,'section_box':section_box,
                   'role_review':{**self.section['role_review'],'source_sha256':source,
                                  'view_id':'cut','box':section_box}}
        pattern = end_view_hole_circle([self.anchor,*self.holes,
            {'center_px':[934,1036],'radii_px':[24]}],section)
        pattern.update(view_box=end_box,
                       diameter_label_evidence={'source_sha256':source,'ocr_candidate_id':'d33',
                                                'nominal_mm_candidate':70,'leader_elbow_px':[537,1044]},
                       outer_arc_label_evidence={'source_sha256':source,'reference_ocr_candidate_id':'d33',
                                                 'arc_radius_px_estimated':249,'leader_elbow_px':[537,577]})
        end = {'id':'end','kind':'view','box':end_box,'reviewed':False}
        cut = {'id':'cut','kind':'section','box':section_box,'reviewed':False}
        draft = {'passport':{'views':[cut,end]}}
        record = {'source':{'sha256':source},'section_evidence':section}
        self.assertEqual(measured_end_view_id(record,draft,pattern),'end')
        self.assertFalse(end['reviewed'])
        self.assertIsNone(measured_end_view_id(record,{'passport':{'views':[cut,end,{**end,'id':'alt'}]}},pattern))
        for change in (
            {'diameter_label_evidence':{**pattern['diameter_label_evidence'],'source_sha256':'b'*64}},
            {'holes_observed':pattern['holes_observed'][:3]},
            {'central_ring_radius_px':195},
            {'outer_arc_label_evidence':{**pattern['outer_arc_label_evidence'],'arc_radius_px_estimated':265}},
            {'outer_arc_label_evidence':{**pattern['outer_arc_label_evidence'],'leader_elbow_px':[537,1044]}},
        ):
            with self.subTest(change=change):
                self.assertIsNone(measured_end_view_id(record,draft,{**pattern,**change}))
