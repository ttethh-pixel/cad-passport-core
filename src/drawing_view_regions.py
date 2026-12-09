"""Build and validate unreviewed drawing-view proposals from source pixel evidence."""

import hashlib
import math


DRAWING_VIEW_ROLES = ('front', 'side', 'top', 'section', 'isometric', 'detail', 'other', 'unknown')
_MAX_REGIONS = 6
_MAX_OCR_PER_REGION = 4
_MAX_STROKES_PER_AXIS = 3


def _box(value, *, page=None, integers=False):
    if not isinstance(value, (list, tuple)) or len(value) != 4:
        return None
    for coordinate in value:
        if type(coordinate) is int:
            continue
        if integers or type(coordinate) is not float or not math.isfinite(coordinate):
            return None
    x, y, width, height = value
    if min(x, y) < 0 or min(width, height) <= 0:
        return None
    if page and (x + width > page[0] or y + height > page[1]):
        return None
    return tuple(value)


def _ocr_candidates(items, page):
    if not isinstance(items, (list, tuple)):
        return []
    candidates = []
    seen = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        identifier, text = item.get('id'), item.get('text')
        box = _box(item.get('box'), page=page)
        if (not isinstance(identifier, str) or not 0 < len(identifier) <= 32 or identifier in seen
                or not isinstance(text, str) or not box):
            continue
        excerpt = ' '.join(text[:80].split())[:40]
        if excerpt:
            candidates.append({'id': identifier, 'text': excerpt, 'box': list(box)})
            seen.add(identifier)
    return candidates


def _nearby_ocr(region, candidates):
    x, y, width, height = region
    padding = min(48, max(8, max(width, height) * .12))
    nearby = []
    for candidate in candidates:
        left, top, w, h = candidate['box']
        center_x, center_y = left + w / 2, top + h / 2
        gap_x = max(x - center_x, center_x - x - width, 0)
        gap_y = max(y - center_y, center_y - y - height, 0)
        if max(gap_x, gap_y) <= padding:
            nearby.append((gap_x ** 2 + gap_y ** 2, top, left, candidate['id'], candidate))
    nearby.sort(key=lambda entry: entry[:4])
    return [dict(candidate, box=candidate['box'].copy()) for *_, candidate in nearby[:_MAX_OCR_PER_REGION]]


def _stroke_lines(value, box, axis):
    if not isinstance(value, (list, tuple)):
        return []
    x, y, width, height = box
    valid = []
    for line in value:
        if (not isinstance(line, (list, tuple)) or len(line) != 4
                or any(type(coordinate) is not int for coordinate in line)):
            continue
        x1, y1, x2, y2 = line
        if not (x <= min(x1, x2) <= max(x1, x2) < x + width
                and y <= min(y1, y2) <= max(y1, y2) < y + height):
            continue
        if line[axis] == line[axis + 2] and line[1 - axis] != line[3 - axis]:
            valid.append(tuple(line))
    ordered = sorted(set(valid), key=lambda line: (
        -abs(line[1 - axis] - line[3 - axis]), line))
    return [list(line) for line in ordered[:_MAX_STROKES_PER_AXIS]]


def _stroke_evidence(strokes, page):
    if not isinstance(strokes, (list, tuple)):
        return {}
    result = {}
    for row in strokes:
        if not isinstance(row, dict):
            continue
        box = _box(row.get('box'), page=page, integers=True)
        if not box or box in result:
            continue
        lines = {'horizontal': _stroke_lines(row.get('horizontal'), box, 1),
                 'vertical': _stroke_lines(row.get('vertical'), box, 0)}
        diagonals = row.get('parallel_diagonal_runs')
        if (isinstance(diagonals,list) and len(diagonals)==2
                and all(type(value) is int and 0<=value<=200 for value in diagonals)):
            lines['parallel_diagonal_runs'] = diagonals.copy()
        if any(lines.values()):
            result[box] = lines
    return result


def drawing_region_candidates(record, strokes=None, *, circles=()):
    """Return up to six stable source boxes with nearby OCR and optional local strokes."""
    source = record.get('source') if isinstance(record, dict) else None
    if not isinstance(source, dict):
        return []
    page = source.get('width'), source.get('height')
    if any(type(value) is not int or value <= 0 for value in page):
        return []
    layout = source.get('layout_candidates')
    if not isinstance(layout, (list, tuple)):
        return []
    boxes = {_box(box, page=page, integers=True) for box in layout}
    boxes.discard(None)
    ordered = sorted(boxes, key=lambda box: (-box[2] * box[3], box[1], box[0], box))
    ocr = record.get('ocr')
    candidates = _ocr_candidates(ocr.get('candidates') if isinstance(ocr, dict) else None, page)
    strokes_by_box = _stroke_evidence(strokes, page)
    regions = []
    for box in ordered[:_MAX_REGIONS]:
        identifier = 'r' + hashlib.blake2s(str(box).encode('ascii'), digest_size=8).hexdigest()
        region = {'id': identifier, 'box': list(box), 'ocr': _nearby_ocr(box, candidates)}
        if box in strokes_by_box:
            region['strokes'] = strokes_by_box[box]
        x,y,width,height = box
        local_circles = []
        for circle in circles:
            cx,cy = circle['center_px']
            radii = circle['radii_px']
            radius = max(radii)
            if x <= cx-radius and cx+radius <= x+width and y <= cy-radius and cy+radius <= y+height:
                local_circles.append({'center_px':[cx,cy], 'radii_px':list(radii)})
                if len(local_circles)==5:
                    break
        if local_circles:
            region['circle_groups_px'] = local_circles
        regions.append(region)
    return regions


