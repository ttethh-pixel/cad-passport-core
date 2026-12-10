from copy import deepcopy
import math
import re


GEOMETRY_VIEWS = ('view', 'section', 'detail')
_LINEAR_EXTENT = re.compile(r'^(?:length|width|height|thickness|depth)(?:_mm)?$')
_NUMBER = re.compile(r'^\s*(\d+(?:[.,]\d+)?)\s*(?:мм|mm)?\s*$', re.I)

VIEW_REVIEW_SCHEMA = {
    'name': 'drawing_passport_view_review', 'strict': True,
    'schema': {'type': 'object', 'additionalProperties': False, 'required': ['views'], 'properties': {
        'views': {'type': 'array', 'maxItems': 6, 'items': {
            'type': 'object', 'additionalProperties': False, 'required': ['id', 'label', 'kind'],
            'properties': {'id': {'type': 'string'}, 'label': {'type': 'string', 'maxLength': 80},
                           'kind': {'type': 'string', 'enum': list(GEOMETRY_VIEWS)}},
        }},
    }},
}


def _contains(box, inner):
    x, y, w, h = box
    a, b, u, v = inner
    return x <= a and y <= b and a+u <= x+w and b+v <= y+h


def review_views(record):
    body = record['body']
    attached = {view_id for feature in body['features'] for view_id in feature.get('view_ids', ())}
    return [row for row in body['passport']['views']
            if row['id'] in attached and row['kind'] in GEOMETRY_VIEWS][:6]


def _bars(region, horizontal, direction):
    lines = region['horizontal' if horizontal else 'vertical']
    extensions = region['vertical' if horizontal else 'horizontal']
    along, across = (0, 1) if horizontal else (1, 0)
    for line in lines:
        a, b = sorted((line[along], line[2+along]))
        level = line[across]
        if b-a < 20:
            continue
        if all(any(abs(ext[along]-end) <= 2 and
                   -2 <= max(direction*(ext[across]-level), direction*(ext[2+across]-level)) <= 16 and
                   min(direction*(ext[across]-level), direction*(ext[2+across]-level)) <= -15
                   for ext in extensions) for end in (a, b)):
            yield a, b, level


def _extent_anchor(region, mark, read, nominal):
    x, y, w, h = mark
    matches = set()
    for horizontal, direction in ((True,-1),(True,1),(False,-1),(False,1)):
        # Text and extension overrun sit on opposite sides of a dimension bar.
        along, cross, text_w, text_h = (x, y, w, h) if horizontal else (y, x, h, w)
        bars = list(_bars(region, horizontal, -direction))
        refs = [bar for bar in bars if bar[0] <= along and along+text_w <= bar[1]
                and abs((bar[0]+bar[1])/2-along-text_w/2) <= max(8, text_w)
                and 0 <= direction*(cross+text_h/2-bar[2]) <= max(24, 2*text_h)]
        if len(refs)!=1:
            continue
        a, b, level = refs[0]
        for left, right, other in bars:
            if left > a+2 or right < b-2 or direction*(level-other)<=0:
                continue
            ratio = read*(right-left)/(b-a)
            if not math.isclose(nominal, ratio, rel_tol=.003, abs_tol=.05):
                continue
            rx, ry, rw, rh = region['box']
            pad = max(12, text_h+6)
            if horizontal:
                top = max(ry, other-pad)
                box = (left, top, right-left+1, min(ry+rh, other+1)-top)
            else:
                box = (other, left, min(rx+rw, other+pad)-other, right-left+1)
            if min(box[2:])>0 and _contains(region['box'],box):
                matches.add((box, b-a, right-left))
    return next(iter(matches)) if len(matches)==1 else None


def apply_review(record, strokes, review):
    body = deepcopy(record['body'])
    passport = body['passport']
    features = {row['id']:row for row in body['features']}
    views = {row['id']:row for row in passport['views']}
    ocr = {row['id']:row for row in (record.get('ocr') or {}).get('candidates', ())}
    by_region = {tuple(row['box']):row for row in strokes}
    requirements = {item['id']:item for item in passport.get('source_requirements', ())}
    changes = False
    for issue in (record.get('audit') or {}).get('issues', ()):
        if issue.get('code')!='OCR_VALUE_MISMATCH':
            continue
        feature = features.get(issue.get('feature_id'))
        key = issue.get('parameter') or ''
        entry = (feature or {}).get('parameters', {}).get(key, {})
        mark = ocr.get(issue.get('candidate_id')) or {}
        match = _NUMBER.fullmatch(mark.get('text',''))
        nominal = entry.get('value')
        if (not _LINEAR_EXTENT.fullmatch(key) or not match or entry.get('unit')!='mm'
                or type(nominal) not in (float,int) or not math.isfinite(nominal) or nominal<=0):
            continue
        reading = float(match[1].replace(',','.'))
        box = mark.get('box')
        if not isinstance(box,list) or len(box)!=4 or reading<=0 or reading==nominal:
            continue
        owners = [view for view in views.values() if view.get('reviewed') and view['kind'] in GEOMETRY_VIEWS
                  and _contains(view['box'],box)]
        if len(owners)!=1 or owners[0]['id'] not in feature['view_ids']:
            continue
        view = owners[0]
        region = by_region.get(tuple(view['box']))
        anchor = _extent_anchor(region,box,reading,nominal) if region else None
        if anchor is None:
            continue
        bounds, reference_span, full_span = anchor
        entry.pop('candidate_ids',None)
        entry.pop('confidence',None)
        entry.update(status='derived', source='drawing_dimension_bars', locator=view['id'],
                     source_box=list(bounds), note=f'{reading:g} × {full_span}/{reference_span} = {nominal:g} мм; две линии с выносными на одном виде.')
        for req_id in entry.get('requirement_ids',()):
            item = requirements.get(req_id)
            if item and item.get('feature_id')==feature['id'] and item.get('expected_value')==nominal:
                item['box']=list(bounds)
        changes = True

    allowed_views = {row['id'] for row in review_views(record)}
    rows = review.get('views') if isinstance(review,dict) else None
    named = {}
    for row in rows if isinstance(rows,list) and len(rows)<=6 else ():
        if (not isinstance(row,dict) or row.keys()!={'id','kind','label'}
                or not isinstance(row['id'],str) or row['id'] not in allowed_views or row['id'] in named
                or row['kind'] not in GEOMETRY_VIEWS or not isinstance(row['label'],str)
                or not 1<=len(row['label'].strip())<=80):
            named.clear()
            break
        named[row['id']] = row
    for identifier, row in named.items():
        view=views[identifier]
        if (view['label'],view['kind'])!=(row['label'].strip(),row['kind']):
            view.update(label=row['label'].strip(),kind=row['kind'])
            changes=True
    if not changes:
        return None
    return {**body,'drawing_id':record['drawing_id'],'expected_revision':record['revision']}
