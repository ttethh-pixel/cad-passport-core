import base64
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from PIL import Image

from drawing_input import (passport_first_look, permits_assumptions, plain_drawing_model_request,
                           prepare_drawing_input, split_coordinate_labels)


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

    def test_attachment_command_recovers_adjacent_typos_without_changing_edit_intent(self):
        from drawing_input import normalize_short_drawing_request
        latest='пострйо модель по волжению'
        self.assertTrue(plain_drawing_model_request(normalize_short_drawing_request(latest)))
        edit='пострйо модель по волжению и сдвинь отверстие'
        self.assertFalse(plain_drawing_model_request(normalize_short_drawing_request(edit)))

    def test_plain_drawing_model_request_supports_attachment_phrases_without_edits(self):
        for text in ('построй модель по вложению', 'Сделай 3D-модель по прикреплённой картинке.',
                     'Построй деталь по фото и сохрани', 'Построй модель по приложенному чертежу'):
            self.assertTrue(plain_drawing_model_request(text), text)
        for text in ('Построй чертёж по вложению', 'Построй деталь по вложению, увеличь длину на 20',
                     'Построй 3D-модель по фото без отверстий'):
            self.assertFalse(plain_drawing_model_request(text), text)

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
            self.assertEqual([a.get('detailed') for a in mcp.arguments], [None, True])
            reviewed, images = prepare_drawing_input(mcp, 'Разбери чертёж', [original], directory, Event(),
                                                     text_only=True, review='Подробно')
            self.assertEqual(images, [])
            self.assertNotIn('локальными фрагментами', reviewed)
            self.assertIn('Сначала сохрани черновую редакцию', reviewed)
            self.assertTrue(mcp.arguments[-1]['detailed'])

    def test_fast_passport_uses_vision_for_images_and_explicit_ocr_for_text(self):
        with TemporaryDirectory() as folder:
            directory=Path(folder)
            for text_only in (False,True):
                mcp=PassportMcp()
                _, images=prepare_drawing_input(mcp,'Построй модель',[directory/'sheet.png'],
                                                directory,Event(),review='Быстро',text_only=text_only)
                self.assertEqual(mcp.arguments[0]['ocr_engine'],'auto' if text_only else 'model')
                self.assertEqual(mcp.arguments[0].get('tesseract_first',False),text_only)
                self.assertNotIn('detailed',mcp.arguments[0])
                self.assertEqual(bool(images),not text_only)

    def test_sparse_ocr_crops_include_external_labels_from_the_logged_layout(self):
        class SparseMcp(PassportMcp):
            def call(self, method, payload):
                result=super().call(method,payload)
                result['structuredContent']['source'].update(width=855,height=622,
                    layout_candidates=[[63,371,346,207],[119,46,262,246],[501,69,160,222]])
                return result

        with TemporaryDirectory() as folder:
            directory=Path(folder)
            original=directory/'sheet.png'
            Image.new('RGB',(855,622),'white').save(original)
            for review in ('Быстро','Авто'):
                prompt,images=prepare_drawing_input(SparseMcp(),'Построй модель',[original],
                                                   directory,Event(),review=review)
                self.assertEqual(len(images),4)
                self.assertTrue(all(path.name.startswith('labels-') for path in images[1:]))
                self.assertIn('"label_box":[0,295,485,327]',prompt)  # Includes the 120 and 70 labels.
                self.assertIn('"label_box":[452,20,258,320]',prompt)  # Includes the 30 label.
                self.assertIn('Vision-first',prompt)
                self.assertNotIn('reading=digits',prompt)

    def test_text_only_passport_adds_bounded_unverified_raster_lines(self):
        from drawing_input import drawing_stroke_evidence

        class StrokeMcp(PassportMcp):
            tools = [{'name':'tflex_read_drawing_strokes'}]

            def call(self, method, request):
                if request['name']=='tflex_read_drawing_strokes':
                    args = request['arguments']
                    self.arguments.append(args)
                    return {'structuredContent':{'status':'succeeded','drawing_id':args['drawing_id'],
                        'revision':args['revision'],'regions':[{'box':args['boxes'][0],'strokes':[
                            {'axis':'horizontal','start_px':[1,2],'end_px':[30,2]},
                        ]}]}}
                response = super().call(method,request)
                response['structuredContent']['source']['layout_candidates'] = [[1,2,40,60]]
                return response

        with TemporaryDirectory() as folder:
            directory=Path(folder)
            mcp=StrokeMcp()
            result,images=prepare_drawing_input(mcp,'Прочитай', [directory/'sheet.png'],directory,Event(),text_only=True)
            self.assertEqual(images,[])
            self.assertIn('"raster_strokes_px":[{"box":[1,2,40,60],"horizontal":[[1,2,30,2]],"vertical":[]}]',result)
            self.assertIn('Линии могут принадлежать размерам, рамке или штриховке.',result)
            self.assertEqual(mcp.arguments[-1],{'drawing_id':'passport-1','revision':1,'boxes':[[1,2,40,60]]})
            self.assertEqual(drawing_stroke_evidence(mcp,'passport-1',1,{'layout_candidates':[[0,0,8000,8000]]}),[])

    def test_compact_visual_scan_only_reports_a_circle_in_one_overlapping_region(self):
        class StrokeMcp(PassportMcp):
            tools=[{'name':'tflex_read_drawing_strokes'}]

            def call(self,method,request):
                if request['name']=='tflex_read_drawing_strokes':
                    args=request['arguments']
                    self.arguments.append(args)
                    return {'structuredContent':{'status':'succeeded','drawing_id':args['drawing_id'],
                        'revision':args['revision'],'regions':[{'box':box,
                             'circles':[{'center_px':[60,60],'radius_px':12}]} for box in args['boxes']]}}
                response=super().call(method,request)
                response['structuredContent']['source'].update(
                    width=200,height=200,layout_candidates=[[0,0,180,180],[20,20,100,100]])
                return response

        with TemporaryDirectory() as folder:
            directory=Path(folder)
            mcp=StrokeMcp()
            prompt,_=prepare_drawing_input(mcp,'Прочитай',[directory/'sheet.png'],directory,Event(),
                                           review='Быстро',compact_contours=True)
            self.assertIn('"raster_contours_px"',prompt)
            self.assertEqual(prompt.count('"center_px":[60,60]'),1)
            self.assertEqual(mcp.arguments[-1]['include_circles'],True)

    def test_numeric_hints_require_matching_passport_revision_and_no_confirmation(self):
        from unittest.mock import Mock
        from drawing_input import drawing_numeric_candidates

        name='tflex_read_drawing_dimension_candidates'
        candidates=[{'text':'57','angle':270,'box':[100,462,11,16],'confidence':86}]
        candidates.extend({'text':'20','angle':0,'box':[200+i*20,200,10,10],'confidence':75}
                          for i in range(18))
        candidates.append({'text':'45','angle':90,'box':[100,462,11,16],'confidence':68})
        candidates.append({'text':'5','angle':90,'box':[104,462,4,8],'confidence':60})
        payload={'status':'succeeded','drawing_id':'sheet','revision':2,
                 'verification_required':True,'candidates':candidates}
        mcp=Mock(tools=[{'name':name}])
        mcp.call.return_value={'structuredContent':payload}
        source={'width':855,'height':622}
        groups=drawing_numeric_candidates(mcp,'sheet',2,source)
        self.assertEqual(len(groups),16)
        self.assertEqual(groups[0],{'box':candidates[0]['box'],'readings':[candidates[0],candidates[-2],candidates[-1]],
                                    'ambiguous':True})
        self.assertEqual(groups[1],{'box':candidates[1]['box'],'readings':[candidates[1]],'ambiguous':False})
        mcp.call.assert_called_once_with('tools/call',{'name':name,'arguments':{'drawing_id':'sheet','revision':2}})
        self.assertEqual(drawing_numeric_candidates(mcp,'sheet',3,source),[])
        payload['verification_required']=False
        self.assertEqual(drawing_numeric_candidates(mcp,'sheet',2,source),[])
        mcp.call.reset_mock()
        self.assertEqual(drawing_numeric_candidates(mcp,'sheet',2,{'width':4000,'height':3000}),[])
        mcp.call.assert_not_called()

    def test_large_sheet_prepares_two_source_pixel_regions_without_touching_original(self):
        with TemporaryDirectory() as folder:
            folder=Path(folder)
            original=folder/'sheet.png'
            Image.new('RGB',(500,400),'white').save(original)
            raw=original.read_bytes()
            record={'revision':1,'source':{'width':500,'height':400,
                'layout_candidates':[[20,40,150,100],[220,110,230,210],[50,280,50,50],[12,200,80,60]]},
                'ocr':{'candidates':[{}]*30}}
            views=passport_first_look(original,record,folder/'views')
            self.assertEqual([box for _,box in views],[[202,92,266,246],[8,28,174,124]])
            self.assertTrue(all(path.is_file() for path,_ in views))
            self.assertEqual(original.read_bytes(),raw)
            self.assertEqual(passport_first_look(original,{**record,'revision':2},folder/'views'),())
            self.assertEqual(passport_first_look(original,{**record,'ocr':{'candidates':[{}]*8}},folder/'views'),())

    def test_plain_permission_to_fill_missing_dimensions_is_recognized(self):
        self.assertTrue(permits_assumptions('Построй модель. Недостающие размеры прими сам.'))
        self.assertTrue(permits_assumptions('Недостающие размеры выведи из видов или прими как допущения.'))
        self.assertTrue(permits_assumptions('Если два размера не читаются, прими их как допущения.'))
        self.assertFalse(permits_assumptions('Выведи размеры из видов, но не принимай их как допущения.'))
        self.assertFalse(permits_assumptions('Прими их как допущения только позже. Сейчас без допущений.'))
        self.assertFalse(permits_assumptions('Построй модель без допущений.'))
        self.assertFalse(permits_assumptions('Недостающие размеры не угадывай.'))
        self.assertTrue(permits_assumptions('Неоднозначные размеры прими самостоятельно и запиши допущения в паспорт.'))
        self.assertTrue(permits_assumptions('Неясные параметры оцени самостоятельно.'))
        self.assertFalse(permits_assumptions('Построй модель самостоятельно.'))
        self.assertFalse(permits_assumptions('Предположи сам, но не принимай допущения.'))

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

