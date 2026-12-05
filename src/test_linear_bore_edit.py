import unittest
from unittest.mock import Mock

from linear_bore_edit import edit_linear_bore_array, parse_linear_bore_edit


class LinearBoreEditTests(unittest.TestCase):
    prompt = 'Для массива Ø6 по X, первая ось (10,15), 4 позиции с шагом 12, задай 5 позиций и шаг 10.'

    def test_parses_count_seed_and_pitch(self):
        self.assertEqual(parse_linear_bore_edit(self.prompt), (6,10,15,4,12,5,10))
        self.assertIsNone(parse_linear_bore_edit(self.prompt + ' Сохрани файл.'))

    def test_rejects_overlapping_holes(self):
        with self.assertRaisesRegex(RuntimeError, 'пересечения'):
            parse_linear_bore_edit(self.prompt.replace('шаг 10', 'шаг 6'))

    def test_rejects_wrong_seed_before_mutating(self):
        document = {'document_id':'array', 'revision':1}
        operations = [
            {'type':kind, 'top_level':kind=='BooleanOperation', 'ref':{'id':index}}
            for index, kind in enumerate(('Block','Cylinder','LinearArrayOperation','BooleanOperation'))
        ]
        faces = [
            {'cylinder_diameter_mm':6, 'cylinder_axis_origin_mm':[11+i*12,15,0], 'bore_axial_axis':'Z',
             'bore_axis_void_below':True, 'bore_axis_void_above':True}
            for i in range(4)
        ]
        invoke = Mock(side_effect=[{'document':document, 'operations':operations}, {'faces':faces}])
        with self.assertRaisesRegex(RuntimeError, 'оси'):
            edit_linear_bore_array(parse_linear_bore_edit(self.prompt), document, invoke)
        self.assertEqual([call.args[0] for call in invoke.call_args_list], ['tflex_get_context','tflex_list_faces'])
