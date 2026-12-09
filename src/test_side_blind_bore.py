import unittest
from unittest.mock import Mock

from side_blind_bore import (drill_selected_center_bore, drill_side_blind_bore,
                             parse_side_blind_bore, selected_center_bore)


class SideBlindBoreTests(unittest.TestCase):
    def test_parses_signed_coordinate_direction_and_decimal_dimensions(self):
        spec = parse_side_blind_bore(
            'На боковой грани X=42 просверли глухое отверстие Ø6,5×11 с центром Y=−8, Z=11, внутрь −X'
        )
        self.assertEqual(spec, ('X', -1, [42, -8, 11], 6.5, 11))

    def test_written_depth_preserves_all_side_face_constraints(self):
        requests=(
            'На боковой грани Y=-15 сделай глухое отверстие Ø6 мм глубиной 9 мм с центром X=0, Z=0, внутрь +Y.',
            'На боковой грани Y=-15 просверли глухое отверстие Ø6 мм, на глубину 9 мм с центром X=0, Z=0, внутрь +Y.',
        )
        for prompt in requests:
            self.assertEqual(parse_side_blind_bore(prompt),('Y',1,[0,-15,0],6,9))
        self.assertIsNone(parse_side_blind_bore(requests[0].replace('глубиной 9 мм ','')))

    def test_rejects_direction_on_another_axis(self):
        with self.assertRaisesRegex(RuntimeError, 'направление вдоль оси грани'):
            parse_side_blind_bore('На боковой грани Y=0 сделай глухое Ø5×8 с центром X=20, Z=6, внутрь +X')

    def test_leaves_a_combined_request_for_normal_planning(self):
        self.assertIsNone(parse_side_blind_bore(
            'На боковой грани Y=0 сделай глухое Ø5×8 с центром X=20, Z=6, внутрь +Y и сохрани'
        ))

    def test_rejects_outward_direction_before_any_write(self):
        document = {'document_id': 'bore', 'revision': 4}
        invoke = Mock(side_effect=[
            {'document': document, 'operations': [{'type': 'Block', 'top_level': True, 'ref': {'id': 1}}]},
            {'measurement': {'valid': True, 'body_count': 1, 'min_mm': [0, 0, 0], 'max_mm': [60, 40, 10]}},
        ])
        with self.assertRaisesRegex(RuntimeError, 'направлено внутрь'):
            drill_side_blind_bore(('Y', -1, [20, 0, 6], 5, 8), document, invoke)
        self.assertEqual([call.args[0] for call in invoke.call_args_list], ['tflex_get_context', 'tflex_measure'])

    def test_selected_face_reaches_native_write_and_proof_on_both_sides(self):
        doc={'document_id':'bore','revision':4}
        for index,coordinate,floor in ((0,0,8),(1,60,52)):
            with self.subTest(face=index):
                ref={**doc,'id':5,'kind':'face','body_index':0,'face_index':index}
                snapshot={'document':doc,'total':1,'items':[{'kind':'face','ref':ref}]}
                spec=selected_center_bore('Просверли здесь глухое отверстие Ø6 глубиной 8 мм по центру',snapshot)
                low,high=[0,0,0],[60,40,12]
                face={'ref':ref,'surface_type':'PlaneSurface','min_mm':[coordinate,0,0],
                      'max_mm':[coordinate,40,12]}
                invoke=Mock(side_effect=[
                    {'document':doc,'operations':[{'type':'Block','top_level':True,
                                                      'ref':{**doc,'kind':'operation','id':5}}]},
                    {'measurement':{'valid':True,'body_count':1,'min_mm':low,'max_mm':high}},
                    {'faces':[face,*[{} for _ in range(5)]]},
                    {'context':{'document':{**doc,'revision':5}}},
                    {'all_checks_passed':True,'body_count':1},
                ])
                summary=drill_selected_center_bore(spec,doc,invoke)
                self.assertIn(f'X={floor}',summary)
                args=invoke.call_args_list[3].args[1]
                self.assertEqual(args['args']['entry_face_ref'],ref)
                proof=invoke.call_args_list[4].args[1]['features'][0]['checks'][0]['expected']
                self.assertEqual(proof['axial_span_mm'],sorted([coordinate,floor]))
                self.assertEqual(proof['void_below'],index==0)
                self.assertEqual(proof['void_above'],index==1)

    def test_through_bore_on_selected_axis_aligned_face_requires_material_and_verifies_both_exits(self):
        doc={'document_id':'selected','revision':6}
        target={**doc,'kind':'operation','id':17}
        face_ref={**doc,'kind':'face','id':17,'body_index':0,'face_index':2}
        selection={'document':doc,'items':[{'kind':'face','ref':face_ref}],'total':1}
        spec=selected_center_bore('добавь по центру выдленной грани отверстие сквозное диамтер 15',selection)
        for enclosure in ('inside','outside'):
            with self.subTest(enclosure=enclosure):
                invoke=Mock(side_effect=[
                    {'document':doc,'operations':[{'type':'BooleanOperation','top_level':True,'ref':target}]},
                    {'measurement':{'valid':True,'body_count':1,'min_mm':[0,0,0],'max_mm':[60,10,40]}},
                    {'faces':[{'ref':face_ref,'surface_type':'PlaneSurface','min_mm':[10,0,5],'max_mm':[50,0,35]}]},
                    {'samples':[{'enclosure':enclosure}]*15},
                    {'context':{'document':{**doc,'revision':7}}},
                    {'all_checks_passed':True,'body_count':1},
                ])
                result=drill_selected_center_bore(spec,doc,invoke)
                if enclosure=='outside':
                    self.assertIsNone(result)
                    self.assertEqual(invoke.call_count,4)
                    continue
                self.assertIn('Ø15',result)
                args=invoke.call_args_list[4].args[1]['args']
                self.assertEqual(args,{'target_ref':target,'axis':'Y','diameter_mm':15,'mode':'through'})
                proof=invoke.call_args_list[5].args[1]['features'][0]['checks'][0]['expected']
                self.assertEqual(proof['axial_span_mm'],[0,10])
                self.assertEqual(proof['center_uv_mm'],[30,20])
                self.assertTrue(proof['void_below'] and proof['void_above'])

    def test_stale_or_ambiguous_selection_is_never_substituted(self):
        doc={'document_id':'bore','revision':4}
        ref={**doc,'id':5,'kind':'face','body_index':0,'face_index':0}
        snapshot={'document':doc,'total':2,'items':[{'kind':'face','ref':ref}]}
        text='Просверли здесь глухое отверстие Ø6 глубиной 8 мм по центру'
        self.assertIsNone(selected_center_bore(text,snapshot))
        self.assertIsNone(selected_center_bore(text.replace(' по центру',''),{**snapshot,'total':1}))
        invoke=Mock(return_value={'document':{**doc,'revision':5}})
        with self.assertRaisesRegex(RuntimeError,'Выделите входную грань заново'):
            drill_selected_center_bore((ref,6,8),doc,invoke)
        invoke.assert_called_once_with('tflex_get_context',{})
