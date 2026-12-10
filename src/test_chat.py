import json,sys,unittest,threading,tempfile,os
from pathlib import Path
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT))
from bound_mcp import BoundMcp,payload
from progress import Task,event,stage_label,safe

class AppVersionTests(unittest.TestCase):
    def test_qwen38_passport_checkbox_defaults_off_and_survives_save(self):
        import app
        import gc
        import tkinter.ttk as ttk
        from unittest.mock import patch
        from chat_ui import RoundButton

        # Finalize destroyed Tk variables before other tests can run worker threads.
        self.addCleanup(gc.collect)

        def descendants(widget):
            for child in widget.winfo_children():
                yield child
                yield from descendants(child)

        with (tempfile.TemporaryDirectory() as directory, patch.object(app,'DATA',Path(directory)),
              patch.object(app,'demo_edition',return_value=False)):
            settings=app.DATA/'settings.json'
            settings.write_text(json.dumps({'mode':'API','api_profile':app.DEFAULT_API_PROFILE,
                                            'drawing_text_only':True}),encoding='utf-8')
            self.assertFalse(app.load_settings()['drawing_text_only'])
            with patch.object(app,'resolve_node_executable'), patch.object(app.App,'apply_connection_settings'):
                ui=app.App()
                ui.withdraw()
                try:
                    self.assertEqual(ui.review_drawing.get(),'Авто')
                    self.assertFalse(any(isinstance(child,RoundButton) and child.cget('text')=='Журналы'
                                         for child in descendants(ui)))
                    ui.open_settings()
                    journals=next(child for child in descendants(ui) if isinstance(child,ttk.Label)
                                  and child.cget('text')=='Журналы')
                    self.assertTrue(any(isinstance(child,RoundButton) and child.cget('text')=='Открыть'
                                        for child in journals.master.winfo_children()))
                    next(button for button in descendants(ui) if isinstance(button,RoundButton)
                         and button.cget('text').startswith('API')).invoke()
                    checkbox=next(child for child in descendants(ui) if isinstance(child,ttk.Checkbutton)
                                  and child.cget('text')=='Текстовый паспорт')
                    self.assertFalse(checkbox.instate(['disabled']))
                    self.assertFalse(checkbox.instate(['selected']))
                    checkbox.invoke()
                    self.assertTrue(checkbox.instate(['selected']))
                    next(button for button in descendants(ui) if isinstance(button,RoundButton)
                         and button.cget('text')=='Сохранить').invoke()
                    self.assertTrue(app.load_settings()['drawing_text_only'])
                finally:
                    ui.update_idletasks()
                    for callback in ui.tk.splitlist(ui.tk.call('after','info')):
                        ui.after_cancel(callback)
                    ui.destroy()

    def test_mcp_is_default_and_explicit_cad_mode_survives_upgrade(self):
        import app
        from unittest.mock import patch

        with (tempfile.TemporaryDirectory() as directory, patch.object(app,'DATA',Path(directory)),
              patch.object(app,'demo_edition',return_value=False)):
            self.assertEqual(app.load_settings()['mcp_mode'],'MCP')
            settings=Path(directory)/'settings.json'
            settings.write_text(json.dumps({'mcp_mode':'Codemode'}),encoding='utf-8')
            self.assertEqual(app.load_settings()['mcp_mode'],'Codemode')

    def test_demode_connection_dropdown_defaults_to_api_and_remembers_codex(self):
        import app
        from unittest.mock import patch

        with (tempfile.TemporaryDirectory() as directory, patch.object(app,'DATA',Path(directory)),
              patch.object(app,'demo_edition',return_value=True)):
            regular=app.DATA/'settings.json'
            regular.write_text(json.dumps({'mode':'Codex','mcp_mode':'Codemode'}),encoding='utf-8')
            self.assertEqual(app.load_settings()['mcp_mode'],'Demode')
            self.assertEqual(app.load_settings()['mode'],'API')
            ui=app.App()
            ui.withdraw()
            try:
                ui.settings_button.invoke()
                page=str(ui.connection_panel)
                api=next(row for row in ui.connection_panel.winfo_children()
                         if any(str(child).startswith(page) and child.winfo_children()
                                and any(str(n).endswith('.api') for n in child.winfo_children())
                                for child in row.winfo_children()))
                provider_body=next(group for group in api.winfo_children() if group.winfo_children()
                                   and any(str(n).endswith('.api') for n in group.winfo_children()))
                self.assertEqual(provider_body.nametowidget('api').winfo_manager(),'grid')
                self.assertEqual(provider_body.nametowidget('providers').winfo_manager(),'')
                self.assertEqual(ui.selector.winfo_manager(),'')
                picker=provider_body.nametowidget('connection_mode')
                self.assertEqual(tuple(picker.cget('values')),('API','Codex'))
                self.assertEqual(picker.get(),'API')
                ui.mcp_mode.set('MCP')
                with patch.object(ui,'background'):
                    ui.mcp_mode_changed()
                self.assertEqual(app.load_settings()['mcp_mode'],'MCP')
                picker.set('Codex')
                picker.event_generate('<<ComboboxSelected>>')
                self.assertEqual(provider_body.nametowidget('codex').winfo_manager(),'grid')
                self.assertEqual(provider_body.nametowidget('api').winfo_manager(),'')
                from chat_ui import RoundButton
                def widgets(parent):
                    for child in parent.winfo_children():
                        yield child
                        yield from widgets(child)
                save=next(child for child in widgets(ui.connection_page) if isinstance(child,RoundButton)
                          and child.cget('text')=='Сохранить')
                with (patch.object(app,'resolve_node_executable'),patch.object(app,'resolve_codex_executable'),
                      patch.object(ui,'apply_connection_settings') as apply):
                    save.invoke()
                self.assertEqual(app.load_settings()['mode'],'Codex')
                self.assertEqual(app.load_settings()['mcp_mode'],'MCP')
                apply.assert_called_once()
                self.assertEqual(ui.mode.get(),'Codex')
                self.assertEqual(json.loads(regular.read_text('utf-8'))['mode'],'Codex')
            finally:
                for callback in ui.tk.splitlist(ui.tk.call('after','info')):
                    ui.after_cancel(callback)
                ui.destroy()

    def test_settings_read_the_packaged_version_or_the_source_version(self):
        from app import app_version
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root/'VERSION').write_text('0.1.0\n', 'utf-8')
            self.assertEqual(app_version(root), '0.1.0')
            manifest = root/'PACKAGE.json'
            manifest.write_text(json.dumps({'version': 4, 'app_version': '1.2.3-rc.1'}), 'utf-8')
            self.assertEqual(app_version(root), '1.2.3-rc.1')
            manifest.write_text(json.dumps({'version': 4}), 'utf-8')
            self.assertIsNone(app_version(root))

class CompactApiResultTests(unittest.TestCase):
    def test_owned_slot_edit_context_discards_unrelated_geometry_only_for_compact_api(self):
        from backend import tool_payload

        document = {'document_id': 'test', 'revision': 42}
        candidate = {'target_ref': {'id': 1}, 'tool_ref': {'id': 2}, 'update_existing_drawing': True}
        data = {'status': 'succeeded', 'document': document, 'tower_slot_research_editing': candidate,
                'operations': [{'name': 'Unrelated profile'}], 'native_mass_properties': False}
        result = {'structuredContent': data}
        compact = json.loads(tool_payload(result, compact=True, name='tflex_get_context'))
        self.assertEqual(compact, {'status': 'succeeded', 'document': document,
                                   'tower_slot_research_editing': candidate, 'native_mass_properties': False})
        self.assertEqual(json.loads(tool_payload(result)), data)
        del data['tower_slot_research_editing']
        self.assertEqual(json.loads(tool_payload(result, compact=True, name='tflex_get_context')), data)


    def test_compact_mutation_keeps_geometry_and_failure_evidence(self):
        from backend import tool_payload

        before = {'body_count':0}
        after = {'body_count':1,'size_mm':[24,16,8]}
        ref = {'document_id':'test','revision':9,'kind':'operation','id':7}
        data = {'status':'succeeded','operation_id':'uuid','measurement':after,'before':before,
                'created_ref':ref,'context':{'document':{'document_id':'test','revision':9}},
                'measurements':{'model':{'before':before,'after':after},'result':{'after':{**after,'ref':ref}}},
                'before_selected':{'target':None,'tool':None},
                'rollback_before':{'snapshot':'full'},'ownership':{'native':'full'},
                'checks':[{'passed':True,'expected':1}],'drawing_evidence':{'layout':'native'}}
        result = {'structuredContent':data}
        projected = json.loads(tool_payload(result,compact=True,name='tflex_run',args={'id':'create_block'}))
        hidden = {'rollback_before','ownership','before','before_selected'}
        self.assertEqual(projected,{key:value for key,value in data.items() if key not in hidden})
        self.assertEqual(json.loads(tool_payload(result,name='tflex_run')),data)
        self.assertEqual(json.loads(tool_payload(result,compact=True,name='tflex_run',args={'id':'recipe:block'})),data)
        data['status']='verification_failed'
        failed = json.loads(tool_payload(result,compact=True,name='tflex_run',args={'id':'create_block'}))
        self.assertEqual(failed['rollback_before'],data['rollback_before'])
        self.assertEqual(failed['ownership'],data['ownership'])


