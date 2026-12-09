import unittest

from passport_source_update import apply_source_number_selections, numeric_source_slots


class SourceNumberUpdateTests(unittest.TestCase):
    def setUp(self):
        self.record = {'body': {'features': [
            {'id':'arm','label':'Консоль','required':['height','radius'],'parameters':{
                'height':{'status':'ambiguous','unit':'mm','requirement_ids':['req-height']},
                'radius':{'status':'confirmed','value':5,'unit':'mm','source_box':[1,2,3,4]},
            }}], 'passport':{'views':[{'reviewed':True}], 'gaps':[],
                            'source_requirements':[{'id':'req-height','feature_id':'arm',
                                                   'description':'Высота','expected_value':30}]}}}
        self.candidates = [{'id':'n1','span':[7,9],'quote':'Высота 30 мм','value':30},
                           {'id':'n2','span':[7,9],'quote':'Высота 35 мм','value':35}]

    def test_updates_only_unresolved_number_and_preserves_proof(self):
        slots = numeric_source_slots(self.record)
        self.assertEqual([slot['parameter'] for slot in slots],['height'])
        draft = apply_source_number_selections(self.record,slots,{'s1':'n1'},self.candidates)
        original = self.record['body']['features'][0]['parameters']
        self.assertEqual(original['height']['status'],'ambiguous')
        params = draft['features'][0]['parameters']
        self.assertEqual(params['height']['status'],'derived')
        self.assertEqual(params['height']['source'],'user_instruction')
        self.assertEqual(params['height']['locator'],'7:9')
        self.assertEqual(params['height']['value'],30)
        self.assertEqual(params['height']['requirement_ids'],['req-height'])
        self.assertEqual(params['radius'],original['radius'])
        self.assertEqual(draft['passport'],self.record['body']['passport'])

    def test_even_real_literal_cannot_change_independent_expectation(self):
        slots = numeric_source_slots(self.record)
        self.assertIsNone(apply_source_number_selections(self.record,slots,{'s1':'n2'},self.candidates))
        self.assertIsNone(apply_source_number_selections(self.record,slots,{'s1':None},self.candidates))

    def test_does_not_assign_evidence_to_unreviewed_passport(self):
        self.record['body']['passport']['views'][0]['reviewed'] = False
        self.assertEqual(numeric_source_slots(self.record),[])

    def test_requires_an_independent_numeric_expectation(self):
        self.record['body']['passport']['source_requirements'][0].pop('expected_value')
        self.assertEqual(numeric_source_slots(self.record),[])
