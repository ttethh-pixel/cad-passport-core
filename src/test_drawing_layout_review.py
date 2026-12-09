from copy import deepcopy
import threading
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from app import App
from backend import ApiAgent
from drawing_layout_review import (AXIAL_SHEET_PLAN, LAYOUT_TOOL, assess_layout, describe_layout,
                                   AXIAL_SHEET_TOOLS, MODEL_SHEET_TOOLS, issue_axial_bushing_sheet, issue_model_sheet, requested_axial_bushing,
                                   drawing_preview_options, model_drawing_request, requested_model_drawing, reflow_new_sheet)
from drawing_view_edit import adjust_selected_dimension, move_selected_view, selected_dimension_offset, selected_view_delta
from progress import Task, event


DOCUMENT={'document_id':'model', 'revision':8}
CLEAN={'status':'succeeded', 'document_id':'model', 'page_name':'Лист', 'revision_read_start':8,
       'revision_read_end':8, 'views':[
           {'object_id':'view','name':'Вид сверху','frame_placement':'candidate_inside',
            'title_block_placement':'candidate_clear'}],
       'dimensions':[{'object_id':'dim','value':120,'frame_placement':'candidate_inside',
                      'title_block_placement':'candidate_clear'}],
       'rendered_annotation_ink':{'status':'checked','overlaps':[]}}


