import copy
import unittest

from drawing_feature_evidence import drawing_circle_evidence, drawing_draft_evidence, drawing_feature_evidence


class DrawingFeatureEvidenceTests(unittest.TestCase):
    def test_circles_merge_only_matching_centers_and_keep_ocr_as_proximity(self):
        crops = [{'box':[0,0,150,100],'circles':[
            {'center_px':[51,51],'radius_px':26}, {'center_px':[52,50],'radius_px':15},
            {'center_px':[53,50],'radius_px':27}, {'center_px':[85,50],'radius_px':10},
            {'center_px':[300,20],'radius_px':15},
        ]}]
        ocr = {'candidates':[{'id':'d1','text':'Ø22','box':[20,47,9,5]},
                             {'id':'d2','text':'44','box':[18,44,7,6]}]}
        result=drawing_circle_evidence(crops,ocr)
        self.assertEqual(result,[{'center_px':[51,51],'radii_px':[15,26],'nearby_ocr_ids':['d1']},
                                 {'center_px':[85,50],'radii_px':[10]}])

    def test_rectangle_and_ocr_proximity_return_exact_anchors_without_review(self):
        view = {'role': 'front', 'box': [10, 10, 100, 90], 'region_ids': ['r10'], 'reviewed': True}
        strokes = [{'box': view['box'], 'horizontal': [[20, 30, 80, 30], [80, 60, 20, 60]],
                    'vertical': [[20, 30, 20, 60], [80, 30, 80, 60]]}]
        ocr = [{'id': 'd1', 'box': [43, 22, 10, 5], 'text': '70'},
               {'id': 'd2', 'box': [95, 85, 5, 5], 'text': '30'}]
        original = copy.deepcopy((view, strokes, ocr))
        result = drawing_feature_evidence([view], strokes, ocr)
        self.assertEqual(original, (view, strokes, ocr))
        self.assertFalse(result['views'][0]['reviewed'])
        self.assertEqual(4, len(result['anchors']))
        rectangle, = [o for o in result['observations'] if o['kind'] == 'rectangle']
        self.assertEqual([[20, 30], [80, 30], [80, 60], [20, 60]], rectangle['points_px'])
        self.assertFalse(rectangle['reviewed'])
        anchors = {a['id']: a['segment_px'] for a in result['anchors']}
        self.assertEqual({(20, 30, 80, 30), (20, 60, 80, 60), (20, 30, 20, 60), (80, 30, 80, 60)},
                         {tuple(segment) for segment in anchors.values()})
        link, = result['ocr_links']
        self.assertEqual('d1', link['candidate_id'])
        self.assertEqual([43, 22, 10, 5], link['source_box'])
        self.assertEqual('label_near_two_ended_stroke', link['relation'])
        self.assertEqual([20, 30, 80, 30], anchors[link['anchor_ids'][0]])
        self.assertEqual(3, len(link['anchor_ids']))
        self.assertFalse(link['reviewed'])
        self.assertNotIn('value', link)
        self.assertEqual(result, drawing_feature_evidence([view], [{
            **strokes[0], 'horizontal': list(reversed(strokes[0]['horizontal'])),
            'vertical': list(reversed(strokes[0]['vertical'])),
        }], list(reversed(ocr))))

    def test_draft_input_scopes_ocr_to_trace_and_keeps_candidate_identity(self):
        view = {'role':'front','box':[10,10,100,90],'region_ids':['r10']}
        strokes = [{'box':view['box'],'horizontal':[[20,30,80,30],[20,60,80,60]],
                    'vertical':[[20,30,20,60],[80,30,80,60]]}]
        bound = {'id':'d1','box':[43,22,10,5],'text':'70'}
        unrelated = {'id':'d2','box':[95,85,5,5],'text':'30'}
        original = {'candidates':[bound,unrelated]}
        result = drawing_draft_evidence([view],strokes,original)
        self.assertEqual(result['ocr'],{
            'candidates':[bound],'scoped_to_traces':True,'original_candidate_count':2,
        })
        self.assertEqual(original['candidates'],[bound,unrelated])
        trace, = result['raster_feature_evidence']
        self.assertEqual(trace['view_role'],'front')
        self.assertFalse(trace['reviewed'])
        self.assertEqual(drawing_draft_evidence([view],[],original),{})

    def test_opposite_facing_open_step_and_tolerated_endpoint_gap(self):
        view = {'role': 'side', 'box': [0, 0, 90, 80], 'region_ids': ['r2']}
        strokes = [{'box': view['box'], 'horizontal': [[15, 20, 44, 20], [45, 40, 80, 40]],
                    'vertical': [[45, 20, 45, 40]]}]
        result = drawing_feature_evidence([view], strokes, [])
        step, = [o for o in result['observations'] if o['kind'] == 'open_step']
        self.assertEqual([[15, 20], [45, 20], [45, 40], [80, 40]], step['points_px'])
        self.assertEqual(3, len(step['anchor_ids']))
        self.assertEqual(2, len([o for o in result['observations'] if o['kind'] == 'junction']))
        self.assertFalse(any(o['kind'] == 'rectangle' for o in result['observations']))

    def test_same_facing_ends_and_labels_without_two_supports_do_not_create_patterns(self):
        view = {'role': 'top', 'box': [0, 0, 90, 80], 'region_ids': ['r3']}
        strokes = [{'box': view['box'], 'horizontal': [[15, 20, 45, 20], [15, 40, 45, 40]],
                    'vertical': [[45, 20, 45, 40], [12, 24, 12, 40]]}]
        ocr = [{'id': 'd1', 'box': [19, 13, 5, 5]}]
        result = drawing_feature_evidence([view], strokes, ocr)
        self.assertTrue(result['observations'])
        self.assertFalse(any(o['kind'] in ('rectangle', 'open_step') for o in result['observations']))
        self.assertEqual([], result['ocr_links'])

    def test_ignores_foreign_and_invalid_crops_and_caps_views(self):
        views = [{'role': 'front', 'box': [i * 100, 0, 90, 90], 'region_ids': ['r' + str(i)]}
                 for i in range(8)]
        strokes = [{'box': [95, 0, 10, 50], 'horizontal': [[95, 20, 104, 20]],
                    'vertical': [[99, 12, 99, 45]]},
                   {'box': views[0]['box'], 'horizontal': [[False, 10, 20, 10], [3, 10, 90, 10]],
                    'vertical': [[4, 0, 5, 20]]}]
        result = drawing_feature_evidence(views, strokes, [{'id': 'd1', 'box': [0, 0, float('inf'), 1]}])
        self.assertEqual(6, len(result['views']))
        self.assertEqual([], result['anchors'])
        self.assertEqual([], result['observations'])
        self.assertEqual([], result['ocr_links'])


if __name__ == '__main__':
    unittest.main()