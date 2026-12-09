"""Restore missing numeric passport values from explicit clarification evidence."""

from copy import deepcopy
from math import isfinite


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
