from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock

import base64

from bound_mcp import BoundMcp
from task_journal import TaskJournal, journal_entries, records, summarize


INSTANCE = '1234-987654321'


class TaskJournalTests(TestCase):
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
