from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock

from drawing_passport_reuse import lookup_verified_passport, remember_verified_passport


DIGEST = 'e'*64
DRAWING_ID = '08d27591-fc3d-40ea-9677-311d5eb7920e'
PASSPORT = {
    'drawing_id':DRAWING_ID,'revision':3,'source':{'sha256':DIGEST},
    'body':{'passport':{'source_requirements':[{'feature_id':'plate'}]},
            'features':[{'id':'plate','parameters':{'width':{'status':'confirmed','value':20}}}]},
    'audit':{'complete_for_listed_features':True,'issues':[],'features':[{'id':'plate'}]},
}
NATIVE = {'drawing_id':DRAWING_ID,'passport_revision':3,'geometry_valid':True,
          'all_checks_passed':True,'features':[{'feature_id':'plate','status':'checks_passed'}]}


class DrawingPassportReuseTests(TestCase):
    def test_only_exact_source_and_exact_verified_revision_are_reused(self):
        with TemporaryDirectory() as folder:
            cache=Path(folder)
            self.assertTrue(remember_verified_passport(cache,DIGEST,PASSPORT,NATIVE))
            read=Mock(return_value=PASSPORT)
            match=lookup_verified_passport(cache,DIGEST,read)
            self.assertEqual(match,{'drawing_id':DRAWING_ID,'revision':3,'source_sha256':DIGEST})
            read.assert_called_once_with(DRAWING_ID)
            self.assertIsNone(lookup_verified_passport(cache,'a'*64,read))
            read.return_value={**PASSPORT,'revision':4}
            self.assertIsNone(lookup_verified_passport(cache,DIGEST,read))
            read.return_value={**PASSPORT,'source':{'sha256':'a'*64}}
            self.assertIsNone(lookup_verified_passport(cache,DIGEST,read))

    def test_does_not_cache_assumptions_or_incomplete_native_evidence(self):
        assumed=deepcopy(PASSPORT)
        assumed['body']['features'][0]['parameters']['width']['status']='assumed'
        invalid = [
            (assumed,NATIVE), (PASSPORT,{**NATIVE,'passport_revision':2}),
            (PASSPORT,{**NATIVE,'features':[]}), (PASSPORT,{**NATIVE,'geometry_valid':False}),
        ]
        with TemporaryDirectory() as folder:
            cache=Path(folder)
            for record,proof in invalid:
                with self.subTest(record=record,proof=proof):
                    self.assertFalse(remember_verified_passport(cache,DIGEST,record,proof))
            self.assertEqual(list(cache.iterdir()),[])

    def test_unreadable_or_invalid_cache_entry_requests_normal_processing(self):
        with TemporaryDirectory() as folder:
            cache=Path(folder)
            read=Mock(side_effect=RuntimeError('Паспорт удалён'))
            self.assertTrue(remember_verified_passport(cache,DIGEST,PASSPORT,NATIVE))
            self.assertIsNone(lookup_verified_passport(cache,DIGEST,read))
            cache.joinpath(DIGEST+'.json').write_text('{broken',encoding='utf-8')
            self.assertIsNone(lookup_verified_passport(cache,DIGEST,read))
