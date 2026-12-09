import math
import unittest

from step_orthogonal import _closed_rim, _diagonal_stock, read_orthogonal_step


def circle(center, radius, z, start=0, end=math.tau):
    angles=[start+i*(end-start)/64 for i in range(65)]
    return [[center[0]+radius*math.cos(a),center[1]+radius*math.sin(a),z] for a in angles]


class OrthogonalStepTests(unittest.TestCase):
    def test_rim_can_be_split_but_cannot_repeat_the_same_semicircle(self):
        first=circle([10,10],3,6,0,math.pi)
        second=circle([10,10],3,6,math.tau,math.pi)
        self.assertTrue(_closed_rim([first,second],[10,10],3,6))
        self.assertFalse(_closed_rim([first,first],[10,10],3,6))
        self.assertFalse(_closed_rim([first,second],[10,10],3,7))

    def test_extracts_only_a_closed_through_bore_inside_the_profile(self):
        points=[[0,0],[56,0],[56,22],[20,22],[20,66],[0,66]]
        for center, expected in (([10,44],True),([38,50],False),([20,44],False)):
            with self.subTest(center=center):
                faces=[{'surface_type':'PlaneSurface','bounds_valid':True,'plane_normal':[0,0,1],
                        'plane_origin_mm':[0,0,z]} for z in (0,9)]
                edges=[]
                def line(a,b):
                    edges.append({'curve_type':'LineCurve','curve_samples_mm':[a,b],
                                  'ref':{'edge_index':len(edges)}})
                for a,b in zip(points,points[1:]+points[:1]):
                    faces.append({'surface_type':'PlaneSurface','bounds_valid':True,
                                  'plane_normal':[int(a[0]==b[0]),int(a[1]==b[1]),0],
                                  'plane_origin_mm':[*a,0]})
                    for z in (0,9):
                        line([*a,z],[*b,z])
                    line([*a,0],[*a,9])
                for z in (0,9):
                    edges.append({'curve_type':'CircleCurve','curve_samples_mm':circle(center,3,z),
                                  'circle_center_mm':[*center,z],'circle_radius_mm':3})
                faces.append({'surface_type':'CylinderSurface','cylinder_axis_origin_mm':[*center,0],
                              'cylinder_diameter_mm':6,'bore_axial_axis':'Z','bore_axial_span_mm':[0,9],
                              'bore_axis_void_below':True,'bore_axis_void_above':True})
                def invoke(tool,args):
                    if tool=='tflex_list_edges':
                        return {'edges':edges}
                    self.assertEqual(tool,'tflex_sample_material')
                    return {'samples':[{'enclosure':'inside' if (x<20 or y<22)
                                        and math.dist([x,y],center)>3 else 'outside'}
                                       for x,y,_ in args['points_mm']]}
                measured={'volume_mm3':(2112-9*math.pi)*9}
                result=read_orthogonal_step(faces,measured,{'id':7},invoke)
                if expected:
                    self.assertEqual(result['bores'][0]['center'],center)
                    self.assertEqual(result['bores'][0]['span'],[0,9])
                    faces[-1]['bore_axis_void_below']=False
                    self.assertIsNone(read_orthogonal_step(faces,measured,{'id':7},invoke))
                else:
                    self.assertIsNone(result)

    def test_recovers_a_shifted_fork_with_three_distinct_bores(self):
        origin=[-31,19,8]
        points=[[0,0],[72,0],[72,54],[49,54],[49,24],[25,24],[25,54],[0,54]]
        bores=[([9,38],5),([35,12],6),([63,36],7)]
        height=13

        def world(point):
            return [value+offset for value,offset in zip(point,origin)]

        faces=[{'surface_type':'PlaneSurface','bounds_valid':True,'plane_normal':[0,0,1],
                'plane_origin_mm':world([0,0,z])} for z in (0,height)]
        edges=[]
        def line(a,b):
            edges.append({'curve_type':'LineCurve','curve_samples_mm':[world(a),world(b)],
                          'ref':{'edge_index':len(edges)}})
        for a,b in zip(points,points[1:]+points[:1]):
            faces.append({'surface_type':'PlaneSurface','bounds_valid':True,
                          'plane_normal':[int(a[0]==b[0]),int(a[1]==b[1]),0],
                          'plane_origin_mm':world([*a,0])})
            for z in (0,height):
                line([*a,z],[*b,z])
            line([*a,0],[*a,height])
        for center,diameter in reversed(bores):
            for z in (0,height):
                edges.append({'curve_type':'CircleCurve',
                              'curve_samples_mm':[world(p) for p in circle(center,diameter/2,z)],
                              'circle_center_mm':world([*center,z]),'circle_radius_mm':diameter/2})
            faces.append({'surface_type':'CylinderSurface','cylinder_axis_origin_mm':world([*center,0]),
                          'cylinder_diameter_mm':diameter,'bore_axial_axis':'Z',
                          'bore_axial_span_mm':[origin[2],origin[2]+height],
                          'bore_axis_void_below':True,'bore_axis_void_above':True})

        def invoke(tool,args):
            if tool=='tflex_list_edges':
                return {'edges':edges}
            self.assertEqual(tool,'tflex_sample_material')
            samples=[]
            for world_x,world_y,_ in args['points_mm']:
                x,y=world_x-origin[0],world_y-origin[1]
                solid=(x<25 or x>49 or y<24) and all(
                    math.dist([x,y],center)>diameter/2 for center,diameter in bores)
                samples.append({'enclosure':'inside' if solid else 'outside'})
            return {'samples':samples}

        measured={'volume_mm3':(3168-math.pi*27.5)*height}
        result=read_orthogonal_step(faces,measured,{'id':7},invoke)
        self.assertEqual(result['source_origin_mm'],origin)
        self.assertEqual(result['size_mm'],[72,54,13])
        self.assertEqual([(bore['center'],bore['diameter']) for bore in result['bores']],bores)
        self.assertTrue(all(bore['span']==[0,13] for bore in result['bores']))

    def test_diagonal_profile_keeps_one_coordinate_per_station_and_rejects_crossing(self):
        points=[[0,0],[50,0],[55,20],[20,20],[20.0000001,35],[0,35]]
        stock=_diagonal_stock([points,list(reversed(points))])
        self.assertTrue(stock['diagonal_profile'])
        self.assertEqual(stock['profile_size_mm'],[55,35])
        self.assertAlmostEqual(stock['profile_area_mm2'],1350)
        self.assertEqual(stock['profile_points_mm'][3:5],[[20,20],[20,35]])

        crossing=[[0,0],[50,0],[10,35],[55,20],[20,20],[0,35]]
        self.assertIsNone(_diagonal_stock([crossing,crossing]))
