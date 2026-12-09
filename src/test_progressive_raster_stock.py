from unittest import TestCase
from unittest.mock import Mock, patch

from progressive_raster_stock import build_rounded_arm_stock, rounded_arm_stock, stock_parameter_conflicts


class RoundedArmStockTests(TestCase):
    def setUp(self):
        box = [5, 5, 10, 10]
        self.context = {
            'raster_circle_scale': {'px_per_mm': 3, 'source_spans': [
                {'axis':'X','kind':'center_spacing','nominal_mm':70,'box':box},
                {'axis':'Y','kind':'center_spacing','nominal_mm':68,'box':box}]},
            'raster_rounded_ends': [{'axis':'X','outward':-1,'center_px':[200,500],
                                     'radius_mm_estimated':21,'radius_from_rails_px':62,
                                     'view_box':box}],
            'raster_outline_extent': {'axis':'X','rim_center_px':[410,500],
                'bracket_channel_section':{'box':box},
                'section_heights':{'base_height':{'bar_px':[100,260,350],
                                                  'nominal_mm_candidate':30,'source_box':box}},
                'stem_diameter_witness':{'bar_px':[347,250,473],
                                         'nominal_mm_candidate':42,'source_box':box}},
            'raster_bore_steps': [{'depth_axis_px':'Y','center_in_round_view_px':[410,500],
                'throat_diameter_witness':{'exit_y_px':350,'nominal_mm_candidate':22,'source_box':box}}],
        }

    def test_center_spacing_calibrates_placement_without_becoming_outline_width(self):
        stock = rounded_arm_stock(self.context)
        self.assertEqual(stock['width'], 41.33)
        self.assertEqual(stock['pitch'], 70)
        self.assertEqual(stock['bore'], 22)
        with patch('progressive_raster_stock.execute_solid') as execute:
            build_rounded_arm_stock(stock,Mock(),Mock())
        self.assertEqual(execute.call_args.args[3][0]['checks'][0]['expected'],
                         {'min_mm':[-21,-21,0],'max_mm':[91,21,30]})

    def test_ambiguous_passage_does_not_block_the_base(self):
        self.context['raster_bore_steps'][0]['throat_diameter_witness']['exit_y_px'] = 300
        self.assertNotIn('bore',rounded_arm_stock(self.context))
        self.context['raster_outline_extent'].pop('stem_diameter_witness')
        self.assertIsNone(rounded_arm_stock(self.context))

    def test_stem_waits_for_the_linked_flange_thickness(self):
        heights = self.context['raster_outline_extent']['section_heights']
        heights['overall_height'] = {'nominal_mm_candidate':80,'source_box':[1,2,3,4]}
        self.assertNotIn('stem_height',rounded_arm_stock(self.context))
        heights['flange_thickness'] = {'nominal_mm_candidate':18,'source_box':[5,6,7,8]}
        self.assertEqual(rounded_arm_stock(self.context)['stem_height'],62)

    def test_new_confirmed_dimensions_block_dependent_steps(self):
        stock = rounded_arm_stock(self.context)
        width = {'status':'estimated','value':68}
        arm = {'id':'arm','parameters':{'arm_width':width}}
        record = {'body':{'features':[]},'preliminary_draft':{'draft':{'features':[arm]}}}
        self.assertFalse(stock_parameter_conflicts(record,stock))
        width['status'] = 'confirmed'
        self.assertEqual(stock_parameter_conflicts(record,stock),['ширина основания 41.33 → 68 мм'])

    def test_passage_extension_reuses_only_the_verified_revision(self):
        receipt = {'document_id':'one','revision':5}
        stock = rounded_arm_stock(self.context)
        invoke = Mock(return_value={'operations':[{'top_level':True,'ref':{'id':54}}]})
        tool, combine = Mock(return_value=55), Mock()
        with patch('progressive_raster_stock.execute_solid') as execute:
            build_rounded_arm_stock(stock,Mock(),invoke,existing=receipt,stage='passage')
        self.assertEqual(execute.call_args.kwargs['existing'],receipt)
        execute.call_args.args[2](tool,combine)
        self.assertEqual(tool.call_args.args[1]['diameter_mm'],22)
        self.assertNotIn('name',tool.call_args.args[1])
        combine.assert_called_once_with('Subtract',54,55)
