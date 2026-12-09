"""Contract tests transcribed from the reviewed support geometry, with source labels."""

import copy
import unittest

from support_build import _support_volume
from support_passport import support_spec_from_drawing_passport


def passport(*, complete=True):
    archive = [
        ('base','Основание',['top','front','side'],[
            ('length',120,[235,335,31,20]), ('width',70,[45,460,20,23]), ('thickness',30,[465,236,24,37]),
        ]),
        ('notches','Два симметричных торцевых выреза основания',['top'],[
            ('depth',15,[126,355,28,21]), ('width',30,[74,455,25,35]), ('count',2,[119,394,262,156]),
        ]),
        ('tower','Цилиндрическая стойка по центру основания',['top','front','side'],[
            ('diameter',60,[224,553,36,20]), ('overall_height',100,[435,157,27,44]),
            ('height',70,'100 − 30 = 70 мм над основанием.'),
        ]),
        ('ribs','Два симметричных ребра',['front','top'],[
            ('thickness',10,[383,446,27,39]), ('top_offset',20,[325,70,25,51]), ('count',2,[119,394,262,156]),
            ('top_z',80,'100 − 20 = 80 мм от нижней плоскости.'),
            ('foot_x',45,'120 / 2 − 15 = 45 мм от оси по внутренней границе выреза.'),
        ]),
        ('slot','Верхний открытый паз стойки',['front','top','side'],[
            ('width',20,[225,30,48,35]), ('depth',30,[137,72,27,67]),
            ('floor_z',70,'100 − 30 = 70 мм от нижней плоскости.'),
        ]),
        ('channel','Соосный ступенчатый канал',['front','side','top'],[
            ('upper_diameter',30,[218,188,44,28]), ('upper_depth',50,[350,72,28,112]),
            ('lower_diameter',15,[224,290,40,25]), ('step_z',50,'100 − 50 = 50 мм от нижней плоскости.'),
            ('lower_end','до нижней плоскости основания',[247,175,39,115]),
        ]),
    ]
    features,requirements = [],[]
    for identifier,label,views,entries in archive:
        parameters = {}
        for key,value,evidence in entries:
            parameter = {'value':value,'source':'source.jpg'}
            if type(value) is int and key!='count':
                parameter['unit'] = 'mm'
            if isinstance(evidence,list):
                reference = identifier+'.'+key
                parameter.update(status='confirmed',source_box=evidence,requirement_ids=[reference])
                requirements.append({'id':reference,'feature_id':identifier,'expected_value':value,
                                     'description':label+' '+key})
            else:
                parameter.update(status='derived',note=evidence)
            parameters[key] = parameter
        features.append({'id':identifier,'label':label,'view_ids':views,'parameters':parameters,
                         'required':[key for key in parameters if key!='floor_z']})
    if complete:
        # Read from the independent construction archive, not inferred from the JPEG or invented boxes.
        # docs/SUPPORT-CONSTRUCTION.md and scripts/build-drawing-support.mjs explicitly preserve both.
        for index,key,value,note,locator in [
            (3,'upper_x',30,'Наружное ребро заканчивается при X=±30, Z=80.',
             'scripts/build-drawing-support.mjs:16'),
            (4,'span','through_along_y','Резец шириной 20 и протяжённостью 62 вдоль Y пересекает стойку Ø60.',
             'scripts/build-drawing-support.mjs:28'),
        ]:
            feature = features[index]
            reference = feature['id']+'.'+key
            field = {'status':'derived','value':value,'note':note,
                     'source':'Проверенная инженерная реконструкция','locator':locator,'requirement_ids':[reference]}
            if key=='upper_x':
                field['unit'] = 'mm'
            feature['required'].append(key)
            feature['parameters'][key] = field
            requirements.append({'id':reference,'feature_id':feature['id'],
                                 'expected_value':value,'description':note})
    views = [
        {'id':'front','kind':'section','box':[115,30,270,292],'reviewed':True},
        {'id':'side','kind':'section','box':[435,68,229,225],'reviewed':True},
        {'id':'top','kind':'view','box':[42,332,374,243],'reviewed':True},
    ]
    return {
        'revision':3,'source':{'width':855,'height':622},
        'body':{'features':features,'candidate_ids':[],
                'passport':{'views':views,'gaps':[],'source_requirements':requirements}},
        'audit':{'complete_for_listed_features':True,'issues':[],'uncertain':[],'assumptions':[]},
    }


