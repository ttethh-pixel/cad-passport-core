import unittest
from unittest.mock import Mock

from drawing_basis import axial_basis_request, issue_drawing_with_axial_basis


class DrawingBasisTests(unittest.TestCase):
    def test_prompt_uses_captured_datum_without_inventing_a_label(self):
        self.assertEqual(axial_basis_request('Сделай чертёж по модели, используй выделенный торец как базу'),'A3')
        self.assertIsNone(axial_basis_request('Сделай чертёж по модели'))

    def test_stale_selected_face_requires_reselection_before_any_cad_call(self):
        bound={'document_id':'bushing','revision':8}
        stale={**bound,'revision':7}
        invoke=Mock()
        with self.assertRaisesRegex(RuntimeError,'Выделите один плоский торец'):
            issue_drawing_with_axial_basis('A3',{'document':stale,'total':1,'items':[{'kind':'face'}]},
                                          lambda:bound,invoke,Mock())
        invoke.assert_not_called()

    def test_side_wall_cannot_be_recorded_as_the_end_face(self):
        bound={'document_id':'bushing','revision':8}
        ref={**bound,'kind':'face','id':1}
        selection={'document':bound,'items':[{'kind':'face','ref':ref}],'total':1}
        faces=[{'surface_type':'CylinderSurface','ref':ref,'min_mm':[-20,-20,-10],'max_mm':[20,20,10]}]*4
        invoke=Mock(side_effect=[
            {'document':bound,'operations':[{'top_level':True,'ref':{**bound,'kind':'operation','id':1}}]},
            {'measurement':{'valid':True,'body_count':1,'min_mm':[-20,-20,-10],'max_mm':[20,20,10]}},
            {'faces':faces},
        ])
        with self.assertRaisesRegex(RuntimeError,'не соответствует плоскому торцу'):
            issue_drawing_with_axial_basis('A3',selection,lambda:bound,invoke,Mock())
        self.assertEqual(invoke.call_count,3)
