import unittest

from drawing_section_bores import (
    bore_dimension_nominal, internal_bore_bar, throat_dimension_arrows, throat_dimension_marks, throat_dimension_window,
    terminal_flange_span, terminal_flange_crops, terminal_flange_caps, short_axial_step_witness,
    axial_bore_observations, bind_wall_endpoints, opposed_bore_observation, section_end_wall_crops, section_end_wall_evidence,
    axial_inner_intervals, radial_hatch_kind, section_neck_candidate, section_web_boundaries, section_web_boundary_windows, section_web_comparison_windows, section_web_evidence,
)


class SectionBoreTest(unittest.TestCase):
    def setUp(self):
        self.scale={'px_per_mm':3.1305,'circles':[
            {'center_px':[421,545],'diameters_mm_estimated':[22.4,31.9]},
            {'center_px':[202,545],'diameters_mm_estimated':[28.1]},
        ]}
        self.section={'box':[345,89,187,292],
            'vertical':[[403,179,403,297],[472,179,472,380],[386,107,386,182],[487,107,487,181],
                        [371,163,371,266],[503,163,503,360]],
            'horizontal':[[345,179,489,179],[345,108,520,108],[345,358,505,358]]}

    def test_section_resolves_two_rings_into_seat_depth_and_throat_separately(self):
        step,=axial_bore_observations(self.scale,[self.section])
        self.assertEqual(step['depth_axis_px'],'Y')
        self.assertEqual(step['axis_in_section_px'],436.5)
        self.assertEqual(step['throat_diameter_mm_estimated'],22.)
        self.assertEqual(step['counterbore_diameter_mm_estimated'],32.3)
        self.assertEqual(step['counterbore_depth_mm_estimated'],23.3)
        self.assertEqual(step['counterbore_side_in_pixels'],'at_min_pixel')
        self.assertFalse(step['reviewed'])

    def test_dimension_bar_binds_local_ring_nominal_to_both_seat_walls(self):
        step,=axial_bore_observations(self.scale,[self.section])
        region={'horizontal':[[385,154,405,154],[409,154,439,154],
                              [442,154,461,154],[470,154,489,154],[373,179,489,179]]}
        mark=internal_bore_bar(step,region,1315,933)
        self.assertEqual(mark['bar_px'],[386,154,487])
        reading={'text':'#32','angle':0,'box':[433,130,30,18]}
        result=bore_dimension_nominal(mark,[reading],step['counterbore_diameter_mm_estimated'])
        self.assertEqual(result['nominal_mm_candidate'],32)
        self.assertEqual(result['literal'],'#32')
        self.assertFalse(result['reviewed'])
        self.assertIsNone(bore_dimension_nominal(mark,[{**reading,'text':'Ø37'}],step['counterbore_diameter_mm_estimated']))
        self.assertIsNone(bore_dimension_nominal(mark,[reading,{**reading,'text':'Ø31'}],step['counterbore_diameter_mm_estimated']))
        self.assertIsNone(internal_bore_bar(step,{'horizontal':region['horizontal'][1:]},1315,933))
        self.assertIsNone(internal_bore_bar(step,{'horizontal':region['horizontal']+[[386,140,487,140]]},1315,933))

    def test_throat_label_requires_a_common_exit_and_two_external_arrowheads(self):
        step,=axial_bore_observations(self.scale,[self.section])
        far={'horizontal':[[323,358,505,358]],'vertical':[[472,284,472,366],[403,335,403,361]]}
        source={'width':1315,'height':933}
        window=throat_dimension_window(step,far,**source)
        self.assertEqual(window['face_y_px'],358)
        self.assertIsNone(throat_dimension_window(step,{**far,'vertical':far['vertical'][:1]},**source))
        bar={'horizontal':[[424,393,473,393],[409,409,435,409]]}
        mark=throat_dimension_marks(window,bar,source)
        self.assertEqual(mark['bar_px'],[403,393,472])
        self.assertIsNone(throat_dimension_marks(window,{'horizontal':[[417,393,454,393]]},source))
        extra={'horizontal':bar['horizontal']+[[402,401,469,401]]}
        self.assertIsNone(throat_dimension_marks(window,extra,source))

        masks=[]
        for wall,box,direction in zip((403,472),mark['arrows'],(1,-1)):
            stem=sum(1<<(wall+direction*i-box[0]) for i in range(18))
            shoulder=sum(1<<(wall+direction*i-box[0]) for i in range(9,18))
            rows=[0]*16
            rows[6:11]=[shoulder,stem,stem,stem,shoulder]
            masks.append({'box':box,'glyph_rows':rows})
        masks.extend({'box':box,'glyph_rows':[1<<5]*box[3]} for box in mark['extensions'])
        self.assertTrue(throat_dimension_arrows(mark,masks))
        self.assertFalse(throat_dimension_arrows(mark,masks[:1]+masks[2:]))
        self.assertFalse(throat_dimension_arrows(mark,masks[:-1]))
        flat={**masks[0],'glyph_rows':[0]*7+[masks[0]['glyph_rows'][7]]+[0]*8}
        self.assertFalse(throat_dimension_arrows(mark,[flat,*masks[1:]]))

        reading={'text':'#22','angle':0,'box':[412,364,33,28]}
        result=bore_dimension_nominal(mark,[reading],step['throat_diameter_mm_estimated'])
        self.assertEqual(result['nominal_mm_candidate'],22)
        self.assertFalse(result['reviewed'])

    def test_does_not_infer_bore_from_rings_or_without_both_sides_of_shoulder(self):
        self.assertEqual(axial_bore_observations(self.scale,[]),[])
        one_side={**self.section,'horizontal':[[386,179,403,179]]}
        self.assertEqual(axial_bore_observations(self.scale,[one_side]),[])
        offset={**self.section,'vertical':[
            [x+8,y,a+8,b] if x in (386,487) else [x,y,a,b]
            for x,y,a,b in self.section['vertical']
        ]}
        self.assertEqual(axial_bore_observations(self.scale,[offset]),[])

    def test_reversed_axis_identifies_opposite_seat_without_claiming_world_side(self):
        def rotate(line):
            x,y,a,b=line
            return [400-b,x,400-y,a] if x==a else [400-y,x,400-b,a]
        rotated={'box':[0,345,311,187],
                 'vertical':[rotate(line) for line in self.section['horizontal']],
                 'horizontal':[rotate(line) for line in self.section['vertical']]}
        step,=axial_bore_observations(self.scale,[rotated])
        self.assertEqual(step['depth_axis_px'],'X')
        self.assertEqual(step['counterbore_side_in_pixels'],'at_max_pixel')
        self.assertEqual(step['counterbore_depth_mm_estimated'],23.3)


    def test_uses_bottom_datum_beyond_narrower_entrance_instead_of_wall_end(self):
        scale={'px_per_mm':2.4137}
        step={'depth_axis_px':'Y','counterbore_side_in_pixels':'at_min_pixel',
              'evidence_px':{'throat':[804,877,447,525]}}
        region={'box':[728,509,226,66],
                'horizontal':[[761,524,921,524],[734,537,771,537],[911,537,950,537],[734,548,944,548]],
                'vertical':[[761,524,761,537],[920,524,920,537],[770,536,770,549],[912,536,912,549]]}
        result=opposed_bore_observation(scale,step,region)
        self.assertEqual(result['counterbore_diameter_mm_estimated'],65.9)
        self.assertEqual(result['visible_wall_length_mm'],5.4)
        self.assertEqual(result['entry_diameter_mm_estimated'],58.8)
        self.assertEqual(result['evidence_px']['end_datum'],548)
        self.assertEqual(result['total_depth_to_seat_shoulder_mm_estimated'],9.7)
        self.assertNotIn('counterbore_depth_mm_estimated',result)
        no_exit={**region,'vertical':region['vertical'][:2]}
        limited=opposed_bore_observation(scale,step,no_exit)
        self.assertEqual(limited['visible_wall_length_mm'],5.4)
        self.assertNotIn('total_depth_to_seat_shoulder_mm_estimated',limited)
        off_axis={**region,'vertical':[[750,524,750,537],[920,524,920,537]]}
        self.assertIsNone(opposed_bore_observation(scale,step,off_axis))