class CompactSlotEditTests(unittest.TestCase):
    def test_uses_verified_terminal_floor_when_hidden_cutter_cannot_be_measured(self):
        from backend import ApiAgent
        from unittest.mock import Mock, patch

        doc = {'document_id': 'reopened', 'revision': 0}
        ref = {**doc, 'kind': 'operation'}
        source_hash='a'*64
        mcp = Mock(application_id='test-instance', mode_instructions='', document=doc)
        mcp.call.return_value = {'structuredContent': {
            'status': 'succeeded', 'document': doc, 'tower_slot_research_editing': {
                'target_ref': {**ref, 'id': 10}, 'tool_ref': {**ref, 'id': 11},
                'floor_z_mm': 70, 'top_z_mm': 100, 'update_existing_drawing': True,
                'input_grb_sha256':source_hash,
            },
        }}
        approve = Mock(return_value=False)
        agent = ApiAgent({'url': 'http://127.0.0.1:11434/v1', 'model': 'qwen2.5-coder',
                          'mcp_mode': 'Codemode'}, approve, Mock(), mcp=mcp)
        agent.request_completion = Mock(return_value=('api-1', {'tool_calls': [
            {'id': 'slot', 'function': {'name': 'edit_tower_slot_depth', 'arguments': '{"depth_mm": 25}'}},
        ]}))
        with patch.dict(os.environ, {'TFLEX_RESEARCH_MODE': '1'}):
            with self.assertRaisesRegex(RuntimeError, 'до вызова CAD'):
                agent.try_slot_edit('Уменьши глубину паза до 25 мм и обнови лист.', threading.Event())
        mcp.call.assert_called_once_with('tools/call', {'name': 'tflex_get_context', 'arguments': {}})
        self.assertEqual(approve.call_args.args[1]['args']['expected_floor_z_mm'], 70)
        self.assertEqual(approve.call_args.args[1]['args']['input_grb_sha256'],source_hash)
        self.assertEqual(approve.call_args.args[1]['expected_revision'], 0)

    def test_accepts_native_rounding_in_dimension_readback(self):
        from backend import ApiAgent
        from unittest.mock import Mock, patch

        doc = {'document_id':'reopened', 'revision':4}
        ref = {**doc, 'kind':'operation'}
        mcp = Mock(application_id='test-instance', mode_instructions='', document=doc)
        raw_depth = 26.999999999999986
        candidate = {'target_ref':{**ref,'id':10}, 'tool_ref':{**ref,'id':11},
                     'floor_z_mm':75, 'top_z_mm':100, 'update_existing_drawing':True,
                     'input_grb_sha256':'a'*64}
        drawing = {'after_commit_verified':True, 'depth_mm':raw_depth,
                   'depth_dimension_id':'depth', 'page_name':'A3', 'view_count':1, 'dimension_count':1}
        replies = [{'document':doc, 'tower_slot_research_editing':candidate},
                   {'tower_slot_drawing_evidence':drawing},
                   {'document_id':doc['document_id'], 'revision_read_end':4, 'page_name':'A3',
                    'views':[{}], 'dimensions':[{'object_id':'depth','value':raw_depth,'linked_outline_ids':['edge']}],
                    'rendered_annotation_ink':{'status':'checked'}}]
        mcp.call.side_effect = [{'structuredContent':{'status':'succeeded', **reply}} for reply in replies]
        agent = ApiAgent({'url':'http://127.0.0.1:11434/v1','model':'qwen2.5-coder','mcp_mode':'Codemode'},
                         Mock(return_value=True), Mock(), mcp=mcp)
        agent.request_completion = Mock(return_value=('api-1', {'tool_calls':[
            {'id':'slot','function':{'name':'edit_tower_slot_depth','arguments':'{"depth_mm": 27}'}}]}))
        with patch.dict(os.environ, {'TFLEX_RESEARCH_MODE':'1'}):
            _, summary = agent.try_slot_edit('Увеличь глубину паза до 27 мм и обнови лист.', threading.Event())
        self.assertIn('27 мм',summary)

    def test_sheetless_edit_saves_explicit_new_grb_after_native_measurement(self):
        from backend import ApiAgent
        from unittest.mock import Mock, patch

        before = {'document_id':'part', 'revision':4}
        after = {**before,'revision':5}
        ref = {**before,'kind':'operation'}
        candidate = {'target_ref':{**ref,'id':10}, 'tool_ref':{**ref,'id':11},
                     'floor_z_mm':70, 'top_z_mm':100, 'update_existing_drawing':False,
                     'input_grb_sha256':'f'*64}
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / 'edited.grb'
            mcp = Mock(application_id='test-instance', mode_instructions='', document=before, task_metrics={})
            trace = []
            def call(method, params):
                self.assertEqual(method,'tools/call')
                name,args = params['name'], params['arguments']
                trace.append(args.get('id',name))
                if name == 'tflex_get_context':
                    data={'document':before,'tower_slot_research_editing':candidate}
                elif args.get('id')=='test_resize_tower_slot':
                    self.assertEqual(args['expected_revision'],4)
                    self.assertFalse(args['args']['update_existing_drawing'])
                    self.assertEqual(args['args']['input_grb_sha256'],'f'*64)
                    self.assertFalse(target.exists())
                    mcp.document=after
                    data={'tower_slot_evidence':{'verified':True,'verified_before_commit':True,
                          'after':{'floor_faces':2,'floor_z_mm':75,'volume_mm3':370745.3892}}}
                elif name == 'tflex_measure':
                    data={'context':{'document':after},
                          'measurement':{'valid':True,'body_count':1,'volume_mm3':370745.3892}}
                elif args.get('id')=='save_document':
                    self.assertEqual(args['expected_revision'],5)
                    self.assertEqual(args['args']['path'],str(target))
                    target.write_bytes(b'test')
                    data={'context':{'document':after}}
                else:
                    self.fail(f'Unexpected tool {name}')
                return {'structuredContent':{'status':'succeeded',**data}}
            mcp.call.side_effect=call
            agent=ApiAgent({'url':'http://127.0.0.1:11434/v1','model':'qwen2.5-coder','mcp_mode':'Codemode'},
                           Mock(return_value=True),Mock(),mcp=mcp)
            agent.request_completion=Mock(return_value=('api-1',{'tool_calls':[
                {'id':'slot','function':{'name':'edit_tower_slot_depth','arguments':'{"depth_mm":25}'}}]}))
            prompt=f'Уменьши глубину паза до 25 мм. Сохрани в «{target}».'
            with patch.dict(os.environ,{'TFLEX_RESEARCH_MODE':'1'}):
                _, summary=agent.try_slot_edit(prompt,threading.Event())
                self.assertIn('Z=75', summary)
                self.assertIn(str(target), summary)
                with self.assertRaisesRegex(RuntimeError,'нового GRB'):
                    agent.try_slot_edit(prompt,threading.Event())
            self.assertEqual(trace,['tflex_get_context','test_resize_tower_slot','tflex_measure','save_document'])
            self.assertEqual(mcp.task_metrics['execution_route'],'tower_slot_geometry')
            agent.request_completion.assert_called_once()
            self.assertNotIn(str(target),str(agent.request_completion.call_args.args[0]))

    def test_rejects_model_depth_different_from_the_requested_absolute_depth(self):
        from backend import ApiAgent
        from unittest.mock import Mock, patch

        document = {'document_id': 'own', 'revision': 4}
        native_ref = {'document_id': 'own', 'revision': 4, 'kind': 'operation'}
        def succeeded(**data):
            return {'structuredContent': {'status': 'succeeded', **data}}

        mcp = Mock(application_id='test-instance', mode_instructions='', document=document)
        mcp.call.side_effect = [
            succeeded(document=document, tower_slot_research_editing={
                'target_ref': {**native_ref, 'id': 10}, 'tool_ref': {**native_ref, 'id': 11},
                'update_existing_drawing': True}),
            succeeded(context={'document': document}, measurement={'min_mm': [0, 0, 70]}),
            succeeded(context={'document': document}, measurement={'max_mm': [0, 0, 100]}),
        ]
        approval = Mock()
        agent = ApiAgent({'url': 'http://127.0.0.1:11434/v1', 'model': 'qwen2.5-coder',
                          'mcp_mode': 'Codemode'}, approval, Mock(), mcp=mcp)
        agent.request_completion = Mock(return_value=('api-1', {'tool_calls': [
            {'id': 'call-1', 'function': {'name': 'edit_tower_slot_depth', 'arguments': '{"depth_mm": 24}'}},
        ]}))
        with patch.dict(os.environ, {'TFLEX_RESEARCH_MODE': '1'}):
            self.assertIsNone(agent.try_slot_edit('Уменьши глубину паза на 25 мм и обнови лист.', threading.Event()))
            mcp.call.assert_not_called()
            with self.assertRaisesRegex(RuntimeError, 'Геометрия не изменена'):
                agent.try_slot_edit('Уменьши глубину паза до 25 мм и обнови лист.', threading.Event())
        approval.assert_not_called()
        self.assertEqual([call.args[1]['name'] for call in mcp.call.call_args_list],
                         ['tflex_get_context', 'tflex_measure', 'tflex_measure'])
        self.assertEqual(agent.request_completion.call_count, 2)


class McpReleaseTests(unittest.TestCase):
    def test_native_transaction_does_not_prevent_local_disconnect(self):
        from types import SimpleNamespace
        from unittest.mock import Mock

        from app import App

        for refusal in ('NATIVE_TRANSACTION_REENTRANT_CALL', 'SESSION_MISMATCH'):
            with self.subTest(refusal=refusal):
                transport=Mock(dead=False)
                bridge=BoundMcp.__new__(BoundMcp)
                bridge.server=None
                bridge.mcp=transport
                bridge.connected=True
                bridge.owns_target=False
                bridge.target=Mock()
                bridge.target.alive.return_value=True
                bridge.wait_idle=Mock()
                bridge.log=Mock()
                bridge.audit_transport=Mock(return_value={'isError':True,'structuredContent':{
                    'status':'failed','error':{'message':refusal},
                }})
                app=SimpleNamespace(codex=None,agent=None,mcp=bridge)
                if refusal=='NATIVE_TRANSACTION_REENTRANT_CALL':
                    App.release_resources(app)
                    bridge.log.assert_called_once()
                else:
                    with self.assertRaisesRegex(RuntimeError,refusal):
                        App.release_resources(app)
                    bridge.log.assert_not_called()
                bridge.audit_transport.assert_called_once_with('tflex_disconnect',{})
                transport.close.assert_called_once()
                bridge.target.close.assert_not_called()
                self.assertIsNone(app.mcp)


class OpenModelPassportTests(unittest.TestCase):
    def test_passport_uses_the_measured_revision_and_current_selection(self):
        from unittest.mock import Mock

        bridge=BoundMcp.__new__(BoundMcp)
        bridge.lock=threading.RLock()
        bridge.document={'document_id':'part','revision':5}
        measured={'status':'succeeded','context':{'document':bridge.document,
                  'operations':[{'name':'Основание','type':'Extrusion'}]},
                  'measurement':{'body_count':1,'valid':True,'size_mm':[20,12,8],'volume_mm3':1920}}
        bridge.call=Mock(return_value={'structuredContent':measured})
        selection={'document':bridge.document,'items':[{'kind':'face'}]}
        passport=bridge.read_model_passport(bridge.document,selection)
        self.assertEqual(passport['selection'],selection['items'])
        self.assertEqual(passport['measurement']['size_mm'],[20,12,8])
        self.assertEqual(bridge.read_model_passport(bridge.document,
                         {**selection,'document':{**bridge.document,'revision':4}})['selection'],[])
        with self.assertRaisesRegex(ValueError,'изменилась'):
            bridge.read_model_passport({**bridge.document,'revision':6})


