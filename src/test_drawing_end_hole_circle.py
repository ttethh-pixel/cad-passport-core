import unittest

from drawing_end_hole_circle import end_view_hole_circle, measured_end_view_id, symmetric_hole_search_windows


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
