"""Restore missing numeric passport values from explicit clarification evidence."""

from copy import deepcopy
from math import isfinite
import re


def numeric_source_slots(record):
    """Select only unresolved fields with independently recorded numeric requirements."""
    body = record.get('body') or {}
    passport = body.get('passport') or {}
    views = passport.get('views') or []
    if not views or not all(view.get('reviewed') is True for view in views) or passport.get('gaps'):
        return []
    requirements = {row['id']: row for row in passport.get('source_requirements') or ()}
    slots = []
    for feature in body.get('features') or ():
        for key in feature['required']:
            entry = feature['parameters'].get(key) or {}
            if entry.get('status') not in ('estimated', 'ambiguous') or entry.get('unit') != 'mm':
                continue
            links = [requirements.get(identifier) for identifier in entry.get('requirement_ids') or ()]
            if not links or any(link is None or link['feature_id'] != feature['id'] for link in links):
                continue
            values = [link.get('expected_value') for link in links if 'expected_value' in link]
            if (not values or any(type(value) not in (int, float) or not isfinite(value) or value != values[0]
                                  for value in values)):
                continue
            label = ' / '.join([feature['label'], key, *(link['description'] for link in links)])
            slots.append({'id': f"s{len(slots) + 1}", 'feature': feature['id'], 'parameter': key,
                          'label': label, 'expected': values[0]})
    return slots


def apply_source_number_selections(record, slots, selections, candidates):
    """Return a copied draft only after every accepted literal matches its source requirement."""
    if not slots or set(selections) != {slot['id'] for slot in slots}:
        return None
    references = {row['id']: row for row in candidates}
    if any(not selections[slot['id']] or selections[slot['id']] not in references or
           references[selections[slot['id']]]['value'] != slot['expected'] for slot in slots):
        return None
    body = record['body']
    draft = deepcopy({key: body[key] for key in ('features', 'passport')})
    features = {feature['id']: feature for feature in draft['features']}
    for slot in slots:
        candidate = references[selections[slot['id']]]
        entry = features[slot['feature']]['parameters'][slot['parameter']]
        entry.update(status='derived', value=candidate['value'], unit='mm', source='user_instruction',
                     locator=f"{candidate['span'][0]}:{candidate['span'][1]}",
                     note=f"Уточнение пользователя: «{candidate['quote']}». Значение совпало с исходным требованием.")
    return draft

_LINEAR_FIELDS = {
    'depth': re.compile(r'\bглубин\w*\b|\bdepth\b', re.I),
    'diameter': re.compile(r'\bдиаметр\w*\b|\bdiameter\b', re.I),
    'width': re.compile(r'\bширин\w*\b|\bwidth\b', re.I),
    'height': re.compile(r'\bвысот\w*\b|\bheight\b', re.I),
    'length': re.compile(r'\bдлин\w*\b|\blength\b', re.I),
    'thickness': re.compile(r'\bтолщин\w*\b|\bthickness\b', re.I),
    'radius': re.compile(r'\bрадиус\w*\b|\bradius\b', re.I),
}


def preliminary_dimension_slot(preliminary, clarification):
    """Use the current question to constrain a single numeric clarification."""
    from passport_source_numbers import source_number_candidates

    draft = preliminary['draft']
    if len(draft['features'])!=1 or len(draft['passport']['gaps'])!=1:
        return None
    feature, = draft['features']
    gap, = draft['passport']['gaps']
    fields = [key for key,pattern in _LINEAR_FIELDS.items() if pattern.search(gap['question'])]
    if len(fields)!=1:
        return None
    field, = fields
    if feature['parameters'].get(field,{}).get('status') not in (None,'estimated','ambiguous'):
        return None
    if any(pattern.search(clarification) for key,pattern in _LINEAR_FIELDS.items() if key!=field):
        return None
    try:
        candidates = source_number_candidates(clarification,allow_global_mm=True)
    except ValueError:
        return None
    if len(candidates)!=1 or candidates[0]['value']<=0:
        return None
    return feature['id'],field,candidates


def apply_preliminary_dimension(preliminary, feature_id, field, reference):
    """Keep the whole proposal and change only the independently quoted field."""
    draft = deepcopy(preliminary['draft'])
    feature, = draft['features']
    if feature['id']!=feature_id:
        return None
    gap, = draft['passport']['gaps']
    requirements = draft['passport'].setdefault('source_requirements',[])
    identifier = feature_id+'.'+field+'.clarification'
    if any(entry['id']==identifier for entry in requirements):
        return None
    requirements.append({'id':identifier,'feature_id':feature_id,
                         'description':f"Уточнение пользователя: «{reference['quote']}»",
                         'expected_value':reference['value']})
    feature['parameters'][field] = {
        'status':'derived','value':reference['value'],'unit':'mm','source':'user_instruction',
        'locator':f"{reference['span'][0]}:{reference['span'][1]}",
        'note':f"{gap['question']} Ответ пользователя: «{reference['quote']}».",
        'requirement_ids':[identifier],
    }
    if field not in feature['required']:
        feature['required'].append(field)
    draft['passport']['gaps'].clear()
    return draft

def restore_preliminary_confirmations(preliminary, draft):
    """Carry exact user answers into a replacement draft with the same feature identities."""
    previous = preliminary['draft']
    prior_requirements = {item['id']:item for item in previous['passport'].get('source_requirements',())}
    features = {item['id']:item for item in draft['features']}
    restored = []
    missing = []
    for old_feature in previous['features']:
        feature_id = old_feature['id']
        for field, entry in old_feature['parameters'].items():
            identifier = f'{feature_id}.{field}.clarification'
            requirement = prior_requirements.get(identifier)
            if (entry.get('source') != 'user_instruction' or entry.get('status') != 'derived'
                    or identifier not in entry.get('requirement_ids',()) or not requirement
                    or requirement.get('feature_id') != feature_id
                    or requirement.get('expected_value') != entry.get('value')):
                continue
            feature = features.get(feature_id)
            if feature is None:
                missing.append(f"{old_feature['label']} / {field}")
                continue
            if field not in feature['required']:
                feature['required'].append(field)
            proposed = feature['parameters'].get(field,{})
            duplicate_ids = set()
            if proposed.get('source')=='user_instruction' and proposed.get('value')==entry['value']:
                duplicate_ids.update(proposed.get('requirement_ids',()))
            feature['parameters'][field] = deepcopy(entry)
            requirements = draft['passport'].setdefault('source_requirements',[])
            requirements[:] = [item for item in requirements if not (
                item['id']==identifier or (item['id'] in duplicate_ids and item['feature_id']==feature_id
                                           and item.get('expected_value')==entry['value']))]
            requirements.append(deepcopy(requirement))
            restored.append(f'{feature_id}.{field}')
    return restored, missing
