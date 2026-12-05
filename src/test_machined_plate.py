import unittest

from machined_plate import machined_plate_checks, parse_machined_plate


PROMPT = (
    'На плите 80×50×12 с низом Z=0 сделай сверху: '
    '(15,15) сквозное Ø6 с цековкой Ø10×3; (40,15) сквозное Ø6 с зенковкой Ø12×90°; '
    '(65,15) глухое резьбовое M6×1 длиной 6 с подготовительным отверстием Ø5 глубиной 9. '
    'Резьбу задай нативным обозначением.'
)


class MachinedPlateTests(unittest.TestCase):
    def test_reuses_the_requested_heights_and_limits(self):
        spec = parse_machined_plate(PROMPT.replace('Z=0','Z=2').replace('80×50×12','90×50×14'))
        self.assertEqual((spec.bottom,spec.top),(2,16))
        before = machined_plate_checks(spec,threaded=False)
        after = machined_plate_checks(spec,threaded=True)
        self.assertEqual(before[-1]['checks'][0]['expected']['z_span_mm'],[7,16])
        self.assertEqual(after[-1]['checks'][1]['expected']['z_span_mm'],[10,16])
        self.assertEqual(after[-1]['checks'][1]['kind'],'thread_z')
        self.assertAlmostEqual(spec.sink_bottom,13)

    def test_rejects_intersecting_or_impossible_holes(self):
        self.assertIsNone(parse_machined_plate(PROMPT.replace('(40,15)','(15,15)')))
        self.assertIsNone(parse_machined_plate(PROMPT.replace('длиной 6','длиной 10')))
        self.assertIsNone(parse_machined_plate(PROMPT.replace('Ø10×3','Ø10×12')))
        self.assertIsNone(parse_machined_plate(PROMPT+' Добавь паз.'))
