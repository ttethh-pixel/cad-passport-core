import threading
from pathlib import Path
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from app import App
from drawing_input import requested_saved_passport
from progress import Task


class ConstructionPassportTests(unittest.TestCase):
    def setUp(self):
        self.phases = []
        self.app = SimpleNamespace(
            cancelled=threading.Event(),
            mcp=SimpleNamespace(document={'document_id':'part'}, drawing_assumptions_allowed=False,
                                check_current_passport_revisions=Mock(),
                                call=Mock(return_value={'structuredContent':{'status':'succeeded','match':None}})),
            task_document_id='part', settings={'drawing_text_only':True},
            task_journals={'task':Mock()}, agent=Mock(), open_target_prompt=Mock(return_value='Документ part'),
            read_drawing_passport=Mock(), create_construction_document=Mock(),
        )
        self.app.try_raster_stock_prototype = Mock(return_value=False)
        self.app.check_construction_passports = lambda ids: App.check_construction_passports(self.app, ids)
        self.app.begin_passport_build = lambda *args: App.begin_passport_build(self.app, *args)
        self.task = Task('Построй модель', id='task')
        self.app.agent.run.side_effect = self.agent_response

    def agent_response(self, *_args, **_kwargs):
        self.phases.append(self.app.mcp.passport_only)
        return 'assistant', 'Готово'

    def record(self, *, linked=True):
        body = {'passport':{'source_requirements':[{'feature_id':'bore'}]}}
        audit = {'features':[{'id':'bore' if linked else 'rib'}], 'complete_for_listed_features':True}
        return {'revision':2, 'body':body, 'audit':audit}

    def run_task(self, passport_id=None):
        App.run_task_turns(self.app,self.task,'Прочитай лист',[],'API',None,{},Mock(),
                           passport_id,('passport',),prepare_first=True)

    def test_clarification_reuses_the_verified_image_after_original_path_disappears(self):
        from tempfile import TemporaryDirectory
        from task_journal import TaskJournal, records

        with TemporaryDirectory() as folder:
            original = Path(folder) / 'drawing.jpg'
            drawing = b'original drawing bytes'
            original.write_bytes(drawing)
            self.task.attachments[None] = (original,)
            journal = TaskJournal(Path(folder) / 'logs', self.task.id)
            self.app.task_journals[self.task.id] = journal
            journal.inputs([original], 'Вложение пользователя')
            turns = []

            def respond(prompt, images, *args, source_images, task_id, **kwargs):
                self.assertEqual(task_id, self.task.id)
                self.assertEqual([path.read_bytes() for path in images], [drawing])
                self.assertEqual([path.read_bytes() for path in source_images], [drawing])
                turns.append(prompt)
                if len(turns) == 1:
                    return 'question', '[УТОЧНЕНИЕ] Какая глубина отверстия?'
                return 'answer', 'Ответ принят.'

            def reply(*args):
                original.unlink()
                return '12 мм'

            self.app.agent.run.side_effect = respond
            self.app.wait_task_answer = reply
            self.app.settings['drawing_text_only'] = False
            self.app.check_construction_passports = Mock(return_value=(None, [], {'drawing-1': 3}))
            self.app.begin_passport_build = Mock(return_value=None)
            publish = Mock()
            App.run_task_turns(self.app, self.task, self.task.prompt, [original], 'API', None,
                               {}, publish, 'drawing-1', ('drawing-1',), prepare_first=True)
            self.assertEqual(len(turns), 2)
            self.assertIn('12 мм', turns[-1])
            publish.assert_any_call('clarification_requested', item_id='question', document=False)
            self.assertFalse(any(row['kind'] == 'attachment_error' for row in records(journal.path / 'events.jsonl')))

    def test_bracket_checked_plan_runs_and_verifies_without_provider_turns(self):
        self.app.read_drawing_passport.return_value={**self.record(),'revision':4}
        self.app.mcp.document={'document_id':'part','revision':1}
        self.app.approve=Mock()
        self.app.emit=Mock()
        self.app.log=Mock()
        agent=Mock()
        report=Mock()
        agent.build_invoker.return_value=report
        first={'id':'create_block','document_id':'part','expected_revision':1,'args':{}}
        self.app.mcp.call=Mock(return_value={'structuredContent':{
            'status':'succeeded','plan_id':'plan','direct_run_allowed':False,
            'first_call':first,'steps':[{'id':'create_block'}],
        }})
        def select(_, drawing_id, *_args, **_kwargs):
            metrics['typed_passport_revision']=4
            metrics['typed_passport_kind']='two_ear_bracket'
        def execute(*_args, **_kwargs):
            self.app.mcp.document={'document_id':'part','revision':2}
            return {'status':'succeeded','applied_steps':1}
        agent.execute_checked_plan.side_effect=execute
        metrics={}
        with patch('app.run_passport_recipe',side_effect=select), patch('app.ApiAgent',return_value=agent):
            self.assertIsNone(App.begin_passport_build(self.app,self.task,'passport',[],{'passport':4},True,Mock(),metrics))
        agent.run.assert_not_called()
        report.assert_called_once_with('tflex_verify_model_features',{'document_id':'part','expected_revision':2,
                                       'drawing_id':'passport','passport_revision':4,'features':[]})
        self.assertEqual(metrics['execution_route'],'passport_stepwise')

    def test_unlinked_features_block_construction_without_opt_in_for_assumptions(self):
        self.app.read_drawing_passport.return_value = self.record(linked=False)
        with patch('app.run_passport_recipe') as recipe:
            with self.assertRaisesRegex(RuntimeError, 'unlinked_features'):
                self.run_task('passport')
            recipe.assert_not_called()
        self.assertEqual(self.phases,[True,True])
        self.app.create_construction_document.assert_not_called()
        self.assertIn('Исправь текущую ревизию', self.app.agent.run.call_args.args[0])

    def test_single_verified_attachment_checks_for_recipe_before_model_build(self):
        self.app.read_drawing_passport.return_value = self.record()
        with patch('app.run_passport_recipe',return_value=None) as recipe:
            self.run_task()
            recipe.assert_called_once()
            self.assertEqual(recipe.call_args.args[1],'passport')
            self.assertEqual(recipe.call_args.kwargs['expected_passport_revision'],2)
        self.assertEqual(self.phases,[True,False])
        self.assertTrue(self.app.agent.run.call_args.kwargs['require_execution'])
        self.app.create_construction_document.assert_called_once()
        prompt=self.app.agent.run.call_args.args[0]
        self.assertIn('Паспорт passport, редакция 2', prompt)
        self.assertIn('tflex_verify_model_features', prompt)
        self.assertIn('Документ part', prompt)

    def test_ambiguous_chamfer_with_selected_edge_waits_before_calling_model(self):
        self.task.prompt='Добавь фаску R2 на выбранном ребре'
        doc={'document_id':'part','revision':3}
        self.app.mcp.document=doc
        self.app.mcp.tools=[]
        self.task.selection={'document':doc,'total':1,'items':[{
            'kind':'edge','ref':{**doc,'kind':'edge','id':7},
        }]}
        self.app.wait_task_answer=Mock(return_value=None)
        publish=Mock()
        App.run_task_turns(self.app,self.task,self.task.prompt,[],'API',None,{},publish)
        self.app.wait_task_answer.assert_called_once()
        self.app.agent.run.assert_not_called()
        self.app.mcp.call.assert_not_called()
        questions=[call.kwargs['text'] for call in publish.call_args_list
                   if call.args[0]=='message_completed']
        self.assertEqual(questions,['Вы имеете в виду скругление R2 или фаску 2 × 45°?'])

    def test_ready_stock_starts_before_the_full_passport_and_uses_checked_plan(self):
        stage={'scope':'rectangular_stock','feature_id':'base','drawing_id':'passport','revision':2,
               'size_mm':[60,30,8],'center_mm':[0,0,4]}
        self.app.mcp.call.return_value={'structuredContent':{'status':'succeeded','revision':2,'next_stage':stage}}
        self.app.mcp.document={'document_id':'part','revision':0}
        self.app.agent.build_invoker.return_value.return_value={
            'direct_run_allowed':False,'plan_id':'checked-stock','steps':['stock'],
            'first_call':{'document_id':'part','expected_revision':0,'id':'create_block'},
        }
        def execute(_plan_id,_plan,_cancelled,*,checkpoint):
            self.app.mcp.document={'document_id':'part','revision':1}
            checkpoint['attempted']={'document_id':'part','operation_id':'stock-write'}
            return {'status':'succeeded','applied_steps':1}
        self.app.agent.execute_checked_plan.side_effect=execute
        metrics={}
        App.start_ready_passport_stage(self.app,'passport',Mock(),metrics)
        self.app.create_construction_document.assert_called_once()
        self.assertTrue(self.app.mcp.passport_only)
        self.assertTrue(metrics['passport_stage_pending'])
        self.assertEqual(metrics['passport_stock_stage']['document_revision'],1)
        self.assertEqual(self.app.agent.execute_checked_plan.call_args.args[0],'checked-stock')

    def test_rounded_stock_adds_reviewed_holes_to_the_owned_document(self):
        self.app.settings['mcp_mode']='MCP'
        self.app.check_passport_stock_stage=lambda *args: App.check_passport_stock_stage(self.app,*args)
        stock={'scope':'rounded_hex_base','feature_id':'base','drawing_id':'passport','revision':2,
               'size_mm':[120,60,20],'center_mm':[0,0,10],'radius_mm':10}
        self.app.mcp.document={'document_id':'part','revision':11}
        metrics={'passport_stock_stage':{**stock,'document_revision':11,'completed_operations':['base-uuid']}}
        stage={**stock,'revision':3,'mounts':{'center_xy_mm':[50,20],'diameter_mm':10}}
        self.app.mcp.call.return_value={'structuredContent':{'status':'succeeded','revision':3,'next_stage':stage}}
        run=self.app.agent.build_invoker.return_value
        run.return_value={'direct_run_allowed':False,'plan_id':'holes','step_count':2,
                          'first_call':{'document_id':'part','expected_revision':11,'id':'create_cylinder'}}
        def execute(_id,_plan,_cancelled,*,checkpoint):
            self.app.mcp.document={'document_id':'part','revision':12}
            checkpoint.update(attempted={'document_id':'part','operation_id':'hole-uuid'},
                              completed_operations=['base-uuid','hole-uuid'])
            return {'status':'succeeded','applied_steps':1}
        self.app.agent.execute_checked_plan.side_effect=execute
        App.start_ready_passport_stage(self.app,'passport',Mock(),metrics)
        self.app.create_construction_document.assert_not_called()
        self.assertEqual(run.call_args.args[1]['completed_operations'],['base-uuid'])
        self.assertEqual(run.call_args.args[1]['passport_revision'],3)
        self.assertEqual(metrics['passport_stock_stage']['completed_operations'],['base-uuid','hole-uuid'])
        self.assertEqual(metrics['passport_stock_stage']['document_revision'],12)

    def test_qwen_build_handoff_uses_saved_dimensions_in_both_cad_modes(self):
        record={'drawing_id':'passport','revision':2,'body':{
            'features':[{'id':'bore','parameters':{'diameter':{'value':60,'unit':'mm','status':'confirmed'}}}],
            'passport':{'source_requirements':[{'feature_id':'bore','source':'Ø60'}]},
        }}
        self.app.read_drawing_passport.return_value=record
        for cad_mode in ('MCP','Codemode'):
            with self.subTest(mode=cad_mode), patch('app.run_passport_recipe',return_value=None) as recipe:
                self.app.settings.update(mode='API',model='shokin-medium',mcp_mode=cad_mode)
                metrics={}
                prompt=App.begin_passport_build(self.app,self.task,'passport',[],{'passport':2},
                                               False,Mock(),metrics)
                self.assertEqual(metrics['locked_construction_passports'],{'passport':2})
                self.assertIn('"diameter":{"value":60,"unit":"mm","status":"confirmed"}',prompt)
                self.assertNotIn('Прочитай следующие сохранённые редакции',prompt)
                self.assertEqual(recipe.call_args.kwargs['expected_passport_revision'],2)
                self.assertEqual(recipe.call_args.kwargs['stepwise_only'],cad_mode=='MCP')

    def test_ocr_draft_asks_once_and_resumes_same_passport(self):
        from backend import PassportProviderStalled
        pending={'revision':1,'body':{'passport':{'gaps':[]}},
                 'audit':{'complete_for_listed_features':False}}
        self.app.read_drawing_passport.side_effect=[pending,pending,self.record()]
        self.app.agent.run.side_effect=[
            PassportProviderStalled('Повтор чтения'), ('written','Готово'), ('built','Модель построена.'),
        ]
        self.app.wait_task_answer=Mock(return_value='Сквозное отверстие Ø6.')
        publish=Mock()
        App.run_task_turns(self.app,self.task,'Построй модель',[],'API',None,{},publish,
                           source_passports=('passport',),prepare_first=True)
        options={'item_id':'passport-input-task','document':False}
        publish.assert_any_call('clarification_requested',**options)
        self.app.wait_task_answer.assert_called_once_with(self.task,None,publish)
        retry=self.app.agent.run.call_args_list[1].args[0]
        self.assertIn('Сквозное отверстие Ø6.',retry)
        self.assertIn('Паспорт passport, редакция 1',retry)
        self.assertEqual(self.app.mcp.construction_passports,{'passport':2})
        self.app.create_construction_document.assert_called_once()

    def test_exhausted_vision_pass_asks_once_then_builds_from_the_same_passport(self):
        from backend import PassportPassExhausted
        self.app.settings['drawing_text_only']=False
        self.app.read_drawing_passport.side_effect=[
            {'revision':4,'body':{'passport':{'gaps':[{'question':'Какая глубина паза?'}]}},
             'audit':{'complete_for_listed_features':False}},
            {'revision':4,'body':{'passport':{'gaps':[{'question':'Какая глубина паза?'}]}}},
            {**self.record(),'revision':5},
        ]
        self.app.agent.run.side_effect=[PassportPassExhausted('passport_writes'),
                                        ('written','Паспорт обновлён.'),('built','Модель построена.')]
        self.app.wait_task_answer=Mock(return_value='Глубина паза 15 мм.')
        publish=Mock()

        App.run_task_turns(self.app,self.task,self.task.prompt,[],'API',None,{},publish,
                           source_passports=('passport',),prepare_first=True)

        first, resumed, build=self.app.agent.run.call_args_list
        self.assertIsNot(first.kwargs['vision_pass'],resumed.kwargs['vision_pass'])
        self.assertEqual(first.kwargs['ready_passport_id'],resumed.kwargs['ready_passport_id'])
        self.assertEqual(first.kwargs['task_id'],resumed.kwargs['task_id'])
        self.assertIn('Глубина паза 15 мм.',resumed.args[0])
        self.assertNotIn('vision_pass',build.kwargs)
        self.assertEqual(self.app.mcp.construction_passports,{'passport':5})
        self.app.wait_task_answer.assert_called_once()
        self.app.create_construction_document.assert_called_once()
        publish.assert_any_call('clarification_requested',item_id='passport-input-task',document=False)

    def test_quick_checkpoint_starts_verified_stock_before_requesting_remaining_features(self):
        self.app.settings.update(drawing_text_only=False,mode='API',model='shokin-medium')
        self.app.task_document_id=None
        self.app.read_drawing_passport.return_value={'revision':2,'body':{'passport':{'gaps':[]}},
            'audit':{'complete_for_listed_features':False}}
        metrics={'review_mode':'Быстро'}
        self.app.wait_task_answer=Mock(return_value=None)

        def start_stock(drawing_id,_publish,run_metrics):
            self.assertEqual(drawing_id,'passport')
            self.app.task_document_id='part'
            run_metrics['passport_stage_pending']=True

        def respond(prompt,_images,_cancelled,**options):
            vision=options['vision_pass']
            if vision.checkpoint_first_write:
                self.assertIsNone(self.app.task_document_id)
                vision.checkpoint_revision=2
                return 'saved','Паспорт сохранён в редакции 2.'
            self.assertEqual(self.app.task_document_id,'part')
            self.assertIn('редакция 2',prompt)
            self.assertIn('Заготовка уже построена',prompt)
            return 'question','[УТОЧНЕНИЕ] Какая глубина паза?'

        self.app.start_ready_passport_stage=Mock(side_effect=start_stock)
        self.app.agent.run.side_effect=respond
        App.run_task_turns(self.app,self.task,self.task.prompt,[],'API',None,metrics,Mock(),
                           'passport',('passport',),prepare_first=True)
        self.app.start_ready_passport_stage.assert_called_once()
        self.assertEqual(self.app.agent.run.call_count,2)
        self.app.wait_task_answer.assert_called_once()

    def test_provider_timeout_resumes_once_with_the_same_passport_before_asking(self):
        from backend import PassportPassExhausted

        self.app.settings.update(drawing_text_only=False,mode='API',model='shokin-medium')
        self.app.read_drawing_passport.return_value={'revision':1,'body':{'passport':{'gaps':[]}},
            'audit':{'complete_for_listed_features':False}}
        self.app.agent.run.side_effect=[PassportPassExhausted('provider_deadline'),
                                       PassportPassExhausted('output_limit')]
        self.app.wait_task_answer=Mock(return_value=None)
        publish=Mock()

        App.run_task_turns(self.app,self.task,self.task.prompt,[],'API',None,{},publish,
                           source_passports=('passport',),prepare_first=True)

        initial,resumed=self.app.agent.run.call_args_list
        self.assertEqual(initial.kwargs['ready_passport_id'],resumed.kwargs['ready_passport_id'])
        self.assertIn('редакция 1',resumed.args[0])
        self.assertEqual(resumed.kwargs['vision_pass'].round_limit,1)
        self.app.wait_task_answer.assert_called_once()
        user_messages=[call.kwargs['text'] for call in publish.call_args_list
                       if call.args[0]=='message_completed']
        self.assertTrue(any('Напишите «продолжи»' in message for message in user_messages))
        self.assertFalse(any('Укажите габариты основания' in message for message in user_messages))

    def test_text_only_pass_uses_original_attachment_for_local_prototype(self):
        from backend import PassportDraftBlocked
        self.task=Task('построй модель по вложению', drawing=True,id='task')
        original=Path('drawing.jpg')
        self.task.attachments[None]=(original,)
        self.app.task_document_id=None
        self.app.agent.local_flash_preset=True
        self.app.agent.passport_draft_tool.return_value=True
        self.app.agent.recover_passport_draft.side_effect=PassportDraftBlocked('Missing width')
        self.app.check_construction_passports=Mock(return_value=('Missing width',[],{}))
        self.app.try_raster_stock_prototype.return_value=True
        self.app.wait_task_answer=Mock()
        publish=Mock()
        metrics={}
        App.run_task_turns(self.app,self.task,self.task.prompt,[],'API',None,metrics,publish,
                           'passport',('passport',),prepare_first=True)
        self.app.try_raster_stock_prototype.assert_called_once_with(original,'passport',publish,metrics)
        self.app.wait_task_answer.assert_not_called()

    def test_codemode_starts_the_same_staged_route_before_the_first_passport_turn(self):
        self.task=Task('построй модель по вложению',drawing=True,id='task')
        original=Path('drawing.jpg')
        self.task.attachments[None]=(original,)
        self.app.task_document_id=None
        self.app.settings.update(mcp_mode='Codemode',model='qwen3.8-flash-next-iq2_xs')
        self.app.agent.passport_draft_tool.return_value=True
        self.app.try_raster_stock_prototype.return_value=True
        publish=Mock()
        metrics={'review_mode':'Быстро'}
        App.run_task_turns(self.app,self.task,self.task.prompt,[],'API',None,metrics,publish,
                           'passport',('passport',),prepare_first=True)
        call=self.app.try_raster_stock_prototype.call_args
        self.assertEqual(call.args,(original,'passport',publish,metrics))
        self.assertTrue(call.kwargs.get('review'))
        self.app.agent.run.assert_not_called()
        self.app.agent.recover_passport_draft.assert_not_called()

    def test_stock_and_readable_features_run_while_passport_review_is_pending(self):
        source=Path('drawing.jpg')
        self.app.read_drawing_passport.side_effect=[
            {'revision':1,'source':{'sha256':'same'},'body':{}},
            {'revision':2,'source':{'sha256':'same'},'preliminary_draft':{'draft':{}},'body':{}},
        ]
        spec={'length':120,'width':70,'thickness':30,'height':100,'diameter':60,
              'extensions':{'geometry':{'notch_xy_mm':[15,30]},'stages':['notches']}}
        reviewing, built, reviewed=(threading.Event() for _ in range(3))
        def review():
            reviewing.set()
            self.assertTrue(built.wait(2))
            reviewed.set()
            return 'review','Паспорт разобран.'

        def stock(*args):
            self.assertTrue(reviewing.wait(2))
            self.assertFalse(reviewed.is_set())
            return {'document_id':'part','revision':3}

        def extension(*args,existing,stages):
            self.assertEqual(existing,{'document_id':'part','revision':3})
            self.assertEqual(stages,['notches'])
            self.assertFalse(reviewed.is_set())
            built.set()
            return {'document_id':'part','revision':4,'features':[]}

        publish=Mock()
        metrics={'review_mode':'Быстро'}
        with patch('app.read_stock_prototype',return_value=spec), patch(
                'app.build_stock_prototype',side_effect=stock), patch(
                'app.execute_support',side_effect=extension), patch('app.support_spec_from_drawing_passport',return_value=None):
            self.assertTrue(App.try_raster_stock_prototype(self.app,source,'passport',publish,metrics,review=review))
        self.assertTrue(reviewed.is_set() and metrics['raster_stock_parallel'])
        self.app.create_construction_document.assert_called_once()
        self.app.agent.save_preliminary_draft.assert_not_called()

    def test_quick_stock_builds_independent_features_before_asking_for_bore_depth(self):
        source=Path('drawing.jpg')
        geometry={'base_xyz_mm':[120,70,30],'tower_diameter_mm':60,'tower_top_z_mm':100,
                  'notch_xy_mm':[15,30],'through_bore_mm':15,'counterbore_diameter_mm':30}
        spec={'length':120,'width':70,'thickness':30,'height':100,'diameter':60,
              'extensions':{'geometry':geometry,'stages':['notches'],'pending':'counterbore_depth_mm'}}
        self.app.read_drawing_passport.return_value={'revision':2,'preliminary_draft':{'draft':{}}}
        publish=Mock()
        applied=[]

        def stage(support,_document,_invoke,*,existing,stages):
            if stages==['bores']:
                self.assertEqual(support.geometry['counterbore_depth_mm'],50)
            applied.append((stages,existing))
            return {'document_id':'part','revision':existing['revision']+1,'features':[]}

        def answer(question):
            self.assertIn('глубина',question)
            self.assertEqual([item[0] for item in applied],[['notches']])
            return '50 мм'

        with patch('app.read_stock_prototype',return_value=spec), patch(
                'app.build_stock_prototype',return_value={'document_id':'part','revision':3}), patch(
                'app.execute_support',side_effect=stage):
            self.assertTrue(App.try_raster_stock_prototype(self.app,source,'passport',publish,
                             {'review_mode':'Быстро'},answer_dimension=answer))
        self.assertEqual(applied,[(['notches'],{'document_id':'part','revision':3}),
                                  (['bores'],{'document_id':'part','revision':4})])
        self.app.create_construction_document.assert_called_once()

    def test_local_passport_uses_structured_first_read_without_consent_to_assume(self):
        self.app.read_drawing_passport.return_value=self.record()
        self.app.agent.local_flash_preset=True
        self.app.agent.passport_draft_tool.return_value=True
        self.app.agent.run.return_value=('built','Модель построена.')
        self.app.agent.recover_passport_draft.return_value=('saved','Паспорт сохранён.')
        publish=Mock()
        metrics={}
        App.run_task_turns(self.app,self.task,self.task.prompt,[],'API',None,metrics,publish,
                           source_passports=('passport',),prepare_first=True)

        self.assertEqual(metrics['passport_first_route'],'structured_draft')
        self.app.agent.recover_passport_draft.assert_called_once()
        self.assertEqual(self.app.agent.recover_passport_draft.call_args.args[0],'passport')
        self.assertFalse(self.app.agent.recover_passport_draft.call_args.kwargs['user_clarified'])
        self.assertFalse(any(call.args[0]=='clarification_requested' for call in publish.call_args_list))
        self.app.create_construction_document.assert_called_once()
        self.app.agent.run.assert_called_once()

    def test_assumption_consent_still_allows_distinct_questions_on_same_passport(self):
        from backend import PassportProviderStalled

        def pending(revision, question):
            return {'revision':revision,'body':{'passport':{'gaps':[{'question':question}]}},
                    'audit':{'complete_for_listed_features':False}}
        first=pending(1,'Какой контур основания на виде сверху?')
        second=pending(2,'Какие отверстия проходят через основание?')
        ready={**self.record(),'revision':3}
        self.task=Task('Построй модель, неоднозначные размеры прими самостоятельно.',id='task')
        self.app.mcp.drawing_assumptions_allowed=True
        self.app.read_drawing_passport.side_effect=[first,first,second,second,ready]
        self.app.agent.passport_draft_tool.return_value=True
        self.app.agent.recover_passport_draft.return_value=None
        self.app.agent.run.side_effect=[PassportProviderStalled('Повтор чтения'),
                                        PassportProviderStalled('Повтор чтения'),
                                        ('written','Готово'),('built','Модель построена.')]
        self.app.wait_task_answer=Mock(side_effect=['Основание 120 × 70 мм с двумя боковыми пазами.',
                                                   'Сквозных отверстий в основании нет.'])
        publish=Mock()
        App.run_task_turns(self.app,self.task,self.task.prompt,[],'API',None,{},publish,
                           source_passports=('passport',),prepare_first=True)
        publish.assert_any_call('clarification_requested',item_id='passport-input-task',document=False)
        publish.assert_any_call('clarification_requested',item_id='passport-input-task-2',document=False)
        self.assertEqual(self.app.agent.recover_passport_draft.call_count,2)
        for call in self.app.agent.recover_passport_draft.call_args_list:
            self.assertEqual(call.args[0],'passport')
        self.assertIn('120 × 70 мм',self.app.agent.recover_passport_draft.call_args.args[1])
        self.assertEqual(self.app.mcp.construction_passports,{'passport':3})
        self.app.create_construction_document.assert_called_once()

    def test_local_text_drawing_uses_bounded_draft_before_general_ocr_loop(self):
        from backend import PassportDraftBlocked

        record={'revision':1,'body':{'passport':{'gaps':[]}},
                'audit':{'complete_for_listed_features':False}}
        self.app.read_drawing_passport.return_value=record
        self.app.mcp.drawing_assumptions_allowed=True
        self.app.agent.local_flash_preset=True
        self.app.agent.recover_passport_draft.side_effect=PassportDraftBlocked(
            'Неподтверждённый паз',question='Где расположен паз на виде сверху?',
        )
        self.app.wait_task_answer=Mock(return_value=None)
        metrics={}
        publish=Mock()
        App.run_task_turns(self.app,self.task,'Построй по листу',[],'API',None,
                           metrics,publish,source_passports=('passport',),prepare_first=True)
        self.assertEqual(metrics['passport_first_route'],'structured_draft')
        self.app.agent.run.assert_not_called()
        self.app.agent.recover_passport_draft.assert_called_once()
        self.app.create_construction_document.assert_not_called()
        publish.assert_any_call('message_completed',item_id='passport-input-task',
                                text='Где расположен паз на виде сверху?')
        publish.assert_any_call('clarification_requested',item_id='passport-input-task',document=False)

    def test_short_answer_keeps_exact_dimension_question_in_local_recovery(self):
        from backend import PassportDraftBlocked

        pending={'revision':1,'body':{'passport':{}},'audit':{'complete_for_listed_features':False}}
        self.app.read_drawing_passport.side_effect=[pending,self.record()]
        self.app.mcp.drawing_assumptions_allowed=True
        self.app.agent.local_flash_preset=True
        self.app.agent.recover_passport_draft.side_effect=[
            PassportDraftBlocked('Нужно уточнение',question='Подтвердите Ø28 и глубину 25 мм левого отверстия?'),
            ('draft','Паспорт проверен.'),
        ]
        self.app.wait_task_answer=Mock(return_value='да')
        App.run_task_turns(self.app,self.task,'Построй по листу',[],'API',None,{},Mock(),
                           source_passports=('passport',),prepare_first=True)
        self.assertEqual(self.app.agent.recover_passport_draft.call_count,2)
        first,second=self.app.agent.recover_passport_draft.call_args_list
        self.assertEqual(first.args[0],second.args[0])
        self.assertIn('"question": "Подтвердите Ø28 и глубину 25 мм левого отверстия?"',second.args[1])
        self.assertIn('"answer": "да"',second.args[1])
        self.assertEqual(self.phases,[False])
        self.assertEqual(self.app.mcp.construction_passports,{'passport':2})

    def test_unreadable_first_draft_does_not_restart_general_ocr(self):
        self.app.read_drawing_passport.return_value={
            'revision':1,'body':{'passport':{}},'audit':{'complete_for_listed_features':False},
        }
        self.app.mcp.drawing_assumptions_allowed=True
        self.app.agent.local_flash_preset=True
        self.app.agent.recover_passport_draft.return_value=None
        self.app.wait_task_answer=Mock(return_value=None)
        publish=Mock()
        App.run_task_turns(self.app,self.task,'Построй по листу',[],'API',None,{},publish,
                           source_passports=('passport',),prepare_first=True)
        self.app.agent.run.assert_not_called()
        self.app.create_construction_document.assert_not_called()
        publish.assert_any_call('clarification_requested',item_id='passport-input-task',document=False)

    def test_saved_draft_resumes_review_before_creating_a_document(self):
        self.app.read_drawing_passport.side_effect=[self.record(linked=False),self.record(),self.record()]
        with patch('app.run_passport_recipe',return_value='Модель построена.'):
            App.run_task_turns(self.app,self.task,'Построй по паспорту',[],'API',None,{},Mock(),
                               'passport',('passport',),use_ready_passport=True)
        self.assertEqual(self.phases,[True])
        self.assertIn('tflex_drawing_passport_fragments',self.app.agent.run.call_args.args[0])
        self.assertIn('Паспорт passport, редакция 2',self.app.agent.run.call_args.args[0])
        self.app.create_construction_document.assert_called_once()

    def test_saved_passport_without_recipe_skips_reading_turn(self):
        self.app.read_drawing_passport.return_value = self.record()
        App.run_task_turns(self.app,self.task,'Построй по паспорту',[],'API',None,{},Mock(),
                           source_passports=('passport',),use_ready_passport=True)
        self.assertEqual(self.phases,[False])
        self.app.create_construction_document.assert_called_once()
        self.assertIn('Паспорт passport, редакция 2',self.app.agent.run.call_args.args[0])

    def test_codex_continues_partial_model_in_same_task_until_verified_or_stalled(self):
        self.app.settings['mcp_mode']='Codemode'
        self.app.mcp.document={'document_id':'part','revision':23}
        self.app.mcp.construction_document_id='part'
        self.app.mcp.construction_passports={'passport':6}
        self.app.ensure_codex=Mock()
        for final in ([], ['flange']):
            with self.subTest(final=final):
                self.app.mcp.feature_report_problems=Mock(side_effect=[['flange'], final])
                self.app.codex=Mock(model='codex')
                self.app.codex.send.side_effect=[
                    (('partial','Готов только корпус.'), False, {}),
                    (('next','Проверил актуальное тело.'), False, {}),
                ]
                metrics={}
                publish=Mock()
                App.run_task_turns(self.app,self.task,'Продолжи модель',[],'Codex',None,metrics,publish)
                self.assertEqual(self.app.codex.send.call_count,2)
                call=self.app.codex.send.call_args
                self.assertIn('flange',call.args[0])
                self.assertIn('документе part, редакция 23',call.args[0])
                self.assertEqual(call.kwargs['task_id'],self.task.id)
                self.assertEqual(metrics['codemode_fallback'],'incomplete_passport_build')
                publish.assert_any_call('message_superseded',item_id='partial')

    def test_changed_passport_is_revalidated_before_any_document_is_created(self):
        from bound_mcp import PassportRevisionChanged
        change=PassportRevisionChanged('passport',2,3,'Построение остановлено')
        for linked in (False,True):
            with self.subTest(linked=linked):
                self.app.mcp.check_current_passport_revisions.side_effect=[change,None]
                self.app.read_drawing_passport.return_value={**self.record(linked=linked),'revision':3}
                self.app.create_construction_document.reset_mock()
                with patch('app.run_passport_recipe',return_value='Геометрия проверена') as recipe:
                    if linked:
                        App.begin_passport_build(self.app,self.task,'passport',[],{'passport':2},True,Mock(),{})
                        self.app.create_construction_document.assert_called_once()
                        self.assertEqual(recipe.call_args.kwargs['expected_passport_revision'],3)
                    else:
                        with self.assertRaisesRegex(RuntimeError,'редакция 3'):
                            App.begin_passport_build(self.app,self.task,'passport',[],{'passport':2},True,Mock(),{})
                        self.app.create_construction_document.assert_not_called()
                        recipe.assert_not_called()

    def test_saved_passport_with_recipe_needs_no_model_call(self):
        self.app.read_drawing_passport.return_value = self.record()
        with patch('app.run_passport_recipe', return_value='Геометрия проверена') as recipe:
            App.run_task_turns(self.app,self.task,'Построй по паспорту',[],'API',None,{},Mock(),
                               'passport',('passport',),use_ready_passport=True)
        self.app.create_construction_document.assert_called_once()
        recipe.assert_called_once()
        self.app.agent.run.assert_not_called()

    def test_resume_requires_the_original_instance_document_and_operation(self):
        document={'document_id':'part','revision':7}
        bridge=Mock(application_id='cad',document=document)
        bridge.list_documents.return_value=[document]
        previous=Task('Построй плиту')
        request={'id':'create_block','args':{'x_mm':40},'document_id':'part',
                 'expected_revision':6,'operation_id':'stock'}
        previous.construction_checkpoint={'instance_id':'cad','document_id':'part','passports':{'passport':2},
                                          'operation':request}
        window=SimpleNamespace(mcp=bridge)
        publish=Mock()
        for instance,matched in (('different',True),('cad',False),('cad',True)):
            with self.subTest(instance=instance,matched=matched):
                bridge.reset_mock()
                bridge.application_id=instance
                bridge.call.return_value={'structuredContent':{
                    'status':'succeeded','request_matches':matched,'context':{'document':document},
                    'operation':{'status':'succeeded','operation_id':'stock'},
                }}
                if instance!='cad' or not matched:
                    with self.assertRaises(RuntimeError):
                        App.restore_construction_context(window,previous,publish)
                    bridge.check_current_passport_revisions.assert_not_called()
                    if instance!='cad':
                        bridge.bind_document.assert_not_called()
                else:
                    prompt=App.restore_construction_context(window,previous,publish)
                    self.assertIn(previous.prompt,prompt)
                    self.assertIn('stock',prompt)
                    self.assertEqual(window.task_document_id,'part')
                    self.assertEqual(bridge.construction_passports,{'passport':2})
                    self.assertEqual(bridge.call.call_args.args[1]['arguments']['expected_request'],
                                     {key:value for key,value in request.items() if key!='operation_id'})

    def test_bracket_resume_uses_next_step_only_after_matching_journal_receipt(self):
        document={'document_id':'part','revision':8}
        command={'id':'create_cylinder','args':{'diameter_mm':20},'document_id':'part',
                 'expected_revision':7,'operation_id':'stock'}
        next_call={'id':'create_block','args':{'x_mm':40},'document_id':'part','expected_revision':8}
        subject=Task('Построй модель по паспорту')
        subject.construction_checkpoint={'document_id':'part','passports':{'passport':2},'operation':command,
            'passport_plan':{'plan_id':'plan','drawing_id':'passport','passport_revision':2,'current':next_call}}
        bridge=Mock(document=document)
        window=SimpleNamespace(mcp=bridge,same_document_revision=App.same_document_revision)
        publish=Mock()
        for matched in (False,True):
            with self.subTest(matched=matched):
                bridge.reset_mock()
                bridge.call.side_effect=[{'structuredContent':{'status':'succeeded','request_matches':matched,
                    'context':{'document':document},'operation':{'status':'succeeded','operation_id':'stock'}}},
                    {'structuredContent':{'status':'succeeded','next_call':next_call}}]
                metrics={}
                if not matched:
                    with self.assertRaisesRegex(RuntimeError,'Сверьте исход'):
                        App.restore_passport_stepwise_plan(window,subject,publish,metrics)
                    self.assertEqual(bridge.call.call_count,1)
                    self.assertEqual(metrics,{})
                else:
                    prompt=App.restore_passport_stepwise_plan(window,subject,publish,metrics)
                    self.assertEqual(bridge.call.call_args.args[1],{
                        'name':'tflex_next_build_step','arguments':{'plan_id':'plan','operation_id':'stock'}})
                    self.assertEqual(metrics['passport_stepwise_plan']['current'],next_call)
                    self.assertIn('"first_call":{"id":"create_block"',prompt)

    def test_codex_first_look_finishes_before_regular_passport_verification(self):
        self.app.ensure_codex=Mock()
        self.app.task_journals['task'].path=Path('task')
        self.app.read_drawing_passport.side_effect=[{'revision':1}, {'revision':2}]
        self.app.check_construction_passports=Mock(return_value=(None,[],{'passport':3}))
        self.app.begin_passport_build=Mock(return_value=None)
        self.app.settings['mcp_mode']='Codemode'
        phases=[]
        def send(text,images,**_kwargs):
            phases.append((self.app.mcp.passport_first_look,text,images))
            return ('model-message','Готово'),False,{}
        self.app.codex=SimpleNamespace(model='fixture',send=send)
        publish=Mock()
        paths=[Path('sheet.png')]
        with patch('app.passport_first_look',return_value=((Path('crop.png'),[1,2,3,4]),)):
            App.run_task_turns(self.app,self.task,'Исходный запрос',paths,'Codex',None,{},publish,'passport',
                               ('passport',),prepare_first=True)
        self.assertEqual([phase for phase,_,_ in phases],[True,False])
        self.assertEqual(phases[0][2],(paths[0],Path('crop.png')))
        self.assertIn('axial_checkpoint',phases[0][1])
        self.assertIn('редакции 2',phases[1][1])
        self.assertEqual(phases[1][2],paths)
        self.app.check_construction_passports.assert_called_once_with(('passport',))
        self.app.begin_passport_build.assert_called_once()
        self.assertFalse(self.app.mcp.passport_first_look)

    def test_api_prototype_saves_only_axial_profile_and_leaves_remaining_work(self):
        source=Path('sheet.png')
        drawing='passport'
        base={'drawing_id':drawing,'revision':1}
        verified={'drawing_id':drawing,'revision':3,'axial_checkpoint_review':{'featureId':'axial_body'}}
        self.app.read_drawing_passport.side_effect=[base,verified]
        self.app.task_journals['task'].path=Path('task')
        positions=[[0,82,54],[3,82,54],[3,60,54],[38,60,54]]
        box=[484,202,156,326]
        self.app.agent.read_axial_prototype.return_value=(box,positions)
        self.app.mcp.call.side_effect=[{'structuredContent':{'status':'succeeded','drawing_id':drawing,'revision':2}},
            {'structuredContent':{'status':'succeeded','drawing_id':drawing,'revision':3,'profile_reviewed':True}}]
        self.app.start_reviewed_axial_base=Mock()
        publish=Mock()
        metrics={}
        with patch('app.passport_first_look',return_value=((source,box),)):
            self.assertTrue(App.try_axial_prototype(self.app,self.task,source,drawing,publish,metrics))
        self.assertTrue(metrics['prototype_pending_review'])
        self.app.start_reviewed_axial_base.assert_called_once_with(verified,publish,metrics,prototype=True)
        requests=[call.args[1]['arguments'] for call in self.app.mcp.call.call_args_list]
        self.assertEqual(requests[0]['axial_checkpoint']['stations_mm'],positions)
        self.assertEqual(requests[1]['expected_revision'],2)
        self.assertEqual(len(requests[1]['axial_review']['rows']),4)

    def test_prototype_provider_deadline_returns_to_passport_preparation(self):
        from backend import ProviderRequestCancelled

        source=Path('sheet.png')
        self.app.read_drawing_passport.return_value={'drawing_id':'passport','revision':1}
        self.app.task_journals['task'].path=Path('task')
        self.app.agent.read_axial_prototype.side_effect=ProviderRequestCancelled
        publish=Mock()
        with patch('app.passport_first_look',return_value=((source,[0,0,20,20]),)):
            self.assertFalse(App.try_axial_prototype(self.app,self.task,source,'passport',publish,{}))
        self.assertFalse(self.app.cancelled.is_set())
        self.app.mcp.call.assert_not_called()
        self.assertEqual(publish.call_args.kwargs['reason'],'provider_deadline')

    def test_prototype_can_reopen_its_card_for_source_review(self):
        task=self.task
        task.construction_checkpoint={'instance_id':'cad','document_id':'part','passports':{'drawing':3},
                                      'prototype_pending_review':True}
        task.state='Черновик'
        task.model_review='Основа готова'
        task.finished=10
        self.assertTrue(task.can_resume_build())
        self.assertTrue(task.resume_build(12))
        self.assertEqual(task.resume_from,task.id)
        self.assertEqual(task.model_review,'')
        self.assertIn('Досверить по чертежу',task.messages.values())

    def test_prototype_review_binds_same_document_and_rejects_changed_cad_revision(self):
        document={'document_id':'part','revision':23}
        checkpoint={'instance_id':'cad','document_id':'part','passports':{'drawing':3},
                    'prototype_pending_review':True,'reviewed_axial_base':{
                        'document_id':'part','document_revision':23,'drawing_id':'drawing'}}
        self.task.construction_checkpoint=checkpoint
        self.app.mcp.application_id='cad'
        self.app.mcp.list_documents=Mock(return_value=[document])
        self.app.mcp.bind_document=Mock()
        self.app.mcp.document=document
        self.app.read_drawing_passport.return_value={'revision':3}
        publish=Mock()
        for revision in (24,23):
            with self.subTest(revision=revision):
                self.app.mcp.call.return_value={'structuredContent':{'status':'succeeded',
                    'document':{**document,'revision':revision}}}
                metrics={}
                if revision!=23:
                    with self.assertRaisesRegex(RuntimeError,'Прототип изменился'):
                        App.restore_construction_context(self.app,self.task,publish,metrics)
                    self.assertEqual(metrics,{})
                else:
                    result=App.restore_construction_context(self.app,self.task,publish,metrics)
                    self.assertIn('Досверь прототип',result)
                    self.assertEqual(self.app.task_document_id,'part')
                    self.assertEqual(metrics['reviewed_axial_base'],checkpoint['reviewed_axial_base'])
                    self.app.mcp.bind_document.assert_called_with('part')

    def test_final_passport_keeps_already_built_axial_document(self):
        self.app.mcp.document={'document_id':'part','revision':27}
        base={'document_id':'part','drawing_id':'passport','passport_revision':3,'verified':True}
        metrics={'reviewed_axial_base':base}
        with (patch('app.continue_reviewed_axial_base',return_value=None) as continue_base,
              patch('app.run_passport_recipe') as ordinary):
            prompt=App.begin_passport_build(self.app,self.task,'passport',[],{'passport':4},True,Mock(),metrics)
        continue_base.assert_called_once()
        self.assertEqual(continue_base.call_args.args[1:3],(base,4))
        self.app.create_construction_document.assert_not_called()
        ordinary.assert_not_called()
        self.assertIn('Осевой этап уже начат',prompt)
        self.assertEqual(self.app.mcp.construction_passports,{'passport':4})

    def test_completion_checks_native_document_then_current_passport_revision(self):
        target = {'document_id':'part','revision':7}
        self.app.mcp = Mock(document=target, model_feature_reports={'passport':{'passport_revision':2}})
        self.app.mcp.call.return_value = {'structuredContent':{'status':'succeeded','document':target}}
        self.app.mcp.feature_report_problems.return_value = []
        App.require_feature_reports(self.app,['passport'])
        self.assertEqual(self.app.mcp.call.call_args.args[1]['name'],'tflex_get_context')
        self.app.mcp.check_current_passport_revisions.assert_called_once_with(
            {'passport':2}, action='Проверка завершения остановлена')
        self.app.mcp.check_current_passport_revisions.reset_mock()
        self.app.mcp.call.return_value = {'structuredContent':{
            'status':'succeeded','document':{'document_id':'other','revision':7}}}
        with self.assertRaisesRegex(RuntimeError,'Целевой документ изменился'):
            App.require_feature_reports(self.app,['passport'])
        self.app.mcp.check_current_passport_revisions.assert_not_called()

    def test_missing_final_proof_is_a_warning_only_with_a_measured_body(self):
        target={'document_id':'part','revision':7}
        self.app.mcp=Mock(document=target)
        self.app.mcp.call.return_value={'structuredContent':{'status':'succeeded','document':target}}
        self.app.mcp.feature_report_problems.return_value=['bore','rib']
        self.app.mcp.read_model_passport.return_value={'body_count':1}
        warning=App.require_feature_reports(self.app,['passport'],allow_partial=True)
        self.assertIn('Возможны неточности',warning)
        self.assertIn('bore, rib',warning)
        self.app.mcp.read_model_passport.assert_called_once_with(target)
        self.app.mcp.read_model_passport.return_value=None
        with self.assertRaisesRegex(RuntimeError,'нет подтверждённого твёрдого тела'):
            App.require_feature_reports(self.app,['passport'],allow_partial=True)
        with self.assertRaisesRegex(RuntimeError,'Полнота модели не подтверждена'):
            App.require_feature_reports(self.app,['passport'])

    def test_verified_body_keeps_save_offer_and_marks_unfinished_verification(self):
        from progress import event

        task=Task('Построй модель',id='task',drawing=True)
        task.completed.update(('analysis','geometry','passport'))
        task.errors[('verify',None)]=('unknown','Unknown feature check','')
        task.accept(event('model_verification_warning',text='Предупреждение. Возможны неточности.'))
        candidate={'document_id':'part','revision':7}
        task.finish(event('task_completed',save_candidate=candidate),11)
        self.assertFalse(task.failure)
        self.assertEqual(task.state,'Построение выполнено')
        self.assertEqual(task.current,'Предупреждение. Возможны неточности.')
        self.assertEqual(task.save_offer,candidate)
        self.assertEqual(dict((phase,status) for phase,_,status,_ in task.stage_rows())['verify'],'warning')

    def test_saved_passport_command_is_explicit(self):
        passport='3b3b6c76-d678-417e-8da2-d2fe5178c9dd'
        self.assertEqual(requested_saved_passport('Построй модель по паспорту '+passport),passport)
        self.assertIsNone(requested_saved_passport('Сравни модель с паспортом '+passport))
        self.assertIsNone(requested_saved_passport('Построй модель по паспорту '+passport+' и добавь карман'))

class PreliminaryPassportQuestionTest(unittest.TestCase):
    def test_first_revision_question_mentions_only_the_saved_source(self):
        question=App.passport_input_question({'revision':1,'body':{'passport':{'gaps':[]}}})
        self.assertIn('Исходный лист сохранён',question)
        self.assertNotIn('Черновик паспорта сохранён',question)

    def test_saved_proposal_reuses_its_targeted_question_on_same_source(self):
        record={'revision':3,'source':{'sha256':'sha'},'body':{'passport':{'gaps':[]}},
                'preliminary_draft':{'source_sha256':'sha','question':'Укажите глубину расточки.'}}
        self.assertIn('глубину расточки',App.passport_input_question(record))
        self.assertIsNone(App.passport_input_question({**record,'source':{'sha256':'other'}}))
