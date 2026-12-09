"""Reclassify provisional mounting facts after two independent drawing views agree."""

import re
from math import isfinite


def record_flange_flat_observation(record, draft, end_view, pattern):
    """Distinguish a flange arc and its flat from a circular outside diameter."""
    source = record.get('source',{}).get('sha256')
    preliminary = record.get('preliminary_draft') or {}
    flat = pattern.get('flat_offset_evidence') or {}
    arc = pattern.get('outer_arc_label_evidence') or {}
    if (not source or record['body'].get('features') or any(
            row.get('source_sha256')!=source for row in (preliminary,flat,arc))):
        return None
    prior = {row['id']:row for row in preliminary.get('draft',{}).get('features',())}
    eligible = [feature for feature in draft['features'] if
                feature['id'] in prior and prior[feature['id']]['label']==feature['label']
                and feature['label'] in ('Фланец','Торцевой фланец') and end_view in feature['view_ids']
                and 'diameter' in feature['required']
                and feature['parameters'].get('diameter',{}).get('status')=='estimated']
    if len(eligible)!=1 or flat.get('view_box')!=pattern.get('view_box'):
        return None
    feature, = eligible
    diameter = feature['parameters']['diameter']
    arc_value = arc['nominal_mm_candidate']
    if diameter.get('locator')!='outer_arc_label_evidence' or diameter.get('value')!=arc_value:
        return None
    passport = draft['passport']
    gaps = [gap for gap in passport['gaps'] if re.fullmatch(
        r'(?:каков|какой) (?:фактический )?габаритный диаметр фланца[?]?',gap['question'],re.I)]
    requirements = [row for row in passport['source_requirements']
                    if row['id'] in diameter.get('requirement_ids',())]
    if (len(gaps)!=1 or len(requirements)!=1 or requirements[0]['feature_id']!=feature['id']
            or requirements[0].get('expected_value') not in (None,arc_value)):
        return None
    offset = flat.get('nominal_mm_estimated',flat.get('offset_mm_estimated'))
    if not all(type(value) in (int,float) and isfinite(value) and value>0 for value in (arc_value,offset)):
        return None
    arc_text,offset_text = (format(value,'g').replace('.',',') for value in (arc_value,offset))
    note = (f'Торцевой вид: Ø{arc_text} относится к наружной дуге фланца. '
            f'Прямая кромка расположена примерно в {offset_text} мм от оси.')
    gaps[0].update(box=flat['view_box'],question=note+' Как замыкается наружный контур фланца между дугой и прямой кромкой?')
    diameter.pop('value',None)
    diameter['note'] = note+' Для построения нужен полный контур.'
    requirements[0].pop('expected_value',None)
    requirements[0].update(box=flat['view_box'],description='Полный наружный контур фланца. '+note)
    return feature['id']


