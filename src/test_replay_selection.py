import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from progress import Task
from replay_selection import capture_selected_target, run_selected_replay
from task_journal import file_digest


class SelectedReplayTests(unittest.TestCase):
    prompt='Сдвинь выделенный вид вправо на 3 мм'
    source={'document_id':'source','revision':12}
    item={'object_id':'drawing-wrapper','page_name':'A3','kind':'drawing_view','type':'DrawingView'}
    view={'object_id':'projection','drawing_view_object_id':'drawing-wrapper',
          'role':'end_view','native_type':'SimpleDrawingProjection','scale':1,
          'sheet_bounds_candidate':{'bounds_mm':[10,20,30,40]}}

    def selection(self):
        return {'total':1,'document':self.source,'items':[self.item]}

    def layout(self,document,*views):
        return {'page_name':'A3','document_id':document['document_id'],
                'revision_read_start':document['revision'],'revision_read_end':document['revision'],
                'views':list(views)}

    def test_capture_resolves_native_drawing_wrapper_and_rejects_overlap(self):
        good=Mock(return_value=self.layout(self.source,self.view))
        evidence=capture_selected_target(self.prompt,self.selection(),self.source,good)
        self.assertEqual(evidence['bounds'],[10,20,30,40])
        duplicate={**self.view,'object_id':'other','drawing_view_object_id':'other-wrapper'}
        bad=Mock(return_value=self.layout(self.source,self.view,duplicate))
        with self.assertRaisesRegex(RuntimeError,'не различима'):
            capture_selected_target(self.prompt,self.selection(),self.source,bad)

    def test_replay_uses_new_projection_reference_and_rejects_ambiguous_copy(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            (root/'models').mkdir()
            (root/'output').mkdir()
            source=root/'models/1.grb'
            source.write_bytes(b'GRB')
            evidence=capture_selected_target(self.prompt,self.selection(),self.source,
                                             Mock(return_value=self.layout(self.source,self.view)))
            manifest=root/'replay.json'
            manifest.write_text(json.dumps({
                'version':1,'target':'existing','mode':'MCP','output':'output',
                'prompt':self.prompt,'selection':self.selection(),'selection_target':evidence,
                'source_document_id':'source','source_revision':12,
                'files':[{'path':'models/1.grb','sha256':file_digest(source)}],
            },ensure_ascii=False),encoding='utf8')
            copy={'document_id':'copy','revision':41}
            fresh={**self.view,'object_id':'copy-projection','drawing_view_object_id':'copy-wrapper'}
            invoke=Mock(return_value=self.layout(copy,fresh))

            def run(*args,**kwargs):
                execute=args[8]
                execute(lambda:copy,None,invoke,{})
                return root/'result.grb'

            with (patch('replay_selection.run_grb_replay',side_effect=run),
                  patch('replay_selection.move_selected_view',return_value='Вид перенесён') as move):
                run_selected_replay(manifest,Mock(),threading.Event(),None,Mock())
                selection=move.call_args.args[1]
                self.assertEqual(selection['items'][0]['object_id'],'copy-projection')
                self.assertEqual(selection['document'],copy)
                move.reset_mock()
                invoke.return_value=self.layout(copy,fresh,{**fresh,'object_id':'ambiguous'})
                with self.assertRaisesRegex(RuntimeError,'не найден один объект'):
                    run_selected_replay(manifest,Mock(),threading.Event(),None,Mock())
                move.assert_not_called()

    def test_selected_dimension_prompt_is_an_edit(self):
        task=Task('Установи смещение выделенного линейного размера на -21 мм')
        self.assertTrue(task.expects_cad_execution())
        self.assertTrue(task.prefers_selection())
        self.assertFalse(Task('Установи подключение к API').expects_cad_execution())
