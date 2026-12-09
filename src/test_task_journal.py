from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock

import base64
import json

from bound_mcp import BoundMcp
from task_journal import TaskJournal, journal_entries, records, recurring_cad_errors, stage_replay_inputs, summarize


INSTANCE = '1234-987654321'


class TaskJournalTests(TestCase):
    def test_extended_journal_is_optional_and_sanitized(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            extended = root / 'debug'
            journal = TaskJournal(root / 'standard', 'sample', api_key='example-local-key')
            journal.record('initial')
            self.assertFalse(extended.exists())
            journal.set_extended_root(extended)
            journal.record('diagnostic', text='example-local-key', authorization='token')
            diagnostics = extended / 'sample' / 'diagnostics.jsonl'
            row, = records(diagnostics)
            self.assertEqual(row['sequence'], 2)
            self.assertEqual(row['text'], '[скрыто]')
            self.assertNotIn('authorization', row)
            journal.set_extended_root(None)
            journal.record('done')
            self.assertEqual(len(list(records(diagnostics))), 1)
            journal.set_extended_root(diagnostics)
            journal.record('unwritable_mirror')
            self.assertIsNotNone(journal.extended_failure)
            self.assertIsNone(journal.failure)
            self.assertEqual(len(list(records(journal.path / 'events.jsonl'))), 4)

    def test_recurring_errors_count_first_coded_failure_per_task(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            for name in ('one', 'two', 'session-three'):
                journal = TaskJournal(root, name)
                journal.record('mcp_request', call_id='1', tool='tflex_run', arguments={'id': 'create_hole'})
                journal.record('mcp_response', call_id='1', error={'code': 'VERIFY_FAILED'})
                journal.record('mcp_response', call_id='2', tool='tflex_run', error={'code': 'OTHER'})
            self.assertEqual(recurring_cad_errors(journal_entries(root)), [('create_hole', 'VERIFY_FAILED', 2)])

    def test_bundle_keeps_documents_inputs_results_and_linked_cad_rows(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            journal = TaskJournal(root, 'sample', api_key='example-local-key')
            source = root / 'drawing.png'
            picture = b'example image'
            source.write_bytes(picture)
            journal.record('task_input', text='Построй модель', provider='API', mode='Codemode')
            journal.inputs([source], 'Пользователь')
            source.unlink()

            bridge = BoundMcp.__new__(BoundMcp)
            bridge.document = {'document_id': 'doc-1', 'title': 'Опора', 'path': 'G:/before.grb', 'revision': 6}
            bridge.application_id = INSTANCE
            bridge.get_journal = lambda: journal
            result = {
                'structuredContent': {'status': 'partial', 'children': ['child-1'],
                    'context': {'document': {'document_id': 'doc-1', 'title': 'G:/after.grb',
                                'path': 'G:/', 'revision': 7}},
                    'error': {'code': 'VERIFY_FAILED', 'secret': 'native secret'}},
                'content': [{'type': 'text', 'text': '{"token":"native secret"}'},
                            {'type': 'image', 'mimeType': 'image/png',
                             'data': base64.b64encode(picture).decode()}],
            }
            request = {'id': 'recipe:plate', 'operation_id': 'parent', 'expected_revision': 6,
                       'args': {'description': 'example-local-key', 'reasoning_content': 'hidden reasoning'}}
            self.assertIs(bridge.audit_call('tflex_codemode_execute', request, lambda:result), result)
            with self.assertRaisesRegex(RuntimeError, 'transport'):
                bridge.audit_call('tflex_run', {'id': 'save_document'}, Mock(side_effect=RuntimeError('transport')))
            journal.record('task_failed', text='Проверка не пройдена')

            native = root / 'instances' / INSTANCE
            native.mkdir(parents=True)
            (native / 'operations.jsonl').write_text(
                '{"operation_id":"child-1","status":"failed","authorization":"private"}\n'
                '{"operation_id":"foreign","status":"succeeded"}\n', encoding='utf-8')
            journal.export_native(root / 'instances')

            events = list(records(journal.path / 'events.jsonl'))
            attachment = next(row for row in events if row['kind'] == 'attachment')
            self.assertEqual(attachment['slot'],'attachment:1')
            self.assertEqual((journal.path / attachment['file']).read_bytes(), picture)
            self.assertEqual(len(list((journal.path / 'attachments').iterdir())), 1)
            raw = (journal.path / 'events.jsonl').read_text(encoding='utf-8')
            for secret in ('example-local-key', 'native secret', 'hidden reasoning'):
                self.assertNotIn(secret, raw)
            exported = list(records(journal.path / 'cad-operations.jsonl'))
            self.assertEqual(exported[0]['entry'], {'operation_id':'child-1', 'status':'failed'})
            self.assertEqual(len(exported), 1)

            [(path, index)] = journal_entries(root)
            [document] = index['documents'].values()
            self.assertEqual(document['paths'], ['G:/before.grb', 'G:/after.grb'])
            self.assertEqual(index['state'], 'failed')
            summary = summarize(path, index)
            for item in ('recipe:plate', 'VERIFY_FAILED', 'transport', 'G:/before.grb', 'G:/after.grb'):
                self.assertIn(item, summary)

    def test_prepare_copy_uses_cached_revision_and_checks_attachment_hashes(self):
        with TemporaryDirectory() as folder:
            root=Path(folder)
            journal=TaskJournal(root,'sample')
            original=root/'source.grb'
            original.write_bytes(b'initial state')
            picture=root/'detail.png'
            picture.write_bytes(b'input image')
            journal.record('task_input',text='Построй чертёж',provider='Codex',mode='Codemode',review='Авто')
            journal.inputs([picture],'Вложение пользователя')
            journal.record('replay_input',target='existing',attachment_count=1,
                           revision=4,document_id='part',**journal.cache_grb(original))
            journal.record('clarification_answer',text='Масштаб 1:1')
            original.write_bytes(b'new working state')
            picture.unlink()

            destination=root/'replay'
            manifest=json.loads(stage_replay_inputs(journal.path,destination).read_text(encoding='utf8'))
            self.assertEqual(manifest['source_revision'],4)
            self.assertEqual(manifest['clarifications'],['Масштаб 1:1'])
            self.assertEqual((destination/'models/1.grb').read_bytes(),b'initial state')
            self.assertEqual((destination/'images/2.png').read_bytes(),b'input image')
            self.assertEqual(original.read_bytes(),b'new working state')
            self.assertEqual(list((destination/'output').iterdir()),[])
            with self.assertRaises(FileExistsError):
                stage_replay_inputs(journal.path,destination)

            next((journal.path/'attachments').glob('*.png')).write_bytes(b'damaged image')
            with self.assertRaisesRegex(ValueError,'Контрольная сумма'):
                stage_replay_inputs(journal.path,root/'damaged')
            self.assertFalse((root/'damaged').exists())

    def test_geometry_summary_uses_confirmed_model_scope_and_document_revision(self):
        with TemporaryDirectory() as folder:
            path=Path(folder)
            a={'document_id':'model','title':'Плита','revision':4}
            b={**a,'revision':5}
            native={'scope':'model','valid':True,'body_count':1,'size_mm':[30,20,5],'volume_mm3':3000}
            changed={**native,'size_mm':[30,20,8],'volume_mm3':4800}
            entries=[
                {'status':'succeeded','operation_id':'success','document_before':a,'before':native,
                 'document_after':b,'measurement':changed},
                {'status':'failed','operation_id':'failed','document_after':{**b,'revision':6},
                 'measurement':{**changed,'volume_mm3':8888}},
                {'status':'succeeded','operation_id':'target','document_after':{**b,'revision':7},
                 'measurement':{**changed,'scope':'result','volume_mm3':9999}},
            ]
            (path/'cad-operations.jsonl').write_text('\n'.join(json.dumps(
                {'source':'operations.jsonl','instance_id':INSTANCE,'entry':entry}) for entry in entries),encoding='utf8')
            summary=summarize(path,{})
            self.assertIn('До · Плита · ревизия 4 · 30 × 20 × 5 мм',summary)
            self.assertIn('После · Плита · ревизия 5 · 30 × 20 × 8 мм',summary)
            self.assertIn('UUID success',summary)
            self.assertNotIn('8888',summary)
            self.assertNotIn('9999',summary)

    def test_broken_log_does_not_block_a_bridge_call(self):
        with TemporaryDirectory() as folder:
            root = Path(folder) / 'file'
            root.write_text('file')
            journal = TaskJournal(root, 'sample')
            bridge = BoundMcp.__new__(BoundMcp)
            bridge.document = None
            bridge.get_journal = lambda:journal
            result = {'structuredContent': {'status': 'succeeded'}}
            self.assertIs(bridge.audit_call('tflex_measure', {}, lambda:result), result)
            self.assertIsNotNone(journal.failure)