def reclassify_mounting_facts(record, draft, end_view, pattern):
    source = record.get('source',{}).get('sha256')
    preliminary = record.get('preliminary_draft') or {}
    if (not source or not end_view or record['body'].get('features') or
            preliminary.get('source_sha256')!=source):
        return []
    pitch = pattern.get('diameter_label_evidence') or {}
    mounting = pattern.get('mounting_diameter_evidence') or {}
    if pitch.get('source_sha256')!=source:
        return []
    prior = {row['id']:row for row in preliminary.get('draft',{}).get('features',())}
    candidate_ids = set(record['body']['candidate_ids'])
    ocr = {row['id']:row for row in record.get('ocr',{}).get('candidates',())}
    passport = draft['passport']
    updates = []
    roles = [(False,pitch['ocr_candidate_id'],pitch['nominal_mm_candidate'],
              pitch['nominal_mm_candidate'],len(pattern['holes_observed']))]
    if mounting.get('source_sha256')==source:
        value = mounting['nominal_mm_candidate']
        roles.append((True,mounting['misread_candidate_id'],round(value*10),value,mounting['hole_count_observed']))

    for decimal,cid,old_value,value,observations in roles:
        raw = ocr.get(cid)
        if cid not in candidate_ids or not raw or observations<2:
            continue
        candidates = [feature for feature in draft['features'] if set(feature['required'])=={'diameter','position'}
                      and re.fullmatch(r'поперечный канал\s*[ØФф⌀]\s*'+format(old_value,'g'),
                                       feature['label'].casefold(),re.I)
                      and feature['parameters'].get('diameter',{}).get('locator')==cid]
        if len(candidates)!=1:
            continue
        feature, = candidates
        identifier = feature['id']
        previous = prior.get(identifier,{})
        diameter,placement = (feature['parameters'].get(key,{}) for key in ('diameter','position'))
        old_diameter = previous.get('parameters',{}).get('diameter',{})
        if (previous.get('label')!=feature['label'] or diameter.get('value')!=old_value
                or old_diameter.get('value')!=old_value or old_diameter.get('locator')!=cid
                or set(feature['parameters'])!={'diameter','position'}
                or any(entry.get('status')!='estimated' or entry.get('source')!='ocr'
                       for entry in (diameter,placement))):
            continue
        steps = [row for row in passport['steps'] if identifier in row['feature_ids']]
        if not steps or any(row['feature_ids']!=[identifier] for row in steps):
            continue
        requirements = []
        for entry in (diameter,placement):
            rows = [row for row in passport['source_requirements'] if row['id'] in entry.get('requirement_ids',())]
            if len(rows)!=1 or rows[0]['feature_id']!=identifier:
                break
            requirements.append(rows[0])
        if len(requirements)!=2 or requirements[0] is requirements[1] or requirements[0].get('expected_value')!=old_value:
            continue
        if any(row is not diameter and (row.get('locator')==cid or cid in row.get('candidate_ids',()))
               for item in draft['features'] if item is not feature for row in item['parameters'].values()):
            continue

        end_box = pattern['view_box']
        diameter_box = mounting['focused_box'] if decimal else pitch['label_box']
        diameter_key = 'diameter' if decimal else 'pitch_diameter'
        diameter_note = ('Диаметр отверстий по повторно прочитанной надписи и выносным линиям разреза.'
                         if decimal else 'Диаметр делительной окружности по надписи и центрам крепёжных отверстий.')
        label = f'Крепёжные отверстия Ø{value:g}'.replace('.',',') if decimal else 'Делительная окружность крепежа'
        diameter_entry = {'status':'confirmed','source':'drawing','value':value,'unit':'mm','quantity':'length',
                          'source_box':diameter_box,'locator':('mounting_decimal:' if decimal else 'mounting_pitch:')+cid,
                          'requirement_ids':[requirements[0]['id']],'note':diameter_note}
        if not decimal:
            diameter_entry['candidate_ids'] = [cid]
        counter_id = requirements[1]['id']
        if decimal:
            counter_id = counter_id+'.count'
            if any(row['id']==counter_id for row in passport['source_requirements']):
                continue
        parameters = {diameter_key:diameter_entry, 'observed_hole_count':{
            'status':'derived','source':'drawing','quantity':'other','value':observations,'source_box':end_box,
            'note':'Число отдельных окружностей, обнаруженных на торцевом виде.',
            'requirement_ids':[counter_id]}}
        requirements[0].update(expected_value=value,box=diameter_box,description=diameter_note)
        count_requirement = {'id':counter_id,'feature_id':identifier,'expected_value':observations,
                             'box':end_box,'description':'Число наблюдаемых окружностей на торцевом виде.'}
        if decimal:
            parameters['placement'] = {'status':'estimated','source_box':end_box,
                'note':'Требуется связать наблюдаемые центры с базой модели.',
                'requirement_ids':[requirements[1]['id']]}
            requirements[1].pop('expected_value',None)
            requirements[1].update(box=end_box,description='Положение отверстий относительно базы модели.')
            passport['source_requirements'].append(count_requirement)
        else:
            requirements[1].update(count_requirement)
        feature.update(label=label, required=list(parameters), parameters=parameters,
            view_ids=list(dict.fromkeys([end_view,*feature['view_ids']])) if decimal else [end_view])
        first = steps[0]
        first.update(operation='Сверить крепёж по торцевому виду.',
                     check='Сравнить подтверждённый размер и наблюдаемые центры.')
        passport['steps'] = [step for step in passport['steps'] if step is first or step not in steps]
        old_name = 'ø'+format(old_value,'g')
        passport['gaps'] = [gap for gap in passport['gaps'] if not
            re.match(r'^(?:осевое|точное) положение канала '+re.escape(old_name)+r' не подтверждено(?:[.;]|$)',
                     gap['question'].casefold())]
        if decimal:
            passport['gaps'].append({'box':end_box,'question':f'Как привязать центры отверстий {label.split()[-1]} к базе модели?'})
        updates.append(identifier)
    return updates
