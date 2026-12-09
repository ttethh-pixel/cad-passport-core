from copy import deepcopy
import threading
import unittest
from unittest.mock import Mock

from PIL import Image, ImageDraw

from drawing_input import reread_ambiguous_dimensions
from raster_stock_prototype import resolve_stock_dimension_candidates, stock_dimensions


class RasterStockPrototypeTests(unittest.TestCase):
    def setUp(self):
        self.views=[
            {'box':[30,350,370,230],
             'horizontal':[[66,396,378,396],[120,546,378,546]],
             'vertical':[[121,396,121,440],[377,352,377,440],[121,503,121,546],[377,503,377,546]],
             'circles':[{'center_px':[249,471],'radius_px':64,'exact_samples':46}]},
            {'box':[110,46,275,246],
             'horizontal':[[120,287,378,287],[121,223,250,223],[313,223,378,223]],
             'vertical':[[121,223,121,287],[377,223,377,287],[185,73,185,223],[313,73,313,223]]},
            {'box':[487,69,175,222],
             'horizontal':[[495,287,658,287],[495,223,560,223]],
             'vertical':[[508,223,508,287],[658,223,658,287]]},
        ]
        self.candidates=[{'box':[51,463,11,15],'ambiguous':False,'readings':[{'text':'70'}]}]
        self.image=Image.new('L',(720,600),255)
        ink=ImageDraw.Draw(self.image)
        ink.line((66,396,66,546),fill=200)
        for y in (396,546):
            ink.line((66,y,121,y),fill=200)

    def test_cross_view_stock_uses_a_dimension_with_extension_lines(self):
        result=stock_dimensions(self.image,self.views,self.candidates)
        self.assertEqual([result[key] for key in ('length','width','thickness','diameter','height')],
                         [120,70,30,60,100])

    def test_missing_witnesses_or_inconsistent_elevation_prevents_a_prototype(self):
        missing=Image.new('L',self.image.size,255)
        self.assertIsNone(stock_dimensions(missing,self.views,self.candidates))
        inconsistent=deepcopy(self.views)
        inconsistent[2]['vertical'][1][0]=620
        self.assertIsNone(stock_dimensions(self.image,inconsistent,self.candidates))
        uncertain=[{**self.candidates[0],'ambiguous':True}]
        self.assertIsNone(stock_dimensions(self.image,self.views,uncertain))


    def test_diameter_label_resolves_only_the_bound_ocr_group(self):
        plan=self.views[0]
        plan['horizontal'].append([185,573,313,573])
        plan['vertical'] += [[185,541,185,573],[313,541,313,573]]
        disputed={'box':[235,557,22,12],'ambiguous':True,'readings':[{'text':'68'},{'text':'Ø60'}]}
        unrelated={**disputed,'box':[125,360,22,12]}
        candidates=[*self.candidates,disputed,unrelated]
        stock=stock_dimensions(self.image,self.views,candidates)
        resolved=resolve_stock_dimension_candidates(candidates,stock)
        self.assertEqual(resolved[1]['readings'],[{'text':'Ø60'}])
        self.assertEqual(resolved[1]['geometry_binding']['parameter'],'diameter_mm')
        self.assertFalse(resolved[1]['ambiguous'])
        self.assertEqual(resolved[2],unrelated)
        self.assertTrue(disputed['ambiguous'])
        plan['vertical'].pop()
        unbound=stock_dimensions(self.image,self.views,candidates)
        self.assertEqual(resolve_stock_dimension_candidates(candidates,unbound),candidates)


    def test_reread_is_bounded_and_preserves_dimension_symbol(self):
        source={'width':640,'height':640}
        groups=[{'box':[x,20,16,12],'ambiguous':True,
                 'readings':[{'text':'R16'},{'text':'18'}]} for x in (100,200,300)]
        mcp=Mock()
        def read(_,params):
            args=params['arguments']
            text='R16' if args['box'][0]<150 else 'Ø16'
            return {'structuredContent':{'status':'succeeded',
                     **{key:args[key] for key in ('drawing_id','revision','box')},
                     'ocr':{'engine':'windows','candidates':[{'text':text}]}}}
        mcp.call.side_effect=read
        result=reread_ambiguous_dimensions(mcp,'drawing',2,source,groups,threading.Event())
        self.assertEqual(mcp.call.call_count,2)
        self.assertEqual(result[0]['readings'],[{'text':'R16'}])
        self.assertFalse(result[0]['ambiguous'])
        self.assertEqual(result[1:],groups[1:])
