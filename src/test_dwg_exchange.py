import math
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from dwg_exchange import (dwg_attachment, dwg_bore_assignments, dwg_bore_depth, dwg_pending_bores,
                          dwg_stock, dwg_thickness)


class DwgImportRoutingTests(unittest.TestCase):
    def test_plain_import_never_starts_cad_or_modifies_source(self):
        from app import App, Task

        with TemporaryDirectory() as folder:
            source = Path(folder) / 'plate.dwg'
            original = b'AC1027 fixture bytes'
            source.write_bytes(original)
            for prompt in ('Импортируй DWG', 'Просто импортируй', 'Пожалуйста, открой этот DWG', 'Загрузи DWG'):
                with self.subTest(prompt=prompt):
                    app, journal = Mock(), Mock()
                    attachment = dwg_attachment(prompt, [source])
                    self.assertEqual(attachment, source)
                    with patch('app.cache_dwg') as cache:
                        App.dispatch_message(app, prompt, [source])
                        with self.assertRaisesRegex(RuntimeError, 'откройте DWG в T-FLEX CAD'):
                            App.run_dwg_task(app, Task(prompt), attachment, journal, {}, Mock(), None)
                        cache.assert_not_called()
                    app.status.set.assert_called_once()
                    self.assertIn('Сделай модель по открытому DWG', app.status.set.call_args.args[0])
                    self.assertEqual([call[0] for call in app.mock_calls], ['status.set'])
                    self.assertEqual(journal.mock_calls, [])
            self.assertEqual(source.read_bytes(), original)
            self.assertEqual(list(Path(folder).iterdir()), [source])

    def test_explicit_reconstruction_still_routes_to_model_or_drawing(self):
        from app import App, Task

        source = Path('plate.dwg')
        for prompt, expected in (
            ('Сделай модель по DWG', 'model'),
            ('Сделай чертёж по DWG', 'drawing'),
            ('Импортируй DWG и построй модель', 'model'),
            ('Импортируй DWG и построй чертёж', 'drawing'),
        ):
            with self.subTest(prompt=prompt):
                app = Mock()
                app.mcp.tools = [{'name':'tflex_inspect_dwg_source'}]
                profile = {'geometry_family':'capsule_profile'}
                attachment = dwg_attachment(prompt, [source])
                with (patch('app.cache_dwg', return_value=(source, 'digest')),
                      patch('app.checked', return_value={'sha256':'digest'}),
                      patch('app.dwg_scaled_plate', return_value=None),
                      patch('app.dwg_capsule_stock', return_value=profile)):
                    App.run_dwg_task(app, Task(prompt), attachment, Mock(), {}, Mock(), None)
                app.run_dwg_profile_task.assert_called_once()
                self.assertEqual(app.run_dwg_profile_task.call_args.kwargs, {'action':expected})


class DwgCircleIntentTests(unittest.TestCase):
    def test_one_view_requires_explicit_axial_geometry(self):
        for request in ('отверстия Ø6 и Ø8', 'не сквозные отверстия',
                        'сквозные отверстия не нужны', 'сквозные и глухие глубиной 4 мм'):
            with self.subTest(request=request):
                self.assertIsNone(dwg_bore_depth(request))
        self.assertEqual(dwg_bore_depth('Все сквозные'),('through',None))
        self.assertEqual(dwg_bore_depth('Все отверстия глухие глубиной 4 мм'),('blind',4))
        self.assertIsNone(dwg_thickness('Отверстия глухие глубиной 4 мм'))

    def test_analytic_circles_retain_centers_and_use_the_confirmed_thickness(self):
        circles = [{'center':[20,30],'diameter':6},{'center':[40,35],'diameter':8}]
        with self.assertRaisesRegex(ValueError,'глубина'):
            dwg_stock([10,20],[50,45],10,circles,None)
        with self.assertRaisesRegex(ValueError,'меньше толщины'):
            dwg_stock([10,20],[50,45],10,circles,('blind',10))
        stock = dwg_stock([10,20],[50,45],10,circles,('blind',4))
        self.assertEqual([hole['center'] for hole in stock['bores']],[[20,30],[40,35]])
        self.assertEqual([hole['span'] for hole in stock['bores']],[[6,10],[6,10]])
        self.assertAlmostEqual(stock['volume_mm3'],10000-100*math.pi)


    def test_distinct_bores_can_be_confirmed_across_replies(self):
        circles = [{'center':[20,30],'diameter':6},{'center':[40,35],'diameter':8}]
        first = dwg_bore_assignments('Ø6 сквозное',circles)
        self.assertEqual(dwg_pending_bores(circles,first,10),[1])
        too_deep = dwg_bore_assignments('№2 глухое глубиной 12 мм',circles,first)
        self.assertEqual(dwg_pending_bores(circles,too_deep,10),[1])
        both = dwg_bore_assignments('№2 глухое глубиной 4 мм',circles,first)
        self.assertEqual(dwg_pending_bores(circles,both,10),[])
        stock = dwg_stock([10,20],[50,45],10,circles,both)
        self.assertEqual([bore['span'] for bore in stock['bores']],[[0,10],[6,10]])
        self.assertEqual([bore['open_below'] for bore in stock['bores']],[True,False])
        self.assertAlmostEqual(stock['volume_mm3'],10000-154*math.pi)

    def test_ambiguous_diameter_and_alternative_keep_circles_pending(self):
        circles = [{'center':[20,30],'diameter':6},{'center':[40,35],'diameter':6}]
        self.assertEqual(dwg_bore_assignments('Ø6 сквозное',circles),{})
        self.assertEqual(dwg_bore_assignments('№1 сквозное или №2 сквозное',circles),{})
