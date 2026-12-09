import json
import math
import unittest
from pathlib import Path
from unittest.mock import patch

from support_build import parse_support_prompt, support_passport_checks, verify_support


class SupportPassportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        evidence = Path(__file__).resolve().parents[1] / 'docs' / 'SUPPORT-BUILD-CHAT-EVIDENCE.json'
        cls.prompt = json.loads(evidence.read_text(encoding='utf-8'))['prompt']

    def test_read_dimensions_from_two_different_valid_passports(self):
        baseline = parse_support_prompt(self.prompt)
        self.assertIsNotNone(baseline)
        self.assertEqual(baseline.geometry['base_xyz_mm'], [120, 70, 30])
        self.assertEqual(baseline.geometry['notch_xy_mm'], [15, 30])
        self.assertEqual(baseline.geometry['slot_width_mm'], 20)
        changed = (self.prompt.replace('120 × 70 × 30', '124 × 76 × 30')
                   .replace('X=−60 и +60', 'X=−62 и +62')
                   .replace('глубина 15 внутрь', 'глубина 17 внутрь')
                   .replace('Ширина 20 по X, симметрично от −10 до +10',
                            'Ширина 22 по X, симметрично от −11 до +11'))
        adjusted = parse_support_prompt(changed)
        self.assertIsNotNone(adjusted)
        self.assertEqual(adjusted.geometry['base_xyz_mm'], [124, 76, 30])
        self.assertEqual(adjusted.geometry['notch_xy_mm'], [17, 30])
        self.assertEqual(adjusted.geometry['slot_width_mm'], 22)

    def test_does_not_claim_unrecognized_or_inconsistent_requirements(self):
        self.assertIsNone(parse_support_prompt(self.prompt + '\n- Добавь дополнительное отверстие.'))
        self.assertIsNone(parse_support_prompt(self.prompt.replace('X=−60 и +60', 'X=−58 и +61')))

    def test_saved_support_has_native_evidence_for_every_feature(self):
        spec = parse_support_prompt(self.prompt)
        by_id = {row['feature_id']:row['checks'] for row in support_passport_checks(spec)}
        self.assertEqual(set(by_id),{'base','notches','tower','ribs','slot','channel'})
        self.assertTrue(all(0 < len(rows) <= 8 for rows in by_id.values()))
        self.assertEqual(len(by_id['notches']),8)
        self.assertEqual([row['expected']['z_span_mm'] for row in by_id['channel'][:2]],[[0,50],[50,100]])
        self.assertTrue(all(row['expected']['void_below'] and row['expected']['void_above']
                            for row in by_id['channel'][:2]))
        self.assertAlmostEqual(by_id['slot'][0]['expected']['max_mm'][1],-math.sqrt(125))

    def test_support_checks_features_when_legacy_api_has_no_volume(self):
        spec = parse_support_prompt(self.prompt)
        measurement = {'valid':True, 'body_count':1, 'volume_mm3':None}
        with patch('support_build._verify', return_value={'bounds':True,'through_bore':True}):
            result = verify_support(spec, measurement, [], False)
            self.assertEqual(result['volume_status'],'unavailable')
            self.assertTrue(all(feature['status']=='checks_passed' for feature in result['features']))
            for capability in (None, True):
                with self.assertRaisesRegex(RuntimeError,'volume'):
                    verify_support(spec, measurement, [], capability)
            with self.assertRaisesRegex(RuntimeError,'volume'):
                verify_support(spec, {**measurement,'volume_mm3':1}, [], False)

        with patch('support_build._verify', return_value={'bounds':True,'through_bore':False}):
            with self.assertRaisesRegex(RuntimeError,'through_bore'):
                verify_support(spec, measurement, [], False)
