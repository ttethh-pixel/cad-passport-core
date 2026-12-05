import base64
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
import unittest

from drawing_input import prepare_drawing_input, split_coordinate_labels


class PassportMcp:
    def __init__(self):
        self.arguments = []

    def call(self, method, payload):
        assert method == 'tools/call'
        assert payload['name'] == 'tflex_prepare_drawing_passport'
        args = payload['arguments']
        self.arguments.append(args)
        fragments = [{'box': [1, 2, 3, 4], 'image_number': 1}] if args['include_fragments'] else []
        content = [{'type': 'image', 'data': base64.b64encode(b'fragment').decode()}] if fragments else []
        return {'structuredContent': {'status': 'succeeded', 'drawing_id': 'passport-1', 'revision': 1,
                'source': {'name': 'sheet.png'}, 'candidates': [{'id': 'd1', 'text': '20'}],
                'annotations': [{'text':'Thickness 20','box':[1,2,80,12],'candidate_ids':['d1']}],
                'fragments': fragments}, 'content': content}


class DrawingInputTest(unittest.TestCase):
    def test_visual_and_text_modes_keep_same_passport_context(self):
        with TemporaryDirectory() as folder:
            directory = Path(folder)
            original = directory / 'sheet.png'
            mcp = PassportMcp()
            prompt, images = prepare_drawing_input(mcp, 'Разбери чертёж', [original], directory, Event())
            self.assertEqual(images[0], original)
            self.assertEqual(images[1].read_bytes(), b'fragment')
            self.assertIn('"image_index":2', prompt)
            text, images = prepare_drawing_input(mcp, 'Разбери чертёж', [original], directory, Event(), text_only=True)
            self.assertEqual(images, [])
            self.assertIn('"drawing_id":"passport-1"', text)
            self.assertIn('"text":"20"', text)
            self.assertIn('"ocr_annotations":[{"text":"Thickness 20"', text)
            self.assertIn('подтверждение критичных размеров', text)
            self.assertEqual([a['include_fragments'] for a in mcp.arguments], [True, False])

    def test_horizontal_coordinate_labels_keep_the_two_original_candidate_ids(self):
        left = {'id': 'd1', 'text': '(−8.5,', 'box': [645, 212, 22, 19], 'fragment_id': 'a'}
        right = {'id': 'd2', 'text': '20)', 'box': [675, 212, 31, 19], 'fragment_id': 'a'}
        self.assertEqual(split_coordinate_labels([left, right]), [
            {'text': '(−8.5, 20)', 'candidate_ids': ['d1', 'd2']},
        ])
        for different in ({'box': [675, 240, 31, 19]}, {'fragment_id': 'b'},
                          {'angle': 90}, {'box': [695, 212, 31, 19]}, {'text': '20'}):
            with self.subTest(different=different):
                self.assertEqual(split_coordinate_labels([left, {**right, **different}]), [])
        self.assertEqual(left['text'], '(−8.5,')
        self.assertEqual(right['text'], '20)')

    def test_cancelled_preparation_never_calls_mcp(self):
        cancelled = Event()
        cancelled.set()
        mcp = PassportMcp()
        with self.assertRaisesRegex(RuntimeError, 'остановлена'):
            prepare_drawing_input(mcp, '', [Path('sheet.png')], Path('.'), cancelled)
        self.assertEqual(mcp.arguments, [])
