import json
import unittest
from pathlib import Path

from support_build import parse_support_prompt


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
