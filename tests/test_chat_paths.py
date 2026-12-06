"""Local transcript path checks without a CAD instance or GUI."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from chat_ui import open_windows_path, windows_path_ranges


class ChatPathTests(unittest.TestCase):
    def test_ranges_exclude_surrounding_markup_punctuation_and_urls(self):
        value=(
            'Файл: C:\\Проекты\\Деталь 1.grb, папка D:/My Work.\n'
            '💡 '+chr(96)+r'C:\Program Files (x86)\TFlex\part.grb'+chr(96)+'\n'
            '[document](<G:/CAD Files/block.grb>) and [log](G:/Logs/last.txt) was saved.\n'
            r'https://example.com/C:/fake file:///C:/fake https://example.com?path=C:\fake \\host\share C:relative'
        )
        lines=value.split('\n')
        self.assertEqual([lines[number-1][start:end] for number,start,end in windows_path_ranges(value)],[
            r'C:\Проекты\Деталь 1.grb','D:/My Work',r'C:\Program Files (x86)\TFlex\part.grb',
            'G:/CAD Files/block.grb','G:/Logs/last.txt',
        ])

    @unittest.skipUnless(sys.platform=='win32','Windows shell path behavior')
    def test_click_opens_documents_and_reveals_executable_or_unknown_types(self):
        with tempfile.TemporaryDirectory() as directory:
            folder=Path(directory).resolve()
            for extension in ('.grb','.exe','.cmd','.ps1','.lnk','.unknown'):
                with self.subTest(extension=extension), patch('chat_ui.os.startfile') as open_file:
                    file=folder/('test file'+extension)
                    file.write_bytes(b'fixture')
                    self.assertTrue(open_windows_path(str(file)))
                    open_file.assert_called_once_with(file if extension=='.grb' else folder)
            with patch('chat_ui.os.startfile') as open_file:
                self.assertTrue(open_windows_path(str(folder)))
                open_file.assert_called_once_with(folder)

    @unittest.skipUnless(sys.platform=='win32','Windows shell path behavior')
    def test_click_rejects_missing_file_stream_and_remote_target(self):
        with tempfile.TemporaryDirectory() as directory, patch('chat_ui.os.startfile') as open_file:
            file=Path(directory)/'document.grb'
            file.write_bytes(b'fixture')
            for value in (str(file)+':stream',str(file.with_suffix('.missing')),r'\\host\share\model.grb','file:///C:/model.grb'):
                with self.subTest(value=value):
                    self.assertFalse(open_windows_path(value))
            open_file.assert_not_called()