class PassportProgressTests(unittest.TestCase):
    def test_progress_distinguishes_model_wait_from_local_passport_work(self):
        task=Task('Построй модель по чертежу',drawing=True,started=0)
        task.accept(event('drawing_read_started',time=1))
        self.assertIn('OCR',task.active_work())
        task.accept(event('drawing_read_completed',time=2))
        task.accept(event('provider_request',time=3,item_id='api-1',model='Shokin'))
        self.assertEqual(task.active_work(),'Жду ответа модели Shokin')
        task.accept(event('provider_response',time=4,item_id='api-1',duration_s=1))
        task.accept(event('passport_validation_started',time=5))
        self.assertEqual(task.active_work(),'Локально: проверка паспорта')
        task.accept(event('passport_validation_completed',time=7,duration_s=2))
        self.assertEqual(task.metrics['passport_validation_wall_s'],2)
        task.accept(event('stage_started',time=8,operation_id='build',
                          technical={'tool':'tflex_run','arguments':{'id':'create_block'}}))
        self.assertEqual(task.active_work(),'T-FLEX: операции CAD')

    def test_passport_timer_continues_across_draft_saves_and_provider_waits(self):
        task=Task('Построй модель по чертежу',drawing=True,started=0)
        passport={'tool':'tflex_save_drawing_passport','arguments':{'drawing_id':'sheet'}}
        task.accept(event('drawing_read_started',time=0))
        task.accept(event('drawing_read_completed',time=1.1))
        task.accept(event('stage_completed',time=75.6,operation_id='revision-3',success=True,technical=passport))
        task.accept(event('provider_request',time=76,item_id='correction'))
        for now in (196,202):
            stages={phase:(state,duration) for phase,_,state,duration in task.stage_rows(now=now)}
            self.assertEqual(stages['passport'],('active',f'{now-1.1:.1f} с'))
            self.assertEqual(stages['build'],('waiting','—'))
        task.accept(event('construction_preparing',time=208))
        self.assertIn('passport',task.completed)
        self.assertEqual(task.active_phase,'build')
        task.accept(event('stage_completed',time=210,operation_id='build',success=True,
                          technical={'tool':'tflex_run','arguments':{'id':'create_block'}}))
        task.accept(event('stage_started',time=211,operation_id='check',
                          technical={'tool':'tflex_verify_model_features'}))
        task.accept(event('stage_completed',time=212,operation_id='check',success=True))
        self.assertEqual(task.active_phase,'result')
        self.assertIn(('result','Подготовка результата','active','3.0 с'),task.stage_rows(now=215))

    def test_only_final_message_and_concise_clarification_remain_in_dialogue(self):
        task=Task('Построй модель по чертежу',drawing=True,started=0)
        task.accept(event('message_delta',time=2,item_id='tool-turn',text='Исправляю ссылки',phase='preview'))
        task.accept(event('message_completed',time=3,item_id='tool-turn',text='LINK_MISMATCH',phase='commentary'))
        self.assertEqual(task.dialogue_messages(),[])
        task.accept(event('message_completed',time=4,item_id='question',phase='final_answer',
                          text='Сводка правок ревизии 5.\n\n[УТОЧНЕНИЕ] Какой шаг принять?'))
        task.accept(event('clarification_requested',time=4,item_id='question'))
        self.assertEqual(task.dialogue_messages(),[('question','assistant','Какой шаг принять?')])
        self.assertTrue(task.resume('40 мм',6))
        self.assertEqual(task.dialogue_messages()[0],('question','assistant','Какой шаг принять?'))

    def test_intermediate_provider_output_stays_in_the_journal(self):
        from types import SimpleNamespace
        from unittest.mock import Mock
        from app import App

        journal=Mock()
        app=SimpleNamespace(active_task='sheet',task_journals={'sheet':journal},events=Mock())
        for kind,phase in (('message_delta','preview'),('message_completed','commentary')):
            App.emit(app,event(kind,phase=phase,text='Диагностика связи паспорта'))
        final=event('message_completed',phase='final_answer',text='Модель построена.')
        App.emit(app,final)
        self.assertEqual(journal.record.call_count,3)
        app.events.put.assert_called_once_with(('progress',{**final,'task_id':'sheet'}))

    def test_saved_passport_without_geometry_completes(self):
        text = ('Разбери приложенный чертёж опоры. Сохрани перечень в текущую ревизию паспорта. '
                'Модель и чертёж в CAD создавать не надо.')
        task = Task(text, drawing=True)
        self.assertEqual(task.plan, {'analysis', 'geometry', 'passport'})
        for event_type, fields in (
            ('task_started', {}),
            ('drawing_read_started', {}),
            ('passport_prepared', {'drawing_id':'drawing-1'}),
            ('drawing_read_completed', {}),
            ('stage_completed', {'operation_id':'save-passport','success':True,
                                 'technical':{'tool':'tflex_save_drawing_passport',
                                              'arguments':{'drawing_id':'drawing-1'}}}),
            ('task_completed', {}),
        ):
            task.accept(event(event_type, **fields))
        self.assertEqual(task.state, 'Завершено')
        self.assertIsNone(task.save_offer)

    def test_check_and_save_drawing_passport_without_cad_stages(self):
        self.assertEqual(Task.plan_for('Проверь и сохрани паспорт чертежа.', True),
                         {'analysis','geometry','passport'})

    def test_build_from_existing_passport_keeps_build_and_verify(self):
        self.assertEqual(Task.plan_for('Построй по паспорту.', False),
                         {'analysis','build','verify'})

    def test_leave_open_for_saving_does_not_require_immediate_grb(self):
        prompt='Построй модель по паспорту. Модель оставь открытой для сохранения.'
        self.assertEqual(Task.plan_for(prompt,False),{'analysis','build','verify'})
        self.assertIn('save',Task.plan_for(prompt+' И сохрани в result.grb.',False))

    def test_save_passport_during_model_build_keeps_optional_grb(self):
        prompt=('Разбери приложенный чертёж опоры и сохрани фактический паспорт. '
                'По паспорту построй модель. Оставь её открытой для последующего сохранения.')
        self.assertEqual(Task.plan_for(prompt,True),
                         {'analysis','geometry','passport','build','verify'})
        self.assertIn('save',Task.plan_for(
            'Построй модель и сохрани фактический паспорт и модель.',True))

    def test_preserving_dimensions_from_passport_does_not_require_file_save(self):
        prompt=('Построй модель по чертежу. Для сквозных вырезов дай резцам припуск; '
                'отметки дна и уступа сохрани по паспорту. Оставь деталь открытой.')
        self.assertNotIn('save',Task.plan_for(prompt,True))
        self.assertIn('save',Task.plan_for(prompt+' Сохрани модель в GRB.',True))

    def test_existing_sheet_update_keeps_the_appropriate_source(self):
        drawing=Task('Обнови тот же лист.')
        self.assertTrue(drawing.edits_drawing())
        self.assertEqual(drawing.open_source_kind(),'drawing')
        self.assertEqual(drawing.plan,{'analysis','build','verify'})
        combined=Task('Уменьши глубину паза до 25 мм и обнови этот же лист.')
        self.assertTrue(combined.edits_model())
        self.assertTrue(combined.updates_existing_drawing())
        self.assertEqual(combined.open_source_kind(),'model')
        self.assertEqual(combined.plan,{'analysis','build','verify'})
        rebuild=Task('Измени глубину паза и перестрой чертёж.')
        self.assertTrue(rebuild.edits_model())
        self.assertFalse(rebuild.requests_drawing())
        drawing_edit=Task('Измени размер паза на чертеже и обнови лист.')
        self.assertTrue(drawing_edit.edits_drawing())
        self.assertFalse(drawing_edit.edits_model())

    def test_requires_execution_for_cad_commands_with_context(self):
        for prompt in (
            'На открытой детали сделай фаску 2 мм.',
            'По паспорту построй модель.',
            'Сначала проверь размеры. Перестрой модель.',
            'Просверли отверстие Ø6.',
            'Обнови тот же лист.',
        ):
            with self.subTest(prompt=prompt):
                self.assertTrue(Task(prompt).expects_cad_execution())
        for prompt in (
            'Объясни, как добавить фаску.',
            'Не перестраивай модель. Только измерь её.',
            'Сделай план построения.',
            'Проверь и сохрани паспорт чертежа.',
        ):
            with self.subTest(prompt=prompt):
                self.assertFalse(Task(prompt).expects_cad_execution())

    def test_passport_and_geometry_still_get_build_and_save_stages(self):
        self.assertEqual(Task.plan_for('Построй модель, сохрани паспорт и модель в result.grb.',True),
                         {'analysis','geometry','passport','build','verify','save'})


class Target:
    def __init__(self):self.live=True
    def alive(self):return self.live
    def close(self):self.live=False
class FakeMcp:
    def __init__(self,settings):
        self.calls=[];self.closed=False
        self.tools=[{'name':n,'inputSchema':{'type':'object','properties':{}}}
                    for n in ('tflex_connect','tflex_disconnect','tflex_bind_document','tflex_get_context','tflex_run','tflex_run_auto_sequence')]
    def call(self,method,params):
        self.calls.append(params);name=params['name'];args=params.get('arguments',{})
        data={'status':'succeeded'}
        if name=='tflex_connect':data.update(pid=42,instance_id='i-42',documents=[{'document_id':'doc1','title':'Part','active':True}])
        if name=='tflex_bind_document':data['document']={'document_id':args['document_id'],'title':'Part','revision':1}
        if name=='tflex_get_context':data['document']={'document_id':'doc1','title':'Part','revision':2}
        return {'structuredContent':data}
    def close(self):self.closed=True
