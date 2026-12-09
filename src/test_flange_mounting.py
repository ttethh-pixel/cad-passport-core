import copy
import unittest

from drawing_flange_mounting import match_focused_mounting_diameter, mounting_diameter_bar
from passport_mounting_roles import reclassify_mounting_facts


class MountingEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.mark = {
            'nominal_mm': 6.5, 'projection_center_y_px': 115,
            'candidate': {'angle': 90, 'box': [40, 141, 15, 25]},
        }

    def test_bar_requires_both_extensions_and_matching_spacing(self):
        region = {
            'horizontal': [[0, 102, 60, 102], [0, 128, 60, 128]],
            'vertical': [[55, 90, 55, 143]],
        }
        self.assertEqual(mounting_diameter_bar(self.mark, region, 4), {
            'bar_px': [55, 102, 128], 'diameter_mm_estimated': 6.5,
        })
        self.assertIsNone(mounting_diameter_bar(self.mark, {**region, 'truncated': True}, 4))
        self.assertIsNone(mounting_diameter_bar(self.mark, {**region, 'horizontal': region['horizontal'][:1]}, 4))

    def test_focused_ocr_requires_unique_decimal_at_original_mark(self):
        label = {**self.mark['candidate'], 'text': 'Ф6,5'}
        wrong = [{**label, 'text': 'Ф65'}, {**label, 'angle': 270},
                 {**label, 'box': [44, 141, 15, 25]}]
        self.assertEqual(match_focused_mounting_diameter(self.mark, [*wrong, label]), label)
        self.assertIsNone(match_focused_mounting_diameter(self.mark, wrong))
        self.assertIsNone(match_focused_mounting_diameter(self.mark, [label, label]))


class MountingPassportTests(unittest.TestCase):
    def setUp(self):
        self.feature = {
            'id': 'suspected_channel', 'label': 'Поперечный канал Ø65', 'view_ids': ['section'],
            'required': ['diameter', 'position'],
            'parameters': {
                'diameter': {'locator': 'decimal', 'value': 65, 'status': 'estimated',
                             'source': 'ocr', 'requirement_ids': ['d']},
                'position': {'status': 'estimated', 'source': 'ocr', 'requirement_ids': ['p']},
            },
        }
        self.record = {
            'source': {'sha256': 'source'}, 'body': {'candidate_ids': ['decimal'], 'features': []},
            'ocr': {'candidates': [{'id': 'decimal'}]},
            'preliminary_draft': {'source_sha256': 'source', 'draft': {'features': [copy.deepcopy(self.feature)]}},
        }
        self.draft = {'features': [self.feature], 'passport': {
            'steps': [{'feature_ids': ['suspected_channel']}],
            'source_requirements': [
                {'id': 'd', 'feature_id': 'suspected_channel', 'expected_value': 65},
                {'id': 'p', 'feature_id': 'suspected_channel'},
            ],
            'gaps': [{'question': 'Осевое положение канала Ø65 не подтверждено.'}],
        }}
        self.pattern = {
            'view_box': [3, 4, 100, 100], 'holes_observed': [0, 1, 2, 3, 4],
            'diameter_label_evidence': {'source_sha256': 'source', 'ocr_candidate_id': 'pitch',
                                        'nominal_mm_candidate': 70, 'label_box': [0, 0, 20, 20]},
            'mounting_diameter_evidence': {'source_sha256': 'source', 'misread_candidate_id': 'decimal',
                                           'nominal_mm_candidate': 6.5, 'hole_count_observed': 3,
                                           'focused_box': [50, 60, 10, 12]},
        }

    def test_corrects_role_and_diameter_but_leaves_placement_open(self):
        self.assertEqual(reclassify_mounting_facts(self.record, self.draft, 'end', self.pattern),
                         ['suspected_channel'])
        self.assertEqual(self.feature['label'], 'Крепёжные отверстия Ø6,5')
        params = self.feature['parameters']
        self.assertEqual(params['diameter']['value'], 6.5)
        self.assertNotIn('candidate_ids', params['diameter'])
        self.assertEqual(params['observed_hole_count']['value'], 3)
        self.assertNotIn('value', params['placement'])
        self.assertEqual(self.record['body']['features'], [])
        self.assertEqual(len(self.draft['passport']['gaps']), 1)
        self.assertIn('к базе', self.draft['passport']['gaps'][0]['question'])

    def test_rejects_another_image_or_shared_construction_step(self):
        prior = copy.deepcopy(self.draft)
        self.pattern['mounting_diameter_evidence']['source_sha256'] = 'other'
        self.assertEqual(reclassify_mounting_facts(self.record, self.draft, 'end', self.pattern), [])
        self.assertEqual(self.draft, prior)
        self.pattern['mounting_diameter_evidence']['source_sha256'] = 'source'
        self.draft['passport']['steps'][0]['feature_ids'].append('another_feature')
        prior = copy.deepcopy(self.draft)
        self.assertEqual(reclassify_mounting_facts(self.record, self.draft, 'end', self.pattern), [])
        self.assertEqual(self.draft, prior)
