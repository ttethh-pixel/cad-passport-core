"""Verify package integrity, optional PDM source hashes and press membership."""
from pathlib import Path
import sys
import hashlib
import json

base = Path(__file__).resolve().parents[1] / 'passports'


def read(path):
    return json.loads(path.read_text('utf-8-sig'))


def verify(path, expected):
    assert hashlib.sha256(path.read_bytes()).hexdigest() == expected, path


press = read(base/'press/passport.json')
expected = {o['code'] for o in press['occurrences'] if o['code'].startswith('D')}
seen = set()
for folder in sorted(base.iterdir()):
    if not folder.is_dir() or folder.name == 'press':
        continue
    data = read(folder/'passport.json')
    code = data['meta']['bom_id']
    assert code in expected and code not in seen
    seen.add(code)
    assert data['geometry']['valid'] and data['geometry']['solids'] == (2 if code == 'D121' else 1)
    assert data['status'] == 'review_required'
    for name in ['construction-notes.md', 'passport.md']:
        assert (folder/name).stat().st_size > 500
    if len(sys.argv) > 1:
        for src in data['sources'].values():
            verify(Path(sys.argv[1])/src['path'], src['sha256'])
    recipe = data['recipe']
    if 'file' in recipe:
        file = folder/recipe['file']
        verify(file,recipe['sha256'])
        assert len(read(file)['steps']) == recipe['step_count']
    else:
        assert code == 'D124'
        verify(folder/'centerline.csv', data['centerline']['sha256'])
    print(code, folder.name)
assert expected == seen and len(seen) == 7
if len(sys.argv) > 1:
    verify(Path(sys.argv[1])/press['source'],press['sha256'])
