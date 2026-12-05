import math
import unittest
from unittest.mock import Mock

from cylinder_height_edit import change_cylinder_height, parse_cylinder_height


class CylinderHeightEditTests(unittest.TestCase):
    def test_accepts_a_single_dimensioned_height_request(self):
        prompt = 'Измени высоту существующего Ø36×20 на 30 по той же оси.'
        self.assertEqual(parse_cylinder_height(prompt), (36,20,30))
        self.assertIsNone(parse_cylinder_height(prompt+' Удали старый цилиндр.'))

    def test_wrong_source_length_prevents_a_write(self):
        document = {'document_id':'cylinder', 'revision':4}
        invoke = Mock(side_effect=[
            {'document':document, 'operations':[{'type':'Cylinder', 'top_level':True, 'ref':{'id':1}}]},
            {'measurement':{'valid':True, 'body_count':1, 'min_mm':[-18,-18,-10], 'max_mm':[18,18,10],
                            'volume_mm3':math.pi*18**2*20}},
            {'faces':[
                {'surface_type':'CylinderSurface', 'cylinder_axis':[0,0,1], 'cylinder_diameter_mm':36},
                {'surface_type':'PlaneSurface', 'plane_normal':[0,0,-1],
                 'min_mm':[-18,-18,-10], 'max_mm':[18,18,-10]},
                {'surface_type':'PlaneSurface', 'plane_normal':[0,0,1],
                 'min_mm':[-18,-18,10], 'max_mm':[18,18,10]},
            ]},
        ])
        with self.assertRaisesRegex(RuntimeError, 'Измеренная длина'):
            change_cylinder_height((36,25,30), document, invoke)
        self.assertEqual([call.args[0] for call in invoke.call_args_list],
                         ['tflex_get_context','tflex_measure','tflex_list_faces'])
        self.assertTrue(invoke.call_args.args[1]['include_bore_evidence'])