class SectionEndWallTest(unittest.TestCase):
    def setUp(self):
        self.chain = {
            'dimensions': [{'bar_px':[100, 70, 400], 'nominal_mm_candidate':60}],
            'paired_diameters': [{
                'bars_px':[[75, 100, 200], [450, 100, 200]],
                'nominal_mm_candidate':20,
                'readings':[{'candidate_id':'d1'}, {'candidate_id':'d2'}],
            }],
        }
        self.windows = section_end_wall_crops(self.chain, 600, 500)
        self.regions = [
            {'box':self.windows[0], 'horizontal':[[100, 100, 138, 100], [100, 200, 135, 200]]},
            {'box':self.windows[1], 'horizontal':[[366, 100, 400, 100], [363, 200, 400, 200]]},
        ]

    def test_keeps_equal_diameters_in_two_independent_windows(self):
        walls = section_end_wall_evidence(self.chain, self.windows, self.regions)
        self.assertEqual([row['side_in_pixels'] for row in walls], ['at_min_pixel','at_max_pixel'])
        self.assertEqual([row['reading']['candidate_id'] for row in walls], ['d1','d2'])
        self.assertTrue(all(row['nominal_mm_candidate']==20 and not row['reviewed'] for row in walls))
        self.assertLess(walls[0]['walls_px'][0][2], walls[1]['walls_px'][0][0])

    def test_mirrored_section_binds_equal_diameters_to_reversed_source_ids(self):
        from passport_draft_groups import anchor_axial_inventory_numbers, axial_bore_diameter_witnesses

        width = 600
        pair = self.chain['paired_diameters'][0]
        pair['readings'][0]['source_box'] = [61,130,8,20]
        pair['readings'][1]['source_box'] = [456,130,8,20]

        def mirror_box(box):
            x,y,w,h = box
            return [width-x-w,y,w,h]

        def mirror_line(stroke):
            x1,y1,x2,y2 = stroke
            return [width-x2,y2,width-x1,y1]

        mirrored = {
            'dimensions':[{'bar_px':[200,70,500],'nominal_mm_candidate':60}],
            'paired_diameters':[{
                **pair,
                'bars_px':[[width-bar[0],*bar[1:]] for bar in reversed(pair['bars_px'])],
                'readings':[{**reading,'source_box':mirror_box(reading['source_box'])}
                            for reading in reversed(pair['readings'])],
            }],
        }
        regions = [{'box':mirror_box(region['box']),
                    'horizontal':[mirror_line(stroke) for stroke in region['horizontal']]}
                   for region in reversed(self.regions)]
        windows = section_end_wall_crops(mirrored,width,500)
        walls = section_end_wall_evidence(mirrored,windows,regions)
        for wall in walls:
            wall['radial_hatch'] = {'kind':radial_hatch_kind([[0,8],[0,0],[0,0],[0,8]])}
        witnesses = axial_bore_diameter_witnesses(walls)
        group = [{'id':'left','bore_end':'at_min_pixel'},{'id':'right','bore_end':'at_max_pixel'}]
        reply = {'features':[{'i':side,'v':['section'],'p':[{'k':'diameter','s':'estimated'}]}
                             for side in ('right','left')],'source_requirements':[]}
        views = [{'i':'section','k':'section','b':[0,0,width,500]}]
        self.assertEqual(anchor_axial_inventory_numbers(group,reply,witnesses,views),['right.diameter','left.diameter'])
        self.assertEqual([row['p'][0]['e']['c'] for row in reply['features']],[['d1'],['d2']])
        self.assertEqual([row['p'][0]['v'] for row in reply['features']],[20,20])
        self.assertEqual([row['p'][0]['e']['b'] for row in reply['features']],
                         [mirror_box(reading['source_box']) for reading in pair['readings']])

    def test_missing_or_ambiguous_wall_does_not_use_another_region(self):
        self.regions[0]['horizontal'].append([113, 100, 136, 100])
        self.regions[1]['horizontal'].pop()
        self.assertEqual(section_end_wall_evidence(self.chain, self.windows, self.regions), [])

    def test_exterior_keeps_separate_runs_and_reports_unmeasured_shoulders(self):
        from drawing_section_bores import axial_exterior_intervals, section_exterior_windows

        self.chain.update(section_box=[10,10,500,280],px_per_mm_estimated=5.0)
        self.chain['dimensions'][0]['candidate_id'] = 'length'
        ends = section_end_wall_evidence(self.chain,self.windows,self.regions)
        self.assertEqual(section_exterior_windows(self.chain,ends),[[96,52,214,196],[190,52,214,196]])
        measured = [{'walls_px':[[96,75,190,75],[97,225,188,225]],'radial_hatch':{'kind':'outer_wall'}},
                    {'walls_px':[[260,70,401,70],[259,230,402,230]],'radial_hatch':{'kind':'outer_wall'}},
                    {'walls_px':[[115,75,188,75],[115,225,188,225]],'radial_hatch':{'kind':'outer_wall'}},
                    {'walls_px':[[190,100,260,100],[190,200,260,200]],'radial_hatch':{'kind':'bore_wall'}}]
        result = axial_exterior_intervals(self.chain,measured)
        self.assertEqual(result['datum_candidate_id'],'length')
        self.assertEqual([row['diameter_mm_estimated'] for row in result['observations']],[30,32])
        self.assertEqual([row['axial_interval_px'] for row in result['observations']],[[100,188],[260,400]])
        self.assertEqual(result['unsampled_axial_intervals_px'],[[188,260]])
        self.assertFalse(result['reviewed'])
        self.assertIsNone(axial_exterior_intervals(self.chain,measured[-1:]))

    def test_web_requires_two_boundaries_and_hatch_only_between_them(self):
        ends = section_end_wall_evidence(self.chain, self.windows, self.regions)
        self.chain['px_per_mm_estimated'] = 5.0
        self.chain['dimensions'].extend([{'bar_px':[200,75,400]}, {'bar_px':[226,80,400]}])
        windows = section_web_boundary_windows(self.chain, ends)
        rows = [{'box':box, 'vertical':[[x,110,x,190]]} for box,x in zip(windows,(199,224))]
        boundaries = section_web_boundaries(windows, rows)
        comparison = section_web_comparison_windows(boundaries)
        regions = [{'box':box, 'parallel_diagonal_runs':counts}
                   for box,counts in zip(comparison,([0,0],[9,0],[0,0]))]
        result = section_web_evidence(self.chain, boundaries, comparison, regions)
        self.assertEqual(result['spacing_mm_estimated'], 5.0)
        self.assertFalse(result['reviewed'])
        self.assertIsNone(section_web_evidence(self.chain, boundaries, comparison, regions[:-1]))
        regions[-1]['parallel_diagonal_runs'] = [7,0]
        self.assertIsNone(section_web_evidence(self.chain, boundaries, comparison, regions))
        self.assertEqual(section_web_boundaries(windows, rows[:1]), [])
        self.chain['dimensions'].append({'bar_px':[277,90,400]})
        self.assertEqual(section_web_boundary_windows(self.chain, ends), [])

    def test_radial_wall_kind_needs_matching_hatch_and_two_quiet_controls(self):
        quiet, hatch = [0,0], [0,8]
        self.assertEqual(radial_hatch_kind([hatch,quiet,quiet,hatch]), 'bore_wall')
        self.assertEqual(radial_hatch_kind([quiet,hatch,hatch,quiet]), 'outer_wall')
        self.assertIsNone(radial_hatch_kind([hatch,quiet,quiet,[8,0]]))
        self.assertIsNone(radial_hatch_kind([hatch,quiet,hatch,hatch]))
        self.assertIsNone(radial_hatch_kind([hatch,quiet,quiet,None]))

    def test_short_neck_uses_its_own_dimension_line_and_two_boundaries(self):
        wall = {'side_in_pixels':'at_min_pixel','walls_px':[[100,100,140,100],[100,200,140,200]]}
        region = {'horizontal':[[120,110,156,110],[120,190,156,190]],
                  'vertical':[[122,110,122,190],[140,100,140,200],[156,110,156,190]]}
        marks = [{'id':'d3','text':'Ø16','angle':90,'box':[99,135,12,30]}]
        scale = {'px_per_mm_estimated':5.0}
        step = section_neck_candidate(wall,region,scale,marks)
        self.assertEqual(step['axial_interval_px'],[140,156])
        self.assertEqual(step['reading']['candidate_id'],'d3')
        self.assertEqual(step['nominal_mm_candidate'],16)
        self.assertFalse(step['reviewed'])
        self.assertIsNone(section_neck_candidate(
            wall,{**region,'vertical':region['vertical'][:-1]},scale,marks))
        self.assertIsNone(section_neck_candidate(wall,region,scale,[{**marks[0],'text':'Ø18'}]))
        self.assertIsNone(section_neck_candidate(wall,region,scale,marks+[{**marks[0],'id':'d4'}]))

        def mirror(row):
            x,y,end,bottom = row
            return [300-end,y,300-x,bottom]

        other = {'side_in_pixels':'at_max_pixel','walls_px':list(map(mirror,wall['walls_px']))}
        mirrored = {key:list(map(mirror,rows)) for key,rows in region.items()}
        other_marks = [{**marks[0],'box':[155,135,16,30]}]
        other_step = section_neck_candidate(other,mirrored,scale,other_marks)
        self.assertEqual(other_step['axial_interval_px'],[144,160])

    def test_wall_endpoint_station_links_keep_the_observed_spans_and_gaps(self):
        first = {'axial_interval_px':[100,147], 'nominal_mm_candidate':42}
        second = {'axial_interval_px':[150,165], 'nominal_mm_candidate':35}
        center = {'axial_interval_px':[177,230], 'diameter_mm_estimated':42.01}
        intervals = {'datum_candidate_id':'d1','observations':[first,second,center],
                     'unsampled_axial_intervals_px':[[147,150],[165,177]]}
        stations = {'datum_candidate_id':'d1','conflicts':[],
                    'stations':[{'x_candidates_px':[x],'z_mm_from_left':z,'candidate_ids':['d1']}
                                for x,z in ((100,0),(150,10),(165,13),(228,25.6),(232,26.4))]}
        bind_wall_endpoints(intervals,{**stations,'conflicts':['d2']})
        self.assertNotIn('axial_endpoint_witnesses',first)
        bind_wall_endpoints(intervals,stations)
        self.assertEqual(first['axial_endpoint_witnesses']['end']['delta_px'],-3)
        self.assertEqual(second['axial_endpoint_witnesses']['end']['z_mm_from_left'],13)
        self.assertNotIn('axial_endpoint_witnesses',center)
        self.assertNotIn('nominal_mm_candidate',center)
        self.assertEqual(first['axial_interval_px'],[100,147])
        self.assertEqual(intervals['unsampled_axial_intervals_px'],[[147,150],[165,177]])

    def test_inner_axis_keeps_unsampled_gaps_and_approximate_diameters(self):
        chain = {'dimensions':[{'bar_px':[100,70,500], 'candidate_id':'d1','nominal_mm_candidate':80}],
                 'px_per_mm_estimated':5}
        hatch = {'kind':'bore_wall'}
        ends = [{'walls_px':[[97,80,150,80],[97,150,150,150]],
                 'reading':{'candidate_id':'d2'},'nominal_mm_candidate':14,'radial_hatch':hatch}]
        web = {'boundary_lines_px':[[250,90,250,140],[270,90,270,140]]}
        measured = [{'walls_px':[[166,82,235,82],[166,148,235,148]],'radial_hatch':hatch}]
        summary = axial_inner_intervals(chain,ends,web,measured)
        self.assertEqual(summary['unsampled_axial_intervals_px'],[[150,166],[235,250],[270,500]])
        observed,approximate,material = summary['observations']
        self.assertEqual((observed['candidate_id'],observed['nominal_mm_candidate']),('d2',14))
        self.assertEqual(approximate['diameter_mm_estimated'],13.2)
        self.assertNotIn('nominal_mm_candidate',approximate)
        self.assertNotIn('nominal_mm_candidate',material)
        measured[0]['walls_px'] = [[148,82,235,82],[148,148,235,148]]
        self.assertIsNone(axial_inner_intervals(chain,ends,web,measured))

    def test_terminal_thickness_requires_both_caps_at_the_same_stations(self):
        chain = {'dimensions':[{'bar_px':[100,40,500],'candidate_id':'length','nominal_mm_candidate':80}],
                 'px_per_mm_estimated':5,'section_box':[90,30,440,390],
                 'role_review':{'geometry_role':'axial_section'}}
        stations = {'conflicts':[],'stations':[
            {'x_candidates_px':[480],'z_mm_from_left':76},
            {'x_candidates_px':[500],'z_mm_from_left':80}],
            'short_connector':{'bar_px':[480,52,500],'candidate_id':'thickness',
                               'nominal_mm_candidate':4,'source_box':[505,24,9,10]}}
        bore = {'walls_px':[[420,140,500,140],[420,260,500,260]],'radial_hatch':{'kind':'bore_wall'}}
        span = terminal_flange_span(chain,stations)
        self.assertEqual(span['axial_interval_mm'],[76,80])
        crops = terminal_flange_crops(chain,{'width':600,'height':450},span,bore)
        top = {'box':crops[0],'horizontal':[[480,100,500,100]],'vertical':
               [[480,95,480,125],[500,95,500,140]]}
        bottom = {'box':crops[1],'horizontal':[[480,300,500,300]],'vertical':
                  [[480,275,480,305],[500,260,500,305]]}
        proof = terminal_flange_caps(span,bore,crops,[top,bottom])
        self.assertEqual(proof['thickness_mm_candidate'],4)
        self.assertIsNone(terminal_flange_caps(span,bore,crops,[top,{**bottom,'truncated':True}]))
        self.assertIsNone(terminal_flange_caps(span,bore,crops,[top,{**bottom,'horizontal':[[462,300,480,300]]}]))
        self.assertIsNone(terminal_flange_caps(span,bore,crops,[top,bottom|{'vertical':bottom['vertical'][:1]}]))
        self.assertIsNone(terminal_flange_span(chain,{**stations,'conflicts':['duplicate']}))

    def test_short_step_requires_an_axis_station_at_each_measured_end(self):
        chain = {'role_review':{'geometry_role':'axial_section','view_id':'cut','source_sha256':'a'*64},
                 'px_per_mm_estimated':8}
        stations = {'stations':[{'x_candidates_px':[100],'z_mm_from_left':12,'candidate_ids':['start']},
                               {'x_candidates_px':[124],'z_mm_from_left':15,'candidate_ids':['end']}]}
        neck = {'axial_interval_px':[100,124],'walls_y_px':[30,65],
                'reading':{'candidate_id':'diameter'},'nominal_mm_candidate':35}
        wall = {'side_in_pixels':'at_min_pixel','adjacent_short_step':neck,
                'radial_hatch':{'kind':'bore_wall'},'reading':{'candidate_id':'mouth'}}
        match = short_axial_step_witness(chain,stations,[wall])
        self.assertEqual((match['diameter_mm'],match['depth_mm'],match['axial_interval_mm']),(35,3,[12,15]))
        self.assertIsNone(short_axial_step_witness(chain,{**stations,'stations':stations['stations'][:1]},[wall]))
        self.assertIsNone(short_axial_step_witness(chain,{**stations,'conflicts':['start']},[wall]))
        self.assertIsNone(short_axial_step_witness(chain,stations,[{**wall,'radial_hatch':{'kind':'outer_wall'}}]))
