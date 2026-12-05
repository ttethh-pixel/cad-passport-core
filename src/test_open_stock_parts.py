import unittest

from open_stock_parts import parse_fork, parse_housing


class OpenStockPartsTests(unittest.TestCase):
    housing = ('Сделай короб 80×60×30, низ Z=0, стенки 4, дно 5 и две бобышки Ø10 '
               'высотой 12 от дна в точках (15,15) и (65,45).')
    fork = ('Построй вилку из блока 60×36×30 с низом Z=5 и началом XY=(10,20). '
            'Вырежи зазор Y=32…44 от X=28 до торца X=70 на всю высоту. '
            'Просверли обе губки Ø10 по Y при X=55, Z=20.')

    def test_rejects_boss_overlapping_the_wall_or_other_boss(self):
        self.assertEqual(parse_housing(self.housing)[-1], ((15,15), (65,45)))
        for invalid in ('(5,15)', '(66,45)'):
            with self.subTest(invalid=invalid):
                with self.assertRaisesRegex(RuntimeError, 'положение бобышек'):
                    parse_housing(self.housing.replace('(15,15)', invalid))

    def test_fork_uses_world_coordinates_for_the_void_and_bore(self):
        self.assertEqual(parse_fork(self.fork), ((10,20,5), (70,56,35), (32,44,28), (10,55,20)))
        for pair in [('X=70','X=60'), ('X=55','X=30'), ('Y=32…44','Y=32…56')]:
            with self.subTest(pair=pair):
                with self.assertRaisesRegex(RuntimeError, 'толщину губок'):
                    parse_fork(self.fork.replace(*pair))

    def test_combined_request_goes_through_normal_planning(self):
        self.assertIsNone(parse_fork(self.fork + ' Построй чертёж.'))
        self.assertIsNone(parse_housing(self.housing + ' Добавь крышку.'))
