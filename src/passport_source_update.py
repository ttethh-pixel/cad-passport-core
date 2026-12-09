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


def confirmed_gap_dimension(record, question, answer):
    """Resolve one proposed dimension after an explicit reply to the current saved question."""
    from passport_source_numbers import source_number_candidates

    answer = answer.strip()
    if not re.fullmatch(r'(?:(?:да|подтверждаю)(?:[,\s]+\d+(?:[.,]\d+)?\s*(?:мм|mm))?'
                        r'|\d+(?:[.,]\d+)?\s*(?:мм|mm))[.!]?',answer,re.I):
        return None
    body = record.get('body') or {}
    passport = body.get('passport') or {}
    gaps = passport.get('gaps') or []
    prefix = r'^(?:\s*\[УТОЧНЕНИЕ\]\s*|\s*Паспорт сохранён\. Для продолжения уточните размер по листу\.\s*)+'
    def question_text(value):
        return re.sub(prefix,'',value).strip()
    offered_question = question_text(question)
    matched = [gap for gap in gaps if gap.get('question') and offered_question==question_text(gap['question'])]
    if len(matched)!=1 or not matched[0].get('box'):
        return None
    gap, = matched
    text = gap['question']
    fields = [key for key,pattern in _LINEAR_FIELDS.items() if pattern.search(text)]
    try:
        proposals = source_number_candidates(text)
        replies = source_number_candidates(answer)
    except ValueError:
        return None
    if (len(fields)!=1 or len(proposals)!=1 or proposals[0]['value']<=0
            or (replies and replies[0]['value']!=proposals[0]['value'])):
        return None
    field, = fields
    value = proposals[0]['value']
    axes = {match.lower() for match in re.findall(r'\b[xyz]\b',text,re.I)}
    if len(axes)>1:
        return None
    key = field+'_'+next(iter(axes)) if axes else field
    requirements = {row['id']:row for row in passport.get('source_requirements') or []}
    reviewed = {row['id'] for row in passport.get('views') or [] if row.get('reviewed') is True}
    eligible = {}
    for feature in body.get('features') or []:
        if not (reviewed & set(feature.get('view_ids',[]))):
            continue
        entry = feature['parameters'].get(key,{})
        if (key not in feature.get('required',[]) or entry.get('unit')!='mm' or entry.get('value')!=value
                or entry.get('status') not in ('assumed','estimated','ambiguous')):
            continue
        links = [requirements.get(identifier) for identifier in entry.get('requirement_ids',[])]
        if not links or any(link is None or link['feature_id']!=feature['id'] or
                            ('expected_value' in link and link['expected_value']!=value) for link in links):
            continue
        eligible[feature['id']] = (feature,links)

    def overlaps(box):
        if not box:
            return False
        x,y,w,h = gap['box']
        a,b,c,d = box
        area = max(0,min(x+w,a+c)-max(x,a))*max(0,min(y+h,b+d)-max(y,b))
        return min(w,h,c,d)>0 and area>=.5*min(w*h,c*d)

    primary = [name for name,(_,links) in eligible.items() if any(overlaps(link.get('box')) for link in links)]
    if len(primary)!=1:
        return None
    name, = primary
    selected = [name]
    # A paired dimension can be carried to the explicitly mirrored member of the same feature.
    if name.endswith('_left'):
        other = name[:-5]+'_right'
        if other in eligible:
            feature,links = eligible[other]
            if ('зеркальн' in feature['label'].lower()
                    and any('зеркальн' in link['description'].lower() for link in links)):
                selected.append(other)

    identifiers = {name:f'{name}.{key}.clarification' for name in selected}
    if any(identifier in requirements for identifier in identifiers.values()):
        return None
    draft = deepcopy({field:body[field] for field in ('features','passport')})
    for feature in draft['features']:
        if feature['id'] not in identifiers:
            continue
        identifier = identifiers[feature['id']]
        entry = feature['parameters'][key]
        entry.update(status='derived',source='user_instruction',
                     locator=question.strip(),note=f'Подтверждённый ответ пользователя: «{answer}».',
                     requirement_ids=[*entry.get('requirement_ids',[]),identifier])
        entry.pop('source_box',None)
        entry.pop('candidate_ids',None)
        draft['passport']['source_requirements'].append({
            'id':identifier,'feature_id':feature['id'],'description':'Уточнение пользователя: '+answer,
            'expected_value':value,
        })
    draft['passport']['gaps'].remove(gap)
    return draft, [(name,key) for name in selected]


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


def confirm_user_declared_frame(record, draft, prompt):
    from math import isclose, isfinite
    from re import search

    from drawing_view_regions import _box

    source=record.get('source') or {}
    page=(source.get('width'),source.get('height'))
    if not all(type(value) is int and value>0 for value in page):
        return {}
    task=prompt.split('\nУточнения текущей попытки:',1)[0].casefold()
    centered=search(r'(?:^|[.!?:\n])\s*центр (?:блока|заготовки)\s*(?:[—–:=\-]\s*начало координат|совпадает с началом координат)\s*(?=[.!?\n]|$)',task)
    section=search(r'(?:^|[.!?:\n])\s*(?:построй(?:те)?|создай(?:те)?)\s+(?:деталь|модель|3d-модель) по (?:этому|данному|приложенному|единственному) разрезу\b',task)
    layout=source.get('layout_candidates') or []
    views=draft['passport']['views']
    matching=[view for view in views if view['kind']=='section']
    view=matching[0] if len(matching)==len(layout)==1 else None
    if view and (not _box(layout[0],page=page) or _box(view['box'],page=page)!=_box(layout[0],page=page)):
        view=None

    result={}
    if section and view:
        view['reviewed']=True
        result['reviewed_section']=view['id']
    if not centered:
        return result

    candidates=[feature for feature in draft['features']
                if feature['parameters'].get('shape',{}).get('value')=='rectangle'
                and feature['parameters'].get('coordinate_basis',{}).get('value')=='world_xyz']
    if len(candidates)!=1:
        return result
    stock=candidates[0]
    params=stock['parameters']
    evidence=[]
    for size_key, min_key in zip(('length','width','thickness'),('x_min','y_min','z_min')):
        size=params.get(size_key) or {}
        minimum=params.get(min_key) or {}
        length, value=size.get('value'),minimum.get('value')
        box=_box(size.get('source_box'),page=page)
        if (size.get('status')!='confirmed' or size.get('unit')!='mm' or not box
                or minimum.get('status')!='derived' or minimum.get('unit')!='mm'
                or type(length) not in (int,float) or not isfinite(length) or length<=0
                or type(value) not in (int,float) or not isfinite(value)
                or not isclose(value,-length/2,rel_tol=1e-9,abs_tol=1e-8)):
            return result
        evidence.append((min_key,size_key,minimum,box))
    for minimum_key,size_key,minimum,box in evidence:
        minimum.update(source_box=list(box),source='Задание пользователя и размер на чертеже',
                       note=f'{minimum_key} = 0 − {size_key}/2. Центр заготовки задан началом координат.')
    basis=params['coordinate_basis']
    if basis.get('status')=='confirmed' and view and view['id'] in stock['view_ids']:
        basis.update(source_box=list(view['box']),source='Задание пользователя',
                     note='Центр заготовки задан началом координат.')
    result['derived_stock_parameters']=[f"{stock['id']}.{key}" for key,_,_,_ in evidence]
    return result
