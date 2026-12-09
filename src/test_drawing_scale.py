import unittest

from drawing_scale import circular_scale_evidence, dimension_observations


def label(identifier,value,angle,box,**fields):
    return {'id':identifier,'text':str(value),'angle':angle,'box':box,**fields}


def group(x,y,*radii):
    return {'center_px':[x,y],'radii_px':list(radii)}


class RasterScaleTest(unittest.TestCase):
    def test_uses_projected_bore_centers_instead_of_the_trimmed_dimension_bars(self):
        circles=[group(202,545,44),group(421,545,35,50),group(421,439,16),group(422,652,16)]
        candidates=[label('x',70,0,[305,735,18,16]),label('y',68,90,[518,535,16,20]),
                    label('flipped',99,270,[518,535,16,20])]
        regions=[{'horizontal':[[224,759,401,759],[463,440,547,440]],
                  'vertical':[[543,458,543,632],[202,543,202,762],[421,680,421,763]]}]
        raw=dimension_observations(circles,regions,candidates)
        scale=circular_scale_evidence(circles,raw,candidates)
        self.assertEqual(scale['px_per_mm'],3.1305)
        self.assertEqual([span['span_px'] for span in scale['source_spans']],[[202,421],[439,652]])
        self.assertEqual(scale['source_spans'][1]['conflicting_nominals_mm'],[99.])
        self.assertFalse(scale['reviewed'])
        self.assertEqual(scale['circles'][1]['diameters_mm_estimated'],[22.4,31.9])
        self.assertIsNone(circular_scale_evidence(circles,raw,candidates,require_focused_read=True))
        self.assertEqual(dimension_observations([],regions,candidates),[])
        self.assertIsNone(circular_scale_evidence(circles,[row for row in raw if row['axis']==0],candidates))
        unrelated = [row if row['axis']==0 else {
            **row,'center_endpoints':[(y,x+300) for y,x in row['center_endpoints']],
        } for row in raw]
        self.assertIsNone(circular_scale_evidence(circles,unrelated,candidates))

    def test_consistent_ocr_errors_do_not_survive_required_independent_focused_read(self):
        circles=[group(166,471,12),group(371.3,471.8,36.4,49.7,70.3),
                 group(371.3,362.7,12.1,24.2),group(371.3,580,12.1,24.2)]
        regions=[{'horizontal':[[130,641,372,641],[371,363,524,363],[371,580,524,580]],
                  'vertical':[[130,412,130,646],[520,363,520,580]]}]
        labels=[label('wrong-x',108,0,[243,625,19,11]),label('wrong-y',99,90,[503,462,11,16]),
                label('y',90,90,[503,462,11,16])]
        misleading=dimension_observations(circles,regions,labels)
        self.assertEqual([item['nominal_mm'] for item in
                          circular_scale_evidence(circles,misleading,labels)['source_spans']],[108.,99.])
        self.assertIsNone(circular_scale_evidence(circles,misleading,labels,require_focused_read=True))
        labels.append(label(None,100,0,[242,624,20,12],focused_read=True))
        observed=dimension_observations(circles,regions,labels)
        result=circular_scale_evidence(circles,observed,labels,require_focused_read=True)
        self.assertEqual(result['px_per_mm'],2.4137)
        self.assertEqual([row['nominal_mm'] for row in result['source_spans']],[100.,90.])
        self.assertEqual([row['conflicting_nominals_mm'] for row in result['source_spans']],[[108.],[99.]])