class DrawingLayoutReviewTests(TestCase):
    def test_linked_refresh_checks_exact_open_source_before_approval(self):
        source = r'G:\fixtures\Model.grb'
        sheet = {'document_id':'sheet','revision':8,'projection_sources':[
            {'source_kind':'external_file','source_file':source,'page':'Лист 1'},
            {'source_kind':'external_file','source_file':source,'page':'Лист 2'},
        ]}
        decoy = {'document_id':'decoy','path':r'G:\other','file_name':'Model.grb','changed':False}
        exact = {'document_id':'model','path':'g:/fixtures','file_name':'model.GRB','changed':True}
        for documents, reason, field in (
            ([sheet,decoy],'Откройте','missing_files'),
            ([sheet,decoy,exact],'Сохраните','unsaved_files'),
        ):
            with self.subTest(reason=reason):
                transport=Mock()
                transport.list_documents.return_value=documents
                ui=SimpleNamespace(mcp=transport,approve=Mock(),same_document_revision=App.same_document_revision)
                publish=Mock()
                with self.assertRaisesRegex(RuntimeError,reason):
                    App.try_linked_drawing_regeneration(ui,sheet,publish)
                ui.approve.assert_not_called()
                transport.call.assert_not_called()
                self.assertEqual(publish.call_args.args,('linked_drawing_source_blocked',))
                self.assertEqual(publish.call_args.kwargs[field],[source])
                self.assertEqual(publish.call_args.kwargs['revision'],8)

    def test_linked_refresh_rechecks_native_race_and_still_uses_bound_revision_when_ready(self):
        source = r'G:\fixtures\model.grb'
        sheet = {'document_id':'sheet','revision':9,'projection_sources':[
            {'source_kind':'external_file','source_file':source,'page':'Лист 1'},
        ]}
        model = {'document_id':'model','path':source,'changed':False}
        transport=Mock(document=sheet)
        transport.list_documents.return_value=[model,sheet]
        transport.call.return_value={'structuredContent':{'status':'succeeded',
           'linked_projection_refresh':{'verified':True,'views':['V1'],'bindings':2}}}
        ui=SimpleNamespace(mcp=transport,approve=Mock(return_value=True),cancelled=threading.Event(),
                           same_document_revision=App.same_document_revision,
                           check_drawing_projection=Mock(return_value='Сверено.'))
        self.assertTrue(App.try_linked_drawing_regeneration(ui,sheet,Mock(),model_axis='Z'))
        request=transport.call.call_args.args[1]['arguments']
        self.assertEqual((request['id'], request['document_id'],request['expected_revision']),
                         ('regenerate_linked_drawing','sheet',9))
        ui.check_drawing_projection.assert_called_once()
        with patch('app.checked',side_effect=RuntimeError('SAVE_PROJECTION_SOURCE_REQUIRED')):
            with self.assertRaisesRegex(RuntimeError,'Сохраните изменения'):
                App.try_linked_drawing_regeneration(ui,sheet,Mock(),model_axis='Z')

    def test_preview_options_are_read_only_and_revision_bound(self):
        spec,preview=model_drawing_request('С неё сделай чертёж на листе А4 в масштабе 1:2, покажи компоновку')
        self.assertEqual(spec,{'sheet_format':'A4','view_scale':.5})
        self.assertTrue(preview)
        result={'applicable':True,**DOCUMENT,'view_scale':.5,'steps':[{'id':'create_flange_drawing',
             'args':{'end_position_mm':[140,90],'section_position_mm':[65,90],
                     'additional_section':{'position_mm':[140,220]}}}]}
        invoke=Mock(return_value=result)
        options=drawing_preview_options(DOCUMENT,spec,invoke)
        self.assertEqual([option['label'] for option in options],['A4 · 1:2'])
        invoke.assert_called_once_with('tflex_plan_model_drawing',{
            'document_id':'model','expected_revision':8,'sheet_format':'A4','view_scale':.5,'phase':'views',
        })
        invoke.return_value={**result,'revision':7}
        with self.assertRaisesRegex(RuntimeError,'ревизии'):
            drawing_preview_options(DOCUMENT,spec,invoke)

    def test_preview_cannot_write_after_the_source_document_is_closed(self):
        task=Task('Сделай чертёж по модели с предпросмотром')
        for mode in ('MCP','Codemode'):
            with self.subTest(mode=mode):
                transport=Mock(document=DOCUMENT, tools=[{'name':name} for name in MODEL_SHEET_TOOLS])
                transport.list_documents.return_value=[]
                app=SimpleNamespace(mcp=transport,cancelled=threading.Event(),
                                    settings={'mcp_mode':mode},wait_task_answer=Mock(return_value='A4 · 1:1'),
                                    same_document_revision=App.same_document_revision,
                                    try_drawing_batch=Mock())
                with patch('app.drawing_preview_options',return_value=[{'label':'A4 · 1:1','sheet_format':'A4','view_scale':1}]), \
                     patch('app.issue_model_sheet') as stepwise:
                    with self.assertRaisesRegex(RuntimeError,'Исходная модель закрыта'):
                        App.run_drawing_preview(app,task,DOCUMENT,{},Mock(),{},None)
                app.try_drawing_batch.assert_not_called()
                stepwise.assert_not_called()

    def test_selected_dimension_requires_one_current_linear_target(self):
        request='Задай смещение выделенного размера −18,5 мм'
        self.assertEqual(-18.5,selected_dimension_offset(request))
        self.assertIsNone(selected_dimension_offset('Сдвинь выбранный размер влево на 18 мм'))
        with self.assertRaisesRegex(RuntimeError,'200 мм'):
            selected_dimension_offset('Установи смещение выделенного размера 201 мм')
        item={'kind':'drawing_dimension','type':'LinearDimension','object_id':'dim'}
        invoke=Mock()
        for owner,items,reason in (
            ({**DOCUMENT,'revision':7},[item],'изменился'),
            (DOCUMENT,[item,item],'один линейный'),
            (DOCUMENT,[{**item,'type':'CircularDimension'}],'один линейный'),
        ):
            with self.subTest(reason=reason,items=items):
                with self.assertRaisesRegex(RuntimeError,reason):
                    adjust_selected_dimension(-18,{'document':owner,'items':items,'total':len(items)},
                                              lambda:DOCUMENT,invoke)
        invoke.assert_not_called()

    def test_selected_view_uses_signed_sheet_delta_and_checks_exact_selection(self):
        self.assertEqual([4,-3.5],selected_view_delta('Сдвинь этот вид на [4;−3,5] мм'))
        self.assertEqual([0,-8],selected_view_delta('Перемести выбранный вид вниз на 8 мм'))
        self.assertEqual([5,0],selected_view_delta('Сдвинь этот вид на 5 мм вправо.'))
        self.assertEqual([0,-3.5],selected_view_delta('Перемести выделенный вид на 3,5 мм вниз'))
        self.assertIsNone(selected_view_delta('Сдвинь выделенный вид на 5 мм вправо и поменяй масштаб.'))
        self.assertIsNone(selected_view_delta('Сдвинь этот вид'))
        for request in ('Сдвинь этот вид вправо на -8 мм','Сдвинь этот вид на -8 мм вниз','Сдвинь этот вид на [0,0] мм'):
            with self.subTest(request=request), self.assertRaises(RuntimeError):
                selected_view_delta(request)
        selection={'document':DOCUMENT,'total':1,'items':[{'kind':'drawing_view','object_id':'0x15'}]}
        changed={**DOCUMENT,'revision':9}
        document=Mock(side_effect=[DOCUMENT,changed])
        invoke=Mock(return_value={'drawing_view_move_evidence':{
            'verified':True,'selected_view_id':'0x15','requested_delta_mm':[4,-3.5],
        }})
        self.assertIn('Выбранный вид сдвинут',move_selected_view([4,-3.5],selection,document,invoke))
        self.assertEqual('0x15',invoke.call_args.args[1]['args']['view_id'])
        invoke.reset_mock()
        with self.assertRaisesRegex(RuntimeError,'Чертёж изменился'):
            move_selected_view([4,-3.5],selection,lambda:changed,invoke)
        invoke.assert_not_called()

    def test_flags_actual_sheet_violations_separately(self):
        layout=deepcopy(CLEAN)
        layout['views'][0]['frame_placement']='candidate_outside'
        layout['dimensions'][0]['title_block_placement']='candidate_overlap'
        layout['rendered_annotation_ink']['overlaps']=[
            {'kind':'nonlinear_overlap','object_ids':['dim','note']},
            {'kind':'linear_overlap','object_ids':['dim','other']},
        ]
        result=assess_layout(layout,DOCUMENT)
        self.assertEqual(result['status'],'draft')
        self.assertEqual(result['outside_frame'][0]['object_id'],'view')
        self.assertEqual(result['title_block'][0]['label'],'120')
        self.assertEqual(result['nonlinear_overlaps'],[['dim','note']])
        self.assertIn('120 [ID dim]',describe_layout(result))

    def test_draft_with_missing_dimensions_points_to_measurement(self):
        result={**assess_layout(CLEAN,DOCUMENT),'status':'draft','omissions':['Толщина дна канала']}
        self.assertIn('Осталось оформить — Толщина дна канала',describe_layout(result))
        self.assertIn('Обмерьте указанные элементы',describe_layout(result))
        self.assertNotIn('Исправьте размещение',describe_layout(result))

    def test_requires_the_same_page_revision_and_complete_readback(self):
        self.assertEqual(assess_layout(CLEAN,DOCUMENT)['status'],'checked')
        for document,expected in [({**DOCUMENT,'revision':9},None),(DOCUMENT,'Другой лист')]:
            self.assertEqual(assess_layout(CLEAN,document,expected_page=expected)['status'],'draft')
        incomplete=deepcopy(CLEAN)
        incomplete['dimensions'][0]['frame_placement']='unknown'
        self.assertEqual(assess_layout(incomplete,DOCUMENT)['status'],'draft')
        self.assertEqual(assess_layout(CLEAN,DOCUMENT,rendered={'status':'partial'})['status'],'draft')

    def test_axial_bushing_request_binds_model_and_carries_reference_geometry(self):
        prompt = 'Выпусти A3 с видом с торца и осевым разрезом открытой втулки Ø40/Ø20×20'
        task = Task(prompt)
        self.assertTrue(task.requests_drawing())
        self.assertEqual(task.open_source_kind(),'model')
        sheet,dims = requested_axial_bushing(prompt)
        self.assertEqual((sheet,dims),('A3',{'outer_diameter_mm':40,'inner_diameter_mm':20,'height_mm':20}))
        transport = SimpleNamespace(tools=[{'name':'tflex_codemode_drawing'}],
            call=Mock(return_value={'structuredContent':{
                'status':'not_applicable','reason':'axial_bushing_geometry_not_verified'}}))
        app = SimpleNamespace(mcp=transport,cancelled=threading.Event())
        with self.assertRaisesRegex(RuntimeError,'не совпала'):
            App.try_drawing_batch(app,DOCUMENT,{},Mock(),sheet,axial_bushing=dims)
        self.assertEqual(transport.call.call_args.args[1]['arguments']['axial_bushing'],dims)
        self.assertEqual(transport.call.call_count,1)

    def test_stepwise_axial_drawing_stops_before_stale_creation_plan(self):
        spec = requested_axial_bushing('Выпусти A3 с видом с торца и осевым разрезом открытой втулки Ø40/Ø20×20')
        stale = Mock(return_value={'document_id':'model','revision':7,
            'steps':[{'id':'create_flange_drawing','args':{}}]})
        with self.assertRaisesRegex(RuntimeError,'план оформления'):
            issue_axial_bushing_sheet(spec,lambda:DOCUMENT,stale)
        self.assertEqual(stale.call_count,1)
        self.assertEqual(stale.call_args.args[0],AXIAL_SHEET_PLAN)

    def test_stepwise_model_sheet_keeps_revision_and_reports_layout(self):
        document = dict(DOCUMENT)
        calls = []
        review = Mock()

        def invoke(name,args):
            calls.append(name)
            if name=='tflex_plan_model_drawing':
                self.assertEqual(args['expected_revision'],document['revision'])
                first = args['phase']=='views'
                return {'applicable':True,'document_id':'model','revision':document['revision'],'view_scale':.5,
                        'steps':[{'id':'create_flange_drawing','args':{}}] if first else [
                            {'id':'add_section_linear_dimension','args':{}},
                            {'id':'add_end_leader','args':{'end_leader':{'text':'2 × Ø10','arrow_style':'filled'}}},
                        ]}
            if name=='tflex_run':
                self.assertEqual(args['expected_revision'],document['revision'])
                document['revision']+=1
            if name==LAYOUT_TOOL:
                layout = deepcopy(CLEAN)
                layout.update(revision_read_start=document['revision'],revision_read_end=document['revision'],
                              sheet_bounds_mm=[0,0,420,297],
                              views=[{**CLEAN['views'][0],'object_id':str(i),'role':role,'scale':.5}
                                     for i,role in enumerate(('end_view','section','section'))])
                layout['dimensions'][0]['linked_outline_count']=1
                layout['leader_bindings']=[{'object_id':'leader','text':'2 × Ø10','arrow_type':3,
                                            'linked_outline_count':1}]
                return layout

        spec=requested_model_drawing('Сделай чертёж по открытой модели.')
        self.assertEqual(spec,{})
        summary=issue_model_sheet(spec,lambda:document,invoke,review)
        self.assertIn('1:2',summary)
        self.assertEqual(calls,['tflex_plan_model_drawing','tflex_run','tflex_plan_model_drawing','tflex_run',
                                'tflex_run',LAYOUT_TOOL,'tflex_open_drawing_view'])
        review.assert_called_once()

    def test_packet_keeps_one_mutation_and_uses_its_ink_for_the_final_read(self):
        batch={'status':'succeeded','timings_ms':{'verification':150},'drawing':{
            'page_name':'Лист','views':1,'dimensions':1,'leaders':0,'visible':True,
            'rendered_annotation_ink':{'status':'checked','overlaps':[]},
            'omissions':['Дополнительный размер'],
        }}
        transport=SimpleNamespace(tools=[{'name':'tflex_codemode_drawing'}],document=DOCUMENT,
            call=Mock(side_effect=[{'structuredContent':batch},{'structuredContent':CLEAN}]))
        app=SimpleNamespace(mcp=transport,cancelled=threading.Event())
        app.review_drawing_layout=lambda publish,**kw: App.review_drawing_layout(app,publish,**kw)
        task=Task('сделай чертёж по модели')
        def publish(kind,**params):
            task.accept(event(kind,**params))
        publish('task_started')
        self.assertTrue(App.try_drawing_batch(app,DOCUMENT,{},publish))
        publish('task_completed')
        self.assertEqual(task.state,'Черновик')
        self.assertFalse(task.failure)
        self.assertIn('Дополнительный размер',task.current)
        calls=[call.args[1] for call in transport.call.call_args_list]
        self.assertEqual([call['name'] for call in calls],['tflex_codemode_drawing',LAYOUT_TOOL])
        self.assertFalse(calls[1]['arguments']['include_rendered_annotations'])

    def test_native_sheet_router_uses_user_command_despite_app_context(self):
        for command, tools, route in (
            ('Сделай чертёж по открытой модели.', MODEL_SHEET_TOOLS, 'issue_model_sheet'),
            ('Выпусти А3 с видом с торца и осевым разрезом открытой втулки Ø40/Ø20 × 30 мм.',
             AXIAL_SHEET_TOOLS, 'issue_axial_bushing_sheet'),
        ):
            with self.subTest(route=route):
                mcp = Mock(tools=[{'name':name} for name in tools],document=DOCUMENT,
                           application_id='fixture',mode_instructions='')
                agent = ApiAgent({'url':'https://example.com/v1','model':'Shokin','mcp_mode':'MCP'},
                                 Mock(),Mock(),mcp=mcp)
                agent.request_completion = Mock()
                enriched = command+'\n'+App.open_target_prompt(DOCUMENT)
                with patch('backend.'+route,return_value='Лист готов.') as native:
                    _, result = agent.run(enriched,[],threading.Event(),plate_prompt=command,require_execution=True)
                self.assertEqual(result,'Лист готов.')
                native.assert_called_once()
                agent.request_completion.assert_not_called()

    def test_explicit_sheet_reflow_restores_offset_before_next_trial(self):
        baseline=deepcopy(CLEAN)
        baseline['dimensions'][0]['linked_outline_ids']=['native-outline']
        baseline['rendered_annotation_ink']['overlaps']=[{
            'kind':'nonlinear_overlap','object_ids':['dim','leader'],'shared_pixels':100}]
        clear=deepcopy(baseline)
        clear['rendered_annotation_ink']['overlaps']=[]
        move=Mock(side_effect=[baseline,baseline,clear])
        offsets={'dim':12}
        result=reflow_new_sheet(baseline,offsets,move,restore_rejected=True)
        self.assertEqual(result,clear)
        self.assertEqual([entry.args[1] for entry in move.call_args_list],[6,12,3])
        self.assertEqual(offsets,{'dim':3})

    def test_annotation_reflow_keeps_only_improvements_with_original_anchors(self):
        original = {'object_id':'dim','value':120,'linked_outline_ids':['edge-a','edge-b'],
                    'frame_placement':'candidate_inside','title_block_placement':'candidate_clear'}
        def layout(item, *pairs):
            return {'dimensions':[item],'rendered_annotation_ink':{'status':'checked',
                    'overlaps':[{'kind':'nonlinear_overlap','object_ids':ids,'shared_pixels':12} for ids in pairs]}}
        start = layout(original, ['dim','other'])
        wrong_pair = layout(original, ['dim','third'])
        wrong_anchor = layout({**original,'linked_outline_ids':['edge-a','edge-c']})
        clear = layout(original)
        move = Mock(side_effect=[wrong_pair,wrong_anchor,clear])
        offsets = {'dim':0}
        self.assertEqual(reflow_new_sheet(start,offsets,move),clear)
        self.assertEqual([entry.args[1] for entry in move.call_args_list],[6,12,20])
        self.assertEqual(offsets,{'dim':20})

        move = Mock(side_effect=[wrong_pair,wrong_anchor,wrong_pair,start])
        offsets = {'dim':0}
        self.assertEqual(reflow_new_sheet(start,offsets,move),start)
        self.assertEqual([entry.args[1] for entry in move.call_args_list],[6,12,20,0])
        self.assertEqual(offsets,{'dim':0})

        reduced = deepcopy(start)
        reduced['rendered_annotation_ink']['overlaps'][0]['shared_pixels'] = 6
        move = Mock(side_effect=[reduced,clear])
        offsets = {'dim':0}
        self.assertEqual(reflow_new_sheet(start,offsets,move),clear)
        self.assertEqual([entry.args[1] for entry in move.call_args_list],[6,12])

        move = Mock(side_effect=[wrong_pair,wrong_pair,wrong_pair,clear])
        offsets = {'dim':0}
        self.assertEqual(reflow_new_sheet(start,offsets,move,scale=.5),clear)
        self.assertEqual([entry.args[1] for entry in move.call_args_list],[6,12,20,-6])