def persisted_section_hypothesis(record, regions):
    """Reuse a section proposal only on the exact saved source and region."""
    source = record.get('source') or {}
    preliminary = record.get('preliminary_draft') or {}
    section = record.get('section_evidence') or {}
    sha = source.get('sha256')
    if not sha or preliminary.get('source_sha256')!=sha or section.get('source_sha256')!=sha:
        return None
    page = source.get('width'),source.get('height')
    if any(type(dimension) is not int or dimension<=0 for dimension in page):
        return None
    box = _box(section.get('section_box'),page=page,integers=True)
    if not box or not section.get('paired_diameters'):
        return None
    views = (preliminary.get('draft') or {}).get('passport',{}).get('views',())
    saved = [view for view in views if view.get('kind')=='section' and view.get('reviewed') is False
             and _box(view.get('box'),page=page,integers=True)==box]
    matching = [region for region in regions if _box(region.get('box'),integers=True)==box]
    if len(saved)!=1 or len(matching)!=1 or not isinstance(saved[0].get('id'),str) or not saved[0]['id']:
        return None
    return {'role':'section','region_ids':[matching[0]['id']],'box':list(box),'reviewed':False,
            'passport_view_id':saved[0]['id'],'passport_view_label':saved[0]['label']}


def grouped_draft_views(hypotheses):
    """Keep saved view identities when layout analysis adds or reorders regions."""
    labels = {'front':'Главный вид','side':'Боковой вид','top':'Вид сверху',
              'section':'Разрез','detail':'Местный вид','isometric':'Аксонометрия'}
    kinds = {'section':'section','detail':'detail','isometric':'isometry'}
    taken = {view['passport_view_id'] for view in hypotheses if 'passport_view_id' in view}
    next_index = 1
    result = []
    for view in hypotheses:
        role = view['role']
        if role not in labels:
            continue
        identifier = view.get('passport_view_id')
        if not identifier:
            while f'view_{next_index}' in taken:
                next_index += 1
            identifier = f'view_{next_index}'
            taken.add(identifier)
        result.append({'i':identifier,'k':kinds.get(role,'view'),
                       'l':view.get('passport_view_label',labels[role]),'r':False,'b':view['box']})
    return result


def prefer_section_with_raster_support(views, regions):
    # Reorder conflicting hypotheses only when one entire orthogonal region has
    # strong hatch evidence and the competing section has a dominant end-view ring.
    if not views:
        return views
    evidence = {tuple(region['box']):region for region in regions}

    def rings(region):
        return any(len(group['radii_px'])>1 and max(group['radii_px'])>.20*min(region['box'][2:])
                   for group in region.get('circle_groups_px',()))

    def supported(region):
        x,y,width,height = region['box']
        strokes = region.get('strokes',{})
        a,b = sorted(strokes.get('parallel_diagonal_runs',[0,0]))
        return (b>=32 and a<=.45*b and not rings(region)
                and any(abs(line[2]-line[0])>=.35*width for line in strokes.get('horizontal',()))
                and any(abs(line[3]-line[1])>=.28*height for line in strokes.get('vertical',())))

    candidates = [(view,evidence.get(tuple(view['box']))) for view in views]
    if any(view['role']=='section' and view.get('passport_view_id') for view in views):
        return [{**view,'role':'unknown'} if view['role']=='section' and region and rings(region)
                and max(region.get('strokes',{}).get('parallel_diagonal_runs',[0]))<12 else view
                for view,region in candidates]
    strong = [view for view,region in candidates if region and supported(region)]
    if len(strong)!=1 or strong[0]['role'] not in ('front','side','top','unknown'):
        return views
    alternate = [view for view,region in candidates if view['role']=='section' and region and rings(region)
                 and max(region.get('strokes',{}).get('parallel_diagonal_runs',[0]))<12]
    if len(alternate)!=1 or sum(view['role']=='section' for view in views)!=1:
        return views
    return [{**view,'role':'section'} if view is strong[0] else
            {**view,'role':'unknown'} if view is alternate[0] else view for view in views]


def parse_drawing_region_roles(proposal, regions):
    """Validate the whole model response and derive view boxes from original regions."""
    if not isinstance(proposal, dict) or proposal.keys() != {'views'}:
        return None
    views = proposal['views']
    if (not isinstance(views, list) or not isinstance(regions, (list, tuple))
            or not 1 <= len(views) <= len(regions) <= _MAX_REGIONS):
        return None
    boxes = {}
    for region in regions:
        if not isinstance(region, dict):
            return None
        identifier = region.get('id')
        box = _box(region.get('box'), integers=True)
        if not isinstance(identifier, str) or not identifier or identifier in boxes or not box:
            return None
        boxes[identifier] = box

    assigned = set()
    result = []
    for view in views:
        if not isinstance(view, dict) or view.keys() != {'role', 'region_ids'}:
            return None
        role, identifiers = view['role'], view['region_ids']
        if (role not in DRAWING_VIEW_ROLES or not isinstance(identifiers, list)
                or not 1 <= len(identifiers) <= 3
                or any(not isinstance(key, str) or key not in boxes or key in assigned for key in identifiers)
                or len(set(identifiers)) != len(identifiers)):
            return None
        assigned.update(identifiers)
        original = [boxes[key] for key in identifiers]
        left = min(box[0] for box in original)
        top = min(box[1] for box in original)
        right = max(x + width for x, _, width, _ in original)
        bottom = max(y + height for _, y, _, height in original)
        result.append({'role': role, 'region_ids': identifiers.copy(),
                       'box': [left, top, right - left, bottom - top], 'reviewed': False})
    return result