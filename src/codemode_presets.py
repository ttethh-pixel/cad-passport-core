"""Load reviewed Codemode packages selected by the bytes of an attached drawing."""
import json
import re
from math import isfinite
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

from passport_recipe import construction_passport_blockers
from task_journal import file_digest

DIGEST = re.compile(r'[0-9a-f]{64}')
IDENTIFIER = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')
RECIPE = re.compile(r'[a-z][a-z0-9_-]{0,63}')
IMAGE_FILES = {'source.jpg', 'source.jpeg', 'source.png', 'source.bmp'}


def _json(path, maximum=1024 * 1024):
    with path.open('rb') as stream:
        data = stream.read(maximum + 1)
    if len(data) > maximum:
        raise ValueError('Codemode package metadata is too large')
    value = json.loads(data)
    if not isinstance(value, dict):
        raise ValueError('Codemode package metadata must be an object')
    return value


def _point(value):
    return (isinstance(value, list) and len(value) == 3
            and all(type(component) in (float, int) and isfinite(component) for component in value))


def _valid_measurement(checks):
    if not isinstance(checks, dict) or not _point(checks.get('size_mm')):
        return False
    if any(value <= 0 for value in checks['size_mm']):
        return False
    volume, samples = checks.get('volume_mm3'), checks.get('samples')
    return (type(volume) in (int, float) and isfinite(volume) and volume > 0
            and isinstance(samples, list) and 0 < len(samples) <= 64
            and all(isinstance(row, dict) and _point(row.get('point_mm'))
                    and row.get('enclosure') in ('inside', 'outside') for row in samples))


def _import_passport(package, drawing_root, snapshot, digest, binding):
    identifier, revision = binding.get('drawing_id'), binding.get('revision')
    if (not isinstance(identifier, str) or not IDENTIFIER.fullmatch(identifier)
            or type(revision) is not int or revision < 2):
        return None
    name = f'revision-{revision}.json'
    stored_revision = package / 'passport' / name
    record = _json(stored_revision)
    if file_digest(stored_revision) != binding.get('passport_sha256'):
        return None
    if (record.get('drawing_id') != identifier or record.get('revision') != revision
            or (record.get('source') or {}).get('sha256') not in (None, digest)
            or construction_passport_blockers(record) is not None):
        return None
    sheet_path = package / 'passport' / 'sheet.json'
    sheet = _json(sheet_path)
    source_file = sheet.get('source_file')
    if not isinstance(source_file, str) or source_file not in IMAGE_FILES:
        return None
    drawing_root.mkdir(parents=True, exist_ok=True)
    target = drawing_root / identifier
    if not target.exists():
        with TemporaryDirectory(prefix='codemode-', dir=drawing_root) as work:
            staged = Path(work) / 'passport'
            staged.mkdir()
            copyfile(sheet_path, staged / 'sheet.json')
            copyfile(stored_revision, staged / name)
            copyfile(snapshot, staged / source_file)
            if not target.exists():
                staged.rename(target)
    if (file_digest(target / name) != binding['passport_sha256']
            or file_digest(target / source_file) != digest):
        return None
    return {'drawing_id': identifier, 'revision': revision, 'source_sha256': digest}


def lookup_codemode_preset(recipes, drawing_root, snapshot, digest, call):
    if not DIGEST.fullmatch(digest):
        return None
    matches = []
    for path in (recipes / 'verified').glob('*/drawing-preset.json'):
        try:
            binding = _json(path, 64 * 1024)
        except (OSError, ValueError):
            continue
        if binding.get('source_sha256') == digest:
            matches.append((path.parent, binding))
    if len(matches) != 1:
        return None
    package, binding = matches[0]
    name = package.name
    if not RECIPE.fullmatch(name) or binding.get('version') != 1:
        return None
    recipe_id = 'recipe:' + name
    try:
        description = call('tflex_describe_operation', {'id': recipe_id}).get('result') or {}
        reviewed = description.get('review') or {}
        if (description.get('id') != name or not reviewed.get('reviewer')
                or description.get('source_sha256') != binding.get('recipe_sha256')):
            return None
        if 'drawing_id' in binding:
            entry = _import_passport(package, drawing_root, snapshot, digest, binding)
            if not entry:
                return None
            match = call('tflex_match_passport_recipe', {'drawing_id':entry['drawing_id']}).get('match') or {}
            if (match.get('id') != recipe_id or match.get('source_sha256') != binding['recipe_sha256']
                    or match.get('revision') != entry['revision']):
                return None
            return {**entry, 'recipe_id':recipe_id}
        checks = binding.get('geometry')
        args = binding.get('args')
        schema = description.get('inputSchema') or {}
        evidence_file = package / 'evidence.json'
        evidence = _json(evidence_file)
        if (file_digest(evidence_file) != reviewed.get('evidence_sha256')
                or evidence.get('attachment_preset') != {
                    'source_sha256':digest, 'args':args, 'geometry':checks}):
            return None
        if (not isinstance(args, dict) or not _valid_measurement(checks)
                or not set(schema.get('required', ())) <= args.keys() <= schema.get('properties', {}).keys()):
            return None
        return {'recipe_id': recipe_id, 'recipe_sha256': binding['recipe_sha256'],
                'title': description['title'], 'args': args, 'geometry': checks}
    except (OSError, RuntimeError, ValueError, TypeError, KeyError, OverflowError):
        return None


def verify_codemode_geometry(proof, document, expected, call):
    context = proof.get('context') or {}
    if context.get('document') != document:
        raise RuntimeError('Во время проверки рецепта изменился целевой документ.')
    measured = proof.get('measurement') or {}
    if type(measured.get('body_count')) is not int or measured['body_count'] < 1:
        raise RuntimeError('Codemode не построил подтверждённое твёрдое тело.')
    size, volume = measured.get('size_mm'), measured.get('volume_mm3')
    if (measured.get('valid') is not True or measured['body_count'] != 1 or not _point(size)
            or type(volume) not in (int, float) or not isfinite(volume)
            or any(abs(a - b) > .01 for a, b in zip(size, expected['size_mm']))
            or abs(volume - expected['volume_mm3']) > .03):
        return 'Габариты, объём или количество тел расходятся с проверенным сценарием.'
    operations = [row for row in context.get('operations', ()) if row.get('top_level')]
    if len(operations) != 1 or not isinstance(operations[0].get('ref'), dict):
        return 'Мост не подтвердил опору для проверки материала.'
    target = operations[0]['ref']
    samples = expected['samples']
    try:
        read = call('tflex_sample_material', {'target_ref':target, 'points_mm':[s['point_mm'] for s in samples]})
    except (RuntimeError, OSError, ValueError):
        return 'Мост не завершил пробы материала.'
    rows = read.get('samples') or []
    received = read.get('target_ref') or {}
    if any(received.get(key)!=target.get(key) for key in ('document_id','revision','kind','id')) or len(rows) != len(samples) or any(
            row.get('point_mm') != sample['point_mm'] or row.get('enclosure') != sample['enclosure']
            for row, sample in zip(rows, samples)):
        return 'Пробы материала расходятся с проверенным сценарием.'
    return ''