class OutlineAngleTests(TestCase):
    def test_outer_angle_uses_actual_endpoints_and_skips_obtuse_base(self):
        from drawing_layout_review import outline_corner_angles

        def line(identifier,start,end):
            return {'outline_id':identifier,'from_model_operation':True,'service':True,
                    'line_in_projection_page_mm':{'start':start,'end':end}}

        contour=[line('slope',[-27.5,-2.5],[-22.5,17.5]),
                 line('base',[-22.5,17.5],[27.5,17.5]),
                 line('other-base',[7.5,-2.5],[-27.5,-2.5])]
        view={'object_id':'view-id','role':'end_view','name':'base-view','scale':1,'contours':contour}
        [(args,supports)]=outline_corner_angles({'views':[view]})
        settings=args['section_angular']
        self.assertEqual(supports,{'base','slope'})
        self.assertEqual(settings['position'],'BetweenTailAndTail')
        self.assertAlmostEqual(settings['expected_deg'],75.963756532,places=8)
        self.assertFalse(settings['first']['end'])
        self.assertTrue(settings['second']['end'])
        self.assertTrue(settings['verified_outline_corner'])
        self.assertEqual(outline_corner_angles({'views':[{**view,'scale':2}]}),[])
        contour.append(line('duplicate',[-22.5,17.5],[20,17.5]))
        self.assertEqual(outline_corner_angles({'views':[view]}),[])
