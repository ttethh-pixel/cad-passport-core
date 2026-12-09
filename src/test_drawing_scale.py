from drawing_scale import exterior_section_dimension_mark, focused_exterior_section_diameter
import unittest

from drawing_scale import (circular_scale_evidence, dimension_observations, lower_section_length_bars, paired_section_diameters,
                           section_axial_reference_stations, section_dimension_chain,
                           focused_short_reference, short_reference_bar)


def label(identifier,value,angle,box,**fields):
    return {'id':identifier,'text':str(value),'angle':angle,'box':box,**fields}


def group(x,y,*radii):
    return {'center_px':[x,y],'radii_px':list(radii)}


class RasterScaleTest(unittest.TestCase):
    def test_short_axial_dimension_needs_its_own_label_and_two_witnesses(self):
        horizontal = [[100, 200, 245, 200]]
        witnesses = [[170, 160, 170, 240], [193, 160, 193, 240]]
        reading = short_reference_bar([{'horizontal': horizontal, 'vertical': witnesses}], (170, 193), 'right')
        self.assertEqual(reading, {'bar_px': [170, 200, 193], 'label_box': [198, 165, 56, 31]})
        good = label('digit', 3, 0, [213, 172, 12, 17])
        self.assertEqual(focused_short_reference(reading, [good], 7.55)['nominal_mm_candidate'], 3)
        for candidates in ([label('wrong', 8, 0, good['box'])],
                           [label('outside', 3, 0, [178, 172, 12, 17])], [good, good]):
            self.assertIsNone(focused_short_reference(reading, candidates, 7.55))
        for lines in (witnesses[:1], [*witnesses, [220, 158, 220, 243]]):
            self.assertIsNone(short_reference_bar([{'horizontal': horizontal, 'vertical': lines}],
                                                  (170, 193), 'right'))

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
        self.assertEqual([span.get('kind') for span in scale['source_spans']],['center_spacing','center_spacing'])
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

    def test_section_lengths_require_two_other_supported_spans(self):
        section=[100,100,620,530]
        bars=[[150,110,650,110],[250,150,650,150],[350,190,650,190]]
        extensions=[[x,104,x,300] for x in (150,250,350,650)]
        regions=[{'horizontal':bars,'vertical':extensions}]
        candidates=[
            label('length','100ћ12',0,[388,84,24,12]),label('misread',1001.2,0,[390,84,28,12]),
            label('next',80,0,[438,124,24,12]), label('last',60,0,[488,164,24,12]),
        ]
        observed=section_dimension_chain(section,regions,candidates)
        self.assertIsNotNone(observed)
        self.assertAlmostEqual(5.,observed['px_per_mm_estimated'])
        self.assertFalse(observed['reviewed'])
        self.assertEqual(['length','next','last'],[item['candidate_id'] for item in observed['dimensions']])
        self.assertEqual('100ћ12',observed['dimensions'][0]['literal'])
        self.assertIsNone(section_dimension_chain(section,[{**regions[0],'vertical':extensions[:-1]}],candidates))
        self.assertIsNone(section_dimension_chain(section,regions,candidates[:-1]))
        # A second consistent interpretation of the same labels must remain unresolved.
        rivals=[label('alt'+str(i),value,0,candidates[i]['box']) for i,value in ((0,50),(2,40),(3,30))]
        self.assertIsNone(section_dimension_chain(section,regions,candidates+rivals))

    def test_lower_bars_use_their_own_extensions_and_do_not_borrow_an_axial_datum(self):
        chain={'section_box':[80,50,630,500],'px_per_mm_estimated':5.0,
               'dimensions':[{'bar_px':[100,75,700],'candidate_id':'length','nominal_mm_candidate':120},
                             {'bar_px':[475,125,700],'candidate_id':'from_right','nominal_mm_candidate':45}]}
        regions=[{'horizontal':[[251,400,451,400],[448,450,650,450]],
                  'vertical':[[250,350,250,401],[450,350,450,450],[650,410,650,451]]}]
        labels=[label('lower_left',40,0,[334,371,20,14]),label('lower_right',40,0,[530,423,36,13]),
                label('wrong_station',40,0,[520,315,20,14])]
        bars=lower_section_length_bars(chain,regions,labels)
        self.assertEqual([row['bar_px'] for row in bars],[[250,400,450],[450,450,650]])
        self.assertEqual([row['candidate_id'] for row in bars],['lower_left','lower_right'])
        result=section_axial_reference_stations(chain,bars)
        self.assertEqual([row['z_mm_from_left'] for row in result['stations']],[0,75,120])
        self.assertEqual([row['offset_mm'] for row in result['relative_chains'][0]['stations']],[0,40,80])
        self.assertFalse(result['reviewed'])
        closing={'bar_px':[650,505,700],'candidate_id':'closing','nominal_mm_candidate':10}
        joined=section_axial_reference_stations(chain,[*bars,closing])
        self.assertEqual([row['z_mm_from_left'] for row in joined['stations']],[0,30,70,75,110,120])
        conflict={**closing,'candidate_id':'contradiction','nominal_mm_candidate':11}
        rejected=section_axial_reference_stations(chain,[*bars,closing,conflict])
        self.assertTrue(rejected['conflicts'])
        self.assertEqual(rejected['stations'],[])

    def test_paired_diameter_requires_explicit_label_and_same_endpoints(self):
        chain={'section_box':[100,100,650,600],'px_per_mm_estimated':5.0}
        vertical=[[150,250,150,460],[650,250,650,460]]
        horizontal=[[100,250,700,250],[100,460,700,460]]
        labels=[label('explicit','Ø42H7',90,[117,345,19,20]),
                label('without_symbol','42',90,[619,345,18,20]),
                label('wrong','65',90,[619,345,18,20])]
        regions=[{'horizontal':horizontal,'vertical':vertical}]
        result, = paired_section_diameters(chain,regions,labels)
        self.assertEqual(42.,result['nominal_mm_candidate'])
        self.assertEqual(['explicit','without_symbol'],[r['candidate_id'] for r in result['readings']])
        self.assertEqual([],paired_section_diameters(chain,regions,labels[1:]))
        self.assertEqual([],paired_section_diameters(chain,[{**regions[0],'horizontal':horizontal[:-1]}],labels))
        shifted=[vertical[0],[650,261,650,471]]
        outlines=[*horizontal,[620,261,700,261],[620,471,700,471]]
        self.assertEqual([],paired_section_diameters(chain,[{'horizontal':outlines,'vertical':shifted}],labels))


