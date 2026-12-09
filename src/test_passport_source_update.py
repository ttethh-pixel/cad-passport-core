import unittest

from passport_source_update import (apply_preliminary_dimension, apply_source_number_selections,
                                    numeric_source_slots, preliminary_dimension_slot,
                                    restore_preliminary_confirmations)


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

class PreliminaryDimensionTests(unittest.TestCase):
    def setUp(self):
        self.preliminary = {'draft':{'features':[{'id':'bore','label':'Расточка','required':['diameter'],
            'parameters':{'diameter':{'status':'confirmed','value':42,'candidate_ids':['d15']}}}],
            'passport':{'views':[{'id':'section','reviewed':False}],
                         'gaps':[{'question':'Какова глубина расточки Ø42?','box':[0,0,50,60]}]}}}

    def test_applies_only_the_exact_literal_and_preserves_previous_reading(self):
        identifier,key,candidates = preliminary_dimension_slot(self.preliminary,'Глубина 12 мм.')
        result = apply_preliminary_dimension(self.preliminary,identifier,key,candidates[0])
        original = self.preliminary['draft']['features'][0]['parameters']
        current = result['features'][0]['parameters']
        self.assertEqual(current['diameter'],original['diameter'])
        self.assertNotIn('depth',original)
        self.assertEqual(current['depth']['value'],12)
        self.assertEqual(current['depth']['source'],'user_instruction')
        self.assertEqual(result['passport']['source_requirements'][0]['expected_value'],12)
        self.assertEqual(result['passport']['gaps'],[])
        self.assertFalse(result['passport']['views'][0]['reviewed'])

    def test_skips_an_unrelated_field_multiple_numbers_or_absent_unit(self):
        for answer in ('Диаметр 40 мм.', 'Глубина 12 мм или 15 мм.', 'Глубина 12.', 'Глубина -1 мм.'):
            with self.subTest(answer=answer):
                self.assertIsNone(preliminary_dimension_slot(self.preliminary,answer))
        self.preliminary['draft']['features'][0]['parameters']['depth']={'status':'confirmed','value':15}
        self.assertIsNone(preliminary_dimension_slot(self.preliminary,'Глубина 12 мм.'))

    def test_restores_confirmed_value_and_original_citation_in_replacement_draft(self):
        identifier,key,candidates = preliminary_dimension_slot(self.preliminary,'Глубина 12 мм.')
        confirmed = apply_preliminary_dimension(self.preliminary,identifier,key,candidates[0])
        replacement = {'features':[{'id':'bore','required':['diameter'], 'parameters':{
            'diameter':{'value':42},'depth':{'value':15,'status':'estimated'}}}],
            'passport':{'source_requirements':[{'id':'bore.depth.clarification','expected_value':15}]}}
        self.assertEqual(restore_preliminary_confirmations({'draft':confirmed},replacement),(['bore.depth'],[]))
        self.assertEqual(replacement['features'][0]['parameters']['depth'],
                         confirmed['features'][0]['parameters']['depth'])
        self.assertIn('depth',replacement['features'][0]['required'])
        self.assertEqual(replacement['passport']['source_requirements'],confirmed['passport']['source_requirements'])
        replacement['features'][0]['id'] = 'different-hole'
        self.assertEqual(restore_preliminary_confirmations({'draft':confirmed},replacement),([],['Расточка / depth']))

    def test_preliminary_restore_replaces_duplicate_user_citation_with_the_original(self):
        identifier,key,candidates = preliminary_dimension_slot(self.preliminary,'Глубина 12 мм.')
        confirmed = apply_preliminary_dimension(self.preliminary,identifier,key,candidates[0])
        replacement = {'features':[{'id':'bore','required':['depth'],'parameters':{
            'depth':{'value':12,'status':'confirmed','source':'user_instruction','requirement_ids':['echo']}}}],
            'passport':{'source_requirements':[{'id':'echo','feature_id':'bore','expected_value':12,
                                               'box':[100,100,500,20]}]}}
        self.assertEqual(restore_preliminary_confirmations({'draft':confirmed},replacement),(['bore.depth'],[]))
        self.assertEqual(replacement['passport']['source_requirements'],confirmed['passport']['source_requirements'])
