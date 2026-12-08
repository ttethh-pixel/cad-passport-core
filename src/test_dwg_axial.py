import unittest

from dwg_axial import closed_line_loops, dwg_axial_stock, dwg_orthogonal_stock, dwg_scaled_plate


def axial_vectors():
    profile=[(0,28),(12,28),(12,20),(30,20),(30,11),(23,11),(23,8),(0,8)]
    outlines=[]
    for sign in (-1,1):
        points=[[100+z,50+sign*radius] for z,radius in profile]
        for start,end in zip(points,points[1:]+points[:1]):
            outlines.append({'object_id':str(len(outlines)), 'start':start,'end':end})
    for radius in (28,20,11,8):
        outlines.append({'object_id':str(len(outlines)), 'center':[40,50],'diameter':2*radius})
    return {'solid_vectors_only':True,'coordinate_space':'tflex_unscaled_model','outlines':outlines}


class DwgAxialSectionTests(unittest.TestCase):
    def test_extracts_depth_from_the_section_and_checks_the_other_view(self):
        source=axial_vectors()
        self.assertEqual(dwg_axial_stock(source)['slabs_mm'],
                         [(0,12,8,28),(12,23,8,20),(23,30,11,20)])
        source['outlines'][-1]['diameter']=17
        self.assertIsNone(dwg_axial_stock(source))

    def test_reads_mirrored_tapered_walls_and_rejects_inconsistent_circle(self):
        profile = [(0, 30), (9, 30), (9, 25), (36, 18), (36, 12), (0, 8)]
        outlines = []
        for sign in (-1, 1):
            points = [[100 + z, 50 + sign * radius] for z, radius in profile]
            for start, end in zip(points, points[1:] + points[:1]):
                outlines.append({'object_id': str(len(outlines)), 'start': start, 'end': end})
        for radius in (30, 25, 18, 12, 8):
            outlines.append({'object_id': str(len(outlines)), 'center': [40, 50], 'diameter': 2 * radius})
        source = {'solid_vectors_only': True, 'coordinate_space': 'tflex_unscaled_model', 'outlines': outlines}
        stock = dwg_axial_stock(source)
        self.assertEqual(stock['geometry_family'], 'tapered_section')
        self.assertEqual(stock['bands_mm'], [(0, 9, 8, 9, 30, 30), (9, 36, 9, 12, 25, 18)])
        outlines.append({'object_id': 'unexpected', 'center': [40, 50], 'diameter': 18})
        self.assertIsNone(dwg_axial_stock(source))
        outlines.pop()
        outlines[-1]['diameter'] = 15
        self.assertIsNone(dwg_axial_stock(source))

    def test_side_view_supplies_depth_for_stepped_profile(self):
        def outline(points):
            return [{'object_id': str(start), 'start': start, 'end': end}
                    for start, end in zip(points, points[1:] + points[:1])]

        face = outline([[0, 0], [75, 0], [75, 18], [31, 18], [31, 52], [0, 52]])
        side = [[0, -30], [75, -30], [75, -18], [0, -18]]
        source = {'solid_vectors_only': True, 'outlines': face + outline(side)}
        proof = dwg_orthogonal_stock(source)
        self.assertEqual(proof['source_side_view']['shared_axis'], 'X')
        self.assertEqual(proof['source_side_view']['thickness_mm'], 12)
        self.assertEqual(proof['profile_size_mm'], [75, 52])
        split_side = [[0, -30], [31, -30], [75, -30], [75, -18], [31, -18], [0, -18]]
        interior = [{'object_id': 'step-a', 'start': [31, -30], 'end': [31, -25]},
                    {'object_id': 'step-b', 'start': [31, -25], 'end': [31, -18]}]
        source['outlines'] = face + outline(split_side) + interior
        self.assertEqual(dwg_orthogonal_stock(source)['source_side_view']['visible_step_stations_mm'], [31])
        for extra in (
                [{'object_id': 'unrelated', 'start': [26, -30], 'end': [26, -18]}],
                interior[:1]):
            source['outlines'] = face + outline(split_side) + extra
            self.assertIsNone(dwg_orthogonal_stock(source))

        source['outlines'] = face + outline([[x+2, y] for x, y in side])
        self.assertIsNone(dwg_orthogonal_stock(source))
        source['outlines'] = face
        self.assertNotIn('source_side_view', dwg_orthogonal_stock(source))

    def test_bracket_side_scales_confirm_both_views_and_step_edges(self):
        def outline(points):
            return [{'object_id': str(start), 'start': start, 'end': end}
                    for start, end in zip(points, points[1:] + points[:1])]
        face = outline([[0, 30], [37.5, 30], [37.5, 39], [15.5, 39], [15.5, 56], [0, 56]])
        side = outline([[0, 0], [150, 0], [150, 24], [0, 24]])
        side.append({'object_id': 'step', 'start': [62, 0], 'end': [62, 24]})
        base = {'value_type': 'AutoCount', 'scale_factor_type': 'Custom'}
        dimensions = [{**base, 'value': 75, 'scale_factor': 2, 'witness_points': [[0, 30], [37.5, 30]]},
                      {**base, 'value': 12, 'scale_factor': .5, 'witness_points': [[0, 0], [0, 24]]}]
        source = {'solid_vectors_only': True, 'outlines': face + side, 'dimensions': dimensions}
        proof = dwg_orthogonal_stock(source)
        self.assertEqual(proof['source_view_scale_factors'], {'face': 2, 'profile': .5})
        self.assertEqual(proof['source_side_view']['visible_step_stations_mm'], [62])
        self.assertEqual(proof['source_side_view']['thickness_mm'], 12)
        self.assertEqual(proof['profile_size_mm'], [75, 52])
        self.assertEqual(proof['profile_area_mm2'], 2404)
        source['dimensions'] = dimensions[:1]
        with self.assertRaisesRegex(ValueError, 'на обоих видах'):
            dwg_orthogonal_stock(source)
        source['dimensions'] = [dimensions[0], {**dimensions[1], 'value': 15, 'scale_factor': .625}]
        with self.assertRaisesRegex(ValueError, 'общая сторона'):
            dwg_orthogonal_stock(source)

    def test_full_hidden_edge_pairs_confirm_skipping_depth_question(self):
        def outline(points):
            return [{'start': start, 'end': end} for start, end in zip(points, points[1:] + points[:1])]
        rows = outline([[0, 15], [40, 15], [40, 40], [0, 40]]) + outline([[0, 0], [40, 0], [40, 8], [0, 8]])
        rows += [{'object_id': 'first', 'geometry_type': 'Circle', 'center': [10, 25], 'diameter': 6},
                 {'object_id': 'second', 'geometry_type': 'Circle', 'center': [30, 27], 'diameter': 8}]
        hidden = [{'object_id': str(x), 'style': 'Dashed', 'line_pattern': 'HIDDEN_PER3_SCALE1',
                   'start': [x, 0], 'end': [x, 8]} for x in (7, 13, 26, 34)]
        source = {'axial_vector_basis': True, 'coordinate_space': 'tflex_unscaled_model', 'outlines': rows + hidden}
        proof = dwg_scaled_plate(source)
        self.assertEqual(proof['orthographic_plate']['thickness'], 8)
        self.assertEqual([circle['bore_depth_evidence']['outline_ids'] for circle in proof['circular_contours']],
                         [['7', '13'], ['26', '34']])
        hidden[-1]['end'] = [34, 5]
        proof = dwg_scaled_plate(source)
        self.assertTrue(all('bore_depth_evidence' not in circle for circle in proof['circular_contours']))
        hidden[-2]['end'] = [26, 5]
        floor = {'object_id': 'bottom', 'style': 'Dashed', 'line_pattern': 'HIDDEN_PER3_SCALE1',
                 'start': [26, 5], 'end': [34, 5]}
        source['outlines'].append(floor)
        proof = dwg_scaled_plate(source)
        self.assertEqual(proof['circular_contours'][1]['bore_depth_evidence'],
                         {'mode': 'blind', 'depth_mm': 5, 'outline_ids': ['26', '34', 'bottom']})
        floor['end'] = [33, 5]
        self.assertTrue(all('bore_depth_evidence' not in circle
                            for circle in dwg_scaled_plate(source)['circular_contours']))
        source['outlines'].pop()
        hidden[-1]['line_pattern'] = 'DASHDOT'
        self.assertIsNone(dwg_scaled_plate(source))

    def test_normalizes_both_rectangular_views_and_holes(self):
        def outline(points):
            return [{'start':start,'end':end} for start,end in zip(points,points[1:]+points[:1])]

        outlines=outline([[89,60],[111,60],[111,75],[89,75]])
        outlines+=outline([[56,25],[144,25],[144,41],[56,41]])
        outlines.append({'object_id':'hole','geometry_type':'Circle','center':[94.5,64.5],'diameter':3})
        face={'object_id':'length','value_type':'AutoCount','scale_factor_type':'Custom',
              'scale_factor':2,'value':44,'witness_points':[[89,75],[111,75]]}
        profile={'object_id':'thickness','value_type':'AutoCount','scale_factor_type':'Custom',
                 'scale_factor':.5,'value':8,'witness_points':[[144,25],[144,41]]}
        source={'solid_vectors_only':True,'coordinate_space':'tflex_unscaled_model',
                'outlines':outlines,'dimensions':[face,profile]}
        result=dwg_scaled_plate(source)
        plate=result['orthographic_plate']
        self.assertEqual(plate['face']['max'],[44,30])
        self.assertEqual(plate['thickness'],8)
        self.assertEqual(plate['source_view_scale_factors'],{'face':2,'profile':.5})
        self.assertEqual(result['circular_contours'],[{'object_id':'hole','center':[11,9],'diameter':6}])
        source['dimensions']=[face,{**profile,'scale_factor':.625,'value':10}]
        with self.assertRaisesRegex(ValueError,'общая сторона'):
            dwg_scaled_plate(source)
        source['dimensions']=[face]
        with self.assertRaisesRegex(ValueError,'на обоих видах'):
            dwg_scaled_plate(source)

    def test_requires_native_dimension_and_view_agreement_for_independent_scales(self):
        source=axial_vectors()
        for outline in source['outlines']:
            if 'diameter' in outline:
                outline['diameter']*=2
            else:
                for key in ('start','end'):
                    x,y=outline[key]
                    outline[key]=[100+(x-100)/2,50+(y-50)/2]
        for outline in source['outlines']:
            if 'center' in outline:
                outline['center']=[20,50]
        section={'object_id':'section-size','value':30,'nominal_text':'30','value_type':'AutoCount',
                 'scale_factor':2,'scale_factor_type':'Default','witness_points':[[100,44.5],[115,44.5]]}
        diameter={'object_id':'end-diameter','value':56,'nominal_text':'56','value_type':'AutoCount',
                  'scale_factor':.5,'scale_factor_type':'Custom','circular_type':'Diametral','linked_circle_ids':['16']}
        source['dimensions']=[section,diameter]
        proof=dwg_axial_stock(source)
        self.assertEqual(proof['size_mm'],[56,56,30])
        self.assertEqual(proof['source_view_scale_factors'],{'section':2,'end_view':.5})
        for invalid,message in [
                ({**diameter,'scale_factor':.625,'value':70,'nominal_text':'70'},'масштабов'),
                ({**diameter,'linked_circle_ids':[]},'привязка'),
                ({**diameter,'nominal_text':'57'},'расходится'),
                ({**diameter,'value_type':'NoNominal'},'автоматически рассчитанный')]:
            with self.subTest(invalid=invalid):
                source['dimensions']=[section,invalid]
                with self.assertRaisesRegex(ValueError,message):
                    dwg_axial_stock(source)

    def test_rejects_a_replaced_dimension_label(self):
        source=axial_vectors()
        source['dimensions']=[{'value':30,'value_text':'30'}]
        self.assertIsNotNone(dwg_axial_stock(source))
        source['dimensions'][0]['value_text']='31'
        with self.assertRaisesRegex(ValueError,'расходится'):
            dwg_axial_stock(source)

    def test_rejects_duplicate_or_unconnected_line_segments(self):
        lines=[([0,0],[0,1]),([0,1],[2,1]),([2,1],[2,0]),([2,0],[0,0])]
        self.assertEqual(len(closed_line_loops(lines)),1)
        self.assertEqual(closed_line_loops(lines[:-1]),[])
        self.assertEqual(closed_line_loops(lines+[lines[0]]),[])

    def test_only_a_verified_axis_and_hatch_duplicates_are_ignored(self):
        source=axial_vectors()
        originals=source['outlines'][:8]
        boundary=[[*line['start'],*line['end']] for line in originals]
        duplicates=[{**line,'object_id':'h'+line['object_id']} for line in originals]
        source['outlines'].extend(duplicates)
        self.assertIsNone(dwg_axial_stock(source))
        source['area_candidates']=[{'object_id':'area1','fill_style':'Hatch','line_boundary':boundary,
                                    'outline_ids':[line['object_id'] for line in duplicates]}]
        axis={'object_id':'axis1','start':[90,50],'end':[140,50],'style':'Dashed',
              'line_pattern':'DASHDOT_PER3_SCALE0.734908'}
        source['outlines'].append(axis)
        proof=dwg_axial_stock(source)
        self.assertEqual(proof['source_axis_outline_ids'],['axis1'])
        self.assertEqual(len(proof['source_duplicate_hatch_outlines']),8)
        axis['start'][1]=axis['end'][1]=51
        self.assertIsNone(dwg_axial_stock(source))
