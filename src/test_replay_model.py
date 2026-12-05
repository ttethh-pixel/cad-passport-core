import json
import tempfile
import unittest
from pathlib import Path

from progress import Task
from replay_model import ModelReplayScope, load_model_replay
from task_journal import file_digest


class ModelReplayTests(unittest.TestCase):
    def setUp(self):
        directory=tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root=Path(directory.name).resolve()
        (self.root/'images').mkdir()
        (self.root/'output').mkdir()
        self.image=self.root/'images'/'1.png'
        self.image.write_bytes(b'fixture')
        self.manifest=self.root/'replay.json'
        self.manifest.write_text(json.dumps({
            'version':1,'target':'new','mode':'Codemode','provider':'API',
            'prompt':'Построй модель','output':'output','clarifications':['26 мм под ключ'],
            'files':[{'path':'images/1.png','sha256':file_digest(self.image)}],
        },ensure_ascii=False),encoding='utf8')

    def scope(self):
        data,images,output=load_model_replay(self.manifest)
        return ModelReplayScope(output,images,data['clarifications'])

    def test_attempt_owns_a_copy_of_each_verified_input(self):
        scope=self.scope()
        self.assertEqual(scope.answers,('26 мм под ключ',))
        self.assertNotEqual(scope.images[0],self.image)
        self.assertEqual(file_digest(scope.images[0]),file_digest(self.image))
        self.assertNotEqual(scope.directory,self.scope().directory)
        self.image.write_bytes(b'tampered')
        with self.assertRaisesRegex(ValueError,'контрольная сумма'):
            self.scope()

    def test_only_new_bound_document_and_its_passport_are_available(self):
        scope=self.scope()
        create={'id':'create_document','operation_id':'create'}
        with self.assertRaisesRegex(ValueError,'одну новую'):
            scope.check('tflex_run',create,{'document_id':'old'})
        scope.check('tflex_run',create,{'document_id':'old'},new_task_document=True)
        documents=[{'document_id':'old'},{'document_id':'new'}]
        self.assertEqual(scope.visible_documents(documents),[])
        scope.document_id='new'
        self.assertEqual(scope.visible_documents(documents),documents[1:])
        scope.passports.add('current-passport')
        with self.assertRaisesRegex(ValueError,'новая деталь'):
            scope.check('tflex_measure',{}, {'document_id':'old'})
        with self.assertRaisesRegex(ValueError,'другому документу'):
            scope.check('tflex_codemode_execute',{'args':{'document_id':'old'}},{'document_id':'new'})
        with self.assertRaisesRegex(ValueError,'другому заданию'):
            scope.check('tflex_get_drawing_passport',{'drawing_id':'old-passport'},{'document_id':'new'})
        scope.check('tflex_get_drawing_passport',{'drawing_id':'current-passport'},{'document_id':'new'})
        with self.assertRaisesRegex(ValueError,'другому заданию'):
            scope.check('tflex_run',{'id':'recipe:plate','resume_from':'old-step'},{'document_id':'new'})

    def test_only_application_can_save_exact_output_path(self):
        scope=self.scope()
        scope.document_id='new'
        current={'document_id':'new'}
        command={'id':'save_document','document_id':'new','args':{'path':str(scope.output)}}
        with self.assertRaisesRegex(ValueError,'сохранит проверенную'):
            scope.check('tflex_run',command,current)
        scope.saving=True
        scope.check('tflex_run',command,current)
        for prohibited in ({**command,'args':{'path':str(self.image)}},
                           {**command,'id':'save_test_document_copy'}):
            with self.assertRaisesRegex(ValueError,'сохранит проверенную'):
                scope.check('tflex_run',prohibited,current)
        with self.assertRaisesRegex(ValueError,'недоступна'):
            scope.check('tflex_export_drawing_pdf',{},current)
        with self.assertRaisesRegex(ValueError,'выходит за пределы'):
            scope.check('tflex_prepare_drawing_passport',{'image_path':str(self.image)},current)

    def test_replay_failure_cannot_resume_outside_the_attempt(self):
        task=Task('Построй модель',replay=True)
        task.finished=10
        task.failure='Потеряна связь'
        task.construction_checkpoint={'instance_id':'cad','document_id':'new','passports':{'p':2},
                                      'operation':{'id':'create_box'}}
        self.assertFalse(task.can_resume_build())
