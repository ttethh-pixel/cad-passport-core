import unittest

from passport_source_update import (apply_preliminary_dimension, apply_source_number_selections,
                                    confirmed_gap_dimension, numeric_source_slots, preliminary_dimension_slot,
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

class SavedGapConfirmationTests(unittest.TestCase):
    def setUp(self):
        self.question='Ширина косынки по Y не промаркирована, принято 60 мм. Подтвердить или дать размер.'
        self.gap={'question':self.question,'box':[12,10,75,100]}
        features=[]
        requirements=[]
        for side,label,box in (('left','Левая косынка',[10,10,75,100]),('right','Правая косынка зеркальная',[112,10,75,100])):
            identifier='web_'+side
            features.append({'id':identifier,'label':label,'view_ids':['front'],'required':['width_y'],
                'parameters':{'width_y':{'value':60,'status':'assumed','unit':'mm','requirement_ids':[identifier]}}})
            requirements.append({'id':identifier,'feature_id':identifier,'description':label,'box':box})
        self.other_gap={'question':'Подтвердите глубину 15 мм.', 'box':[30,20,4,5]}
        self.record={'body':{'features':features,'passport':{'views':[{'id':'front','reviewed':True}],
                     'gaps':[self.gap,self.other_gap],'source_requirements':requirements}}}

    def test_actual_confirmation_updates_linked_mirrored_pair_and_leaves_other_gap(self):
        draft,fields=confirmed_gap_dimension(self.record,'Паспорт сохранён. Для продолжения уточните размер по листу. '+self.question,'подтверждаю 60 мм')
        self.assertEqual(fields,[('web_left','width_y'),('web_right','width_y')])
        self.assertEqual(draft['passport']['gaps'],[self.other_gap])
        self.assertEqual(self.record['body']['passport']['gaps'],[self.gap,self.other_gap])
        for feature in draft['features']:
            parameter=feature['parameters']['width_y']
            self.assertEqual((parameter['value'],parameter['status'],parameter['source']),(60,'derived','user_instruction'))
            self.assertIn(feature['id']+'.width_y.clarification',parameter['requirement_ids'])
            self.assertNotIn('source_box',parameter)

    def test_conflicting_or_unrelated_answer_cannot_remove_the_gap(self):
        for answer in ('нет','да, 65 мм','да, 60 мм и 10 мм','разрешаю всё'):
            with self.subTest(answer=answer):
                self.assertIsNone(confirmed_gap_dimension(self.record,self.question,answer))
        self.assertIsNone(confirmed_gap_dimension(self.record,'Глубина 60 мм?', 'да'))
        self.assertIsNone(confirmed_gap_dimension(self.record,'Предыдущий вопрос отменён. '+self.question,'да'))
        self.record['body']['passport']['source_requirements'][1]['box']=[15,10,75,100]
        self.assertIsNone(confirmed_gap_dimension(self.record,self.question,'да'))

    def test_second_feature_requires_documented_mirror_relation(self):
        self.record['body']['passport']['source_requirements'][1]['description']='Правая косынка'
        draft,fields=confirmed_gap_dimension(self.record,self.question,'да')
        self.assertEqual(fields,[('web_left','width_y')])
        self.assertEqual(draft['features'][1]['parameters']['width_y']['status'],'assumed')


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


class DeclaredFrameTests(unittest.TestCase):
    def test_binds_only_the_declared_section_and_independently_recomputed_stock_coordinates(self):
        from copy import deepcopy
        from passport_source_update import confirm_user_declared_frame

        record={'source':{'width':850,'height':490,'layout_candidates':[[77,123,341,259]]}}
        stock={'id':'f1','view_ids':['v1'],'parameters':{
            'shape':{'value':'rectangle','status':'confirmed'},
            'coordinate_basis':{'value':'world_xyz','status':'confirmed'},
        }}
        for size,minimum,value in zip(('length','width','thickness'),('x_min','y_min','z_min'),(40,30,20)):
            stock['parameters'][size]={'value':value,'status':'confirmed','unit':'mm','source_box':[500,143,25,25]}
            stock['parameters'][minimum]={'value':-value/2,'status':'derived','unit':'mm'}
        draft={'passport':{'views':[{'id':'v1','kind':'section','reviewed':False,'box':[77,123,341,259]}]},
               'features':[stock]}
        unrelated=deepcopy(draft)
        self.assertEqual(confirm_user_declared_frame(record,unrelated,'Построй по чертежу.'),{})
        self.assertFalse(unrelated['passport']['views'][0]['reviewed'])
        self.assertEqual(confirm_user_declared_frame(
            record,unrelated,'Построй деталь не по приложенному разрезу. Не центр блока — начало координат.'),{})
        ambiguous=deepcopy(draft)
        ambiguous['features'][0]['parameters']['x_min']['value']=-19
        result=confirm_user_declared_frame(record,ambiguous,'Построй деталь по приложенному разрезу. Центр блока — начало координат.')
        self.assertEqual(result,{'reviewed_section':'v1'})
        self.assertNotIn('source_box',ambiguous['features'][0]['parameters']['y_min'])
        result=confirm_user_declared_frame(record,draft,'Построй деталь по приложенному разрезу. Центр блока — начало координат.')
        self.assertEqual(result,{'reviewed_section':'v1','derived_stock_parameters':['f1.x_min','f1.y_min','f1.z_min']})
        self.assertTrue(draft['passport']['views'][0]['reviewed'])
        self.assertEqual(stock['parameters']['x_min']['source_box'],[500,143,25,25])
        self.assertEqual(stock['parameters']['x_min']['value'],-20)
        self.assertEqual(stock['parameters']['coordinate_basis']['source'],'Задание пользователя')
