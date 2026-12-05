import unittest
from unittest.mock import Mock

from drawing_view_edit import edit_drawing_views, parse_view_edit


class DrawingViewEditTests(unittest.TestCase):
    prompt = 'Смести торцевой вид на [+15,−10] мм листа, задай масштаб 1:2 и размести Ø40 без пересечения контура.'

    def test_parses_signed_paper_coordinates_and_explicit_scale(self):
        self.assertEqual(parse_view_edit(self.prompt), [15,-10])
        self.assertIsNone(parse_view_edit(self.prompt.replace('1:2','1:5')))
        self.assertIsNone(parse_view_edit(self.prompt+' Сохрани PDF.'))

    def test_missing_section_caption_is_reported_before_any_write(self):
        document = {'document_id':'sheet','revision':4}
        layout = {'document_id':'sheet','revision_read_start':4,'revision_read_end':4,'labels':[],
                  'views':[{'role':'end_view','scale':1,'name':'end'},{'role':'section','scale':1,'name':'cut'}]}
        invoke = Mock(side_effect=[{'document':document},layout])
        with self.assertRaisesRegex(RuntimeError,'подпись А–А'):
            edit_drawing_views([15,-10],lambda:document,invoke)
        self.assertEqual([call.args[0] for call in invoke.call_args_list],
                         ['tflex_get_context','tflex_inspect_flange_dimension_layout'])

    def test_missing_native_capability_is_reported_before_move(self):
        document = {'document_id':'sheet','revision':4}
        for capability in ('native_mass_properties','native_diameter_arrow_attachment'):
            with self.subTest(capability=capability):
                invoke = Mock(return_value={'document':document,capability:False})
                with self.assertRaisesRegex(RuntimeError,'Правка остановлена до переноса вида'):
                    edit_drawing_views([15,-10],lambda:document,invoke)
                invoke.assert_called_once_with('tflex_get_context',{})
