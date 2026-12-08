import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from PIL import Image

from pdf_attachment import prepare_pdf_attachments, requested_pdf_page


WORKER = Path(__file__).resolve().parents[1] / 'mcp' / 'TflexDrawingOcr.exe'


class PdfAttachmentTests(unittest.TestCase):
    def test_selection_accepts_sheet_number_and_rejects_ranges(self):
        self.assertIsNone(requested_pdf_page('Построй модель из PDF'))
        for text in ('Построй модель с листа № 2', 'Построй по 2-му листу', 'Используй страницу 2'):
            self.assertEqual(requested_pdf_page(text), 2)
        for text in ('с листа 0', 'с листов 1 и 2', 'страница 1–3', 'лист 1 и лист 2'):
            with self.subTest(text=text):
                with self.assertRaises(ValueError):
                    requested_pdf_page(text)

    def test_cannot_select_page_from_two_pdfs(self):
        with patch('pdf_attachment.subprocess.run') as worker:
            with self.assertRaisesRegex(ValueError, 'один PDF'):
                prepare_pdf_attachments('с листа 2', (Path('a.pdf'), Path('b.pdf')), Path('unused'), WORKER)
        worker.assert_not_called()

    @unittest.skipUnless(sys.platform == 'win32' and WORKER.is_file(), 'requires the Windows PDF worker')
    def test_native_worker_renders_all_and_selected_pages_and_preserves_order(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / 'Чертёж.pdf'
            with Image.new('RGB', (90, 60), 'white') as first, Image.new('RGB', (62, 90), 'black') as second:
                first.save(source, save_all=True, append_images=[second])
            other = root / 'вид.png'
            cache = root / 'cache'
            pages = prepare_pdf_attachments('', (other, source), cache, WORKER)
            self.assertEqual([path.name for path in pages], ['вид.png', 'Чертёж — стр. 1.png', 'Чертёж — стр. 2.png'])
            selected, = prepare_pdf_attachments('по 2-му листу', (source,), cache, WORKER)
            with Image.open(selected) as rendered, Image.open(pages[-1]) as expected:
                self.assertEqual(rendered.size, expected.size)
                self.assertLess(rendered.width, rendered.height)
                self.assertEqual(rendered.getpixel((10, 10))[:3], (0, 0, 0))
            before = set(cache.iterdir())
            with self.assertRaisesRegex(ValueError, 'Листов в PDF: 2'):
                prepare_pdf_attachments('с листа 3', (source,), cache, WORKER)
            self.assertEqual(set(cache.iterdir()), before)
