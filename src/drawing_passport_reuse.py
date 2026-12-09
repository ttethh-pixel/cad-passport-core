"""Bind a successful full geometry check to the exact original drawing bytes."""

import json
import re

from passport_recipe import construction_passport_blockers
from task_journal import TaskJournal


_SHA256 = re.compile(r'[0-9a-f]{64}')
_DRAWING_ID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')


def verified_passport_entry(record, digest):
    if not isinstance(digest,str) or not _SHA256.fullmatch(digest):
        return None
    identifier = record.get('drawing_id')
    if (not isinstance(identifier,str) or not _DRAWING_ID.fullmatch(identifier)
            or (record.get('source') or {}).get('sha256') != digest
            or construction_passport_blockers(record) is not None):
        return None
    parameters = [value for row in record['body']['features'] for value in row['parameters'].values()]
    if (not parameters or record['audit'].get('assumptions')
            or any(value.get('status') == 'assumed' for value in parameters)):
        return None
    return {'drawing_id':identifier,'revision':record['revision'],'source_sha256':digest}


def remember_verified_passport(folder, digest, record, native_report):
    entry = verified_passport_entry(record,digest)
    if not entry:
        return False
    feature_ids = {row['id'] for row in record['body']['features']}
    checks = native_report.get('features') or []
    if (native_report.get('drawing_id') != entry['drawing_id']
            or native_report.get('passport_revision') != entry['revision']
            or native_report.get('geometry_valid') is not True
            or native_report.get('all_checks_passed') is not True
            or len(checks) != len(feature_ids)
            or {row['feature_id'] for row in checks if row.get('status')=='checks_passed'} != feature_ids):
        return False
    folder.mkdir(parents=True,exist_ok=True)
    TaskJournal.write_atomic(folder/(digest+'.json'),json.dumps(entry,ensure_ascii=False)+'\n')
    return True


def lookup_verified_passport(folder, digest, read_passport):
    if not isinstance(digest,str) or not _SHA256.fullmatch(digest):
        return None
    try:
        with (folder/(digest+'.json')).open(encoding='utf-8') as stream:
            cached = json.loads(stream.read(4096))
        if (not isinstance(cached,dict) or cached.get('source_sha256') != digest
                or not isinstance(cached.get('drawing_id'),str) or not _DRAWING_ID.fullmatch(cached['drawing_id'])
                or type(cached.get('revision')) is not int or cached['revision'] < 2):
            return None
        record = read_passport(cached['drawing_id'])
        current = verified_passport_entry(record,digest)
        return current if current == cached else None
    except (OSError,ValueError,RuntimeError):
        return None
