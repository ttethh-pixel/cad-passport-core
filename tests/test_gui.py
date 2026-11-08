"""Desktop-only GUI checks with no CAD, Codex or provider connection."""
import sys
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
os.environ['LOCALAPPDATA'] = str(ROOT / 'tests' / '.runtime')
sys.path.insert(0, str(ROOT / 'src'))
import app as module
from progress import Task, event
from PIL import Image


class GuiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / 'tests')
        (Path(self.temp.name) / 'attachments').mkdir()
        self.settings = patch.object(module, 'load_settings', return_value=dict(module.DEFAULT))
        self.data = patch.object(module, 'DATA', Path(self.temp.name))
        self.argv = patch.object(sys, 'argv', [str(ROOT / 'src' / 'app.py')])
        self.settings.start(); self.data.start(); self.argv.start()
        self.ui = module.App()
        self.ui.geometry('560x820'); self.ui.update()

    def tearDown(self):
        for callback in self.ui.tk.call('after', 'info'):
            self.ui.after_cancel(callback)
        self.ui.destroy()
        self.settings.stop(); self.data.stop(); self.argv.stop()
        self.temp.cleanup()

    def test_themes_and_actual_progress_events(self):
        task = Task('Создай куб')
        self.ui.tasks[task.id] = task; self.ui.active_task = task.id
        for i in range(15):
            self.ui.emit(event('stage_started', operation_id=str(i), text='Создаю блок', technical={'tool': 'tflex_run'}))
            self.ui.emit(event('stage_completed', operation_id=str(i), text='Создаю блок', success=True))
        self.ui.emit(event('message_completed', item_id='a', text='Создан куб 5 мм'))
        self.ui.emit(event('task_completed')); self.ui.poll(); self.ui.update()
        self.assertEqual(len(self.ui.chat.rows), 1)
        row = self.ui.chat.rows[task.id]
        self.assertNotIn('tflex_run', row['answer'].cget('text'))
        self.assertIn('Создан куб', row['answer'].cget('text'))
        self.ui.show_details(task.id); self.ui.poll()
        self.assertIn('tflex_run', self.ui.detail_windows[task.id][1].get('1.0', 'end'))
        self.ui.toggle_theme(); self.ui.toggle_theme(); self.ui.update()

    def test_attachment_and_text_after_resize(self):
        image = Path(self.temp.name) / 'test.png'
        Image.new('RGB', (32, 32), 'blue').save(image)
        with patch.object(module.filedialog, 'askopenfilenames', return_value=[str(image)]):
            self.ui.attach()
        self.ui.entry.insert('1.0', 'Куб с отверстием')
        self.ui.geometry('780x650'); self.ui.update()
        self.assertEqual(self.ui.images, [image])
        self.assertEqual(self.ui.entry.get('1.0', 'end').strip(), 'Куб с отверстием')
        self.ui.clear_images(); self.assertEqual(self.ui.images, [])

    def test_paste_image_does_not_erase_text(self):
        self.ui.entry.insert('1.0', 'Отверстие Ø2')
        with patch.object(module.ImageGrab, 'grabclipboard', return_value=Image.new('RGB', (32, 32), 'red')):
            self.assertEqual(self.ui.paste(), 'break')
        self.assertEqual(len(self.ui.images), 1)
        self.assertTrue(self.ui.images[0].exists())
        self.assertEqual(self.ui.entry.get('1.0', 'end').strip(), 'Отверстие Ø2')


if __name__ == '__main__':
    unittest.main(verbosity=2)