class Tests(unittest.TestCase):
    def test_header_drag_hands_off_to_windows_once_after_threshold(self):
        from app import App
        from types import SimpleNamespace
        from unittest.mock import Mock, patch

        arranger = Mock()
        window = SimpleNamespace(state=Mock(return_value='normal'),winfo_x=lambda:20,
                                 winfo_y=lambda:30,winfo_id=lambda:7,pinned=True,target=object(),
                                 window_arranger=lambda:arranger,toggle_topmost=Mock(),geometry=Mock())
        App.begin_window_drag(window,SimpleNamespace(x_root=100,y_root=100))
        with patch('app.sys.platform','win32'):
            App.move_window(window,SimpleNamespace(x_root=102,y_root=101))
            window.toggle_topmost.assert_not_called()
            self.assertEqual(App.move_window(window,SimpleNamespace(x_root=103,y_root=100)),'break')
            App.move_window(window,SimpleNamespace(x_root=120,y_root=100))
        window.toggle_topmost.assert_called_once_with(during_drag=True)
        arranger.begin_chat_move.assert_called_once_with(7)
        window.geometry.assert_not_called()


    def test_native_array_verification_completes_current_revision_only(self):
        from bound_mcp import native_geometry_outcome
        from progress import Task, event
        document={'document_id':'plate','revision':4}
        measurement={'valid':True,'size_mm':[60,40,10],'volume_mm3':22586.2833}
        receipt={'id':'test_edit_linear_bore_array','operation_id':'cad-array','status':'succeeded',
                 'context':{'document':document},'measurements':{'model':{
                     'before':{**measurement,'volume_mm3':22869.0266},'after':measurement}},
                 'result_evidence':{'verified':True,'linear_bore_array':{
                     'verified':True,'after_commit':{'centers_xy_mm':[[10,15],[20,15],[30,15],[40,15],[50,15]]}}}}
        for newer,operation_id,expected in (
                (False,'cad-array','Завершено'),(True,'cad-array','Ошибка'),(False,'other-array','Ошибка')):
            with self.subTest(newer=newer,operation_id=operation_id):
                task=Task('Измени существующий линейный массив отверстий')
                technical={'tool':'tflex_run','arguments':{
                    'id':receipt['id'],'document_id':'plate','expected_revision':1,'operation_id':'cad-array'}}
                task.accept(event('task_started'))
                task.accept(event('stage_started',operation_id='provider-call',technical=technical))
                task.accept(native_geometry_outcome({**receipt,'operation_id':operation_id}))
                task.accept(event('stage_completed',operation_id='provider-call',success=True,technical={'status':'succeeded'}))
                if newer:
                    task.accept(event('native_document_revision',document_id='plate',revision=5))
                task.accept(event('task_completed',save_candidate=document))
                self.assertEqual(task.state,expected)
                self.assertEqual(task.save_offer,document if expected=='Завершено' else None)

    def test_task_renders_measured_only_native_change_with_its_revision(self):
        from bound_mcp import native_geometry_outcome

        receipt={'id':'create_block','status':'succeeded','operation_id':'op',
                 'context':{'document':{'document_id':'part','revision':7}},
                 'result_evidence':{'verified':True},
                 'measurements':{'model':{'before':{'valid':True,'size_mm':[40,30,8]},
                                           'after':{'valid':True,'size_mm':[40,30,12]}}}}
        outcome=native_geometry_outcome(receipt)
        self.assertEqual((outcome['operation_id'],outcome['revision']),('op',7))
        self.assertIsNone(native_geometry_outcome({**receipt,'status':'outcome_unknown'}))
        self.assertIsNone(native_geometry_outcome({**receipt,'id':'save_document'}))
        task=Task('Build')
        task.accept(outcome)
        self.assertIn('40 × 30 × 8 → 40 × 30 × 12',task.render())
        task.accept(dict(type='native_document_revision',document_id='drawing',revision=8))
        self.assertNotIn('предыдущее состояние',task.render())
        task.accept(dict(type='native_document_revision',document_id='part',revision=8))
        self.assertIn('предыдущее состояние, текущая ревизия 8',task.render())

        receipt['id']='cut_hole'
        receipt['context']['document']['revision']=8
        receipt['measurements']['model']={
            'before':{'valid':True,'size_mm':[40,30,12],'volume_mm3':14400},
            'after':{'valid':True,'size_mm':[40,30,12],'volume_mm3':14060.7},
        }
        task.accept(native_geometry_outcome(receipt))
        self.assertIn('Объём CAD · 14400 → 14060.7 мм³',task.render())
        self.assertNotIn('предыдущее состояние',task.render())

    def test_native_card_keeps_the_expected_value_on_a_measured_mismatch(self):
        from bound_mcp import native_geometry_outcome
        check={'quantity':'size_mm','scope':'model','expected':[40,30,12],'actual':[40,30,10],
               'passed':False,'tolerance':.001}
        receipt={'operation_id':'op','id':'create_block','status':'verification_failed',
                 'context':{'document':{'document_id':'part','revision':8}},
                 'result_evidence':{'verified':True},'checks':[check]}
        outcome=native_geometry_outcome(receipt)
        self.assertFalse(outcome['verified'])
        self.assertEqual(outcome['native_checks'][0]['tolerance'],.001)
        task=Task('Построй модель')
        task.accept(outcome)
        self.assertIn('ожидалось 40 × 30 × 12 мм, измерено 40 × 30 × 10 мм (расхождение)',task.render())
        self.assertIsNone(native_geometry_outcome({**receipt,'status':'committed_unverified'}))
        self.assertIsNone(native_geometry_outcome({**receipt,'checks':[]}))
        matching={**check,'actual':[40,30,12],'passed':True}
        self.assertTrue(native_geometry_outcome({**receipt,'status':'succeeded','checks':[matching]})['verified'])

    def test_linked_open_drawing_sheets_use_document_id_or_full_external_path(self):
        from bound_mcp import linked_open_drawing_sheets
        model={'document_id':'part','title':'Part','path':r'G:\CAD\part.grb'}
        native={'source_kind':'same_document','page':'Лист 1'}
        documents=[
            {**model,'projection_sources':[native,native]},
            {'document_id':'sheet','title':'Linked','projection_sources':[
                {'source_kind':'external_file','source_file':r'g:\CAD\sub\..\PART.grb','page':'Лист А3'},
                {'source_kind':'external_file','source_file':r'G:\other\part.grb','page':'Лист 2'}]},
            {'document_id':'other','title':'Other','projection_sources':[native]},
        ]
        self.assertEqual(linked_open_drawing_sheets(documents,model),[
            {'document_id':'part','title':'Part','pages':['Лист 1']},
            {'document_id':'sheet','title':'Linked','pages':['Лист А3']},
        ])
        self.assertEqual(linked_open_drawing_sheets(documents[1:],model),[])

    def test_new_text_model_is_distinct_from_edits_and_source_conversions(self):
        for prompt in ('Построй модель', 'Сделай прямоугольную плиту и добавь два отверстия',
                       'Построй куб 20 мм', 'Создай 3D‑модель втулки', 'Build a model'):
            with self.subTest(prompt=prompt):
                self.assertTrue(Task(prompt).starts_model_from_text())
                self.assertFalse(Task(prompt,drawing=True).starts_model_from_text())
        for prompt in ('Добавь отверстие Ø8', 'Создай паспорт модели', 'Проверь модель',
                       'Сделай чертёж по модели', 'Построй модель по открытому чертежу',
                       'Построй модель в текущей детали', 'Построй модель по фото',
                       'Построй модель по STEP', 'Построй модель из DWG'):
            with self.subTest(prompt=prompt):
                self.assertFalse(Task(prompt).starts_model_from_text())

    def test_image_build_uses_new_part_but_explicit_current_document_stays_a_source(self):
        for text in ('Построй модель', 'Построй', 'Сделай модель по ней', 'Build a model'):
            with self.subTest(text=text):
                self.assertTrue(Task(text,drawing=True).builds_from_attachment())
                self.assertFalse(Task(text).builds_from_attachment())
        for text in ('Построй модель по открытому чертежу', 'Построй модель в текущей детали',
                     'Сделай чертёж по модели', 'Проверь модель', 'Создай паспорт модели'):
            with self.subTest(text=text):
                self.assertFalse(Task(text,drawing=True).builds_from_attachment())

    def test_clarification_reply_requires_a_question_on_the_same_card(self):
        from progress import clarification, clarification_reply
        message='Размер 26 мм под ключ подтверждаете?\nГотовый ответ: «Да, 26 мм под ключ.»'
        self.assertTrue(clarification(message))
        self.assertEqual(clarification_reply(message),
                         ('Размер 26 мм под ключ подтверждаете?', 'Да, 26 мм под ключ.'))
        result='Модель готова.\nГотовый ответ: Да.'
        self.assertFalse(clarification(result))
        self.assertEqual(clarification_reply(result),(result,''))

    def test_auto_cad_restores_packages_only_after_a_confirmed_native_write(self):
        from unittest.mock import Mock
        from bound_mcp import CODEMODE_EXECUTE
        from cad_modes import AUTO_CAD_MODE

        before={'document_id':'part','revision':5}
        after={**before,'revision':6}
        command={'id':'create_block','args':{},'operation_id':'51c49d5f-1e70-4a59-867e-d8ff36d92fa0',
                 'document_id':'part','expected_revision':5}
        native={'status':'succeeded','id':command['id'],'operation_id':command['operation_id'],
                'context':{'document':after},'result_evidence':{'verified':True}}
        for mode,change,restore in (
                (AUTO_CAD_MODE,{},True),('Codemode',{},False),
                (AUTO_CAD_MODE,{'status':'outcome_unknown'},False),
                (AUTO_CAD_MODE,{'result_evidence':{'verified':False}},False),
                (AUTO_CAD_MODE,{'operation_id':'another-operation'},False),
                (AUTO_CAD_MODE,{'context':{'document':{**after,'document_id':'another'}}},False),
                (AUTO_CAD_MODE,{'context':{'document':before}},False)):
            with self.subTest(mode=mode,change=change):
                endpoint=Mock(tools=[{'name':'tflex_run','inputSchema':{'properties':{}},
                                      'annotations':{'readOnlyHint':False}}])
                endpoint.call.side_effect=[{'structuredContent':row} for row in (
                    {'status':'succeeded','pid':201,'instance_id':'test-instance'},
                    {'status':'succeeded','operations':[]},{**native,**change})]
                bound=BoundMcp({'mcp_mode':mode,'tflex_pid':201},Mock(),target=Mock(),
                               factory=Mock(return_value=endpoint))
                bound.document=before
                bound.task_metrics={}
                miss=bound.call('tools/call',{'name':'tflex_find_operations','arguments':{'group':'recipe'}})
                self.assertEqual(bound.task_metrics['codemode_fallback'],'no_matching_recipe')
                self.assertIn('next_action',miss['structuredContent'])
                self.assertNotIn(CODEMODE_EXECUTE,{tool['name'] for tool in bound.call('tools/list',{})['tools']})
                result=bound.call('tools/call',{'name':'tflex_run','arguments':command})['structuredContent']
                self.assertEqual('codemode_restored' in result,restore)
                self.assertEqual(CODEMODE_EXECUTE in {tool['name'] for tool in bound.call('tools/list',{})['tools']},restore)
                if restore:
                    self.assertEqual(bound.task_metrics['codemode_resumptions'][0]['operation_id'],command['operation_id'])
                else:
                    self.assertIn('codemode_fallback',bound.task_metrics)

    def test_shared_mcp_guard_advances_passport_plan_only_for_its_attempted_uuid(self):
        from unittest.mock import Mock

        document={'document_id':'part','revision':5}
        first={'id':'create_block','args':{},
               'document_id':'part','expected_revision':5}
        next_step={**first,'id':'create_cylinder','expected_revision':6}
        completed=[{'operation_id':'requested'}]
        responses=[
            {'status':'succeeded','pid':100,'instance_id':'fixture'},
            {'status':'succeeded','context':{'document':{'document_id':'part','revision':6}}},
            {'status':'succeeded','passport_plan':True,'completed':completed,'next_call':next_step},
            {'status':'succeeded','passport_plan':True,'completed':completed,'next_call':next_step},
        ]
        endpoint=Mock(tools=[])
        endpoint.call.side_effect=[{'structuredContent':result} for result in responses]
        mcp=BoundMcp({'tflex_pid':100},Mock(),target=Mock(),factory=Mock(return_value=endpoint))
        mcp.document=document
        plan={'plan_id':'plan','current':first}
        mcp.task_metrics={'passport_stepwise_plan':plan}

        def call(name,args):
            return mcp.call('tools/call',{'name':name,'arguments':args})

        early=call('tflex_run',{**first,'id':'save_document','operation_id':'premature'})
        wrong=call('tflex_run',{**first,'args':{'wrong':True},'operation_id':'unrelated'})
        self.assertTrue(early['isError'])
        self.assertTrue(wrong['isError'])
        self.assertEqual(endpoint.call.call_count,1)
        command={**first,'operation_id':'requested'}
        self.assertFalse(call('tflex_run',command).get('isError'))
        self.assertEqual(plan['attempted'],command)
        call('tflex_next_build_step',{'plan_id':'plan','operation_id':'unrelated'})
        self.assertEqual(plan['current'],first)
        call('tflex_next_build_step',{'plan_id':'plan','operation_id':'requested'})
        self.assertEqual(plan['current'],next_step)
        self.assertEqual(plan['completed_operations'],['requested'])
        self.assertTrue(call('tflex_run',command)['isError'])

    def test_selection_context_only_attaches_to_the_captured_document_revision(self):
        from app import App
        from progress import Task

        document={'document_id':'target','revision':4}
        snapshot={'document':document,'items':[{'kind':'edge','ref':{
            **document,'kind':'edge','id':13,'body_index':0,'edge_index':2}}],'total':1}
        self.assertIn('"edge_index":2',App.selection_prompt(snapshot,document))
        from edge_finish import selected_edge_finish
        command='Сними фаску 1 × 45° на выделенном ребре'
        self.assertEqual((('chamfer',1,None),snapshot['items'][0]['ref']),
                         selected_edge_finish(command,snapshot))
        self.assertIsNone(selected_edge_finish(command,{**snapshot,'total':2}))
        self.assertEqual('',App.selection_prompt(snapshot,{**document,'revision':5}))
        self.assertEqual('',App.selection_prompt(snapshot,{**document,'document_id':'other'}))
        self.assertTrue(Task('Добавь фаску здесь').references_selection())
        self.assertTrue(Task('Подвинь выделенный вид').references_selection())
        self.assertFalse(Task('Построй здесь новую модель').references_selection())
        self.assertFalse(Task('Сделай здесь чертёж по модели').references_selection())
        for prompt in ('Увеличь это на 2 мм','Сдвинь этот размер вправо','Скругли здесь R2',
                       'На этой грани сделай отверстие','Подвинь это на 10 мм'):
            with self.subTest(prompt=prompt):
                self.assertTrue(Task(prompt).references_selection())
        for prompt in ('Сними фаску 1 × 45°','Сними фаску 1 × 45° на этом ребре'):
            with self.subTest(prompt=prompt):
                self.assertEqual((('chamfer',1,None),snapshot['items'][0]['ref']),
                                 selected_edge_finish(prompt,snapshot))


    def test_send_reads_the_selection_before_dispatching_the_task(self):
        from app import App
        from threading import Event
        from types import SimpleNamespace
        from unittest.mock import Mock, patch

        document={'document_id':'active','revision':4}
        snapshot={'document':document,'items':[{'kind':'face','ref':{'face_index':2}}],'total':1}
        for mode in ('MCP','Codemode'):
            with self.subTest(mode=mode):
                read=Mock(return_value=snapshot)
                worker=Mock()
                app=SimpleNamespace(
                    busy=False,closing=False,entry=Mock(),images=[],clear_images=Mock(),
                    mode=Mock(),review_drawing=Mock(),settings={'mcp_mode':mode,'model':'local'},
                    tasks={},active_task=None,cancelled=Event(),task_journals={},journal_root=None,
                    codex=None,mcp=SimpleNamespace(mcp=object(),selection_supported=True,read_selection=read),
                    run_task=worker,chat=Mock())
                app.entry.get.return_value='Просверли здесь отверстие Ø6'
                app.mode.get.return_value='API'
                app.capture_selection=lambda task, **options: App.capture_selection(app, task, **options)

                def dispatch(fn, status):
                    read.assert_called_once_with(timeout=.75)
                    read.return_value={'document':document,'items':[],'total':0}
                    fn()

                app.background=dispatch
                app.dispatch_message=lambda text,attachments:App.dispatch_message(app,text,attachments)
                app.new_task_journal=lambda task_id:App.new_task_journal(app,task_id)
                with patch('app.TaskJournal'):
                    App.send(app)
                task=worker.call_args.args[0]
                self.assertTrue(task.references_selection())
                self.assertIs(task.selection,snapshot)
                self.assertIn('"face_index":2',App.selection_prompt(task.selection,document))

    def test_selected_document_takes_priority_for_a_pointed_edit(self):
        from app import App
        from progress import Task
        from types import SimpleNamespace
        from unittest.mock import Mock
        from threading import Event

        pinned={'document_id':'previous','revision':3,'has_model':True}
        selected={'document_id':'active','revision':4,'has_model':True}
        task=Task('Сними фаску 1 × 45°')
        self.assertFalse(task.edits_model())
        self.assertTrue(task.prefers_selection())
        task.selection={'document':selected,'items':[{'kind':'edge'}]}
        mcp=SimpleNamespace(document=pinned,list_documents=Mock(return_value=[pinned,selected]),
                            bind_document=Mock(return_value=selected))
        app=SimpleNamespace(mcp=mcp,cancelled=Event(),source_candidates=App.source_candidates)
        self.assertEqual(selected,App.choose_open_source(app,task,None,Mock()))
        mcp.bind_document.assert_called_once_with('active')

        task=Task('Подвинь этот вид')
        task.selection={'document':selected,'items':[{'kind':'edge'}]}
        mcp.list_documents.return_value=[{**pinned,'has_drawing':True},{**selected,'has_drawing':False}]
        mcp.bind_document.reset_mock()
        with self.assertRaisesRegex(RuntimeError,'не подходит для этой команды'):
            App.choose_open_source(app,task,None,Mock())
        mcp.bind_document.assert_not_called()

    def test_short_edits_follow_selection_instead_of_the_pinned_document(self):
        from app import App
        from progress import Task
        from types import SimpleNamespace
        from unittest.mock import Mock
        from threading import Event

        for prompt, kind in (
            ('Поменяй на 8 мм', 'face'),
            ('Переставь вправо', 'drawing_view'),
            ('Передвинь размер вправо', 'drawing_dimension'),
            ('Удали отверстие', 'face'),
            ('Замерь выбранное', 'drawing_dimension'),
            ('Просверли Ø6 глубиной 8 мм', 'face'),
        ):
            with self.subTest(prompt=prompt):
                pinned={'document_id':'previous','revision':3,'has_model':True,'has_drawing':True}
                selected={**pinned,'document_id':'selected','revision':4}
                task=Task(prompt)
                task.selection={'document':selected,'items':[{'kind':kind,'object_id':'17'}]}
                mcp=SimpleNamespace(document=pinned,list_documents=Mock(return_value=[pinned,selected]),
                                    bind_document=Mock(return_value=selected))
                ui=SimpleNamespace(mcp=mcp,cancelled=Event(),source_candidates=App.source_candidates)
                self.assertTrue(task.prefers_selection())
                self.assertEqual(selected,App.choose_open_source(ui,task,None,Mock()))
                mcp.bind_document.assert_called_once_with('selected')
                mcp.bind_document.reset_mock()
                mcp.list_documents.return_value=[pinned]
                with self.assertRaisesRegex(RuntimeError,'закрыт'):
                    App.choose_open_source(ui,task,None,Mock())
                mcp.bind_document.assert_not_called()

    def test_codemode_uses_the_pinned_workflow_execution_path(self):
        m=BoundMcp({'tflex_pid':'42'},lambda *args:None,target=Target(),factory=FakeMcp)
        args={'id':'recipe:cube_bore','args':{'diameter_mm':2},'operation_id':'test',
              'document_id':'doc1','expected_revision':1}
        request={'name':'tflex_codemode_execute','arguments':args}
        try:
            self.assertNotIn(request['name'],[tool['name'] for tool in m.call('tools/list',{})['tools']])
            with self.assertRaisesRegex(ValueError,'CODEMODE_DISABLED'):m.call('tools/call',request)
            m.set_codemode(True)
            self.assertIn(request['name'],[tool['name'] for tool in m.call('tools/list',{})['tools']])
            for invalid in ({**args,'document_id':'doc2'},{**args,'id':'create_block'}):
                with self.assertRaises(ValueError):m.call('tools/call',{**request,'arguments':invalid})
            self.assertFalse(any(call['name']=='tflex_run' for call in m.mcp.calls))
            m.call('tools/call',request)
            self.assertEqual(m.mcp.calls[-1],{'name':'tflex_run','arguments':args})
            m.set_codemode(False)
            self.assertEqual(m.document['document_id'],'doc1')
            with self.assertRaisesRegex(ValueError,'CODEMODE_DISABLED'):m.call('tools/call',request)
        finally:m.close()
    def test_auto_sequence_uses_only_the_current_document_in_auto_mode(self):
        m=BoundMcp({'tflex_pid':'42'},lambda *args:None,target=Target(),factory=FakeMcp)
        self.addCleanup(m.close)
        name='tflex_run_auto_sequence'
        args={'operation_id':'test','document_id':'doc1','expected_revision':1}
        for enabled in (False,True):
            m.set_codemode(enabled)
            self.assertNotIn(name,{tool['name'] for tool in m.tools})
            with self.assertRaisesRegex(ValueError,'AUTO_SEQUENCE_REQUIRES'):
                m.call('tools/call',{'name':name,'arguments':args})
        m.set_codemode(True,automatic=True)
        self.assertIn(name,{tool['name'] for tool in m.tools})
        with self.assertRaisesRegex(ValueError,'AUTO_SEQUENCE_REQUIRES'):
            m.call('tools/call',{'name':name,'arguments':{**args,'expected_revision':0}})
        m.passport_only=True
        result=m.call('tools/call',{'name':name,'arguments':args})
        self.assertTrue(result['isError'])
        self.assertFalse(any(call['name']==name for call in m.mcp.calls))
        m.passport_only=False
        m.call('tools/call',{'name':name,'arguments':args})
        self.assertEqual(m.mcp.calls[-1],{'name':name,'arguments':args})

    def test_auto_sequence_missing_recipe_falls_back_only_before_any_write(self):
        from bound_mcp import AUTO_SEQUENCE, codemode_fallback_reason

        missing={'status':'failed','mutation_started':False,'error':{'code':'WORKFLOW_NOT_VERIFIED'}}
        self.assertEqual(codemode_fallback_reason(AUTO_SEQUENCE,{},missing),'workflow_not_verified')
        self.assertIsNone(codemode_fallback_reason(AUTO_SEQUENCE,{'resume_from':'old'},missing))
        self.assertIsNone(codemode_fallback_reason(AUTO_SEQUENCE,{},dict(missing,mutation_started=True)))
        self.assertIsNone(codemode_fallback_reason(AUTO_SEQUENCE,{},dict(missing,status='partial')))

    def test_passport_miss_exposes_native_tools_until_task_ends(self):
        from threading import Event
        from unittest.mock import Mock
        from passport_recipe import run_passport_recipe

        class PassportWithoutRecipe(FakeMcp):
            def call(self,method,params):
                if params.get('name')=='tflex_match_passport_recipe':
                    return {'structuredContent':{'status':'succeeded','match':None,'reason':'no_supported_geometry'}}
                return super().call(method,params)

        mcp=BoundMcp({'tflex_pid':'42','mcp_mode':'Codemode'},lambda *args:None,
                     target=Target(),factory=PassportWithoutRecipe)
        try:
            metrics=mcp.task_metrics={}
            self.assertIsNone(run_passport_recipe(mcp,'passport','doc1',Event(),Mock(),metrics,
                                                 expected_passport_revision=2))
            self.assertEqual('no_supported_geometry',metrics['codemode_fallback'])
            names=lambda:{tool['name'] for tool in mcp.call('tools/list',{})['tools']}
            self.assertIn('tflex_run',names())
            self.assertNotIn('tflex_codemode_execute',names())
            for name in ('tflex_codemode_execute','tflex_run'):
                result=mcp.call('tools/call',{'name':name,'arguments':{'id':'recipe:example'}})
                self.assertFalse(result['structuredContent']['mutation_started'])
            self.assertFalse(any(call['name']=='tflex_run' for call in mcp.mcp.calls))
            mcp.task_metrics=None
            self.assertIn('tflex_codemode_execute',names())
        finally:
            mcp.close()

    def test_pinned_shared_transport(self):
        t=Target();m=BoundMcp({'tflex_pid':'42'},lambda *x:None,target=t,factory=FakeMcp)
        self.assertEqual(m.document['document_id'],'doc1')
        self.assertNotIn('tflex_bind_document',[x['name'] for x in m.tools])
        m.call('tools/call',{'name':'tflex_get_context','arguments':{}})
        self.assertEqual(m.document['revision'],2)
        with self.assertRaises(ValueError):m.call('tools/call',{'name':'tflex_bind_document','arguments':{'document_id':'doc2'}})
        m.close();self.assertTrue(t.alive())

    def test_dead_gateway_can_be_closed_with_cad_still_alive(self):
        target=Target()
        bridge=BoundMcp({'tflex_pid':'42'},lambda *args:None,target=target,factory=FakeMcp)
        gateway=bridge.mcp
        gateway.dead=True
        bridge.close()
        self.assertTrue(gateway.closed)
        self.assertTrue(target.alive())
        self.assertIsNone(bridge.mcp)
        self.assertNotIn('tflex_disconnect',[call['name'] for call in gateway.calls])

    def test_operation_history_cannot_move_pinned_document_or_revision(self):
        class HistoryMcp(FakeMcp):
            def call(self,method,params):
                name=params['name']
                history=params.get('arguments',{}).get('operation_id')
                if name in ('tflex_operation_status','tflex_operation_reconcile'):
                    document={'foreign':{'document_id':'other','revision':7},
                              'stale':{'document_id':'doc1','revision':1},
                              'current':{'document_id':'doc1','revision':3}}[history]
                    return {'structuredContent':{'status':'succeeded','context':{'document':document}}}
                return super().call(method,params)

        bound=BoundMcp({'tflex_pid':'42'},lambda *_:None,target=Target(),factory=HistoryMcp)
        try:
            bound.call('tools/call',{'name':'tflex_get_context','arguments':{}})
            for name,identifier in [('tflex_operation_status','foreign'),('tflex_operation_status','current'),
                                    ('tflex_operation_reconcile','foreign'),('tflex_operation_reconcile','stale')]:
                bound.call('tools/call',{'name':name,'arguments':{'operation_id':identifier}})
                self.assertEqual((bound.document['document_id'],bound.document['revision']),('doc1',2))
            bound.call('tools/call',{'name':'tflex_operation_reconcile','arguments':{'operation_id':'current'}})
            self.assertEqual((bound.document['document_id'],bound.document['revision']),('doc1',3))
        finally:
            bound.close()

    def test_save_offer_rechecks_passport_after_user_chooses_path(self):
        from app import App
        from types import SimpleNamespace
        from unittest.mock import Mock, patch
        snapshot={'document_id':'doc1','revision':7,'passport_revisions':{'passport':2}}
        task=SimpleNamespace(save_offer=snapshot,save_notice=None)
        bridge=Mock(document={'document_id':'doc1','revision':7})
        bridge.check_current_passport_revisions.side_effect=RuntimeError('Паспорт изменился после проверки.')
        from threading import Event
        fake=SimpleNamespace(tasks={'task':task},task_journals={},busy=False,closing=False,cancelled=Event(),
                             mcp=bridge,events=Mock(),same_document_revision=App.same_document_revision,
                             background=lambda work,_label:work())
        with tempfile.TemporaryDirectory() as folder, patch('app.filedialog.asksaveasfilename',
                return_value=str(Path(folder)/'tested.grb')):
            App.resolve_save_offer(fake,'task',True)
        bridge.check_current_passport_revisions.assert_called_once_with({'passport':2})
        bridge.save_checked_grb.assert_not_called()
        self.assertIn('Паспорт изменился',fake.events.put.call_args.args[0][2])

    def test_lost_grb_save_requires_the_exact_journal_request_even_when_the_file_exists(self):
        from threading import Event
        from unittest.mock import Mock
        document={'document_id':'doc1','revision':7}
        for matches in (True,False):
            with self.subTest(matches=matches), tempfile.TemporaryDirectory() as folder:
                target=Path(folder)/'tested.grb'
                target.write_bytes(b'fixture')
                bridge=Mock()
                calls=[]
                def transport(_method,params,**_kwargs):
                    calls.append(params)
                    if params['name']=='tflex_run':
                        raise TimeoutError('lost save response')
                    request=calls[0]['arguments']
                    self.assertEqual(params['arguments']['operation_id'],request['operation_id'])
                    self.assertEqual(params['arguments']['expected_request'],{
                        key:value for key,value in request.items() if key!='operation_id'
                    })
                    return {'structuredContent':{
                        'status':'succeeded','request_matches':matches,'context':{'document':document},
                        'operation':{'id':'save_document','status':'succeeded',
                                     'operation_id':request['operation_id'],'document_after':document},
                    }}
                bridge.call.side_effect=transport
                if matches:
                    BoundMcp.save_checked_grb(bridge,target,document,Event())
                else:
                    with self.assertRaisesRegex(RuntimeError,'Исход сохранения не подтверждён'):
                        BoundMcp.save_checked_grb(bridge,target,document,Event())
                self.assertEqual([call['name'] for call in calls],['tflex_run','tflex_operation_reconcile'])

    def test_passport_save_waits_for_current_feature_report(self):
        class PassportMcp(FakeMcp):
            passport_revision=2

            def call(self,method,params):
                if params['name']=='tflex_get_drawing_passport':
                    self.calls.append(params)
                    return {'structuredContent':{'drawing_id':params['arguments']['drawing_id'],
                                                 'revision':self.passport_revision}}
                return super().call(method,params)

        bound=BoundMcp({'tflex_pid':'42'},lambda *_:None,target=Target(),factory=PassportMcp)
        args={'id':'save_document','args':{'path':r'C:\test\model.grb'},
              'document_id':'doc1','expected_revision':1,'operation_id':'save'}
        request={'name':'tflex_run','arguments':args}
        try:
            bound.construction_document_id='doc1'
            bound.construction_passports={'p':2}
            self.assertEqual(payload(bound.call('tools/call',request))['status'],'deferred')
            report={'document_id':'doc1','revision':1,'passport_revision':2,
                    'geometry_valid':True,'body_count':1,'all_checks_passed':True,
                    'features':[{'feature_id':'bore','status':'checks_passed'}]}
            for key,value in [('revision',0),('passport_revision',1),('geometry_valid',False),('all_checks_passed',False)]:
                with self.subTest(key=key):
                    bound.model_feature_reports['p']={**report,key:value}
                    self.assertEqual(payload(bound.call('tools/call',request))['status'],'deferred')
            self.assertFalse(any(call['name']=='tflex_run' for call in bound.mcp.calls))
            bound.model_feature_reports['p']=report
            bound.mcp.passport_revision=3
            rejected=payload(bound.call('tools/call',request))
            self.assertEqual(rejected['error']['code'],'PASSPORT_REVISION_MISMATCH')
            self.assertFalse(any(call['name']=='tflex_run' for call in bound.mcp.calls))
            bound.mcp.passport_revision=2
            self.assertEqual(payload(bound.call('tools/call',request))['status'],'succeeded')
            self.assertEqual(bound.mcp.calls[-1],request)
        finally:
            bound.close()

    def test_drawing_approval_checks_catalogue_and_every_reviewed_workflow_step(self):
        class CatalogueMcp(FakeMcp):
            def call(self,method,params):
                if params['name']!='tflex_describe_operation':
                    return super().call(method,params)
                identifier=params['arguments']['id']
                groups={'add_end_diameter_dimension':'drawing','create_flange_drawing':'document',
                        'create_block':'primitive','save_document':'document'}
                if identifier in groups:
                    result={'id':identifier,'group':groups[identifier],'reachable_via':'run','mutates':True}
                elif identifier in ('recipe:drawing','recipe:mixed'):
                    other='create_flange_drawing' if identifier=='recipe:drawing' else 'create_block'
                    result={'source_sha256':'fixture','steps':[
                        {'id':other},{'id':'add_end_diameter_dimension'}]}
                else:
                    return {'isError':True,'structuredContent':{'status':'failed'}}
                return {'structuredContent':{'status':'succeeded','result':result}}
        bound=BoundMcp({'tflex_pid':'42'},lambda *_:None,target=Target(),factory=CatalogueMcp)
        try:
            for operation in ('create_flange_drawing','add_end_diameter_dimension','recipe:drawing'):
                self.assertTrue(bound.is_drawing_operation(operation),operation)
            for operation in ('create_block','save_document','recipe:mixed','recipe:unknown',None):
                self.assertFalse(bound.is_drawing_operation(operation),operation)
        finally:
            bound.close()

    def test_short_drawing_projection_check_targets_a_drawing_without_building(self):
        from drawing_layout_review import requested_drawing_projection_check

        for prompt, axis in (
            ('Проверь габарит по Z на чертеже', 'Z'),
            ('Сверь габарит чертежа по оси X с моделью.', 'X'),
            ('Проверь все габариты текущего чертежа', 'ALL'),
        ):
            with self.subTest(prompt=prompt):
                self.assertEqual(requested_drawing_projection_check(prompt), axis)
                task=Task(prompt)
                self.assertEqual(task.open_source_kind(),'drawing')
                self.assertEqual(task.plan,{'analysis','verify'})
        for prompt in ('Проверь размеры модели', 'Проверь габариты чертежа и сохрани',
                       'Перестрой чертёж и проверь габарит по Z'):
            self.assertIsNone(requested_drawing_projection_check(prompt))


    def test_drawing_request_keeps_model_from_drawing_distinct(self):
        from progress import Task
        for prompt in ('построй чертеж по ней','Построить чертёж по модели','Оформи лист','Нанеси размеры',
                       'сделай по ней чертеж','построй по открытой модели чертеж'):
            self.assertTrue(Task(prompt).requests_drawing(),prompt)
        for prompt in ('Построй модель по чертежу','не строй чертёж','Не нужно, не создавай чертёж','Проверь чертёж'):
            self.assertFalse(Task(prompt).requests_drawing(),prompt)

    def test_document_choice_is_distinct_from_dimension_clarification(self):
        from progress import Task, asks_for_document
        self.assertTrue(asks_for_document('Можете выбрать bracket.grb в интерфейсе чата как целевой документ?'))
        self.assertTrue(asks_for_document('[ВЫБОР_ДОКУМЕНТА] Укажите исходную модель.'))
        self.assertFalse(asks_for_document('Подтвердите размер гнезда 26 мм?'))
        self.assertTrue(Task('сделай по нему модель').references_open_document())
        self.assertTrue(Task('построй модель по открытому чертежу').references_open_document())

    def test_pdf_output_requires_an_explicit_request(self):
        from progress import Task
        self.assertFalse(Task.requests_pdf('Сделай чертёж по модели, выноски и размеры по ЕСКД.'))
        self.assertFalse(Task.requests_pdf('Сделай чертёж по исходнику source.pdf.'))
        self.assertFalse(Task.requests_pdf('Сохрани GRB, PDF не нужен.'))
        self.assertTrue(Task.requests_pdf('Сохрани чертёж и экспортируй его в PDF.'))
        self.assertTrue(Task.requests_pdf('Сохрани GRB и PDF.'))

        bound=BoundMcp({'tflex_pid':'42'},lambda *_:None,target=Target(),factory=FakeMcp)
        try:
            params={'name':'tflex_export_drawing_pdf','arguments':{'page_name':'Лист','path':'drawing.pdf'}}
            bound.pdf_output_requested=False
            result=bound.call('tools/call',params)
            self.assertEqual(payload(result)['error']['code'],'PDF_OUTPUT_NOT_REQUESTED')
            self.assertNotIn(params,bound.mcp.calls)
            bound.pdf_output_requested=True
            bound.call('tools/call',params)
            self.assertIn(params,bound.mcp.calls)
        finally:bound.close()

    def test_drawing_batch_verifies_the_task_in_one_mcp_call(self):
        from progress import Task,event
        task=Task('сделай чертёж по модели')
        start=task.started
        technical={'tool':'tflex_codemode_drawing','arguments':{}}
        task.accept(event('task_started',time=start))
        task.accept(event('stage_started',time=start+0.1,operation_id='batch',technical=technical))
        task.accept(event('stage_completed',time=start+3,operation_id='batch',success=True,
                          technical={**technical,'verification_ms':400}))
        task.accept(event('task_completed',time=start+3))
        self.assertEqual(task.state,'Завершено')
        self.assertEqual(task.metrics['tool_calls'],1)
        self.assertAlmostEqual(task.phase_seconds['verify'],.4,places=5)

    def test_batch_schemas_are_reused_by_single_lookup(self):
        class BatchMcp(FakeMcp):
            def call(self,method,params):
                if params['name']=='tflex_describe_operations':
                    self.calls.append(params)
                    return {'structuredContent':{'status':'succeeded','operations':[
                        {'id':'extrude','title':'Выдавливание','inputSchema':{'type':'object'}},
                        {'id':'boolean','title':'Булева операция','inputSchema':{'type':'object'}},
                        {'id':'recipe:example','title':'Сценарий'}]}}
                return super().call(method,params)
        m=BoundMcp({'tflex_pid':'42'},lambda *x:None,target=Target(),factory=BatchMcp)
        try:
            m.call('tools/call',{'name':'tflex_describe_operations','arguments':{'ids':['extrude','boolean','recipe:example']}})
            call={'name':'tflex_describe_operation','arguments':{'id':'extrude'}}
            result=m.call('tools/call',call)
            payload(result)['result']['inputSchema']['type']='changed'
            self.assertEqual(payload(m.call('tools/call',call))['result']['inputSchema']['type'],'object')
            self.assertEqual(m.stage_label('tflex_run',{'id':'extrude'}),'Выдавливание')
            self.assertNotIn(call,m.mcp.calls)
            self.assertNotIn('recipe:example',m.schema_cache)
        finally:m.close()
    def test_target_death(self):
        t=Target();m=BoundMcp({'tflex_pid':'42'},lambda *x:None,target=t,factory=FakeMcp);t.live=False
        with self.assertRaises(RuntimeError):m.call('tools/list',{})
        m.close()
    def test_cancel_bypasses_running_lock(self):
        class BlockingMcp(FakeMcp):
            def __init__(self,settings):
                super().__init__(settings);self.entered=threading.Event();self.cancelled=threading.Event()
            def call(self,method,params):
                if params['name']=='tflex_run':
                    self.entered.set()
                    if not self.cancelled.wait(3):raise TimeoutError('Cancel was blocked by run lock')
                if params['name']=='tflex_operation_cancel':
                    self.cancel_id=params['arguments']['operation_id'];self.cancelled.set()
                return super().call(method,params)
        m=BoundMcp({'tflex_pid':'42'},lambda *x:None,target=Target(),factory=BlockingMcp)
        errors=[]
        def run():
            try:m.call('tools/call',{'name':'tflex_run','arguments':{'id':'recipe','operation_id':'uuid-123'}})
            except Exception as e:errors.append(e)
        thread=threading.Thread(target=run);thread.start();self.assertTrue(m.mcp.entered.wait(1))
        result=m.cancel_current();thread.join(2)
        self.assertFalse(thread.is_alive());self.assertFalse(errors);self.assertEqual(m.mcp.cancel_id,'uuid-123')
        self.assertIsNone(m.active_operation_id);self.assertIsNone(m.cancel_current());m.close()
    def test_malformed_document_inventory_cannot_be_treated_as_empty(self):
        from unittest.mock import patch

        m=BoundMcp({'tflex_pid':'42'},lambda *x:None,target=Target(),factory=FakeMcp)
        self.addCleanup(m.close)
        with patch.object(m,'audit_transport',return_value={'structuredContent':{'status':'succeeded'}}):
            with self.assertRaisesRegex(RuntimeError,'не подтвердил список'):
                m.list_documents()
        self.assertEqual(m.documents[0]['document_id'],'doc1')
        with patch.object(m,'audit_transport',return_value={
                'structuredContent':{'status':'succeeded','documents':[]}}):
            self.assertEqual(m.list_documents(),[])

    def test_document_switch_requires_confirmation(self):
        m=BoundMcp({'tflex_pid':'42'},lambda *x:None,target=Target(),factory=FakeMcp)
        for op in ('create_document','open_document'):
            with self.assertRaisesRegex(ValueError,'не подтверждена'):
                m.call('tools/call',{'name':'tflex_run','arguments':{'id':op,'args':{'path':'test.grb'}}})
        self.assertFalse(any(c['name']=='tflex_run' for c in m.mcp.calls));m.close()
        questions=[]
        def approve(question,args):questions.append((question,args));return True
        m=BoundMcp({'tflex_pid':'42'},lambda *x:None,target=Target(),factory=FakeMcp,confirm_document=approve)
        m.call('tools/call',{'name':'tflex_run','arguments':{'id':'create_document','operation_id':'new-document'}})
        self.assertEqual(len(questions),1);self.assertIn('новую деталь',questions[0][0])
        m.create_task_document('task-document')
        self.assertEqual(len(questions),1)
        self.assertEqual(m.mcp.calls[-1]['arguments'],{'id':'create_document','args':{},'operation_id':'task-document'})
        m.close()
    def test_recovers_only_the_journaled_empty_new_document(self):
        from unittest.mock import patch
        previous={'document_id':'previous','revision':3}
        created={'document_id':'new','revision':0,'path':''}
        operation_id='create-once'
        for change in ('none','new_revision','changed_contents','sketch_added','coordinate_system_added',
                       'custom_plane_added','different_uuid','wrong_instance','blocked','lost_response'):
            with self.subTest(change=change):
                m=BoundMcp({'tflex_pid':'42'},lambda *x:None,target=Target(),factory=FakeMcp)
                m.document=previous
                receipt={'id':'create_document','operation_id':operation_id,'status':'committed_unverified',
                         'instance_id':m.application_id,'args':{},'document_after':created}
                context={'status':'succeeded','instance_id':m.application_id,'document':created,
                         'operations':[],'profiles':[],'nodes':[],'paths':[],'sketches':[],'lcss':[],
                         'planes':[{'type':'StandardWorkplane','name':name} for name in ('Front','Top','Left')]}
                proof={'status':'succeeded','context':context,'operation':receipt}
                if change=='new_revision':context['document']={**created,'revision':1}
                if change=='changed_contents':context['operations']=[{'ref':{'id':12}}]
                if change=='sketch_added':context['sketches']=[{'ref':{'id':13}}]
                if change=='coordinate_system_added':context['lcss']=[{'ref':{'id':14}}]
                if change=='custom_plane_added':context['planes'][0]={'type':'OffsetWorkplane'}
                if change=='different_uuid':receipt['operation_id']='some-other-call'
                if change=='wrong_instance':receipt['instance_id']='another-process'
                if change=='blocked':proof['mutation_unblocked']=False
                original={'isError':True,'structuredContent':{'status':'committed_unverified'}}
                error=ConnectionResetError('lost reply') if change=='lost_response' else None
                with patch.object(m,'call',return_value=original,side_effect=error) as create, \
                     patch.object(m,'audit_transport',return_value={'structuredContent':proof}) as reconcile:
                    result=m.create_task_document(operation_id)
                    create.assert_called_once()
                    reconcile.assert_called_once_with('tflex_operation_reconcile',{'operation_id':operation_id})
                if change in ('none','lost_response'):
                    self.assertTrue(payload(result)['recovered_document_creation'])
                    self.assertEqual(m.document,created)
                else:
                    self.assertIs(result,original)
                    self.assertEqual(m.document,previous)
                m.close()

    def test_codex_cad_approval_requires_current_turn_and_explicit_consent(self):
        from codex_session import CodexSession
        prompts=[];responses=[]
        session=CodexSession({},object(),lambda name,args: prompts.append((name,args)) or True,lambda _:None)
        session.active=True;session.thread_id='chat';session.turn_id='turn';session._write=responses.append
        params={'serverName':'tflex','mode':'form','threadId':'chat','turnId':'turn',
                'requestedSchema':{'type':'object','properties':{}},
                '_meta':{'codex_approval_kind':'mcp_tool_call','tool_name':'tflex_run',
                         'tool_params':{'id':'create_block'}}}
        def ask(**overrides):
            session._approval({'id':1,'method':'mcpServer/elicitation/request','params':{**params,**overrides}})
            return responses[-1]['result']
        self.assertEqual(ask(),{'action':'accept','content':{}})
        self.assertEqual(prompts,[('tflex_run',{'id':'create_block'})])
        for overrides in ({'serverName':'other'},{'mode':'url'},{'turnId':'old'},{'_meta':{}},{'threadId':'old'}):
            self.assertEqual(ask(**overrides),{'action':'decline'})
        self.assertEqual(len(prompts),1)
        batch_meta={**params['_meta'],'tool_name':'tflex_codemode_drawing',
                    'tool_params':{'document_id':'model','expected_revision':5}}
        self.assertEqual(ask(_meta=batch_meta),{'action':'accept','content':{}})
        self.assertEqual(prompts[-1],('tflex_codemode_drawing',batch_meta['tool_params']))
        session.approve=lambda *_:False
        self.assertEqual(ask(),{'action':'decline'})
        self.assertEqual(ask(_meta=batch_meta),{'action':'decline'})
        passport_meta={**params['_meta'],'tool_name':'tflex_save_drawing_passport',
                       'tool_params':{'drawing_id':'drawing-1','expected_revision':1}}
        session.approve=lambda *_:self.fail('Passport save must not prompt')
        self.assertEqual(ask(_meta=passport_meta),{'action':'accept','content':{}})
        self.assertEqual(ask(_meta=passport_meta,turnId='old'),{'action':'decline'})
        session.stop_requested.set()
        session.approve=lambda *_:self.fail('Stopped turn must not prompt')
        self.assertEqual(ask(),{'action':'decline'})
        self.assertEqual(ask(_meta=passport_meta),{'action':'decline'})
    def test_model_list_failure_does_not_cache_empty(self):
        from codex_session import CodexSession
        session=CodexSession({},None,None,lambda *x:None)
        session.proc=object()
        def failed(*args):raise RuntimeError('temporary failure')
        session.request=failed
        with self.assertRaises(RuntimeError):session.list_models()
        self.assertIsNone(session.models)
        session.request=lambda *args:{'data':[{'id':'available-model'}]}
        self.assertEqual(session.list_models(),[{'id':'available-model'}])

    def test_codex_clarification_turns_keep_thread_and_task_identity(self):
        from unittest.mock import Mock
        from codex_session import CodexSession
        emitted=[]
        requests=[]
        transport=Mock()
        session=CodexSession({},transport,lambda *_:False,emitted.append)
        session.thread_id='fixed-thread'
        session.model='fixture'

        def request(method,params):
            self.assertEqual(method,'turn/start')
            self.assertEqual(params['threadId'],'fixed-thread')
            requests.append(params['input'])
            turn_id='turn-'+str(len(requests))
            question='Подтверждаете шестигранное гнездо 26 мм?' if len(requests)==1 else 'Ответ принят.'
            session.events.put({'method':'item/completed','params':{'turnId':turn_id,'item':{
                'type':'agentMessage','id':'message-'+turn_id,'text':question,'phase':'final_answer'}}})
            session.events.put({'method':'turn/completed','params':{'turn':{'id':turn_id,'status':'completed'}}})
            return {'turn':{'id':turn_id}}

        session.request=request
        answer,interrupted,_=session.send('Построй модель по паспорту drawing-1',[Path('fixture.png')],task_id='same-task')
        self.assertFalse(interrupted)
        self.assertIn('26 мм?',answer[1])
        reply,interrupted,_=session.send('да',[],task_id='same-task')
        self.assertFalse(interrupted)
        self.assertEqual(reply[1],'Ответ принят.')
        self.assertEqual(requests[1],[{'type':'text','text':'да'}])
        self.assertEqual(session.task_ids,{'turn-1':'same-task','turn-2':'same-task'})
        self.assertEqual([event['type'] for event in emitted],['message_completed','message_completed'])

    def test_codex_untagged_intermediate_text_is_not_published_as_a_final_answer(self):
        from unittest.mock import Mock
        from codex_session import CodexSession

        emitted=[]
        session=CodexSession({},Mock(),lambda *_:False,emitted.append)
        session.thread_id='thread'
        session.model='fixture'
        session.request=lambda *_:{'turn':{'id':'turn'}}
        for method,item in (
            ('item/completed',{'type':'agentMessage','id':'draft','text':'Сверяю revision.'}),
            ('item/started',{'type':'mcpToolCall','id':'tool','tool':'tflex_get_context'}),
            ('item/completed',{'type':'mcpToolCall','id':'tool','tool':'tflex_get_context','status':'completed'}),
            ('item/completed',{'type':'agentMessage','id':'result','text':'Модель проверена.'}),
        ):
            session.events.put({'method':method,'params':{'turnId':'turn','item':item}})
        session.events.put({'method':'turn/completed','params':{'turn':{'id':'turn','status':'completed'}}})
        answer,interrupted,_=session.send('Проверь модель',[])
        self.assertFalse(interrupted)
        self.assertEqual(answer,('result','Модель проверена.'))
        self.assertEqual([(row['item_id'],row['phase']) for row in emitted if row['type']=='message_completed'],
                         [('draft','commentary'),('result','final_answer')])

    def test_codex_thread_start_includes_shared_rules_and_pinned_mcp(self):
        from unittest.mock import Mock
        from chat_system_rules import CHAT_SYSTEM_RULES
        from codex_session import CodexSession

        mcp=Mock(pid=42,application_id='owned-cad',mode_instructions='Режим Codemode')
        session=CodexSession({'codex_model':'fixture'},mcp,lambda *_:False,Mock())
        session.list_models=Mock(return_value=[{'model':'fixture','supportedReasoningEfforts':[
            {'reasoningEffort':'medium'}]}])
        session.request=Mock(side_effect=[{'model':'fixture','thread':{'id':'thread'}},
            {'data':[{'name':'tflex','tools':['tflex_run']}] }])
        session.start()
        method,params=session.request.call_args_list[0].args
        self.assertEqual(method,'thread/start')
        instructions=params['developerInstructions']
        self.assertEqual(instructions.count(CHAT_SYSTEM_RULES),1)
        self.assertIn('Всегда отвечай в окне чата по-русски',instructions)
        self.assertIn('instance_id=owned-cad',instructions)
        self.assertIn('Режим Codemode',instructions)

    def test_codex_inherited_servers_disabled(self):
        from codex_session import inherited_mcp_overrides
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'config.toml'
            path.write_text('[mcp_servers.kompas]\ncommand="kompas"\n[mcp_servers.tflex-codex]\ncommand="node"\n[mcp_servers.tflex]\ncommand="proxy"\n',encoding='utf-8')
            overrides=inherited_mcp_overrides(folder)
            self.assertFalse(overrides['mcp_servers.kompas.enabled'])
            self.assertFalse(overrides['mcp_servers.tflex-codex.enabled'])
            self.assertNotIn('mcp_servers.tflex.enabled',overrides)
            path.write_text('not valid toml [',encoding='utf-8')
            with self.assertRaises(RuntimeError):inherited_mcp_overrides(folder)
    def test_codex_keeps_the_same_task_and_document_after_a_textual_recipe_miss(self):
        import app
        from types import SimpleNamespace
        import threading
        from unittest.mock import Mock

        task=app.Task('Добавь фаску 2 мм на указанной кромке.')
        for started in (False,True):
            with self.subTest(write_already_sent=started):
                first=('search','Нет подходящего workflow. {"name":"tflex_verify_model_features","arguments":{}}')
                metrics={'cad_mutation_attempted':started}
                def send(text,images,task_id):
                    if 'Продолжай ту же задачу пошагово' not in text:
                        return first,False,{}
                    metrics['cad_mutation_attempted']=True
                    return ('done','Фаска проверена.'),False,{}
                codex=SimpleNamespace(model='test',send=Mock(side_effect=send))
                mcp=SimpleNamespace(document={'document_id':'fixture','revision':9},drawing_assumptions_allowed=False)
                window=SimpleNamespace(settings={'mcp_mode':'Codemode'},mcp=mcp,codex=codex,
                    cancelled=threading.Event(),ensure_codex=Mock(),task_journals={task.id:Mock()},
                    open_target_prompt=app.App.open_target_prompt)
                publish=Mock()
                app.App.run_task_turns(window,task,task.prompt,[],'Codex',None,metrics,publish)
                self.assertEqual(codex.send.call_count,1 if started else 2)
                if not started:
                    args=codex.send.call_args
                    self.assertEqual(args.kwargs['task_id'],task.id)
                    self.assertIn('document_id=fixture, revision=9',args.args[0])
                    self.assertIn('Продолжай ту же задачу пошагово',args.args[0])
                    publish.assert_any_call('message_superseded',item_id='search')

    def test_connection_shortcuts_follow_physical_keys_on_windows(self):
        import app
        from types import SimpleNamespace
        from unittest.mock import Mock, patch

        entry=Mock()
        app.App.setup_paste(None,entry)
        shortcuts=dict(call.args for call in entry.bind.call_args_list)
        handler=shortcuts['<Control-KeyPress>']
        with patch('app.sys.platform','win32'):
            self.assertEqual(handler(SimpleNamespace(keysym='Cyrillic_ef',keycode=0x41)),'break')
            self.assertEqual(handler(SimpleNamespace(keysym='Cyrillic_es',keycode=0x43)),'break')
            self.assertEqual(handler(SimpleNamespace(keysym='Cyrillic_em',keycode=0x56)),'break')
            self.assertIsNone(handler(SimpleNamespace(keysym='Cyrillic_en',keycode=0x59)))
        entry.selection_range.assert_called_once_with(0,'end')
        entry.icursor.assert_called_once_with('end')
        self.assertEqual([call.args[0] for call in entry.event_generate.call_args_list],['<<Copy>>','<<Paste>>'])

    def test_an_example_that_mentions_the_clarification_marker_does_not_pause_the_task(self):
        from progress import clarification
        fence=chr(96)*3
        self.assertFalse(clarification('Ответ должен использовать метку [УТОЧНЕНИЕ].'))
        self.assertFalse(clarification(f'Пример\n{fence}\n[УТОЧНЕНИЕ] Какой размер?\n{fence}'))
        self.assertTrue(clarification('[УТОЧНЕНИЕ] Какой размер принять?'))
        self.assertTrue(clarification('Есть ли отклонения от симметрии?'))
        self.assertTrue(clarification('Подтверждаете глубину 35 мм?'))
        self.assertTrue(clarification('Нужно ли продолжить паз насквозь?'))
        for text in (
            'Принял размеры.\n\nЕсть ли отклонения в требованиях или операциях, которые могли '
            'требовать изменения этого ответа?',
            'Есть ли у вас ещё вопросы?', 'Готовы ли вы продолжить?', 'Чем ещё могу помочь?',
        ):
            with self.subTest(text=text):
                self.assertFalse(clarification(text))


    def test_progress_and_redaction(self):
        self.assertEqual(stage_label('tflex_run',{'id':'hole'}),'Создаю отверстие')
        self.assertEqual(safe({'secret':'x'})['secret'],'[скрыто]')
    def test_inspection_formatters(self):
        import app
        text=app.measurement_text({'status':'succeeded','context':{'document':{'title':'Cube','revision':3}},
            'measurement':{'body_count':1,'volume_mm3':109.292,'size_mm':[5,5,5],'valid':True}})
        self.assertIn('109.292',text);self.assertIn('подтверждена',text)
        with tempfile.TemporaryDirectory() as folder:
            journal=Path(folder)/'operations.jsonl'
            journal.write_text('\n'.join(json.dumps({'operation_id':str(i),'id':'hole','status':'succeeded','secret':'hidden'}) for i in range(205))+'\n{broken',encoding='utf-8')
            registry=Path(folder)/'42.json';registry.write_text(json.dumps({'journal':str(journal),'secret':'registry-secret'}),encoding='utf-8')
            report=app.read_journal_text(registry)
            self.assertIn('Последние записи: 200',report);self.assertNotIn('registry-secret',report);self.assertNotIn('hidden',report)
            self.assertIn('UUID: 204',report);self.assertIn('Пропущено неполных/повреждённых строк: 1',report)
    def test_codex_mutation_prompt_reaches_tk_and_returns_dialog_decision(self):
        import time
        from unittest.mock import patch
        import app
        from codex_session import CodexSession
        with patch.object(app,'load_settings',return_value=dict(app.DEFAULT)):
            ui=app.App()
        ui.withdraw()
        try:
            replies=[]
            session=CodexSession({},object(),ui.approve,ui.emit)
            session.active=True;session.thread_id='thread';session.turn_id='turn';session._write=replies.append
            prompt={'method':'mcpServer/elicitation/request','id':1,'params':{
                'threadId':'thread','turnId':'turn','serverName':'tflex','mode':'form',
                'requestedSchema':{'type':'object','properties':{}},
                '_meta':{'codex_approval_kind':'mcp_tool_call','tool_name':'tflex_run',
                         'tool_params':{'id':'create_block','args':{'x_mm':5}}}}}
            with patch.object(app.messagebox,'askyesno',side_effect=[False,True]) as dialog:
                for action in ('decline','accept'):
                    worker=threading.Thread(target=session._approval,args=(prompt,),daemon=True)
                    worker.start()
                    deadline=time.monotonic()+3
                    while worker.is_alive() and time.monotonic()<deadline:
                        ui.update()
                        worker.join(.01)
                    self.assertFalse(worker.is_alive())
                    self.assertEqual(replies[-1]['result']['action'],action)
                self.assertEqual(dialog.call_count,2)
                self.assertIn('Создаю блок',dialog.call_args.args[1])
                self.assertIn('"x_mm": 5',dialog.call_args.args[1])
        finally:
            ui.cancelled.set()
            ui.destroy()
    def test_ui_and_attachment(self):
        from unittest.mock import patch
        import app
        from PIL import Image
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'pic.png';Image.new('RGB',(140,90),'red').save(path)
            with patch.object(app,'load_settings',return_value=dict(app.DEFAULT)):
                ui=app.App();ui.withdraw();ui.images=[path];ui.update_attachments();ui.update_idletasks()
                self.assertEqual(len(ui.preview.winfo_children()),1);ui.remove_image(0);self.assertEqual(len(ui.images),0)
                self.assertIn('T-FLEX',ui.title())
                self.assertEqual(ui.measure_button.cget('text'),'Проверить геометрию')
                ui.journal_root=Path(folder)/'logs'
                journal=app.TaskJournal(ui.journal_root,'plate')
                journal.record('task_input',text='Построй плиту',provider='API',mode='Codemode')
                ui.set_busy(True)
                window=ui.show_journals()
                self.assertEqual(window.title(),'Журналы построений')
                window.destroy()
                window=ui.show_inspection('Проверка','Тестовое измерение');self.assertTrue(window.winfo_exists());window.destroy();ui.destroy()
if __name__=='__main__':unittest.main()