class VisionFirstInputTest(unittest.TestCase):
    def test_whole_sheet_is_not_duplicated_and_model_task_survives_multiple_sheets(self):
        class VisionMcp(PassportMcp):
            def call(self, method, payload):
                response=super().call(method,payload)
                data=response['structuredContent']
                data.update(candidates=[],annotations=[],reading_mode='model_vision',
                            model_task={'instruction':'Read all views and source_requirements'})
                if payload['arguments']['include_fragments']:
                    data['fragments']=[{'kind':'sheet','box':[0,0,120,120],'image_number':1},
                                       {'box':[1,2,3,4],'image_number':2}]
                    response['content']=[{'type':'image','data':base64.b64encode(value).decode()}
                                         for value in (b'whole',b'crop')]
                return response
        with TemporaryDirectory() as folder:
            directory=Path(folder)
            originals=[directory/'one.png',directory/'two.png']
            mcp=VisionMcp()
            prompt,images=prepare_drawing_input(mcp,'Read',originals,directory,Event())
            self.assertEqual(images[:2],originals)
            self.assertEqual([image.read_bytes() for image in images[2:]],[b'crop',b'crop'])
            self.assertIn('"image_index":3',prompt)
            self.assertIn('"image_index":4',prompt)
            self.assertEqual(prompt.count('"reading_mode":"model_vision"'),2)
            self.assertEqual(prompt.count('"model_task"'),2)
            self.assertTrue(all(args['ocr_engine']=='model' for args in mcp.arguments))
            text,images=prepare_drawing_input(mcp,'Read',originals,directory,Event(),text_only=True)
            self.assertEqual(images,[])
            self.assertNotIn('"model_task"',text)


class CompactPassportOcrTest(unittest.TestCase):
    def test_retains_every_reading_and_original_annotations(self):
        from drawing_input import compact_passport_ocr

        box = [10.8,20.1,3.8,9.2]
        source = {'engine':'windows','scoped_to_traces':True,
                  'candidates':[{'id':f'd{i}','angle':90,'text':f'Ø{10+i} H7','box':box}
                                for i in range(48)],
                  'annotations':[{'text':'4 отв.','candidate_ids':['d47'],'box':box}]}
        packed = compact_passport_ocr(source)
        self.assertEqual([row[:3] for row in packed['candidates']],
                         [[row['id'],row['text'],row['angle']] for row in source['candidates']])
        self.assertEqual(packed['candidates'][0][3:],[10,20,5,10])
        self.assertEqual(packed['annotations'],[['4 отв.',['d47'],10,20,5,10]])
        self.assertTrue(packed['scoped_to_traces'])
        self.assertEqual(source['candidates'][0]['box'],box)
        self.assertIsNone(compact_passport_ocr({**source,'candidates':source['candidates'][:47]}))
        self.assertIsNone(compact_passport_ocr({**source,'annotations':[{'text':'4 отв.'}]}))
