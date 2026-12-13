"""Integration tests on the complete fixture. All exclusions are in memory."""
import unittest
from pathlib import Path
from pdm import scan, build, rank

ROOT = Path('D:/PDM')
PRESS = 'Ручной пресс'
AXIS = '00.00.06 Ось'
DIE = '00.00.07 Матрица'


def press(files):
    return next(p for p in build(files)['products'] if p['product'] == PRESS)


def items(files):
    return {item['code']: item for item in press(files)['items']}


def omit(files, *stems, formats=('grb', 'png', 'step')):
    return {k:v for k,v in files.items() if not (Path(k).stem in stems and Path(k).suffix[1:] in formats)}


def image(i):
    return ROOT / '_Стенд' / 'Входные данные' / f'A0{i}' / 'input.png'


class TestFixture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = scan(ROOT)
        cls.parts = omit(cls.files, PRESS+' СБ', formats=('grb','step'))

    def test_s01(self):
        # Исходный набор из 133 файлов можно дополнить библиотекой деталей.
        common = [p for p in self.files if p.startswith(('Проекты/Общие детали/', 'Архив/Общие детали/'))]
        self.assertEqual(len(self.files) - len(common), 133)
        if common:
            self.assertEqual(len(common), 510)
        documents = {p:h for p,h in self.files.items() if p.endswith('.pdf')}
        for i, name in enumerate((PRESS, 'Клапан проходной', 'Плоскогубцы'), 1):
            for source, files in [('Проекты', self.files), ('Архив', documents)]:
                with self.subTest(product=name, source=source):
                    scores = rank(image(i), ROOT, files)
                    self.assertEqual(scores[0]['product'], name)
                    self.assertTrue(scores[0]['sheet'].startswith(source+'/'))
        valve = build(self.files)['products'][1]
        self.assertEqual([r['code'] for r in valve['items'] if r['action']=='check_link'], ['D102','D111'])

    def test_s02(self):
        self.assertEqual(press(self.parts)['expected'], 13)
        self.assertEqual(items(self.parts)['S101']['qty'], 2)
        self.assertTrue(all(r['action']=='check_native' for r in items(self.parts).values()))

    def test_s03(self):
        self.assertEqual(items(omit(self.parts, AXIS, formats=('grb',)))['D110']['action'], 'check_step')

    def test_s04_s05(self):
        for names in [(AXIS,), (AXIS,DIE)]:
            rows = items(omit(self.parts, *names))
            self.assertEqual(sum(r['action']=='read_sheet' for r in rows.values()),len(names))
            self.assertEqual(rows['D110']['sheets'], ['Архив/Ручной пресс/Чертежи/'+AXIS+'.pdf'])

    def test_s06(self):
        rows = items(omit(self.parts, AXIS, DIE, formats=('png','pdf')))
        for code in ('D110','D127'):
            self.assertEqual(rows[code]['sheets'], [])
            self.assertEqual(rows[code]['action'], 'check_native')

    def test_s07(self):
        files = omit(self.parts, AXIS)
        files['Проекты/НПК-3/Заимствованные/Модели/'+AXIS+'.grb'] = self.files[items(self.parts)['D110']['native'][0]]
        self.assertEqual(items(files)['D110']['action'], 'verify_borrow')

    def test_s08(self):
        files = {p:h for p,h in self.files.items() if PRESS not in p or p.endswith('.pdf')}
        self.assertEqual(rank(image(1),ROOT,files)[0]['product'], PRESS)
        self.assertEqual(len(press(files)['documents']),9)
        self.assertEqual(sum(r['qty'] for r in items(files).values() if r['action']=='request_library'),6)

    def test_stale(self):
        files = dict(self.files)
        files[press(files)['sources'][0]] = 'changed'
        self.assertEqual(press(files)['status'], 'review_spec')
        self.assertFalse(items(files))


if __name__ == '__main__':
    unittest.main()
