import threading
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from app import App


class ConstructionPassportTests(unittest.TestCase):
    def setUp(self):
        self.phases = []
        self.app = SimpleNamespace(
            cancelled=threading.Event(),
            mcp=SimpleNamespace(document={'document_id':'part'}, drawing_assumptions_allowed=False),
            task_document_id='part', settings={'drawing_text_only':True},
            task_journals={'task':Mock()}, agent=Mock(), open_target_prompt=Mock(return_value='Документ part'),
            read_drawing_passport=Mock(), create_construction_document=Mock(),
        )
        self.app.check_construction_passports = lambda ids: App.check_construction_passports(self.app, ids)
        self.task = SimpleNamespace(id='task', prompt='Построй модель', plan={'analysis','build','verify'})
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

    def test_unlinked_features_block_construction_without_opt_in_for_assumptions(self):
        self.app.read_drawing_passport.return_value = self.record(linked=False)
        with patch('app.run_passport_recipe') as recipe:
            with self.assertRaisesRegex(RuntimeError, 'unlinked_features'):
                self.run_task('passport')
            recipe.assert_not_called()
        self.assertEqual(self.phases,[True,True])
        self.app.create_construction_document.assert_not_called()
        self.assertIn('Исправь текущую ревизию', self.app.agent.run.call_args.args[0])

    def test_valid_passport_enters_build_stage_without_recipe(self):
        self.app.read_drawing_passport.return_value = self.record()
        with patch('app.run_passport_recipe') as recipe:
            self.run_task()
            recipe.assert_not_called()
        self.assertEqual(self.phases,[True,False])
        self.app.create_construction_document.assert_called_once()
        prompt=self.app.agent.run.call_args.args[0]
        self.assertIn('Паспорт passport, редакция 2', prompt)
        self.assertIn('tflex_verify_model_features', prompt)
        self.assertIn('Документ part', prompt)
