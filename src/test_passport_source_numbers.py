import unittest

from passport_source_numbers import (
    UNKNOWN_SOURCE_NUMBER,
    parse_source_number_selection,
    source_number_candidates,
    source_number_selection_schema,
)


class PassportSourceNumberTests(unittest.TestCase):
    def test_literal_reference_keeps_sign_decimal_unit_and_exact_offsets(self):
        text = 'Глубина −8,5 мм, ширина 16 mm; отверстие Ø28мм. Второе Ø28 мм.'
        result = source_number_candidates(text)
        self.assertEqual([(row['id'],row['literal'],row['value']) for row in result],
                         [('n1','−8,5',-8.5),('n2','16',16),('n3','28',28),('n4','28',28)])
        self.assertEqual(result, source_number_candidates(text))
        for row in result:
            start,end = row['span']
            quote_start,quote_end = row['quote_span']
            self.assertEqual(text[start:end],row['literal'])
            self.assertEqual(text[quote_start:quote_end],row['quote'])
            self.assertLessEqual(quote_start,start)
            self.assertGreaterEqual(quote_end,end)
            self.assertEqual(row['unit'],'mm')
            self.assertEqual(row['unit_source'],'adjacent')
            self.assertNotIn('confirmed',row)
        self.assertNotEqual(result[2]['span'],result[3]['span'])

    def test_unqualified_numbers_require_declared_or_independently_reviewed_unit(self):
        text = 'Все размеры в мм. Стойка Ø42, высота 62; ось X=70, Y=0. Два Ø10 мм.'
        self.assertEqual([row['value'] for row in source_number_candidates(text)],[10])
        declared = source_number_candidates(text,allow_global_mm=True)
        self.assertEqual([row['value'] for row in declared],[42,62,70,0,10])
        self.assertEqual([row['unit_source'] for row in declared],['declared']*4+['adjacent'])
        self.assertEqual(source_number_candidates('Ширина 16.',allow_global_mm=True),[])
        self.assertEqual(source_number_candidates('Не все размеры в мм. Ширина 16.',allow_global_mm=True),[])
        reviewed = source_number_candidates('Ширина 16, высота 15.',reviewed_unit='mm')
        self.assertEqual([row['value'] for row in reviewed],[16,15])
        self.assertTrue(all(row['unit_source']=='reviewed' for row in reviewed))
        with self.assertRaisesRegex(ValueError,'Reviewed source unit'):
            source_number_candidates('Ширина 16.',reviewed_unit='cm')

    def test_rejects_non_length_units_identifiers_and_incomplete_number_fragments(self):
        text = ('Метки A3, 4 шт, площадь 9 мм², ёмкость 11 mm3, угол 30°; 10 см; '
                '2/3 мм; 1e3 мм; допуск ±0,2 мм; X=− 6 мм; ширина 12.5 мм.')
        self.assertEqual([row['value'] for row in source_number_candidates(text)],[12.5])
        self.assertEqual([row['value'] for row in source_number_candidates(text,reviewed_unit='mm')],[12.5])
        text = 'Ширина 10,0000000000000001 мм. Высота 10,0001 мм.'
        self.assertEqual([row['value'] for row in source_number_candidates(text)],[10.0001])

    def test_selection_schema_and_parser_allow_only_references(self):
        rows = source_number_candidates('Ширина 16 мм, высота 15 мм, низ 7 мм.')
        slots = {'width':'Ширина канала', 'height':'Высота канала', 'floor':'Отметка дна'}
        schema = source_number_selection_schema(slots,rows)
        self.assertEqual(schema['required'],list(slots))
        self.assertFalse(schema['additionalProperties'])
        self.assertEqual(schema['properties']['width']['enum'],[UNKNOWN_SOURCE_NUMBER,'n1','n2','n3'])
        self.assertEqual(parse_source_number_selection({'width':'n1','height':'n2','floor':'unknown'},slots,rows),
                         {'width':'n1','height':'n2','floor':None})
        for result,error in [
            ('{"width":"n1","height":"n2","floor":"n3"}', 'exactly the offered slot keys'),
            ({'width':'n1','height':'n2'}, 'exactly the offered slot keys'),
            ({'width':'n1','height':'n1','floor':'n3'}, 'already selected'),
            ({'width':'n1','height':'n9','floor':'n3'}, 'unknown source number reference'),
            ({'width':16,'height':'n2','floor':'n3'}, 'unknown source number reference'),
            ({'width':{'id':'n1'},'height':'n2','floor':'n3'}, 'unknown source number reference'),
        ]:
            with self.subTest(result=result):
                with self.assertRaisesRegex(ValueError,error):
                    parse_source_number_selection(result,slots,rows)
        self.assertEqual(parse_source_number_selection({'width':'unknown'}, {'width':'Ширина'}, []),
                         {'width':None})

    def test_reference_and_slot_bounds_fail_explicitly(self):
        with self.assertRaisesRegex(ValueError,'one to five'):
            source_number_selection_schema({f'key{i}':'slot' for i in range(6)},[])
        with self.assertRaisesRegex(ValueError,'Too many source numbers'):
            source_number_candidates(' '.join(f'{i} мм' for i in range(65)))
        with self.assertRaisesRegex(ValueError,'duplicate source number reference'):
            source_number_selection_schema({'width':'Ширина'},[{'id':'n1'},{'id':'n1'}])


if __name__ == '__main__':
    unittest.main()
