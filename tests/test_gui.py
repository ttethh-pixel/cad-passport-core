"""Desktop-only GUI checks with no CAD, Codex or provider connection."""
import gc
import sys
import os
import io
from itertools import product
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
os.environ['LOCALAPPDATA'] = str(ROOT / 'tests' / '.runtime')
sys.path.insert(0, str(ROOT / 'src'))
import app as module
from bound_mcp import BoundMcp
from progress import Task, event
from PIL import Image, ImageDraw


class GuiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=ROOT / 'tests')
        (Path(self.temp.name) / 'attachments').mkdir()
        self.settings = patch.object(module, 'load_settings', return_value=dict(module.DEFAULT))
        self.data = patch.object(module, 'DATA', Path(self.temp.name))
        self.argv = patch.object(sys, 'argv', [str(ROOT / 'src' / 'app.py')])
        self.settings.start(); self.data.start(); self.argv.start()
        self.ui = module.App()
        self.ui.attributes('-topmost',False)
        self.ui.geometry('560x820'); self.ui.update()

    def tearDown(self):
        if self.ui.busy and self.ui.active_task in self.ui.task_journals:
            self.ui.stop()
            self.wait_for(lambda:not self.ui.busy)
        self.ui.agent=self.ui.mcp=None
        for callback in self.ui.tk.call('after', 'info'):
            self.ui.tk.call('after', 'cancel', callback)
        self.ui.destroy()
        self.settings.stop(); self.data.stop(); self.argv.stop()
        self.temp.cleanup()
        del self.ui
        gc.collect()  # Tk widgets must be finalized on the GUI thread.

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
        card,reply,copy = row['messages']['a']
        self.assertNotIn('tflex_run', reply.value())
        self.assertIn('Создан куб', reply.value())
        self.ui.toggle_task_details(task.id)
        self.assertIn('tflex_run',row['details_text'].value())
        self.ui.show_details(task.id); self.ui.poll()
        self.assertIn('tflex_run', self.ui.detail_windows[task.id][1].get('1.0', 'end'))
        self.ui.toggle_theme(); self.ui.toggle_theme(); self.ui.update()

    def test_theme_switch_is_beside_the_title(self):
        button=self.ui.theme_button
        self.assertEqual(button.pack_info()['side'],'left')
        self.assertGreaterEqual(button.winfo_rootx(),
                                self.ui.header_title.winfo_rootx()+self.ui.header_title.winfo_width())
        self.assertLess(button.winfo_rootx(),self.ui.settings_button.winfo_rootx())
        self.assertEqual(button.cget('text'),'☀')
        button.invoke()
        self.assertEqual(button.cget('text'),'☾')
        self.assertEqual(self.ui.settings['theme'],'light')
        self.ui.open_settings()
        self.ui.update()
        self.assertTrue(button.winfo_ismapped())
        self.assertEqual(self.ui.header_title.cget('text'),'Подключение')
        button.invoke()
        self.assertEqual(self.ui.settings['theme'],'dark')
        self.ui.close_settings()
        self.ui.update()
        self.assertTrue(button.winfo_ismapped())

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
        self.assertFalse(self.ui.preview.winfo_manager())
        controls=self.ui.review_check.master
        attach,=controls.grid_slaves(row=0,column=0)
        review,=controls.grid_slaves(row=0,column=1)
        self.assertEqual([attach.cget('text'),self.ui.send_button.cget('text')],['+ Вложение','↑'])
        self.assertIs(review,self.ui.review_check)
        self.assertLess(review.winfo_rootx(),self.ui.send_button.winfo_rootx())
        self.assertEqual(self.ui.review_check.get(),'Авто')
        self.assertFalse(self.ui.quick_settings.winfo_manager())
        self.ui.settings_button.invoke();self.ui.update()
        self.assertTrue(self.ui.approval_selector.winfo_ismapped())
        self.assertEqual(self.ui.approval_selector.get(),'Разрешить все')
        self.assertEqual(self.ui.header_title.cget('text'),'ИИ-ассистент')

    def test_quick_settings_and_pinned_plan_at_minimum_width(self):
        self.ui.geometry('355x420')
        self.ui.update()
        self.assertTrue(self.ui.header_icon.winfo_ismapped())
        self.assertLess(self.ui.header_icon.winfo_rootx(),self.ui.header_title.winfo_rootx())
        self.ui.settings_button.invoke()
        self.ui.update()
        self.assertTrue(self.ui.connection_button.winfo_ismapped())
        self.assertTrue(self.ui.release_button.winfo_ismapped())
        self.assertEqual(self.ui.release_button.cget('text'),'⏏')
        self.ui.connection_button.invoke()
        self.ui.update()
        self.assertTrue(self.ui.settings_back.winfo_ismapped())
        version=self.ui.connection_page.nametowidget('footer.app_version')
        self.assertTrue(version.winfo_ismapped())
        self.assertEqual(version.cget('text'),'Версия приложения '+module.app_version())
        self.ui.dismiss_chat_panel()
        self.ui.update()
        self.assertFalse(self.ui.quick_settings.winfo_manager())
        self.assertTrue(self.ui.chat_page.winfo_ismapped())

        task=Task('Создай куб')
        self.ui.tasks[task.id]=task
        self.ui.active_task=task.id
        self.ui.settings_button.invoke()
        self.ui.set_busy(True)
        self.ui.chat.pin_task(task)
        self.ui.chat.update_task(task,True)
        self.ui.update()
        pinned=self.ui.chat.pinned_progress
        self.assertFalse(self.ui.quick_settings.winfo_manager())
        self.assertFalse(self.ui.composer.winfo_manager())
        self.assertFalse(pinned['plan'].winfo_manager())
        pinned['toggle'].invoke()
        self.ui.update()
        self.assertTrue(pinned['plan'].winfo_ismapped())
        self.assertLess(self.ui.chat.pinned_card.winfo_y(),self.ui.chat.viewport.winfo_y())
        pinned['toggle'].invoke()
        self.assertFalse(pinned['plan'].winfo_manager())
        self.ui.active_task=None
        self.ui.set_busy(False)

    def test_connection_form_keeps_save_visible_and_scrolls_to_advanced_fields(self):
        self.ui.mode.set('API')
        for width,scale,theme in product((355,410,560),(96,120,144),('dark','light')):
            with self.subTest(width=width,dpi=scale,theme=theme):
                self.ui.tk.call('tk','scaling',scale/72)
                self.ui.settings['theme']=theme
                self.ui.geometry(f'{width}x420')
                self.ui.open_settings()
                panel=self.ui.connection_panel
                canvas=panel.master
                footer=canvas.master.nametowidget('footer')
                panel.nametowidget('show_advanced').invoke()
                self.ui.update()
                canvas_top=canvas.winfo_rooty()
                footer_bottom=footer.winfo_rooty()+footer.winfo_height()
                self.assertLessEqual(footer_bottom,self.ui.winfo_rooty()+self.ui.winfo_height())
                save=footer.grid_slaves(row=1)[0]
                self.assertTrue(save.winfo_viewable())
                self.assertLessEqual(save.winfo_rooty()+save.winfo_height(),footer_bottom)
                canvas.yview_moveto(0)
                self.ui.update()
                self.assertLess(canvas.yview()[1],1)
                panel.nametowidget('api.model').winfo_children()[-1].event_generate('<MouseWheel>',delta=-120)
                self.ui.update()
                self.assertGreater(canvas.yview()[0],0)
                last=panel.nametowidget('advanced.tflex_pid').winfo_children()[-1]
                last.event_generate('<FocusIn>')
                self.ui.update()
                self.assertGreaterEqual(last.winfo_rooty(),canvas_top)
                self.assertLessEqual(last.winfo_rooty()+last.winfo_height(),footer.winfo_rooty())
                self.ui.close_settings()
                self.ui.update()
                self.assertTrue(self.ui.chat_page.winfo_ismapped())

    def test_document_caption_uses_selection_and_draft_kind_without_binding(self):
        model={'document_id':'model','revision':4,'title':'Кронштейн','has_model':True,'has_drawing':False}
        sheet={'document_id':'sheet','revision':3,'title':'Лист','has_model':False,'has_drawing':True}
        transport=Mock(document=None)
        self.ui.mcp=transport
        self.ui.context_preview=(transport,[model,sheet],{'document':sheet,'items':[{'kind':'drawing_view'}],'total':1})
        self.ui.entry.insert('1.0','Сдвинь выделенный вид')
        self.ui.update_chat_context()
        self.assertEqual(self.ui.document_button.cget('text'),'Лист · ревизия 3')
        self.assertEqual(self.ui.selection_status.cget('text'),'Выделено в T-FLEX · вид')
        self.assertTrue(self.ui.selection_status.winfo_manager())
        self.ui.entry.delete('1.0','end')
        self.ui.entry.insert('1.0','Сделай чертёж по модели')
        self.ui.update_chat_context()
        self.assertEqual(self.ui.document_button.cget('text'),'Кронштейн · ревизия 4')
        self.assertFalse(self.ui.selection_status.winfo_manager())
        self.assertIsNone(transport.document)
        transport.bind_document.assert_not_called()

    def test_layout_preview_choice_resumes_same_card(self):
        task=Task('Сделай чертёж по модели с предпросмотром')
        self.ui.tasks[task.id]=task
        self.ui.active_task=task.id
        self.ui.clarification_answers=module.queue.Queue()
        task.accept(event('message_completed',item_id='sheet-preview',text='Выберите формат'))
        task.accept(event('clarification_requested',item_id='sheet-preview',layout_choices=[
            {'label':'A4 · 1:2','sheet_format':'A4','view_scale':.5,
             'positions':[[140,90],[65,90],[140,220]]},
        ]))
        self.ui.set_busy(True)
        self.ui.poll()
        self.ui.update()
        row=self.ui.chat.rows[task.id]
        form=row['clarification']
        self.assertFalse(self.ui.composer.winfo_manager())
        self.assertEqual(task.state,'Жду ответа')
        self.assertFalse(self.ui.submit_clarification(task.id,'другой формат'))
        next(widget for widget in form.winfo_children()
             if isinstance(widget,module.ttk.Button) and widget.cget('text')=='Применить').invoke()
        self.assertIs(self.ui.chat.rows[task.id],row)
        self.assertEqual(self.ui.clarification_answers.get_nowait(),'A4 · 1:2')
        self.assertFalse(form.winfo_manager())
        self.assertEqual(task.dialogue_messages()[-1][1:],('user','A4 · 1:2'))
        self.ui.active_task=None
        self.ui.set_busy(False)

    def test_drawing_preview_recalculates_in_same_task_before_any_write(self):
        from drawing_layout_review import MODEL_SHEET_TOOLS
        source={'document_id':'part','revision':4,'has_model':True}
        changed={**source,'revision':5}
        transport=Mock(document=source,tools=[{'name':name} for name in MODEL_SHEET_TOOLS])
        transport.list_documents.return_value=[changed]

        def bind(identifier):
            self.assertEqual(identifier,source['document_id'])
            transport.document=changed
            return changed

        def layouts(document,options,invoke):
            self.assertEqual(options,{'sheet_format':'A3'})
            scale=1 if document['revision']==4 else .5
            return [{'label':str(scale),'sheet_format':'A3','view_scale':scale}]

        transport.bind_document.side_effect=bind
        self.ui.mcp=transport
        self.ui.settings['mcp_mode']='Codemode'
        self.ui.settings['confirm_mutations']=False
        task=Task('Preview drawing')
        publish=Mock()
        answers=module.queue.Queue()
        with patch.object(module,'drawing_preview_options',side_effect=layouts) as preview, \
             patch.object(self.ui,'wait_task_answer',side_effect=['1','0.5']) as ask, \
             patch.object(self.ui,'try_drawing_batch',return_value=True) as batch:
            metrics={}
            self.ui.run_drawing_preview(task,source,{'sheet_format':'A3'},publish,metrics,answers)

        self.assertEqual([request.args[0] for request in preview.call_args_list],[source,changed])
        self.assertEqual([request.args[0] for request in ask.call_args_list],[task,task])
        questions=[call.kwargs['item_id'] for call in publish.call_args_list
                   if call.args==('clarification_requested',)]
        self.assertEqual(questions,['sheet-preview-4','sheet-preview-5'])
        batch.assert_called_once_with(changed,metrics,publish,'A3',.5)
        transport.call.assert_not_called()

    def test_side_by_side_uses_monitor_area_and_restores_only_its_placement(self):
        from window_layout import Placement, SideBySide, split_work_area
        self.assertEqual(split_work_area((-1200,0,0,800)),((-1200,0,-355,800),(-355,0,0,800)))
        self.assertIsNone(split_work_area((0,0,980,800)))
        layout=SideBySide.__new__(SideBySide)
        layout.user=Mock()
        layout.user.IsIconic.return_value=False
        layout.user.IsZoomed.return_value=False
        layout.target=Mock(pid=421)
        layout.owner=Mock(return_value=(421,12))
        layout.cad_thread=12
        layout.cad=1
        layout.original=Placement()
        layout.applied=(0,0,100,100)
        layout.rect=Mock(return_value=(1,0,101,100))
        layout._restore(False)
        layout.user.SetWindowPlacement.assert_not_called()
        layout.target=Mock(pid=421)
        layout.cad_thread=12
        layout.cad=1
        layout.original=Placement()
        layout.applied=layout.rect.return_value
        layout._restore(False)
        layout.user.SetWindowPlacement.assert_called_once()

    def test_draft_tiles_wrap_and_only_hovered_cross_removes_its_item(self):
        images=[Path(self.temp.name)/f'{i}.png' for i in range(5)]
        for path in images:Image.new('RGB',(80,64),'blue').save(path)
        self.ui.images=list(images)
        self.ui.update_attachments()
        self.ui.geometry('340x780')
        self.ui.update()
        tiles=self.ui.preview.winfo_children()
        self.assertGreater(int(tiles[-1].grid_info()['row']),0)
        self.assertEqual(self.ui.composer.pack_slaves()[:2],[self.ui.preview,self.ui.input_card])
        first,first_open,first_remove=tiles[0].winfo_children()
        second,second_open,second_remove=tiles[1].winfo_children()
        self.assertFalse(first_remove.winfo_manager())
        first.event_generate('<Enter>')
        self.ui.update_idletasks()
        self.assertTrue(first_remove.winfo_ismapped())
        self.assertTrue(first_open.winfo_ismapped())
        self.assertLess(first_open.winfo_x(),first_remove.winfo_x())
        self.assertLessEqual(first_remove.winfo_x()+first_remove.winfo_width(),first.winfo_width())
        self.assertLessEqual(first_remove.winfo_y()+first_remove.winfo_height(),first.winfo_height())
        red,green,blue=first.tk.call(str(first_open.photo),'get',2,12)
        self.assertTrue(red<blue<255)
        from chat_ui import attachment_control_overlay
        for remove in (False,True):
            overlay=attachment_control_overlay(24,remove)
            alpha=overlay.getchannel('A')
            self.assertEqual(alpha.getpixel((0,0)),0)
            self.assertTrue(any(0<alpha.getpixel((x,0))<175 for x in range(24)))
            self.assertTrue(any(175<a<255 for a in alpha.tobytes()))
        pixels=[tuple(first.tk.call(str(first_remove.photo),'get',x,y) for x in range(24)) for y in range(24)]
        self.assertEqual(pixels,pixels[::-1])
        self.assertEqual(pixels,[row[::-1] for row in pixels])
        self.assertFalse(second_remove.winfo_manager())
        for control,hint in ((first_open,'Открыть вложение'),(first_remove,'Убрать вложение')):
            control.event_generate('<Enter>')
            time.sleep(.38)
            self.ui.update()
            self.assertEqual(self.ui.button_tooltip.cget('text'),hint)
            self.assertTrue(self.ui.button_tooltip.winfo_ismapped())
            with patch.object(tiles[0],'winfo_pointerxy',return_value=(first.winfo_rootx(),first.winfo_rooty())):
                control.event_generate('<Leave>')
                self.ui.update_idletasks()
        with patch.object(tiles[0],'winfo_pointerxy',return_value=(-100,-100)):
            first.event_generate('<Leave>')
            self.ui.update_idletasks()
        self.assertFalse(first_remove.winfo_manager())
        second.event_generate('<Enter>')
        self.ui.update_idletasks()
        with patch.object(module.os,'startfile') as opened:
            second_open.invoke()
            opened.assert_called_once_with(images[1])
        second_remove.invoke()
        self.assertEqual(self.ui.images,[images[0],*images[2:]])
        self.assertTrue(images[1].exists())

    def test_paste_image_does_not_erase_text(self):
        self.ui.entry.insert('1.0', 'Отверстие Ø2')
        with patch.object(module.ImageGrab, 'grabclipboard', return_value=Image.new('RGB', (32, 32), 'red')):
            self.assertEqual(self.ui.paste(), 'break')
        self.assertEqual(len(self.ui.images), 1)
        self.assertTrue(self.ui.images[0].exists())
        self.assertEqual(self.ui.entry.get('1.0', 'end').strip(), 'Отверстие Ø2')

    def test_sent_images_open_from_message_after_composer_is_cleared(self):
        first=Path(self.temp.name)/'drawing.png'
        second=Path(self.temp.name)/'detail.jpg'
        for path in (first,second):Image.new('RGB',(150,80),'red').save(path)
        for paths in ((first,),(first,second)):
            with self.subTest(images=len(paths)):
                self.ui.images=list(paths)
                self.ui.entry.insert('1.0','Построй модель')
                with patch.object(self.ui,'background'):self.ui.send()
                task=self.ui.tasks[self.ui.active_task]
                task.accept(event('task_completed'))
                self.ui.poll();self.ui.update()
                self.assertFalse(self.ui.images)
                self.assertEqual(task.prompt,'Построй модель')
                row=self.ui.chat.rows[task.id]
                panel=row['usercard'].attachment_previews
                link=row['usercard'].attachment_link
                self.assertEqual(row['usercard'].inner.pack_slaves(),[row['user'],link,panel])
                self.assertEqual(link.cget('text'),f'[картинок: {len(paths)}]')
                if len(paths)==1:
                    with patch.object(module.os,'startfile') as opened:
                        link.event_generate('<Button-1>')
                        opened.assert_called_once_with(paths[0])
                thumbnails=panel.winfo_children()
                self.assertGreaterEqual(row['usercard'].winfo_width(),275)
                self.assertEqual(len(thumbnails),len(paths))
                for attachment in thumbnails:
                    preview=attachment.preview
                    self.assertGreater(preview.caption.winfo_x(),preview.thumbnail.winfo_x())
                if len(thumbnails)>1:
                    self.assertGreater(thumbnails[1].winfo_y(),thumbnails[0].winfo_y())
                self.ui.geometry('355x820')
                self.ui.update()
                self.assertLessEqual(row['usercard'].winfo_width(),self.ui.chat.canvas.winfo_width())
                self.assertGreater(thumbnails[-1].preview.caption.winfo_width(),100)
                self.ui.geometry('560x820')
                self.ui.update()
                self.assertTrue(all(tile.preview.thumbnail.photo for tile in thumbnails))
                self.assertIn('PNG · 150 × 80',thumbnails[0].preview.caption.cget('text'))
                tile=thumbnails[-1].preview
                self.assertEqual(len(tile.controls),1)
                eye=tile.controls[0]
                with patch.object(tile,'winfo_pointerxy',return_value=(-100,-100)), \
                     patch.object(tile,'focus_get',return_value=None):
                    tile.thumbnail.event_generate('<Leave>')
                    self.ui.update_idletasks()
                self.assertFalse(eye.winfo_manager())
                tile.thumbnail.event_generate('<Enter>')
                self.ui.update_idletasks()
                self.assertTrue(eye.winfo_ismapped())
                self.assertEqual(eye.cget('text'),'Открыть вложение')
                eye.event_generate('<Enter>')
                time.sleep(.38)
                self.ui.update()
                self.assertTrue(self.ui.button_tooltip.winfo_ismapped())
                self.assertEqual(self.ui.button_tooltip.cget('text'),'Открыть вложение')
                with patch.object(module.os,'startfile') as opened:
                    eye.invoke()
                    opened.assert_called_once_with(paths[-1])

    def test_passport_opens_inside_running_task_from_pinned_plan(self):
        task=Task('Построй модель',drawing=True)
        task.metrics['drawing_id']='drawing-1'
        task.completed.add('passport')
        self.ui.tasks[task.id]=task
        self.ui.active_task=task.id
        self.ui.mcp=Mock(document=None)
        self.ui.mcp.call.return_value={'structuredContent':{'drawing_id':'drawing-1','revision':2}}
        self.ui.set_busy(True)
        self.ui.poll()
        self.ui.update()
        row=self.ui.chat.rows[task.id]
        self.ui.chat.pinned_progress['toggle'].invoke()
        self.ui.update()
        link=self.ui.chat.pinned_progress['passport_link']
        link.event_generate('<Button-1>')
        self.wait_for(lambda:row['passport_preview'] is not None)
        self.assertIn('"revision": 2',row['passport_text'].value())
        self.assertFalse(self.ui.composer.winfo_manager())
        self.ui.mcp.call.assert_called_once_with('tools/call',{
            'name':'tflex_get_drawing_passport','arguments':{'drawing_id':'drawing-1'}})
        link.event_generate('<Button-1>')
        self.assertIsNone(row['passport_preview'])

    def test_copy_icon_and_rounded_tooltip_in_both_themes(self):
        task=Task('Проверь модель')
        task.accept(event('message_completed',item_id='answer',text='Модель проверена.'))
        task.accept(event('task_completed'))
        self.ui.tasks[task.id]=task
        self.ui.poll();self.ui.update()
        card,reply,copy=self.ui.chat.rows[task.id]['messages']['answer']
        for theme in ('dark','light'):
            with self.subTest(theme=theme):
                module.apply_theme(self.ui,theme)
                reply.event_generate('<Enter>')
                self.ui.update_idletasks()
                self.assertLessEqual(copy.winfo_rootx()+copy.winfo_width(),card.winfo_rootx())
                copy.event_generate('<Enter>')
                time.sleep(.38)
                self.ui.update()
                tooltip=self.ui.button_tooltip
                self.assertTrue(tooltip.winfo_ismapped())
                self.assertEqual(tooltip.cget('text'),'Скопировать')
                style=module.ttk.Style(self.ui)
                self.assertEqual(style.layout('Tooltip.TLabel')[0][0],'Kompas.Tooltip.border')
                copy.event_generate('<Leave>')
                self.assertFalse(tooltip.winfo_ismapped())

    def test_layout_and_tools_switch_independently(self):
        self.assertEqual(self.ui.mode.get(),'Codex')
        self.ui.toggle_connection_panel();self.ui.update()
        self.assertTrue(self.ui.connection_panel.winfo_ismapped())
        self.assertFalse(self.ui.chat_page.winfo_ismapped())
        self.ui.toggle_connection_panel();self.ui.update()
        self.assertTrue(self.ui.chat_page.winfo_ismapped())
        self.ui.mcp_mode.set('Codemode')
        self.ui.mcp_mode_changed()
        self.assertEqual(self.ui.settings['mcp_mode'],'Codemode')
        self.assertEqual(self.ui.mode.get(),'Codex')

    def test_local_qwen_api_preset_uses_text_only_and_keeps_protected_manual_values(self):
        self.ui.mode.set('API')
        self.ui.settings.update(api_profile=module.API_CUSTOM,
                                url='https://provider.example/v1',model='vision',api_key='manual-secret')
        profile_label = module.API_PROFILES[module.DEFAULT_API_PROFILE][0]
        self.ui.open_settings()
        self.ui.update()
        panel=self.ui.connection_panel
        api=panel.nametowidget('api')
        panel.nametowidget('providers.api').invoke()
        profile=api.nametowidget('api_profile').winfo_children()[-1]
        key=api.nametowidget('api_key').winfo_children()[-1]
        profile.set(profile_label)
        profile.event_generate('<<ComboboxSelected>>')
        self.assertEqual(api.nametowidget('url').winfo_children()[-1].get(),'http://127.0.0.1:8080/v1')
        self.assertEqual(api.nametowidget('model').winfo_children()[-1].get(),'qwen3.8-flash-next-iq2_xs')
        self.assertEqual(key.get(),'')
        profile.set(module.API_CUSTOM)
        profile.event_generate('<<ComboboxSelected>>')
        self.assertEqual(key.get(),'manual-secret')
        profile.set(profile_label)
        profile.event_generate('<<ComboboxSelected>>')
        save=self.ui.connection_page.nametowidget('footer').grid_slaves(row=1,column=1)[0]
        with patch.object(module,'secret',return_value='protected-manual') as protect, \
             patch.object(self.ui,'apply_connection_settings',side_effect=self.ui.settings.update):
            save.invoke()
        protect.assert_called_once_with('manual-secret')
        saved=json.loads((Path(self.temp.name)/'settings.json').read_text(encoding='utf-8'))
        self.assertTrue(saved['drawing_text_only'])
        self.assertTrue(saved['include_stream_usage'])
        self.assertEqual(saved['protected_key'],'')
        self.assertEqual(saved['api_manual']['protected_key'],'protected-manual')
        self.assertNotIn('manual-secret',json.dumps(saved))
        self.ui.open_settings()
        self.ui.update()
        api=self.ui.connection_panel.nametowidget('api')
        profile=api.nametowidget('api_profile').winfo_children()[-1]
        self.assertEqual(profile.get(),profile_label)
        with patch.object(module,'secret',return_value='manual-secret') as unprotect:
            profile.set(module.API_CUSTOM)
            profile.event_generate('<<ComboboxSelected>>')
        unprotect.assert_called_once_with('protected-manual',True)
        self.assertEqual(api.nametowidget('model').winfo_children()[-1].get(),'vision')

    def test_connection_settings_hide_other_provider_and_keep_its_values(self):
        self.ui.settings.update(codex='codex-fixture.exe',codex_model='codex-fixture',
                                api_profile='manual',model='',api_key='fixture-key',drawing_text_only=True)
        self.ui.open_settings()
        self.ui.update()
        panel=self.ui.connection_panel
        codex=panel.nametowidget('codex')
        api=panel.nametowidget('api')
        advanced=panel.nametowidget('advanced')
        providers=panel.nametowidget('providers')
        self.assertTrue(providers.nametowidget('codex').primary)
        self.assertFalse(codex.winfo_ismapped())
        self.assertFalse(api.winfo_ismapped())
        self.assertFalse(advanced.winfo_ismapped())
        self.assertEqual([widget.winfo_name() for widget in codex.winfo_children()[:2]],
                         ['codex','codex_model'])
        providers.nametowidget('api').invoke()
        self.ui.update()
        self.assertTrue(api.winfo_ismapped())
        self.assertFalse(providers.nametowidget('api').primary)
        self.assertTrue(providers.nametowidget('codex').primary)
        providers.nametowidget('api').invoke()
        self.ui.update()
        self.assertFalse(api.winfo_ismapped())
        providers.nametowidget('api').invoke()
        self.ui.update()
        self.assertFalse(codex.winfo_ismapped())
        self.assertEqual([widget.winfo_name() for widget in api.winfo_children()[:4]],
                         ['api_profile','url','model','api_key'])
        panel.nametowidget('show_advanced').invoke()
        self.ui.update()
        self.assertTrue(advanced.winfo_ismapped())
        panel.nametowidget('show_advanced').invoke()
        model=api.nametowidget('model').winfo_children()[-1]
        model.insert(0,'api-fixture')
        providers.nametowidget('codex').invoke()
        providers.nametowidget('api').invoke()
        self.assertEqual(model.get(),'api-fixture')
        save=self.ui.connection_page.nametowidget('footer').grid_slaves(row=1,column=1)[0]
        with patch.object(module,'secret',return_value='protected-fixture'), \
             patch.object(self.ui,'apply_connection_settings') as apply:
            save.invoke()
        applied=apply.call_args.args[0]
        self.assertEqual(applied['codex_model'],'codex-fixture')
        self.assertEqual(applied['model'],'api-fixture')
        self.assertTrue(applied['drawing_text_only'])
        saved=json.loads((Path(self.temp.name)/'settings.json').read_text(encoding='utf-8'))
        self.assertEqual(saved['mode'],'API')
        self.assertEqual(saved['protected_key'],'protected-fixture')
        self.assertNotIn('api_key',saved)

    def test_running_task_pins_progress_and_can_decline_inline(self):
        task=Task('Проверь построение')
        self.ui.tasks[task.id]=task
        self.ui.active_task=task.id
        self.ui.set_busy(True)
        answer=[];ready=threading.Event()
        self.ui.events.put(('approve','Создать документ',{},answer,ready))
        self.ui.poll()
        self.assertEqual(self.ui.chat.pinned_id,task.id)
        self.assertFalse(self.ui.composer.winfo_manager())
        self.assertIsNotNone(self.ui.chat.rows[task.id]['approval'])
        self.ui.resolve_approval(ready,False)
        self.assertTrue(ready.is_set())
        self.assertEqual(answer,[False])

    def test_proposed_clarification_reply_and_manual_entry_share_the_task(self):
        task=Task('Построй модель по чертежу',drawing=True)
        self.ui.tasks[task.id]=task
        self.ui.active_task=task.id
        self.ui.clarification_answers=module.queue.Queue()
        self.ui.set_busy(True)

        def ask(key,question,answer):
            task.accept(event('message_completed',item_id=key,text=question+'\nГотовый ответ: '+answer))
            task.accept(event('clarification_requested',item_id=key))
            self.ui.chat.update_task(task,True)
            return self.ui.chat.rows[task.id]['clarification']

        form=ask('diameter','Подтверждаете Ø10?','Да, Ø10.')
        self.assertEqual(form.reply_button.cget('text'),'Да, Ø10.')
        self.assertNotIn('Готовый ответ:',task.dialogue_messages()[-1][2])
        self.assertFalse(self.ui.composer.winfo_manager())
        form.reply_button.invoke()
        self.assertEqual(self.ui.clarification_answers.get_nowait(),'Да, Ø10.')
        self.assertEqual(task.dialogue_messages()[-1][1:],('user','Да, Ø10.'))
        self.assertNotIn('Готовый ответ:',task.dialogue_messages()[-2][2])
        self.assertFalse(form.winfo_manager())

        form=ask('depth','Подтверждаете глубину 8 мм?','Да, 8 мм.')
        entry=form.entry
        self.assertTrue(entry.winfo_manager())
        self.assertTrue(entry.master.winfo_manager())
        _,send=entry.master.winfo_children()
        entry.insert(0,'Глубина 7 мм.')
        send.invoke()
        self.assertEqual(self.ui.clarification_answers.get_nowait(),'Глубина 7 мм.')
        self.assertEqual(len(self.ui.chat.rows),1)

    def test_progress_stays_above_scrolling_dialogue_through_clarification(self):
        task=Task('Построй модель по чертежу',drawing=True)
        self.ui.tasks[task.id]=task
        self.ui.active_task=task.id
        self.ui.set_busy(True)
        for index in range(36):
            self.ui.emit(event('message_completed',item_id=f'msg-{index}',text=f'Результат проверки {index}.'))
        self.ui.poll();self.ui.update()
        chat=self.ui.chat
        progress=chat.pinned_card
        self.assertIs(progress.master,chat)
        self.assertLess(progress.winfo_rooty(),chat.viewport.winfo_rooty())
        self.assertFalse(chat.rows[task.id]['progress_card'].winfo_ismapped())
        self.assertAlmostEqual(chat.canvas.yview()[1],1)
        fixed_y=progress.winfo_rooty()

        chat.scroll_to('moveto',0)
        self.ui.update()
        self.assertLess(chat.canvas.yview()[1],1)
        self.assertEqual(progress.winfo_rooty(),fixed_y)
        self.ui.emit(event('clarification_requested',item_id='msg-35'))
        self.ui.poll();self.ui.update()
        self.assertIs(chat.pinned_card,progress)
        self.assertFalse(chat.follow)
        self.assertLess(chat.canvas.yview()[1],1)
        self.assertFalse(self.ui.composer.winfo_manager())

        chat.scroll_to('moveto',1)
        self.ui.geometry('560x650')
        self.ui.update()
        self.assertIs(chat.pinned_card,progress)
        self.assertAlmostEqual(chat.canvas.yview()[1],1)

        self.ui.emit(event('task_completed',interrupted=True))
        self.ui.poll();self.ui.update()
        self.assertIsNone(chat.pinned_card)
        self.assertTrue(chat.rows[task.id]['progress_card'].winfo_ismapped())
        self.assertTrue(self.ui.composer.winfo_manager())

    def test_short_dialogue_does_not_move_or_fade_on_wheel(self):
        chat=self.ui.chat
        task=Task('Проверь модель')
        task.accept(event('message_completed',item_id='answer',text='Модель проверена.'))
        task.accept(event('task_completed'))
        chat.update_task(task)
        self.ui.update()
        position=chat.content.winfo_rooty()
        self.assertEqual(position,chat.canvas.winfo_rooty())
        self.assertLess(chat.content.winfo_height(),chat.canvas.winfo_height())
        for delta in (-120,120,-120,120):
            chat.canvas.event_generate('<MouseWheel>',delta=delta)
            self.ui.update()
            self.assertEqual(chat.content.winfo_rooty(),position)
            self.assertEqual(chat.canvas.yview(),(0.0,1.0))
            self.assertFalse(chat.scroll.winfo_ismapped())
            self.assertFalse(chat.fade.visible)

    @unittest.skipUnless(sys.platform=='win32','native fade runs on Windows')
    def test_fade_tracks_only_the_hidden_top_of_the_dialogue(self):
        chat=self.ui.chat
        task=Task('Построй модель')
        self.ui.tasks[task.id]=task
        self.ui.active_task=task.id
        chat.pin_task(task)
        for index in range(48):
            task.accept(event('message_completed',item_id=str(index),text='Проверяю геометрию.'))
        chat.update_task(task)
        self.ui.update()
        self.assertGreater(chat.canvas.yview()[0],0)
        self.assertTrue(chat.scroll.winfo_ismapped())
        self.assertTrue(chat.fade.visible)
        self.assertLess(chat.pinned_card.winfo_rooty(),chat.canvas.winfo_rooty())
        self.ui.toggle_theme()
        self.ui.update()
        from PIL import ImageColor
        self.assertEqual(chat.fade.raster[2],ImageColor.getrgb(chat.palette['bg']))
        chat.scroll_to('moveto',0)
        self.ui.update()
        self.assertFalse(chat.fade.visible)

    def test_failed_attempt_collapses_and_preserves_recovery(self):
        task=Task('Построй модель')
        self.ui.tasks[task.id]=task
        self.ui.active_task=task.id
        task.accept(event('task_failed',text='Не удалось построить эскиз',time=task.started+2))
        self.ui.poll()
        self.ui.update()
        row=self.ui.chat.rows[task.id]
        self.assertIsNone(self.ui.chat.pinned_id)
        self.assertIn('Неудачная попытка · 00:02',row['failure_toggle'].cget('text'))
        self.assertFalse(row['progress_panel'].winfo_ismapped())
        self.assertTrue(row['retry'].winfo_ismapped())
        row['failure_toggle'].invoke()
        self.assertTrue(row['progress_panel'].winfo_manager())
        self.assertIn('Не удалось построить эскиз',row['answer'].value())

    def test_continue_in_document_reuses_task_card_and_preserves_completed_stages(self):
        task=Task('Построй модель',drawing=True)
        task.completed.update(('analysis','geometry','passport'))
        task.construction_checkpoint={'instance_id':'cad','document_id':'model','passports':{'drawing':2},
                                      'operation':{'operation_id':'previous'}}
        task.accept(event('task_failed',text='Вызов прерван',time=task.started+2))
        self.ui.tasks[task.id]=task
        self.ui.task_journals[task.id]=Mock()
        self.ui.chat.update_task(task)
        row=self.ui.chat.rows[task.id]
        self.assertEqual(row['retry'].cget('text'),'Продолжить в документе')
        with patch.object(module.time,'monotonic',return_value=task.started+12), \
             patch.object(self.ui,'run_task') as work,patch.object(self.ui,'background') as background:
            row['retry'].invoke()
            background.call_args.args[0]()
        self.assertIs(self.ui.chat.rows[task.id],row)
        self.assertEqual(self.ui.active_task,task.id)
        self.assertEqual(task.resume_from,task.id)
        self.assertEqual(task.completed,{'analysis','geometry','passport'})
        self.assertEqual(task.elapsed(task.started+13),3)
        self.assertEqual(task.dialogue_messages()[-1][1:],('user','Продолжить в документе'))
        self.assertIs(work.call_args.args[0],task)
        self.assertEqual(work.call_args.args[1],[])
        self.assertFalse(work.call_args.args[4])
        self.assertEqual(len(self.ui.tasks),1)

    def test_long_details_use_the_chat_scrollbar_and_reach_last_line(self):
        chat=self.ui.chat
        task=Task('Проверь журнал')
        log='\n'.join(f'Строка {index}' for index in range(5000))
        with patch.object(task,'detail_text',return_value=log):
            chat.update_task(task)
            chat.toggle_details(task)
            self.ui.update()
            text=chat.rows[task.id]['details_text']
            self.assertIn(text,chat.virtual_details)
            self.assertTrue(chat.scroll.winfo_ismapped())
            chat.scroll_to('moveto',1)
            self.ui.update()
            self.assertEqual(chat.canvas.yview()[1],1.0)
            self.assertIsNotNone(text.dlineinfo('end-1c'))
            self.assertEqual(text.value(),log)
            text.event_generate('<MouseWheel>',delta=120)
            self.ui.update()
            self.assertLess(chat.canvas.yview()[1],1.0)
            chat.scroll_to('moveto',0)
            self.ui.update()
            self.assertEqual(text.yview()[0],0.0)
            chat.toggle_details(task)
            self.assertNotIn(text,chat.virtual_details)

    def test_codex_selector_selection_blends_with_readonly_field(self):
        self.ui.settings_button.invoke();self.ui.update()
        selector=self.ui.selector
        selector.focus_force()
        with patch.object(self.ui,'background'):
            selector.tk.call('ttk::combobox::SelectEntry',selector._w,1)
            selector.tk.call('ttk::combobox::SelectEntry',selector._w,0)
            self.ui.update()
        self.assertEqual(selector.get(),'Codex')
        self.assertTrue(selector.selection_present())
        style=module.ttk.Style(self.ui)
        for state in ('dark','light'):
            module.apply_theme(self.ui,state)
            self.ui.update_idletasks()
            self.assertEqual(style.lookup('TCombobox','selectbackground',selector.state()),
                             style.lookup('TCombobox','fieldbackground',selector.state()))
            self.assertEqual(style.lookup('TCombobox','selectforeground',selector.state()),
                             style.lookup('TCombobox','foreground',selector.state()))

    def wait_for(self,condition):
        deadline=time.monotonic()+5
        while not condition():
            self.assertLess(time.monotonic(),deadline,self.ui.status.get())
            self.ui.update()
            time.sleep(.02)
        self.ui.update()

    def test_drawing_clarifications_in_mcp_and_codemode(self):
        for mode in ('MCP','Codemode'):
            for reject in (False,True):
                with self.subTest(mode=mode,reject=reject):
                    self.exercise_drawing_task(mode,reject)

    def test_matched_passport_recipe_waits_for_operation_approval(self):
        for approve in (True,False):
            with self.subTest(approve=approve):
                self.exercise_drawing_task('Codemode',False,matched_recipe=True,approve_recipe=approve)

    def test_stop_restores_composer_while_waiting_for_clarification(self):
        self.exercise_drawing_task('MCP',False,stop=True)

    def test_drawing_edits_reuse_pinned_sheet_with_multiple_open_drawings(self):
        pinned={'document_id':'sheet','revision':13,'has_drawing':True}
        other={'document_id':'other','revision':4,'has_drawing':True}
        self.ui.mcp=Mock(document=pinned)
        self.ui.mcp.list_documents.return_value=[pinned,other]
        self.ui.mcp.bind_document.return_value=pinned
        for prompt in ('Добавь размеры на чертёж','Перемести главный вид вправо','Доработай чертёж'):
            with self.subTest(prompt=prompt):
                task=Task(prompt)
                self.assertTrue(task.requests_drawing())
                self.assertEqual(task.open_source_kind(),'drawing')
                source=self.ui.choose_open_source(task,None,Mock())
                self.assertEqual(source,pinned)
                self.assertEqual(self.ui.task_drawing_document_id,'sheet')
        self.assertFalse(Task('Измени размер отверстия в модели').requests_drawing())
        self.assertFalse(Task('Сделай чертёж по модели и добавь размеры').edits_drawing())

    def test_model_followups_pin_existing_model_without_using_an_open_drawing(self):
        prior={'document_id':'older-model','revision':2,'has_model':True}
        updated={**prior,'revision':5}
        other={'document_id':'other-model','revision':8,'has_model':True}
        sheet={'document_id':'drawing-only','revision':1,'has_drawing':True,'has_model':False}
        transport=Mock(document=prior)
        transport.list_documents.return_value=[updated,sheet,other]
        transport.bind_document.return_value=updated
        self.ui.mcp=transport
        for prompt in ('Углуби карман','Перенеси правое отверстие','Перестрой модель'):
            with self.subTest(prompt=prompt):
                task=Task(prompt)
                self.assertTrue(task.edits_model())
                self.assertEqual(task.open_source_kind(),'model')
                self.assertEqual(self.ui.choose_open_source(task,None,Mock()),updated)
        self.assertFalse(Task('Сделай чертёж по модели и добавь размеры').edits_model())

    def test_worker_exit_without_result_restores_dialogue(self):
        task=Task('Построй модель')
        self.ui.tasks[task.id]=task
        self.ui.active_task=task.id
        task.accept(event('task_started'))
        task.accept(event('construction_preparing'))
        self.ui.set_busy(True)
        self.assertFalse(self.ui.composer.winfo_manager())
        self.ui.events.put(('done',))
        self.ui.poll()
        self.assertEqual(task.state,'Ошибка')
        self.assertTrue(self.ui.composer.winfo_manager())
        self.assertFalse(self.ui.busy)
        self.assertEqual(str(self.ui.send_button.cget('state')),'normal')
        self.assertEqual(self.ui.active_task,task.id)

    def test_codex_model_continuation_auto_approves_existing_pinned_document(self):
        from codex_session import CodexSession
        transport=Mock(document={'document_id':'model','revision':199,'has_model':True})
        self.ui.mcp=transport
        replies=[]
        session=CodexSession({},transport,self.ui.approve,self.ui.emit)
        session.thread_id='thread'
        session.turn_id='turn'
        session.active=True
        session._write=replies.append

        def model_turn(*_, **_options):
            session._approval({'id':1,'method':'mcpServer/elicitation/request','params':{
                'threadId':'thread','turnId':'turn','serverName':'tflex','mode':'form',
                'requestedSchema':{'type':'object','properties':{}},
                '_meta':{'codex_approval_kind':'mcp_tool_call','tool_name':'tflex_run',
                         'tool_params':{'id':'create_cylinder','document_id':'model','expected_revision':199}}}})

        with patch.object(self.ui,'ensure_mcp'),patch.object(self.ui,'run_task_turns',side_effect=model_turn):
            self.ui.entry.insert('1.0','все додумай и построй')
            self.ui.send()
            self.wait_for(lambda:bool(self.ui.pending_approvals) or not self.ui.busy)
            if self.ui.pending_approvals:
                ready,_,_=next(iter(self.ui.pending_approvals.values()))
                self.ui.resolve_approval(ready,False)
                self.fail('The pinned model asked for approval')
            self.assertEqual(replies[0]['result']['action'],'accept')
            self.assertIsNone(self.ui.task_existing_document_id)
            transport.create_task_document.assert_not_called()

    def test_batch_drawing_approval_is_bound_to_current_drawing_request_and_revision(self):
        self.ui.settings['confirm_mutations']=False
        self.ui.mcp=Mock(document={'document_id':'model','revision':19,'has_model':True})
        task=Task('Измени глубину паза и обнови лист.')
        self.ui.tasks[task.id]=task
        self.ui.active_task=task.id
        request={'document_id':'model','expected_revision':19,'operation_id':'drawing-run'}
        self.assertTrue(self.ui.approve('tflex_codemode_drawing',request))
        self.assertFalse(self.ui.approve('tflex_codemode_drawing',{**request,'document_id':'other'}))
        self.assertFalse(self.ui.approve('tflex_codemode_drawing',{**request,'expected_revision':18}))
        modeling=Task('Построй модель по чертежу.')
        self.ui.tasks[modeling.id]=modeling
        self.ui.active_task=modeling.id
        self.assertFalse(self.ui.approve('tflex_codemode_drawing',request))

    def test_allow_all_button_is_scoped_to_the_current_model_task(self):
        from tkinter import ttk
        transport=Mock(document={'document_id':'model','revision':199,'has_model':True})
        self.ui.mcp=transport
        self.ui.approval_selector.set('Спрашивать подтверждение')
        self.ui.approval_selector.event_generate('<<ComboboxSelected>>')
        self.assertTrue(self.ui.settings['confirm_mutations'])
        self.assertTrue(json.loads((Path(self.temp.name)/'settings.json').read_text('utf-8'))['confirm_mutations'])
        answers=[]

        def model_turn(*_, **_options):
            for operation in ('create_cylinder','boolean','save_document'):
                answers.append(self.ui.approve('tflex_run',{'id':operation,'document_id':'model','expected_revision':199}))

        with patch.object(self.ui,'ensure_mcp'),patch.object(self.ui,'run_task_turns',side_effect=model_turn):
            self.ui.entry.insert('1.0','Построй модель')
            self.ui.send()
            task=self.ui.tasks[self.ui.active_task]
            self.wait_for(lambda:bool(self.ui.pending_approvals) or not self.ui.busy)
            panel=self.ui.chat.rows[task.id]['approval']
            buttons={widget.cget('text'):widget for widget in panel.winfo_children() if isinstance(widget,ttk.Button)}
            buttons['Разрешить все'].invoke()
            self.wait_for(lambda:len(answers)>=2 and bool(self.ui.pending_approvals))
            ready,label,_=self.ui.pending_approvals[task.id]
            self.assertIn('save_document',label)
            self.assertNotIn(ready,self.ui.approval_all_scopes)
            self.ui.resolve_approval(ready,False)
            self.wait_for(lambda:not self.ui.busy)
            self.assertEqual(answers,[True,True,False])
            self.assertIsNone(self.ui.allowed_task_operations)
            self.assertEqual(self.ui.approval_selector.get(),'Спрашивать подтверждение')

    def test_saved_drawing_offers_current_file_copy_or_later(self):
        drawing={'document_id':'drawing','revision':8,'title':'Лист','has_drawing':True,
                 'file_name':'Лист.grb','path':self.temp.name}
        task=Task('Сделай чертёж по модели')
        task.build_observed=True
        task.accept(event('task_completed',save_candidate=drawing))
        self.ui.chat.update_task(task)
        row=self.ui.chat.rows[task.id]
        panel=row['save_panel']
        choices={child.cget('text'):child for child in panel.winfo_children()
                 if isinstance(child,module.ttk.Button)}
        with patch.object(self.ui.chat,'save_model') as save:
            for label,value in [('Сохранить изменения','current'),('Сохранить копию…','copy'),('Позже',False)]:
                choices[label].invoke()
                save.assert_called_with(task.id,value)

    def test_package_replay_reports_verified_result_in_a_task_card(self):
        manifest=Path(self.temp.name)/'replay.json'
        result=Path(self.temp.name)/'output'/'drawing.grb'
        def execute(path,mcp,cancelled,journal,publish):
            self.assertEqual(path,manifest)
            for tool,args in (('tflex_run',{'id':'create_flange_drawing'}),
                              ('tflex_inspect_flange_dimension_layout',{}),
                              ('tflex_run',{'id':'save_document'})):
                publish('stage_completed',success=True,technical={'tool':tool,'arguments':args})
            return result
        with patch.object(self.ui,'ensure_mcp',return_value=None), \
             patch.object(module,'run_drawing_replay',side_effect=execute):
            self.assertTrue(self.ui.start_drawing_replay(manifest))
            self.wait_for(lambda:not self.ui.busy)
        task=self.ui.tasks[self.ui.active_task]
        self.assertEqual(task.state,'Завершено')
        self.assertIn(str(result),task.dialogue_messages()[-1][2])
        self.assertTrue(self.ui.composer.winfo_ismapped())

    def test_failed_replay_opens_its_report_instead_of_checking_original(self):
        manifest=Path(self.temp.name)/'replay.json'
        attempt=Path(self.temp.name)/'output'
        error=module.DrawingReplayError('Построение не подтверждено.',attempt)
        with patch.object(self.ui,'ensure_mcp',return_value=None), \
             patch.object(module,'run_drawing_replay',side_effect=error):
            self.assertTrue(self.ui.start_drawing_replay(manifest))
            self.wait_for(lambda:not self.ui.busy)
        task=self.ui.tasks[self.ui.active_task]
        self.assertEqual(task.state,'Ошибка')
        button=self.ui.chat.rows[task.id]['retry']
        self.assertEqual(button.cget('text'),'Открыть отчёт повтора')
        with patch.object(module.os,'startfile') as opened,patch.object(self.ui,'check_geometry') as inspect:
            button.invoke()
            opened.assert_called_once_with(str(attempt))
            inspect.assert_not_called()
        self.assertTrue(self.ui.composer.winfo_ismapped())

    def test_image_replay_without_mcp_finishes_and_writes_report(self):
        from task_journal import file_digest
        root=Path(self.temp.name)
        (root/'images').mkdir()
        (root/'output').mkdir()
        image=root/'images'/'1.png'
        Image.new('RGB',(10,10),'white').save(image)
        manifest=root/'replay.json'
        manifest.write_text(json.dumps({
            'version':1,'target':'new','mode':'Codemode','provider':'Codex',
            'prompt':'Построй модель','output':'output',
            'files':[{'path':'images/1.png','sha256':file_digest(image)}],
        }),encoding='utf8')
        with patch.object(self.ui,'ensure_mcp',side_effect=RuntimeError('Мост недоступен')):
            self.assertTrue(self.ui.start_package_replay(manifest))
            self.wait_for(lambda:not self.ui.busy)
        task=self.ui.tasks[self.ui.active_task]
        self.assertEqual(task.state,'Ошибка')
        self.assertIn('Мост недоступен',task.current)
        report=json.loads((Path(task.replay_report)/'result.json').read_text(encoding='utf8'))
        self.assertEqual(report['status'],'failed')
        self.assertTrue(self.ui.composer.winfo_ismapped())

    def test_journal_prepares_inputs_and_opens_the_separate_folder(self):
        from journal_ui import show_journals
        from task_journal import TaskJournal

        root=Path(self.temp.name)
        journal=TaskJournal(root/'journal','sample')
        journal.record('task_input',text='Построй куб',provider='API',mode='MCP')
        journal.record('replay_input',target='new',attachment_count=0)
        folder=root/'copies'
        folder.mkdir()
        with patch('journal_ui.filedialog.askdirectory',return_value=str(folder)), \
             patch('journal_ui.os.startfile') as open_folder:
            window=show_journals(self.ui,root/'journal',Mock())
            def descendants(widget):
                for child in widget.winfo_children():
                    yield child
                    yield from descendants(child)
            button=next(child for child in descendants(window) if isinstance(child,module.RoundButton)
                        and child.cget('text')=='Подготовить копию задания')
            button.invoke()
            self.wait_for(lambda:open_folder.called)
            destination=open_folder.call_args.args[0]
            self.assertTrue(destination.is_relative_to(folder))
            self.assertTrue((destination/'replay.json').is_file())
            self.assertTrue((destination/'output').is_dir())
            window.destroy()

    def test_model_save_picker_preserves_model_and_chat_in_both_modes(self):
        from tkinter import ttk
        for mode in ('MCP','Codemode'):
            with self.subTest(mode=mode):
                self.ui.settings['mcp_mode']=mode
                document={'document_id':mode,'revision':13,'title':'Деталь','has_model':True}
                transport=Mock(document=document,construction_passports={})
                transport.list_documents.return_value=[document]
                def save_call(_,request,**_options):
                    Path(request['arguments']['args']['path']).write_bytes(b'fixture GRB')
                    return {'structuredContent':{'status':'succeeded'}}
                transport.call.side_effect=save_call
                transport.save_checked_grb.side_effect=lambda *args,**kwargs: BoundMcp.save_checked_grb(transport,*args,**kwargs)
                self.ui.mcp=transport

                def model_turn(task,prompt,attachments,provider,answers,metrics,publish,passport_id,source_passports=(), **_options):
                    args={'id':'create_block' if mode=='MCP' else 'recipe:test'}
                    tool='tflex_run' if mode=='MCP' else 'tflex_codemode_execute'
                    publish('stage_completed',success=True,technical={'tool':tool,'arguments':args})
                    publish('stage_completed',success=True,technical={'tool':'tflex_measure'})

                with patch.object(self.ui,'ensure_mcp'),patch.object(self.ui,'run_task_turns',side_effect=model_turn):
                    self.ui.entry.insert('1.0','Построй модель')
                    self.ui.send()
                    self.wait_for(lambda:not self.ui.busy)
                task=self.ui.tasks[self.ui.active_task]
                self.assertEqual(task.state,'Завершено',task.current)
                panel=self.ui.chat.rows[task.id]['save_panel']
                buttons={w.cget('text'):w for w in panel.winfo_children() if isinstance(w,ttk.Button)}
                with patch.object(module.filedialog,'asksaveasfilename',return_value='') as picker:
                    buttons['Сохранить…'].invoke()
                    self.assertEqual(picker.call_args.kwargs['initialfile'],'Деталь.grb')
                self.assertEqual(task.save_offer,document)
                transport.call.assert_not_called()
                missing=Path(self.temp.name)/'missing'/'model.grb'
                with patch.object(module.filedialog,'asksaveasfilename',return_value=str(missing)):
                    buttons['Сохранить…'].invoke()
                self.assertIn('Папка недоступна',task.save_notice)
                self.assertEqual(task.save_offer,document)
                transport.call.assert_not_called()
                panel=self.ui.chat.rows[task.id]['save_panel']
                buttons={w.cget('text'):w for w in panel.winfo_children() if isinstance(w,ttk.Button)}

                if mode=='MCP':
                    buttons['Позже'].invoke()
                    self.assertIsNone(task.save_offer)
                    transport.call.assert_not_called()
                else:
                    path=Path(self.temp.name)/'model.grb'
                    with patch.object(module.filedialog,'asksaveasfilename',return_value=str(path)):
                        buttons['Сохранить…'].invoke()
                        self.wait_for(lambda:not self.ui.busy)
                    method,request=transport.call.call_args.args
                    self.assertEqual((method,request['name']),('tools/call','tflex_run'))
                    args=request['arguments']
                    self.assertEqual((args['id'],args['document_id'],args['expected_revision']),
                                     ('save_document',mode,13))
                    self.assertEqual(Path(args['args']['path']),path)
                    self.assertTrue(task.model_saved)
                self.assertTrue(self.ui.winfo_exists())
                self.assertEqual(transport.document,document)
                transport.close.assert_not_called()

    def test_update_existing_sheet_verifies_native_bindings(self):
        source={'document_id':'drawing','revision':4}
        updated={**source,'revision':5}
        before={'status':'succeeded','document_id':'drawing','revision_read_end':4,'page_name':'Лист',
                'views':[{'object_id':'view','name':'Разрез','role':'section','scale':1}],
                'dimensions':[{'object_id':'depth','page':'Лист','native_type':'LinearDimension',
                               'linear_prefix':'None','linked_outline_ids':['wall'],'value':30}],
                'leader_bindings':[],'rendered_annotation_ink':{'status':'checked','overlaps':[]}}
        for support in ('wall','other-wall'):
            with self.subTest(support=support):
                after={**before,'revision_read_end':5,'dimensions':[
                    {**before['dimensions'][0],'linked_outline_ids':[support],'value':25}]}
                self.ui.mcp=Mock(document=updated)
                self.ui.mcp.call.side_effect=[{'structuredContent':value} for value in
                    (before,{'status':'succeeded'},after)]
                events=[]
                def run():
                    return self.ui.try_drawing_regeneration(source,lambda kind,**fields:events.append((kind,fields)))
                if support=='wall':
                    self.assertTrue(run())
                    self.assertEqual(events[-1][0],'message_completed')
                else:
                    with self.assertRaisesRegex(RuntimeError,'привязки не подтверждены'):
                        run()
                    self.assertFalse(events[-1][1]['success'])
                request=self.ui.mcp.call.call_args_list[1].args[1]
                self.assertEqual(request['arguments']['id'],'regenerate_flange_drawing')
                self.assertEqual(request['arguments']['document_id'],'drawing')

    def test_passport_only_requires_new_revision_and_does_not_start_cad(self):
        from queue import Queue
        for revision in (1,2):
            with self.subTest(revision=revision):
                task=Task('Проверь и сохрани паспорт чертежа.',drawing=True)
                self.ui.task_journals[task.id]=module.TaskJournal(self.ui.journal_root,task.id)
                transport=Mock(drawing_assumptions_allowed=False)
                transport.call.return_value={'structuredContent':{'revision':revision}}
                self.ui.mcp=transport
                self.ui.agent=Mock()
                phases=[]
                def turn(*args,**kwargs):
                    phases.append(transport.passport_only)
                    return 'reply','Паспорт сохранён'
                self.ui.agent.run.side_effect=turn
                events=[]
                def run():
                    self.ui.run_task_turns(task,task.prompt,[],'API',Queue(),{},
                                            lambda kind,**fields:events.append((kind,fields))
                                            if kind!='model_turn_input' else None,
                                            source_passports=('sheet',))
                if revision==1:
                    with self.assertRaisesRegex(RuntimeError,'новую редакцию паспорта'):
                        run()
                    self.assertEqual(events,[('message_superseded',{'item_id':'reply'})])
                else:
                    run()
                    self.assertEqual(events,[])
                self.assertEqual(phases,[True])
                transport.call.assert_called_once_with('tools/call',{'name':'tflex_get_drawing_passport',
                                                                     'arguments':{'drawing_id':'sheet'}})

    def test_assumptions_retry_without_waiting_then_build_in_both_modes(self):
        from queue import Queue
        for execution in ('MCP','Codemode'):
            with self.subTest(execution=execution):
                task=Task('Построй модель, всё додумай')
                self.ui.task_journals[task.id]=module.TaskJournal(self.ui.journal_root,task.id)
                self.ui.settings['mcp_mode']=execution
                transport=Mock(drawing_assumptions_allowed=True,document={"document_id":"model","revision":13})
                transport.call.return_value={'structuredContent':{'revision':2,
                    'body':{'passport':{'source_requirements':[{'feature_id':'base'}]}},'audit':{
                    'complete_for_listed_features':True,'issues':[],
                    'assumptions':[{'feature_id':'base','parameter':'width','value':30,
                                    'unit':'mm','note':'Симметричная плита'}]}}}
                self.ui.mcp=transport
                self.ui.agent=Mock()
                prompts=[]
                def turn(prompt,*args,**kwargs):
                    prompts.append((prompt,transport.passport_only))
                    if len(prompts)==1:return 'answer','[УТОЧНЕНИЕ] Какая ширина?'
                    if len(prompts)==2:return 'passport','Паспорт сохранён'
                    return 'final','Модель построена'
                self.ui.agent.run.side_effect=turn
                with patch.object(self.ui,'wait_task_answer') as ask:
                    self.ui.run_task_turns(task,task.prompt,[],'API',Queue(),{},lambda kind,**fields:
                        task.accept(event(kind,**fields)),source_passports=('sheet',))
                ask.assert_not_called()
                self.assertEqual([phase for _,phase in prompts],[True,True,False])
                self.assertTrue(all('status="assumed"' in text for text,_ in prompts[:2]))
                self.assertNotIn('Сохрани паспорт с тем же ID',prompts[2][0])
                self.assertIn('Паспорт sheet, редакция 2',prompts[2][0])
                self.assertIn('document_id=model, revision=13',prompts[2][0])
                self.assertIn('Паспорт проверен. Подбираю операции',task.current)
                self.assertEqual(task.messages['passport-assumptions'],'Допущений — 1. Подробности в паспорте.')
                self.assertEqual(task.passport_assumptions[0]['value'],30)
                transport.call.assert_called_once()

    def test_passport_word_opens_assumption_details_on_demand(self):
        task=Task('Построй модель по чертежу',drawing=True)
        self.ui.tasks[task.id]=task
        task.accept(event('message_completed',item_id='passport-assumptions',
            text='Допущений — 1. Подробности в паспорте.',
            assumptions=[{'value':30,'unit':'mm','note':'Симметричная плита'}]))
        self.ui.chat.update_task(task)
        self.ui.update()
        row=self.ui.chat.rows[task.id]
        label=row['messages']['passport-assumptions'][1]
        first,last=label.tag_ranges('passport_link')
        self.assertEqual(label.get(first,last),'паспорте')
        self.assertIsNone(row['passport_preview'])
        x,y,width,height=label.bbox(first)
        label.event_generate('<Motion>',x=x+width//2,y=y+height//2)
        label.event_generate('<Button-1>',x=x+width//2,y=y+height//2)
        self.ui.update()
        self.assertIn('30 мм',row['passport_text'].value())
        self.assertIn('Симметричная плита',row['passport_text'].value())

    def test_model_save_offer_requires_success_and_current_revision(self):
        document={'document_id':'model','revision':1,'title':'Деталь'}
        for stopped,saved in ((True,False),(False,True),(False,False)):
            task=Task('Построй модель')
            task.accept(event('stage_completed',success=True,
                              technical={'tool':'tflex_run','arguments':{'id':'create_block'}}))
            if saved:task.accept(event('stage_completed',success=True,
                                       technical={'tool':'tflex_run','arguments':{'id':'save_document'}}))
            task.accept(event('task_completed',interrupted=stopped,save_candidate=document))
            if stopped or saved:self.assertIsNone(task.save_offer)
            else:
                self.assertEqual(task.save_offer,document)
                self.ui.tasks[task.id]=task
                self.ui.mcp=Mock(document=dict(document,revision=2))
                with patch.object(module.filedialog,'asksaveasfilename') as picker:
                    self.ui.resolve_save_offer(task.id,True)
                picker.assert_not_called()
                self.ui.mcp.call.assert_not_called()
                self.assertIn('ревизия изменились',task.save_notice)

    def test_short_model_command_creates_a_document_when_cad_is_empty(self):
        document={'document_id':'created','revision':1,'has_model':False}
        transport=Mock(document=None)
        transport.list_documents.return_value=[]
        def create(_):
            transport.document=document
            return {'structuredContent':{'status':'succeeded','context':{'document':document}}}
        transport.create_task_document.side_effect=create
        self.ui.mcp=transport
        with patch.object(self.ui,'ensure_mcp'),patch.object(self.ui,'run_task_turns') as turn:
            self.ui.entry.insert('1.0','Построй модель')
            self.ui.send()
            self.wait_for(lambda:not self.ui.busy)
            transport.create_task_document.assert_called_once()
            turn.assert_called_once()

    def test_codex_drawing_approvals_use_the_existing_pinned_document(self):
        from codex_session import CodexSession
        transport=Mock(document={'document_id':'existing','revision':136,'has_model':True},tools=[])
        transport.list_documents.return_value=[transport.document]
        transport.bind_document.return_value=transport.document
        transport.is_drawing_operation.side_effect=lambda operation:operation in {
            'add_end_diameter_dimension','add_end_leader','recipe:drawing'}
        self.ui.mcp=transport
        replies=[]
        session=CodexSession({},transport,self.ui.approve,self.ui.emit)
        session.thread_id='thread'
        session.turn_id='turn'
        session.active=True
        session._write=replies.append

        def drawing_turn(*_, **_options):
            for index,(tool,operation) in enumerate((
                    ('tflex_run','add_end_diameter_dimension'),('tflex_run','add_end_leader'),
                    ('tflex_codemode_execute','recipe:drawing'),('tflex_run','save_document'))):
                session._approval({'id':index,'method':'mcpServer/elicitation/request','params':{
                    'threadId':'thread','turnId':'turn','serverName':'tflex','mode':'form',
                    'requestedSchema':{'type':'object','properties':{}},
                    '_meta':{'codex_approval_kind':'mcp_tool_call','tool_name':tool,
                             'tool_params':{'id':operation,'document_id':'existing','expected_revision':136}}}})

        with patch.object(self.ui,'ensure_mcp'),patch.object(self.ui,'run_task_turns',side_effect=drawing_turn), \
             patch.object(self.ui,'document_dialog',return_value='existing'):
            self.ui.entry.insert('1.0','построй чертеж по ней')
            self.ui.send()
            task=self.ui.tasks[self.ui.active_task]
            self.wait_for(lambda:bool(self.ui.pending_approvals) or not self.ui.busy)
            self.assertEqual([reply['result']['action'] for reply in replies],['accept']*3)
            ready,label,_=self.ui.pending_approvals[task.id]
            self.assertIn('save_document',label)
            self.ui.resolve_approval(ready,False)
            self.wait_for(lambda:not self.ui.busy)
            self.assertEqual(replies[-1]['result']['action'],'decline')
            self.assertIsNone(self.ui.task_drawing_document_id)
            transport.create_task_document.assert_not_called()

    def test_task_document_button_chooses_from_open_documents_and_resumes_same_task(self):
        for prompt in ('сделай по ней чертеж','сделай по нему модель'):
            self.ui.tasks.clear()
            self.ui.chat.clear()
            document={'document_id':'target','title':'Исходный.grb','revision':7,'has_model':True,'has_drawing':True}
            documents=[document,{'document_id':'active','title':'Другой.grb','revision':1,'active':True,
                                 'has_model':True,'has_drawing':True}]
            transport=Mock(document=documents[-1])
            transport.list_documents.return_value=documents
            transport.bind_document.return_value=document
            self.ui.mcp=transport
            with patch.object(self.ui,'ensure_mcp') as connect, \
                 patch.object(self.ui,'document_dialog',side_effect=[None,'target']) as chooser, \
                 patch.object(self.ui,'run_task_turns') as turns:
                self.ui.entry.insert('1.0',prompt)
                self.ui.send()
                task=self.ui.tasks[self.ui.active_task]
                self.wait_for(lambda:task.needs_document)
                row=self.ui.chat.rows[task.id]
                form=row['clarification']
                self.assertEqual(form.select_button.cget('text'),'Выбрать документ')
                self.assertFalse(any(isinstance(child,module.ttk.Entry) for child in form.winfo_children()))
                self.assertFalse(self.ui.submit_clarification(task.id,'да'))
                turns.assert_not_called()
                transport.bind_document.assert_not_called()
                form.select_button.invoke()
                self.wait_for(lambda:not task.selecting_document)
                self.assertEqual(task.state,'Жду выбора документа')
                transport.bind_document.assert_not_called()
                form.select_button.invoke()
                self.wait_for(lambda:not self.ui.busy)
                transport.bind_document.assert_called_once_with('target')
                chooser.assert_called_with(documents)
                connect.assert_called_once_with(choose_document=False)
                self.assertIs(turns.call_args.args[0],task)
                self.assertIn(prompt,turns.call_args.args[1])
                self.assertIn('document_id=target, revision=7',turns.call_args.args[1])
                self.assertIs(self.ui.chat.rows[task.id],row)
                self.assertIn('Выбран документ «Исходный.grb».',[text for _,_,text in task.dialogue_messages()])

    def test_single_open_document_reaches_model_without_a_selection_dialog(self):
        for prompt in ('сделай по ней чертеж','сделай по нему модель'):
            wants_model='чертеж' in prompt
            document={'document_id':'single','title':'Открытый.grb','revision':7,
                      'has_model':wants_model,'has_drawing':not wants_model}
            if not wants_model:document['drawing_pages']=['Лист 1']
            other={'document_id':'other','revision':4,'has_model':not wants_model,'has_drawing':wants_model}
            transport=Mock(document=other)
            transport.list_documents.return_value=[other,document]
            def bind(_):
                transport.document=document
                return document
            transport.bind_document.side_effect=bind
            def export(_,params):
                self.assertEqual(params['name'],'tflex_export_drawing_png')
                self.assertEqual(params['arguments']['page_name'],'Лист 1')
                Image.new('RGB',(40,20),'white').save(params['arguments']['path'])
                return {'structuredContent':{'status':'succeeded'}}
            transport.call.side_effect=export
            self.ui.mcp=transport
            with patch.object(self.ui,'ensure_mcp'),patch.object(self.ui,'document_dialog') as chooser, \
                 patch.object(self.ui,'run_task_turns') as turns:
                self.ui.entry.insert('1.0',prompt)
                self.ui.send()
                task=self.ui.tasks[self.ui.active_task]
                self.wait_for(lambda:not self.ui.busy)
                transport.bind_document.assert_called_once_with('single')
                chooser.assert_not_called()
                self.assertFalse(task.needs_document)
                self.assertIn('document_id=single, revision=7',turns.call_args.args[1])
                self.assertTrue(any(e['type']=='document_auto_bound' for e in task.details))
                if not wants_model:
                    preview,=turns.call_args.args[2]
                    self.assertEqual(preview.name,'open-drawing-1.png')
                    self.assertFalse(preview.exists())
                else:
                    self.assertEqual([call.args[1]['name'] for call in transport.call.call_args_list],
                                     ['tflex_inspect_flange_dimension_layout'])

    def test_generic_edit_targets_snapshot_of_active_document_in_both_modes(self):
        self.ui.mode.set('API')
        self.ui.settings['model']='local-test'
        previous={'document_id':'previous','revision':3,'has_model':True}
        current={'document_id':'active','revision':7,'has_drawing':True}
        selected={'kind':'drawing_dimension','object_id':'0x4000001','page_name':'Лист 1','ref':None}
        for mode,revision in (('MCP',7),('Codemode',7),('Codemode',8)):
            with self.subTest(mode=mode,revision=revision):
                self.ui.settings['mcp_mode']=mode
                transport=Mock(document=previous,selection_supported=True)
                transport.read_selection.return_value={'document':current,'total':1,'items':[selected]}
                transport.list_documents.return_value=[previous,current]

                def bind(_):
                    transport.document={**current,'revision':revision}
                    return transport.document

                transport.bind_document.side_effect=bind
                self.ui.mcp=transport
                with patch.object(self.ui,'ensure_mcp'), patch.object(self.ui,'run_task_turns') as turns:
                    self.ui.entry.insert('1.0','Сдвинь на 5 мм')
                    self.ui.send()
                    self.wait_for(lambda:not self.ui.busy)
                    task=self.ui.tasks[self.ui.active_task]
                    captured=[call for call in transport.read_selection.call_args_list if call.kwargs.get('timeout')==.75]
                    self.assertEqual(captured,[unittest.mock.call(timeout=.75)])
                    transport.bind_document.assert_called_once_with('active')
                    self.assertLess(transport.method_calls.index(unittest.mock.call.read_selection(timeout=.75)),
                                    transport.method_calls.index(unittest.mock.call.list_documents()))
                    if revision==7:
                        self.assertIn('Доработай существующий лист',turns.call_args.args[1])
                        self.assertIs(task.selection['items'][0],selected)
                        self.assertTrue(any(e['type']=='selection_captured' for e in task.details))
                    else:
                        turns.assert_not_called()
                        self.assertTrue(task.failure)
                        self.assertTrue(any('редакция изменилась' in e.get('text','') for e in task.details))

    def test_feature_reports_require_current_cad_revision_and_all_listed_features(self):
        document={'document_id':'owned','revision':14}
        transport=Mock(document=document,model_feature_reports={},construction_passports={'sheet':2})
        transport.call.return_value={'structuredContent':{'status':'succeeded','document':document}}
        transport.feature_report_problems.side_effect=lambda ids:BoundMcp.feature_report_problems(transport,ids)
        self.ui.mcp=transport
        self.ui.task_document_id='owned'
        with self.assertRaisesRegex(RuntimeError,'нет проверки'):
            self.ui.require_feature_reports(['sheet'])
        report={'document_id':'owned','revision':13,'geometry_valid':True,
                'passport_revision':2,'body_count':1,'all_checks_passed':False,'features':[{'feature_id':'pocket','status':'unverified'}]}
        transport.model_feature_reports={'sheet':report}
        with self.assertRaisesRegex(RuntimeError,'нет проверки'):
            self.ui.require_feature_reports(['sheet'])
        report['revision']=14
        with self.assertRaisesRegex(RuntimeError,'pocket'):
            self.ui.require_feature_reports(['sheet'])
        report['features'][0]['status']='checks_passed'
        report['all_checks_passed']=True
        self.ui.require_feature_reports(['sheet'])
        transport.check_current_passport_revisions.assert_called_once_with(
            {'sheet':2},action='Проверка завершения остановлена')

    def test_automatic_passport_recipe_runs_once_in_task_card(self):
        self.exercise_drawing_task('Codemode',False,automatic=True)

    def test_automatic_passport_recipe_falls_back_to_mcp(self):
        self.exercise_drawing_task('Codemode',False,automatic=True,fallback=True)

    def exercise_drawing_task(self,mode,reject,*,stop=False,automatic=False,fallback=False,
                              matched_recipe=False,approve_recipe=True):
        uses_recipe=matched_recipe or (automatic and not fallback)
        from drawing_input import prepare_drawing_input
        self.ui.tasks.clear()
        self.ui.active_task=None
        self.ui.chat.clear()
        self.ui.mode.set('API')
        self.ui.settings.update(model='local-test',mcp_mode=mode,confirm_mutations=not automatic,
                                drawing_text_only=False)
        self.ui.agent=None
        image=Path(self.temp.name)/'hex-socket.png'
        sheet=Image.new('RGB',(220,160),'white')
        ink=ImageDraw.Draw(sheet)
        ink.rectangle((10,10,209,149),outline='black')
        ink.ellipse((46,25,140,119),outline='black',width=2)
        ink.regular_polygon((93,72,27),6,outline='black')
        ink.line((112,59,156,45),fill='black')
        ink.text((158,36),'AF 26',fill='black')
        sheet.save(image)
        self.ui.images=[image]
        self.ui.entry.insert('1.0','Построй модель')
        transport=Mock()
        transport.stage_label.side_effect=lambda name,args:name
        transport.mode_instructions=''
        transport.application_id='test-instance'
        self.ui.mcp=transport
        transport.document={'document_id':'existing','revision':3}
        new_doc={'document_id':'new-part','revision':0,'title':'3D Деталь'}

        def envelope(**fields):
            return {'structuredContent':fields}

        def create(_):
            transport.document=new_doc
            return envelope(status='succeeded',context={'document':new_doc})

        transport.create_task_document.side_effect=create
        transport.list_documents.side_effect=lambda:[transport.document]
        transport.feature_report_problems.side_effect=lambda ids:BoundMcp.feature_report_problems(transport,ids)
        passport_revision=1
        bore_values=[{'feature_id':f'hole_{i}','d':diameter,'x':x,'y':0,'top':10}
                     for i,x,diameter in ((1,-10,6),(2,10,8))]
        feature_ids=('base','hole_1','hole_2') if automatic else ('socket',)
        passport={'views':[{'id':'view','label':'Вид','kind':'view','reviewed':True,'box':[0,0,220,160]}],
                  'steps':[{'id':'build','operation':'geometry','feature_ids':list(feature_ids),'check':'geometry'}],
                  'gaps':[],'source_requirements':[{'id':f'{key}.source','feature_id':key,
                                                    'description':'Требование листа'} for key in feature_ids]}
        passport_features=[{'id':key,'label':key,'required':[],'view_ids':['view'],'parameters':{}}
                           for key in feature_ids]
        recipe_id='recipe:passport_plate_two_holes'
        recipe_args={'plate_length_mm':40,'plate_width_mm':30,'plate_thickness_mm':10,
                     'first_hole_center_xy_mm':[-10,0],'first_hole_diameter_mm':6,
                     'second_hole_center_xy_mm':[10,0],'second_hole_diameter_mm':8}
        build='tflex_codemode_execute' if uses_recipe else 'tflex_run'
        transport.tools=[{'name':name,'inputSchema':{'type':'object'},
                          'annotations':{'readOnlyHint':name in ('tflex_measure','tflex_verify_model_features')}}
                         for name in ('tflex_save_drawing_passport',build,'tflex_measure','tflex_verify_model_features')]

        def call(_,params):
            nonlocal passport_revision
            name=params['name']
            if name=='tflex_get_context':
                return envelope(status='succeeded',document=transport.document)
            if name=='tflex_get_drawing_passport':
                return envelope(status='succeeded',drawing_id='drawing-1',revision=passport_revision,
                    body={'passport':passport,'candidate_ids':[],
                          'features':passport_features if passport_revision==2 else []},
                    audit={'complete_for_listed_features':passport_revision==2,'issues':[]})
            if name=='tflex_prepare_drawing_passport':
                if automatic:self.assertFalse(params['arguments']['include_fragments'])
                return envelope(status='succeeded',drawing_id='drawing-1',revision=1,
                                fragments=[],source={},candidates=[])
            if name=='tflex_match_passport_recipe':
                if not params['arguments']:return envelope(status='succeeded',available=True)
                if not uses_recipe:return envelope(status='succeeded',match=None,reason='no_supported_geometry')
                return envelope(status='succeeded',match={'id':recipe_id,'title':'Проверенный рецепт',
                    'revision':2,'args':recipe_args,'source_sha256':'fixture-hash','size':[40,30,10],'volume':10000,
                    'bores':bore_values})
            if name==build and uses_recipe:
                self.assertEqual(params['arguments']['passport_source'],{'drawing_id':'drawing-1','revision':2})
                return envelope(status='succeeded',source_sha256='fixture-hash',
                                context={'operations':[{'top_level':True,'ref':{'id':1}}]})
            if name=='tflex_verify_model_features':
                checked_features=params['arguments'].get('features',[{'feature_id':'fixture'}])
                report={'drawing_id':'drawing-1','document_id':'new-part','revision':0,'passport_revision':2,
                        'body_count':1,'geometry_valid':True,'all_checks_passed':True,'features':[
                            {'feature_id':feature['feature_id'],'status':'checks_passed'} for feature in checked_features]}
                transport.model_feature_reports['drawing-1']=report
                return envelope(status='succeeded',**report)
            if name=='tflex_measure' and uses_recipe:
                return envelope(status='succeeded',measurement={'valid':True,'body_count':1,
                    'size_mm':[40,30,10],'volume_mm3':10000})
            if name=='tflex_list_faces' and automatic:
                return envelope(status='succeeded',faces=[{'min_mm':[-3,-3,0],'max_mm':[3,3,10]}])
            if name=='tflex_save_drawing_passport':
                if reject:
                    reason=('Passport revision changed. Read the latest revision and retry.' if mode=='MCP'
                            else 'user rejected MCP tool call')
                    return dict(envelope(status='failed',error={'message':reason}),isError=True)
                passport_revision+=1
                return envelope(status='succeeded',drawing_id='drawing-1',revision=passport_revision,
                                body={'passport':passport,'candidate_ids':[],'features':passport_features},
                                audit={'complete_for_listed_features':True,'issues':[]})
            return envelope(status='succeeded')

        transport.call.side_effect=call

        def question(text):
            return {'role':'assistant','content':text}

        def tool(name,args):
            return {'role':'assistant','content':None,'tool_calls':[{'id':name,'type':'function',
                    'function':{'name':name,'arguments':json.dumps(args)}}]}

        turns=[question('[УТОЧНЕНИЕ] Подтверждаете размер шестигранного гнезда 26 мм под ключ?'),
               question('Подтверждаете глубину 35 мм?'),
               tool('tflex_save_drawing_passport',{'drawing_id':'drawing-1','expected_revision':1,
                   'candidate_ids':[],'features':passport_features,'passport':passport})]
        if reject:
            turns.extend([question('Паспорт остался на ревизии 1.'),
                          question('Паспорт остался на ревизии 1.')])
        if not reject and not uses_recipe:
            turns.extend([tool(build,{'id':'create_block' if build=='tflex_run' else 'recipe:fixture',
                                      'document_id':'new-part','expected_revision':0}),
                          tool('tflex_measure',{}),
                          tool('tflex_verify_model_features',{'drawing_id':'drawing-1','passport_revision':2}),
                          question('Модель построена и проверена.')])
        received=[]

        def provider(request,**_):
            received.append(json.loads(request.data)['messages'])
            response=io.BytesIO(json.dumps({'choices':[{'message':turns.pop(0)}]}).encode())
            response.headers={}
            return response

        with patch.object(self.ui,'ensure_mcp') as connect, \
             patch.object(module,'prepare_drawing_input',wraps=prepare_drawing_input) as prepare, \
             patch('backend.urllib.request.urlopen',side_effect=provider):
            self.ui.send()
            key=self.ui.active_task
            task=self.ui.tasks[key]
            row=self.ui.chat.rows[key]
            progress=self.ui.chat.pinned_card
            self.assertEqual([r[1] for r in task.stage_rows()],
                             ['Разбор задания','Считывание геометрии','Составление паспорта',
                              'Построение модели','Проверка геометрии'])
            for index,answer in enumerate(('да','35 мм'),1):
                self.wait_for(lambda:task.state=='Жду ответа')
                self.assertFalse(self.ui.composer.winfo_manager())
                self.assertIs(self.ui.chat.pinned_card,progress)
                self.assertEqual(task.completed,{'analysis','geometry'})
                self.assertEqual(task.metrics['drawing_id'],'drawing-1')
                frozen=task.elapsed(time.monotonic())
                time.sleep(.15)
                self.assertEqual(frozen,task.elapsed(time.monotonic()))
                form=row['clarification']
                if stop:
                    self.ui.stop()
                    self.wait_for(lambda:task.finished is not None and not self.ui.busy)
                    self.assertEqual(task.state,'Остановлено')
                    self.assertFalse(form.winfo_manager())
                    self.assertTrue(self.ui.composer.winfo_manager())
                    self.assertAlmostEqual(task.metrics['total_s'],frozen,places=5)
                    return
                siblings=row['dialogue'].pack_slaves()
                self.assertIs(siblings[siblings.index(form)-1],row['messages'][task.question_id][0])
                entry,button=form.winfo_children()
                entry.insert(0,answer)
                self.assertEqual(button.cget('text'),'Ответить')
                button.invoke()
                self.assertFalse(form.winfo_manager())
                self.assertEqual(task.dialogue_messages()[-1][1:],('user',answer))
                self.assertEqual(task.state,'Выполняется')
                message=row['messages'][task.dialogue_messages()[-1][0]][0]
                self.assertEqual(message.fill_key,'user')
                self.assertEqual(message.pack_info()['anchor'],'e')
                self.assertEqual(task.metrics['turn_count'],index+1)
                self.assertIs(self.ui.chat.rows[key],row)
                self.assertEqual(len(self.ui.tasks),1)
                self.assertFalse(self.ui.pending_approvals)
            if not automatic and not reject:
                self.wait_for(lambda:task.id in self.ui.pending_approvals or task.finished is not None)
                self.assertIn(task.id,self.ui.pending_approvals,task.current)
                self.assertFalse(any(c.args[1]['name']==build for c in transport.call.call_args_list))
                ready,_,_=self.ui.pending_approvals[task.id]
                self.ui.resolve_approval(ready,'all' if approve_recipe else False)
            self.wait_for(lambda:task.finished is not None and not self.ui.busy)
            if matched_recipe and not approve_recipe:
                self.assertEqual(task.state,'Ошибка')
                self.assertIn('Пакет операций построения по паспорту отклонён',task.current)
                self.assertFalse(any(c.args[1]['name']==build for c in transport.call.call_args_list))
                self.assertTrue(self.ui.composer.winfo_manager())
                self.assertEqual(self.ui.active_task,key)
                return
            connect.assert_called_once_with(choose_document=False)
            prepare.assert_called_once()
            self.assertEqual(transport.create_task_document.call_count,0 if reject else 1,task.current)
            self.assertTrue(self.ui.composer.winfo_manager())
            self.assertEqual(self.ui.active_task,key)
            self.assertGreaterEqual(task.metrics['waiting_s'],.3)
            self.assertIn('drawing-1',received[-1][1]['content'][0]['text'])
            first_reply=received[1][-1]['content'][0]['text']
            self.assertIn('Подтверждаете размер шестигранного гнезда 26 мм под ключ?',first_reply)
            self.assertIn('Ответ пользователя: да',first_reply.splitlines())
            self.assertIn('drawing-1',first_reply)
            second_reply=received[2][-1]['content'][0]['text']
            self.assertIn('Подтверждаете глубину 35 мм?',second_reply)
            self.assertIn('Ответ пользователя: 35 мм',second_reply.splitlines())
            self.assertIn('drawing-1',second_reply)
            self.assertEqual([key for key,_,state,_ in task.stage_rows() if state=='failed'],
                             ['passport'] if reject else [])
            self.assertEqual(task.state,'Ошибка' if reject else 'Завершено')
            if reject:
                self.assertIn('Не удалось сохранить паспорт чертежа',row['answer'].value())
                hint=('Прочитайте последнюю ревизию' if mode=='MCP' else 'Проверьте разрешение для конкретной операции')
                self.assertIn(hint,row['answer'].value())
                self.assertFalse(any(call.args[1]['name']==build for call in transport.call.call_args_list))
                original=image.read_bytes()
                image.unlink()
                self.assertEqual(row['retry'].cget('text'),'Восстановить запрос')
                row['retry'].invoke()
                self.assertEqual(self.ui.entry.get('1.0','end').strip(),task.prompt)
                self.assertEqual(len(self.ui.images),1)
                cached=self.ui.images[0]
                self.assertEqual(cached.read_bytes(),original)
                self.assertTrue(cached.is_relative_to(self.ui.task_journals[key].path/'attachments'))
                self.assertIs(self.ui.chat.rows[key],row)
                self.assertEqual([message[2] for message in task.dialogue_messages() if message[1]=='user'],
                                 ['да','35 мм'])
                cached.write_bytes(b'changed')
                self.ui.entry.delete('1.0','end')
                self.ui.entry.insert('1.0','Новый запрос')
                self.ui.clear_images()
                row['retry'].invoke()
                self.assertIn('Контрольная сумма',self.ui.status.get())
                self.assertEqual(self.ui.entry.get('1.0','end').strip(),'Новый запрос')
                self.assertFalse(self.ui.images)
                self.ui.entry.delete('1.0','end')
            else:
                self.assertEqual(task.completed,task.plan)
                self.assertIn(build,task.detail_text())
            if automatic:
                names=[c.args[1]['name'] for c in transport.call.call_args_list]
                self.assertEqual(names.count(build),1)
                self.assertEqual(len(turns),0)
                self.assertIn('drawing_input_s',task.metrics)
                self.assertIn('passport_provider_turn_s',task.metrics)
                self.assertEqual(task.metrics['provider_requests'],len(received))
                if fallback:
                    self.assertEqual(task.metrics['recipe_fallback'],'no_supported_geometry')
                    self.assertEqual(task.metrics['codemode_fallback'],'no_supported_geometry')
                else:
                    self.assertEqual(task.metrics['selected_recipe'],recipe_id)
                    self.assertIn('recipe_verify_s',task.metrics)


if __name__ == '__main__':
    unittest.main(verbosity=2)
