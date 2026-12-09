"""Bind the thickness of a hatched axial web to two dimensioned stations."""

import re


def web_thickness_proof(chain, web, stations, regions, candidates):
    from drawing_scale import lower_section_length_bars

    role = chain.get('role_review') or {}
    source = role.get('source_sha256')
    if not source or role.get('geometry_role') != 'axial_section' or stations.get('conflicts'):
        return None
    if len(regions) != 1 or regions[0].get('truncated'):
        return None
    left, right = web['boundary_lines_px']
    datum = max(chain['dimensions'], key=lambda row: row['nominal_mm_candidate'])
    face = datum['bar_px'][2]
    anchors = [row for row in stations['stations'] if any(abs(x-left[0]) <= 2 for x in row['x_candidates_px'])]
    if len(anchors) != 1:
        return None
    bars = [row for row in lower_section_length_bars(chain, regions, candidates)
            if abs(row['bar_px'][0]-right[0]) <= 2 and abs(row['bar_px'][2]-face) <= 2
            and right[1]+12 <= row['bar_px'][1] <= right[3]-12]
    if len(bars) != 1:
        return None
    bar, = bars
    before = anchors[0]['z_mm_from_left']
    after = round(datum['nominal_mm_candidate']-bar['nominal_mm_candidate'], 6)
    thickness = round(after-before, 6)
    if not 0 < thickness or abs(thickness-web['spacing_mm_estimated']) > .35:
        return None
    # The raster location must agree with the stations independently of the web's apparent thickness.
    scale = chain['px_per_mm_estimated']
    if any(abs((face-x)-(datum['nominal_mm_candidate']-z)*scale)>2.5
           for x,z in ((left[0],before),(right[0],after))):
        return None
    return {'source_sha256':source, 'view_id':role['view_id'], 'thickness_mm':thickness,
            'stations_mm':[before,after], 'left_station_candidate_ids':anchors[0]['candidate_ids'],
            'right_dimension':bar, 'section_estimate_mm':web['spacing_mm_estimated'],
            'boundary_box':[left[0],max(left[1],right[1]),right[0]-left[0],
                            min(left[3],right[3])-max(left[1],right[1])]}


def confirm_web_thickness(record, draft, proof):
    source = record.get('source',{}).get('sha256')
    prior = record.get('preliminary_draft') or {}
    if not proof or not source or proof['source_sha256'] != source or prior.get('source_sha256') != source:
        return None
    passport = draft['passport']
    view = proof['view_id']
    role = (record.get('section_evidence') or {}).get('role_review') or {}
    if (role.get('source_sha256')!=source or role.get('geometry_role')!='axial_section'
            or role.get('view_id')!=view or sum(row['id']==view and row['kind']=='section'
                and row.get('box')==role.get('box') for row in passport['views'])!=1):
        return None
    matches = [row for row in draft['features'] if view in row['view_ids'] and row['required']==['thickness']
               and re.fullmatch(r'(?:осевая |центральная )?перемычка',row['label'].strip(),re.I)]
    if len(matches)!=1:
        return None
    feature, = matches
    value = feature['parameters'].get('thickness') or {}
    if (value.get('status'), value.get('unit'), value.get('source'), value.get('value')) != (
            'estimated','mm','section_web_candidate',proof['section_estimate_mm']):
        return None
    older = [row['parameters'].get('thickness',{}) for row in prior.get('draft',{}).get('features',())
             if row['id']==feature['id'] and row['label']==feature['label'] and view in row['view_ids']]
    if len(older)!=1 or any(older[0].get(key)!=value.get(key) for key in ('value','unit','source','status')):
        return None
    linked = [row for row in passport['source_requirements'] if row['id'] in value.get('requirement_ids',())]
    if len(linked)!=1 or linked[0]['feature_id']!=feature['id'] or linked[0].get('expected_value')!=value['value']:
        return None
    requirement, = linked
    box = requirement.get('box')
    note = 'Толщина вычислена по разности осевых отметок на границах штрихованной перемычки.'
    value.update(status='derived',source='drawing',value=proof['thickness_mm'],locator='section_web_stations',
                 source_box=proof['boundary_box'],note=note)
    value.pop('confidence',None)
    value.pop('candidate_ids',None)
    requirement.update(expected_value=value['value'],box=value['source_box'],description=note)
    passport['gaps'] = [gap for gap in passport['gaps'] if not (
        gap.get('box')==box and re.fullmatch(r'(?:фактическая |номинальная )?толщина перемычки не подтверждена',
                                             gap['question'].strip(' ?.').casefold()))]
    return f"{feature['id']}.thickness"
