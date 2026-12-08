import math
import unittest
from unittest.mock import Mock, patch

from pathlib import Path

from step_stock_edit import (drill_imported_stock, parse_imported_stock_hole, read_stock_bores, step_action,
                             step_attachment, stock_dimension_request)


class StepStockEditTests(unittest.TestCase):
    def test_saved_step_copy_is_retired_once_after_geometry_and_sheet(self):
        from app import App

        source={'document_id':'source','revision':7}
        for failure in (False,True):
            with self.subTest(failure=failure):
                app=Mock()
                app.mcp.connection={'structuredContent':{'drawing_annotations_version':59}}
                app.mcp.document=source
                app.save_step_analysis.return_value=source
                journal=Mock(path=Path('journal'))
                order=[]
                app.save_step_analysis.side_effect=lambda _path:(order.append('save source') or source)
                app.close_step_analysis_document.side_effect=lambda *_args,**_options:order.append('close source')

                def build(*_args,retire_source,**_options):
                    order.append('build and verify result')
                    app.mcp.document={'document_id':'result','revision':10}
                    if failure:
                        raise RuntimeError('native failure')
                    retire_source()

                app.finish_exchange_stock.side_effect=build
                with patch('app.read_exchange_stock',return_value={'geometry_family':'capsule_profile'}):
                    args=(app,Mock(prompt='Сделай чертёж из STEP'),source,journal,{},Mock(),Mock())
                    if failure:
                        with self.assertRaisesRegex(RuntimeError,'native failure'):
                            App.finish_step_reconstruction(*args,digest='hash')
                    else:
                        App.finish_step_reconstruction(*args,digest='hash')
                self.assertEqual(order,['save source','build and verify result','close source'])
                app.close_step_analysis_document.assert_called_once_with(source,verify=not failure)
                self.assertEqual(app.mcp.document['document_id'],'result')

    def test_legacy_step_reconstruction_fails_before_import_and_keeps_open_source(self):
        from app import App

        source={'document_id':'source','revision':7}
        app=Mock()
        app.require_step_reconstruction_measurements.side_effect=App.require_step_reconstruction_measurements
        app.mcp.document=source
        app.mcp.connection={'structuredContent':{'step_exchange_candidate':True,
            'versions':{'native_mass_properties':False,'tflex_version':'17.1.20.0'}}}
        task=Mock(prompt='Сделай чертёж из STEP')
        with patch('app.cache_step') as cache, patch('app.read_exchange_stock') as read:
            with self.assertRaisesRegex(RuntimeError,'17.1.20.0.*Импортируй STEP'):
                App.run_step_task(app,task,Path('input.step'),Mock(),{},Mock())
            with self.assertRaisesRegex(RuntimeError,'API точного объёма'):
                App.finish_step_reconstruction(app,task,source,Mock(),{},Mock(),Mock())
            cache.assert_not_called()
            read.assert_not_called()
        app.create_construction_document.assert_not_called()
        app.close_step_analysis.assert_not_called()
        self.assertEqual(app.mcp.document,source)

    def test_source_bores_use_analytic_planes_despite_inflated_import_bounds(self):
        outer = [50,30,10]
        faces = []
        for axis in range(3):
            for level in (0,outer[axis]):
                low,high = [0,0,0],outer.copy()
                low[axis],high[axis] = level-.08,level+.08
                normal = [int(i==axis) for i in range(3)]
                origin = [value*level for value in normal]
                faces.append({'surface_type':'PlaneSurface','plane_normal':normal,
                              'plane_origin_mm':origin,'min_mm':low,'max_mm':high})
        through = {'surface_type':'CylinderSurface','cylinder_axis':[0,0,-1],
                   'cylinder_axis_origin_mm':[12,12,6],'bore_axial_axis':'Z',
                   'cylinder_diameter_mm':6,'bore_axial_span_mm':[-.06,10.06],
                   'bore_axis_void_below':True,'bore_axis_void_above':True}
        blind = {**through,'cylinder_axis_origin_mm':[35,18,8],'cylinder_diameter_mm':8,
                 'bore_axial_span_mm':[5.92,10.08],'bore_axis_void_below':False}
        floor = {'surface_type':'PlaneSurface','plane_normal':[0,0,1],'plane_origin_mm':[35,18,6],
                 'min_mm':[30.92,13.92,5.92],'max_mm':[39.08,22.08,6.08]}
        volume = 15000-math.pi*(9*10+16*4)
        stock = read_stock_bores([*faces,through,blind,floor],volume)
        self.assertEqual(stock['size_mm'],outer)
        self.assertEqual([bore['span'] for bore in stock['bores']],[[0,10],[6,10]])
        with self.assertRaisesRegex(RuntimeError,'Дно'):
            read_stock_bores([*faces,through,blind],volume)
        with self.assertRaisesRegex(RuntimeError,'объём'):
            read_stock_bores([*faces,through,blind,floor],volume+5)

        def rotate(face):
            result=dict(face)
            for key in ('min_mm','max_mm','plane_normal','plane_origin_mm',
                        'cylinder_axis','cylinder_axis_origin_mm'):
                if key in face:
                    x,y,z=face[key]
                    result[key]=[z,x,y]
            if 'bore_axial_axis' in face:
                result['bore_axial_axis']='X'
            return result

        rotated=read_stock_bores([rotate(face) for face in [*faces,through,blind,floor]],volume)
        self.assertEqual(rotated['size_mm'],[10,50,30])
        self.assertEqual([(b['axis'],b['center'],b['span']) for b in rotated['bores']],
                         [('X',[12,12],[0,10]),('X',[35,18],[6,10])])

    def test_step_dispatch(self):
        model = Path('stock.stp')
        cases = [('Импортируй STEP как деталь','import'),('Сделай модель','model'),
                 ('Сделай чертёж по STEP','drawing'),('Сделай модель и чертёж','drawing')]
        for prompt,action in cases:
            with self.subTest(prompt=prompt):
                self.assertEqual(step_attachment(prompt,[model]),model)
                self.assertEqual(step_action(prompt),action)
        self.assertIsNone(step_attachment('Построй модель',[Path('drawing.png')]))
        with self.assertRaises(ValueError):
            step_attachment('Сделай модель',[model,Path('drawing.png')])

    def test_resize_dispatch_preserves_relative_intent(self):
        self.assertEqual(stock_dimension_request('Увеличь толщину заготовки до 12,5 мм'),('Z',12.5))
        self.assertEqual(stock_dimension_request('Измени габарит по X на 64 мм'),('X',64))
        self.assertIsNone(stock_dimension_request('Увеличь ширину на 14 мм'))

    def test_requires_explicit_axis_diameter_and_relative_corner(self):
        self.assertEqual(parse_imported_stock_hole(
            'В открытой копии STEP добавь сквозное Ø8 по Z в точке (20,15) от угла заготовки.'),
            (None,8,20,15))
        self.assertEqual(parse_imported_stock_hole(
            'Импортируй STEP из «G:/тест/stock.step» и добавь сквозное Ø8 по Z в точке (20,15) от угла заготовки.'),
            ('G:/тест/stock.step',8,20,15))
        self.assertIsNone(parse_imported_stock_hole(
            'В открытой копии STEP добавь сквозное Ø8 по Z в точке (20,15).'))

    def test_rejects_nonimported_workpiece_without_editing(self):
        document = {'document_id':'part','revision':4}
        invoke = Mock(return_value={'document':document,'operations':[{'type':'Block','top_level':True}]})
        with self.assertRaisesRegex(RuntimeError,'одним импортированным телом'):
            drill_imported_stock((None,8,20,15),lambda:document,invoke)
        invoke.assert_called_once_with('tflex_get_context',{})