class ExteriorDiameterTests(unittest.TestCase):

    def test_exterior_diameter_requires_both_extensions_and_a_focused_nominal(self):
        source={'width':3183,'height':2249}
        interval={'walls_px':[[1714,696,1958,696],[1714,1044,1958,1044]],
                  'axial_interval_px':[1714,1958],'diameter_mm_estimated':45.98}
        chain={'px_per_mm_estimated':7.5693}
        labels=[{'id':'raw-ambiguous','text':'247','angle':90,'box':[1368.5,848.4,19.3,40.5]},
                {'id':'opposite-ocr','text':'178','angle':270,'box':[1368.5,848.4,19.3,40.5]}]
        spans={'horizontal':[[1392,696,1762,696],[1392,1045,1687,1045],[1697,1045,1762,1045]],
               'vertical':[[1260,681,1260,1060],[1398,696,1398,1045],[1479,711,1479,1030]]}
        marker=exterior_section_dimension_mark(chain,interval,[spans],labels,source,'left')
        self.assertEqual(marker['bar_px'],[1398,696,1045])
        self.assertEqual(marker['rotations'],[90,-90])
        self.assertNotIn('nominal_mm_candidate',marker)
        reading={'text':'47','box':[1368,848,20,41]}
        focused={**marker,'rotation_deg':90}
        result=focused_exterior_section_diameter(focused,[reading])
        self.assertEqual(result['nominal_mm_candidate'],47)
        self.assertFalse(result['reviewed'])
        self.assertEqual(result['wall_endpoint_px'],1714)
        self.assertIsNone(focused_exterior_section_diameter(focused,[reading,{**reading,'text':'46'}]))
        for other in (7,42,50,247):
            self.assertIsNone(focused_exterior_section_diameter(focused,[{**reading,'text':str(other)}]))
        self.assertIsNone(focused_exterior_section_diameter(focused,[{**reading,'box':[1500,848,20,41]}]))
        self.assertIsNone(exterior_section_dimension_mark(chain,interval,
            [{**spans,'horizontal':spans['horizontal'][:-1]}],labels,source,'left'))
        self.assertIsNone(exterior_section_dimension_mark(chain,interval,
            [{**spans,'vertical':[[1260,681,1260,1060],[1479,711,1479,1030]]}],labels,source,'left'))