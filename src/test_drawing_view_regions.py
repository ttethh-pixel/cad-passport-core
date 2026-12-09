import copy
import unittest

from drawing_view_regions import (DRAWING_VIEW_ROLES, drawing_region_candidates, parse_drawing_region_roles,
                                  grouped_draft_views, persisted_section_hypothesis,
                                  prefer_section_with_raster_support)


class DrawingViewRegionsTests(unittest.TestCase):
    def test_reuses_exact_saved_section_without_promoting_its_review_status(self):
        sha = '1'*64
        box = [20,30,120,110]
        view = {'id':'view_1','label':'А–А','kind':'section','box':box,'reviewed':False}
        record = {'source':{'width':240,'height':160,'sha256':sha},
                  'section_evidence':{'source_sha256':sha,'section_box':box,'paired_diameters':[{}]},
                  'preliminary_draft':{'source_sha256':sha,'draft':{'passport':{'views':[view]}}}}
        regions = [{'id':'section','box':box},{'id':'end','box':[150,30,70,110]}]
        fixed = persisted_section_hypothesis(record,regions)
        self.assertFalse(fixed['reviewed'])
        drafts = grouped_draft_views([{'role':'front','box':regions[1]['box']},fixed])
        self.assertEqual([(row['i'],row['k'],row['r']) for row in drafts],
                         [('view_2','view',False),('view_1','section',False)])
        self.assertEqual(drafts[1]['l'],'А–А')
        end = {**regions[1],'strokes':{'parallel_diagonal_runs':[4,5]},
               'circle_groups_px':[{'radii_px':[26,30]}]}
        extra_section = {'role':'section','box':end['box'],'reviewed':False}
        self.assertEqual(prefer_section_with_raster_support([fixed,extra_section],[end]),
                         [fixed,{**extra_section,'role':'unknown'}])
        real_cut = {**end,'strokes':{'parallel_diagonal_runs':[4,36]}}
        self.assertEqual(prefer_section_with_raster_support([fixed,extra_section],[real_cut]),
                         [fixed,extra_section])
        self.assertIsNone(persisted_section_hypothesis(record,regions[1:]))
        record['section_evidence']['source_sha256'] = '2'*64
        self.assertIsNone(persisted_section_hypothesis(record,regions))

    def test_returns_largest_distinct_pixel_boxes_and_stable_opaque_ids(self):
        boxes = [[10 * i, 10, 10 + i, 20] for i in range(8)]
        record = {'source': {
            'width': 110, 'height': 70, 'name': 'front.jpg',
            'layout_candidates': [*boxes, boxes[-1], [-1, 0, 3, 3], [False, 0, 4, 4],
                                  [109, 0, 3, 3], [2, 3, 0, 4], [1.2, 2, 4, 4]],
        }}
        original = copy.deepcopy(record)
        regions = drawing_region_candidates(record)
        self.assertEqual(list(reversed(boxes[2:])), [row['box'] for row in regions])
        self.assertEqual(6, len({row['id'] for row in regions}))
        self.assertEqual(original, record)
        record['source']['name'] = 'side.jpg'
        record['source']['layout_candidates'].reverse()
        self.assertEqual(regions, drawing_region_candidates(record))
        self.assertEqual([], drawing_region_candidates({'source': {'width': 10, 'height': 10}}))

    def test_ocr_and_strokes_are_spatially_filtered_bounded_and_copied(self):
        box = [20, 20, 90, 70]
        record = {
            'source': {'width': 200, 'height': 150, 'layout_candidates': [box]},
            'ocr': {'candidates': [
                {'id': 'far', 'text': 'unrelated', 'box': [170, 120, 20, 10]},
                {'id': 'above', 'text': '  A  A  ', 'box': [60, 10, 10, 5]},
                {'id': 'one', 'text': 'Ø' + '1' * 90, 'box': [30.5, 32.5, 8, 6]},
                {'id': 'two', 'text': '2', 'box': [31, 39, 8, 6]},
                {'id': 'three', 'text': '3', 'box': [31, 45, 8, 6]},
                {'id': 'four', 'text': '4', 'box': [31, 52, 8, 6]},
                {'id': 'five', 'text': '5', 'box': [31, 58, 8, 6]},
                {'id': 'invalid', 'text': '99', 'box': [100, 100, float('inf'), 6]},
            ]},
        }
        lines = [{'box': box,
                  'horizontal': [[20, 22, 90, 22], [20, 23, 109, 23], [20, 24, 98, 24],
                                 [20, 25, 49, 25], [20, 21, 110, 21], [20, 26, 80, 28]],
                  'vertical': [[28, 20, 28, 89], [31, 20, 34, 89]]}]
        row, = drawing_region_candidates(record, lines)
        self.assertEqual(['one', 'two', 'three', 'four'], [item['id'] for item in row['ocr']])
        self.assertEqual(40, len(row['ocr'][0]['text']))
        self.assertEqual([30.5, 32.5, 8, 6], row['ocr'][0]['box'])
        self.assertEqual({'horizontal': [[20, 23, 109, 23], [20, 24, 98, 24], [20, 22, 90, 22]],
                          'vertical': [[28, 20, 28, 89]]}, row['strokes'])
        row['box'][0] = row['ocr'][0]['box'][0] = row['strokes']['horizontal'][0][0] = 9
        self.assertEqual(20, box[0])
        self.assertEqual(30.5, record['ocr']['candidates'][2]['box'][0])
        self.assertEqual(20, lines[0]['horizontal'][1][0])
        self.assertNotIn('strokes', drawing_region_candidates(record, [])[0])

    def test_passes_parallel_diagonal_evidence_without_reviewing_the_region(self):
        box = [15, 15, 100, 100]
        record = {'source': {'width':150, 'height':150, 'layout_candidates':[box]}}
        scores = [96, 11]
        region, = drawing_region_candidates(record,[{'box':box,'parallel_diagonal_runs':scores}])
        self.assertEqual(scores,region['strokes']['parallel_diagonal_runs'])
        region['strokes']['parallel_diagonal_runs'][0]=0
        self.assertEqual([96,11],scores)
        proposal={'views':[{'role':'section','region_ids':[region['id']]}]}
        self.assertFalse(parse_drawing_region_roles(proposal,[region])[0]['reviewed'])
        for invalid in ([1], [True,1], [300, 10], [11, -1]):
            rejected, = drawing_region_candidates(record,[{'box':box,'parallel_diagonal_runs':invalid}])
            self.assertNotIn('strokes',rejected)

    def test_reconciles_ring_and_hatch_evidence_without_approving_the_views(self):
        cut = {'id':'cut','box':[10,15,200,120],'strokes':{
            'parallel_diagonal_runs':[81,9],'horizontal':[[20,48,192,48]],'vertical':[[54,36,54,122]],
        }}
        end = {'id':'end','box':[250,20,100,110],'strokes':{'parallel_diagonal_runs':[0,0]},
               'circle_groups_px':[{'center_px':[300,65],'radii_px':[25,33]}]}
        regions = [cut,end]
        proposed = parse_drawing_region_roles({'views':[
            {'role':'front','region_ids':['cut']},{'role':'section','region_ids':['end']},
        ]},regions)
        result=prefer_section_with_raster_support(proposed,regions)
        self.assertEqual(['section','unknown'],[view['role'] for view in result])
        self.assertEqual([view['box'] for view in proposed],[view['box'] for view in result])
        self.assertTrue(all(view['reviewed'] is False for view in result))
        self.assertEqual(['front','section'],[view['role'] for view in proposed])
        for counts in ([31,0],[50,40]):
            balanced={**cut,'strokes':{**cut['strokes'],'parallel_diagonal_runs':counts}}
            self.assertEqual(proposed,prefer_section_with_raster_support(proposed,[balanced,end]))
        self.assertEqual(proposed,prefer_section_with_raster_support(proposed,[cut,{**end,'circle_groups_px':[]}]))

    def test_includes_only_whole_circle_groups_inside_each_source_view(self):
        record = {'source': {'width': 250, 'height': 200,
                             'layout_candidates': [[10, 20, 100, 110], [130, 20, 102, 110]]}}
        circles = [
            {'center_px': [45, 70], 'radii_px': [12, 25]},
            {'center_px': [104, 80], 'radii_px': [12]},
            {'center_px': [162, 75], 'radii_px': [19]},
        ]
        regions = {row['box'][0]:row for row in drawing_region_candidates(record,circles=circles)}
        self.assertEqual([circles[0]],regions[10]['circle_groups_px'])
        self.assertEqual([circles[2]],regions[130]['circle_groups_px'])
        regions[10]['circle_groups_px'][0]['radii_px'].append(99)
        self.assertEqual([12,25],circles[0]['radii_px'])

    def test_keeps_nearby_label_when_region_has_space(self):
        record = {'source': {'width': 200, 'height': 200, 'layout_candidates': [[20, 20, 80, 80]]},
                  'ocr': {'candidates': [{'id': 'label', 'text': '  А–А  ', 'box': [30, 10, 8, 6]}]}}
        self.assertEqual([{'id': 'label', 'text': 'А–А', 'box': [30, 10, 8, 6]}],
                         drawing_region_candidates(record)[0]['ocr'])

    def test_role_parser_preserves_ids_uses_source_bounds_and_never_marks_reviewed(self):
        regions = [{'id': 'r777', 'box': [30, 40, 50, 60]},
                   {'id': 'rf00', 'box': [20, 45, 15, 20]},
                   {'id': 'r9', 'box': [100, 41, 40, 45]}]
        proposal = {'views': [{'role': 'front', 'region_ids': ['r777', 'rf00']},
                              {'role': 'unknown', 'region_ids': ['r9']}]}
        result = parse_drawing_region_roles(proposal, regions)
        self.assertEqual([{'role': 'front', 'region_ids': ['r777', 'rf00'], 'box': [20, 40, 60, 60],
                           'reviewed': False},
                          {'role': 'unknown', 'region_ids': ['r9'], 'box': [100, 41, 40, 45],
                           'reviewed': False}], result)
        result[0]['region_ids'].append('new')
        result[1]['box'][0] = 0
        self.assertEqual(['r777', 'rf00'], proposal['views'][0]['region_ids'])
        self.assertEqual([100, 41, 40, 45], regions[-1]['box'])

    def test_invalid_proposals_fail_as_a_whole(self):
        regions = [{'id': 'r1', 'box': [20, 30, 40, 50]}, {'id': 'r2', 'box': [60, 70, 80, 90]}]
        front = {'role': 'front', 'region_ids': ['r1']}
        for proposal in (None, [], {'views': []}, {'views': [front], 'reviewed': True},
                         {'views': [{**front, 'role': 'made-up'}]},
                         {'views': [{**front, 'region_ids': ['r3']}]},
                         {'views': [{**front, 'region_ids': [['r1']]}]},
                         {'views': [{**front, 'region_ids': ['r1', 'r1']}]},
                         {'views': [front, {'role': 'top', 'region_ids': ['r1']}]},
                         {'views': [{**front, 'box': [0, 0, 1, 1]}]},
                         {'views': [{**front, 'reviewed': True}]}):
            with self.subTest(proposal=proposal):
                self.assertIsNone(parse_drawing_region_roles(proposal, regions))
        self.assertIsNone(parse_drawing_region_roles({'views': [front]}, [*regions, regions[0]]))
        for role in DRAWING_VIEW_ROLES:
            self.assertIsNotNone(parse_drawing_region_roles({'views': [{**front, 'role': role}]}, regions))


if __name__ == '__main__':
    unittest.main()