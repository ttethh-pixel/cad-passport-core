
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock
import json

from codemode_presets import lookup_codemode_preset
from task_journal import file_digest


class CodemodePresetTest(TestCase):
    def test_same_bytes_under_new_name_load_newly_dropped_reviewed_scenario(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            renamed = root / 'renamed.jpg'
            renamed.write_bytes(b'original drawing')
            digest = file_digest(renamed)
            recipe = 'example_slotted_support'
            sha = '1' * 64
            geometry = {'size_mm':[120,70,100], 'volume_mm3':367618.94,
                        'samples':[{'point_mm':[0,0,15], 'enclosure':'outside'}]}
            binding = {'source_sha256':digest, 'args':{}, 'geometry':geometry}
            call = Mock()
            lookup = lambda d: lookup_codemode_preset(root/'recipes',root/'drawing-passports',renamed,d,call)
            self.assertIsNone(lookup(digest))
            call.assert_not_called()
            package = root/'recipes'/'verified'/recipe
            package.mkdir(parents=True)
            evidence = package/'evidence.json'
            evidence.write_text(json.dumps({'attachment_preset':binding}),encoding='utf-8')
            descriptor = package/'drawing-preset.json'
            descriptor.write_text(json.dumps({'version':1,'recipe_sha256':sha,**binding}),encoding='utf-8')
            call.return_value = {'result':{'id':recipe,'source_sha256':sha,'title':'Опора',
                'review':{'reviewer':'ttethh-pixel','evidence_sha256':file_digest(evidence)},
                'inputSchema':{'properties':{},'required':[]}}}
            self.assertEqual(lookup(digest)['recipe_id'],'recipe:'+recipe)
            renamed.write_bytes(b'changed drawing')
            self.assertIsNone(lookup(file_digest(renamed)))
            tampered={**binding,'geometry':{**geometry,'volume_mm3':100}}
            descriptor.write_text(json.dumps({'version':1,'recipe_sha256':sha,**tampered}),encoding='utf-8')
            self.assertIsNone(lookup(digest))


    def test_imports_only_bound_revision_and_verifies_live_recipe_match(self):
        with TemporaryDirectory() as tmp:
            root=Path(tmp)
            snapshot=root/'renamed.jpg'
            snapshot.write_bytes(b'original drawing')
            digest=file_digest(snapshot)
            name='passport_two_ear_bracket'
            package=root/'recipes'/'verified'/name
            data=package/'passport'
            data.mkdir(parents=True)
            identifier='7d04823f-4dc3-44bb-af57-f7776a00aeb5'
            revision=data/'revision-3.json'
            revision.write_text(json.dumps({
                'drawing_id':identifier,'revision':3,'source':{},
                'body':{'passport':{'source_requirements':[{'feature_id':'arm'}]}},
                'audit':{'complete_for_listed_features':True,'features':[{'id':'arm'}]}
            }),encoding='utf-8')
            (data/'sheet.json').write_text('{"source_file":"source.jpg"}',encoding='utf-8')
            sha='1'*64
            (package/'drawing-preset.json').write_text(json.dumps({
                'version':1,'source_sha256':digest,'recipe_sha256':sha,'drawing_id':identifier,
                'revision':3,'passport_sha256':file_digest(revision)
            }),encoding='utf-8')
            call=Mock(side_effect=[
                {'result':{'id':name,'source_sha256':sha,'review':{'reviewer':'ttethh-pixel'}}},
                {'match':{'id':'recipe:'+name,'source_sha256':sha,'revision':3}},
            ])
            registration=lookup_codemode_preset(root/'recipes',root/'drawings',snapshot,digest,call)
            self.assertEqual(registration['drawing_id'],identifier)
            stored=root/'drawings'/identifier
            self.assertEqual((stored/'source.jpg').read_bytes(),snapshot.read_bytes())
            self.assertEqual(sorted(p.name for p in stored.iterdir()),['revision-3.json','sheet.json','source.jpg'])