class SupportDrawingPassportTests(unittest.TestCase):
    def test_archived_dimensions_and_explicit_reconstruction_make_checked_spec(self):
        record = passport()
        untouched = copy.deepcopy(record)
        spec = support_spec_from_drawing_passport(record)
        self.assertIsNotNone(spec)
        self.assertEqual(record,untouched)
        self.assertEqual(spec.geometry,{
            'base_xyz_mm':[120,70,30],'notch_xy_mm':[15,30],
            'tower_diameter_mm':60,'tower_top_z_mm':100,'rib_thickness_mm':10,
            'rib_outer_x_mm':45,'rib_upper_x_mm':30,'rib_upper_z_mm':80,
            'through_bore_mm':15,'counterbore_diameter_mm':30,'counterbore_depth_mm':50,
            'slot_width_mm':20,'slot_floor_z_mm':70,
        })
        self.assertAlmostEqual(_support_volume(spec.geometry),367618.350806503,places=6)
        self.assertIn('Наружное ребро заканчивается',spec.sources['two_ribs'])
        self.assertIn('протяжённостью 62 вдоль Y',spec.sources['slot'])

    def test_archived_r3_alone_does_not_supply_upper_rib_endpoint_or_slot_span(self):
        self.assertIsNone(support_spec_from_drawing_passport(passport(complete=False)))
        for index,key in [(3,'upper_x'),(4,'span')]:
            with self.subTest(key=key):
                record = passport()
                feature = record['body']['features'][index]
                field = feature['parameters'][key]
                field.pop('locator')
                self.assertIsNone(support_spec_from_drawing_passport(record))

    def test_rejects_wrong_topology_count_or_additional_parameter(self):
        for index,key,bad in [(1,'count',3),(3,'count',True),(4,'span','blind'),
                              (5,'lower_end','глухое до отметки 5 мм')]:
            with self.subTest(key=key,bad=bad):
                record = passport()
                record['body']['features'][index]['parameters'][key]['value'] = bad
                self.assertIsNone(support_spec_from_drawing_passport(record))
        record = passport()
        record['body']['features'][0]['parameters']['corner_radius'] = {'value':5}
        self.assertIsNone(support_spec_from_drawing_passport(record))

    def test_rejects_conflicting_derived_dimensions_and_unsafe_geometry(self):
        for index,key,bad in [(2,'height',71),(3,'top_z',81),(3,'foot_x',46),
                              (3,'upper_x',29),(4,'floor_z',71),(5,'step_z',49)]:
            with self.subTest(key=key,bad=bad):
                record = passport()
                feature = record['body']['features'][index]
                feature['parameters'][key]['value'] = bad
                for requirement in record['body']['passport']['source_requirements']:
                    if requirement['id']==feature['id']+'.'+key:
                        requirement['expected_value'] = bad
                self.assertIsNone(support_spec_from_drawing_passport(record))

    def test_rejects_missing_review_foreign_requirement_and_bad_source_box(self):
        record = passport()
        record['body']['passport']['views'][0]['reviewed'] = False
        self.assertIsNone(support_spec_from_drawing_passport(record))
        record = passport()
        record['body']['passport']['source_requirements'][0]['feature_id'] = 'tower'
        self.assertIsNone(support_spec_from_drawing_passport(record))
        record = passport()
        record['body']['features'][0]['parameters']['length']['source_box'][0] = 855
        self.assertIsNone(support_spec_from_drawing_passport(record))
        for value in (None,{},[],{'revision':3,'audit':{}}):
            with self.subTest(value=value):
                self.assertIsNone(support_spec_from_drawing_passport(value))


if __name__ == '__main__':
    unittest.main()
