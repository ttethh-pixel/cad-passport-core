import unittest

from axial_edge_finish import AxialFinish, _finished_face, _material, read_axial_finishes


class AxialFinishTests(unittest.TestCase):
    stations=[[0,82,54],[3,82,54],[3,60,54],[38,60,54]]

    @staticmethod
    def feature(identifier, kind, **values):
        p={'shape':{'status':'confirmed','value':kind,'source_box':[1,2,3,4]}}
        for name,value in values.items():
            p[name]={'status':'confirmed','value':value,'source_box':[1,2,3,4]}
            if name!='side':
                p[name]['unit']='deg' if name=='angle' else 'mm'
        return {'id':identifier,'parameters':p}

    def test_distinguishes_outer_rims_from_bore_and_matches_smaller_shoulder_cylinder(self):
        low=self.feature('low','axial_outer_end_chamfer',side='min',diameter=82,width=.5,angle=45)
        high=self.feature('high','axial_outer_end_chamfer',side='max',diameter=60,width=1,angle=45)
        small=self.feature('small','axial_shoulder_fillet',z=3,diameter=60,radius=1)
        inner=self.feature('inner','axial_outer_end_chamfer',side='min',diameter=54,width=.5,angle=45)
        large=self.feature('large','axial_shoulder_fillet',z=3,diameter=82,radius=1)
        self.assertEqual(read_axial_finishes({'features':[low,high,small,inner,large]},self.stations),[
            AxialFinish('low','chamfer_edges',0,41,.5,1),AxialFinish('high','chamfer_edges',38,30,1,-1),
            AxialFinish('small','fillet_edges',3,30,1,1),
        ])

    def test_ambiguous_duplicate_and_unexplained_nominal_do_not_authorize_cutting(self):
        a=self.feature('first','axial_outer_end_chamfer',side='min',diameter=82,width=.5,angle=45)
        b=self.feature('second','axial_outer_end_chamfer',side='min',diameter=82,width=.5,angle=45)
        self.assertEqual(read_axial_finishes({'features':[a,b]},self.stations),[])
        a['parameters']['width']={'value':.5,'unit':'mm','status':'derived','note':None}
        self.assertEqual(read_axial_finishes({'features':[a]},self.stations),[])

    def test_external_chamfer_checks_ring_order_center_and_current_face_reference(self):
        spec=AxialFinish('low','chamfer_edges',0,41,.5,1)
        target={'kind':'operation','id':90,'document_id':'part','revision':7}
        face={'ref':{**target,'kind':'face','face_index':0},'surface_type':'ConeSurface',
              'min_mm':[-41,-41,0],'max_mm':[41,41,.5],'cone_axial_center_mm':[0,0],
              'cone_end_rings_mm':[[0,40.5],[.5,41]]}
        self.assertEqual(_finished_face(spec,[face],target),face)
        for wrong in ({'cone_end_rings_mm':[[0,41],[.5,40.5]]},{'cone_axial_center_mm':[.3,0]},
                      {'ref':{**face['ref'],'revision':6}}):
            self.assertIsNone(_finished_face(spec,[{**face,**wrong}],target))
        self.assertIsNone(_finished_face(spec,[face,face],target))

    def test_shoulder_uses_material_witnesses_on_four_azimuths(self):
        spec=AxialFinish('shoulder','fillet_edges',3,30,1,1)
        samples=_material(spec)
        fill=[point for point,before,after in samples if before=='outside' and after=='inside']
        self.assertEqual(len(samples),24)
        self.assertEqual(len(fill),8)
        self.assertTrue(any(point==[30.42,0,3.42] and before==after=='outside'
                            for point,before,after in samples))


if __name__=='__main__':
    unittest.main()
