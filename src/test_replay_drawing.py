import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock

from drawing_layout_review import LAYOUT_TOOL, MODEL_SHEET_TOOLS
from replay_drawing import load_drawing_replay, run_drawing_replay
from task_journal import file_digest


class DrawingReplayTests(unittest.TestCase):
    def setUp(self):
        directory=tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root=Path(directory.name).resolve()
        (self.root/'models').mkdir()
        (self.root/'output').mkdir()
        self.source=self.root/'models'/'1.grb'
        self.source.write_bytes(b'fixture')
        self.manifest=self.root/'replay.json'
        self.data={'version':1,'target':'existing','mode':'Codemode','output':'output',
                   'prompt':'Сделай чертёж по модели с предпросмотром',
                   'clarifications':['A3 · 1:2'],
                   'files':[{'path':'models/1.grb','sha256':file_digest(self.source)}]}
        self.write_manifest()

    def write_manifest(self):
        self.manifest.write_text(json.dumps(self.data,ensure_ascii=False),encoding='utf8')

    def test_requires_verified_input_and_confirmed_layout(self):
        _,_,_,mode,options=load_drawing_replay(self.manifest)
        self.assertEqual((mode,options),('Codemode',{'sheet_format':'A3','view_scale':.5}))
        self.data['clarifications']=['по умолчанию']
        self.write_manifest()
        with self.assertRaisesRegex(ValueError,'масштаба'):
            load_drawing_replay(self.manifest)
        self.data['clarifications']=['A3 · 1:2']
        self.write_manifest()
        self.source.write_bytes(b'tampered')
        with self.assertRaisesRegex(ValueError,'сумма'):
            load_drawing_replay(self.manifest)

    def test_foreign_document_receipt_cannot_trigger_a_write(self):
        original={'document_id':'old','revision':99,'path':str(self.root),'file_name':'original.grb'}
        mcp=Mock(document=original,lock=threading.RLock(),mode_instructions=None,
                 tools=[{'name':name} for name in MODEL_SHEET_TOOLS])
        mcp.list_documents.return_value=[original]
        mcp.audit_transport.return_value={'structuredContent':{
            'status':'succeeded','context':{'document':original},
        }}
        with self.assertRaisesRegex(RuntimeError,'открытие рабочей копии'):
            run_drawing_replay(self.manifest,mcp,threading.Event(),None,Mock())
        mcp.call.assert_not_called()
        mcp.save_checked_grb.assert_not_called()
        [attempt]=list((self.root/'output').iterdir())
        self.assertEqual(json.loads((attempt/'result.json').read_text(encoding='utf8'))['status'],'failed')

    def test_writes_only_in_attempt_on_confirmed_document_and_restores_binding(self):
        original={'document_id':'old','revision':99}
        mcp=Mock(document=original,lock=threading.RLock(),mode_instructions=None,
                 tools=[{'name':name} for name in MODEL_SHEET_TOOLS])
        mcp.list_documents.return_value=[original]
        def open_copy(name,request):
            self.assertEqual(name,'tflex_run')
            working=Path(request['args']['path'])
            self.assertTrue(working.is_relative_to(self.root/'output'))
            self.assertEqual(working.read_bytes(),self.source.read_bytes())
            doc={'document_id':'copy','revision':10,'path':str(working.parent),'file_name':working.name}
            return {'structuredContent':{'status':'succeeded','context':{'document':doc}}}

        def bind(identifier):
            mcp.document=original if identifier=='old' else {'document_id':'copy','revision':10}

        def invoke(_,request,**kwargs):
            self.assertEqual(mcp.document['document_id'],'copy')
            args=request['arguments']
            if request['name']=='tflex_codemode_drawing':
                self.assertEqual((args['document_id'],args['expected_revision']),('copy',10))
                mcp.document={'document_id':'copy','revision':11}
                return {'structuredContent':{'status':'succeeded','drawing':{'page_name':'А3'}}}
            self.assertEqual(request['name'],LAYOUT_TOOL)
            return {'structuredContent':{'status':'succeeded','document_id':'copy','revision_read_end':11,
                       'page_name':'А3','views':[{'object_id':'view'}],'dimensions':[]}}

        def save(path,document,cancelled,**kwargs):
            self.assertEqual(document['document_id'],'copy')
            self.assertTrue(path.is_relative_to(self.root/'output'))
            path.write_bytes(b'drawing result')

        mcp.audit_transport.side_effect=open_copy
        mcp.bind_document.side_effect=bind
        mcp.call.side_effect=invoke
        mcp.save_checked_grb.side_effect=save
        result=run_drawing_replay(self.manifest,mcp,threading.Event(),None,Mock())

        self.assertEqual(result.read_bytes(),b'drawing result')
        self.assertEqual(self.source.read_bytes(),b'fixture')
        self.assertEqual(mcp.document,original)
        self.assertEqual(json.loads((result.parent/'result.json').read_text(encoding='utf8'))['status'],'succeeded')
