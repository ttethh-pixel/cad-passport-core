import unittest

from drawing_web_thickness import confirm_web_thickness, web_thickness_proof


class WebThicknessTests(unittest.TestCase):
    def setUp(self):
        self.chain = {
            'role_review': {'geometry_role': 'axial_section', 'source_sha256': 'drawing', 'view_id': 'section'},
            'dimensions': [{'nominal_mm_candidate': 67, 'bar_px': [1714, 250, 2221]}],
            'px_per_mm_estimated': 507/67,
        }
        self.web = {'boundary_lines_px': [[2038, 723, 2038, 1018], [2062, 809, 2062, 1005]],
                    'spacing_mm_estimated': 3.17}
        self.stations = {'stations': [{'x_candidates_px': [2039], 'z_mm_from_left': 43, 'candidate_ids': ['a']}]}
        self.region = {'horizontal': [[2061, 860, 2221, 860]],
                       'vertical': [[2062, 809, 2062, 1005], [2220, 790, 2220, 1005]]}
        self.labels = [{'id': 'span', 'text': '21', 'angle': 0, 'box': [2129, 831, 25, 20]}]

    def test_thickness_is_station_difference_not_pixel_spacing(self):
        proof = web_thickness_proof(self.chain, self.web, self.stations, [self.region], self.labels)
        self.assertEqual(proof['thickness_mm'], 3)
        self.assertEqual(proof['stations_mm'], [43, 46])

    def test_requires_exact_web_boundary_station_and_anchored_bar(self):
        self.stations['stations'][0]['x_candidates_px'] = [2034]
        self.assertIsNone(web_thickness_proof(self.chain, self.web, self.stations, [self.region], self.labels))
        self.stations['stations'][0]['x_candidates_px'] = [2039]
        self.region['vertical'].pop()
        self.assertIsNone(web_thickness_proof(self.chain, self.web, self.stations, [self.region], self.labels))

    def test_updates_only_the_matching_provisional_thickness_and_requirement(self):
        box = [2038, 809, 24, 196]
        parameter = {'status': 'estimated', 'source': 'section_web_candidate', 'value': 3.17, 'unit': 'mm',
                     'requirement_ids': ['thickness']}
        feature = {'id': 'web', 'label': 'Перемычка', 'view_ids': ['section'], 'required': ['thickness'],
                   'parameters': {'thickness': parameter}}
        view = {'id': 'section', 'kind': 'section', 'box': [1700, 200, 550, 900]}
        record = {'source': {'sha256': 'drawing'},
                  'section_evidence': {'role_review': {**self.chain['role_review'], 'box': view['box']}},
                  'preliminary_draft': {'source_sha256': 'drawing', 'draft': {'features': [feature]}}}
        requirement = {'id': 'thickness', 'feature_id': 'web', 'box': box, 'expected_value': 3.17}
        unrelated = {'box': box, 'question': 'Положение канала не подтверждено.'}
        draft = {'features': [feature], 'passport': {'views': [view], 'source_requirements': [requirement],
                 'gaps': [{'box': box, 'question': 'Фактическая толщина перемычки не подтверждена.'}, unrelated]}}
        proof = web_thickness_proof(self.chain, self.web, self.stations, [self.region], self.labels)
        self.assertIsNone(confirm_web_thickness(record, draft, {**proof, 'source_sha256': 'other'}))
        self.assertEqual(confirm_web_thickness(record, draft, proof), 'web.thickness')
        self.assertEqual((parameter['status'], parameter['value'], requirement['expected_value']), ('derived', 3, 3))
        self.assertEqual(draft['passport']['gaps'], [unrelated])