"""Unreviewed geometry and label candidates from exact raster stroke endpoints."""

from collections import defaultdict
from hashlib import blake2s
from itertools import combinations
from math import hypot, isfinite
import re

from drawing_view_regions import DRAWING_VIEW_ROLES


_MAX_VIEWS = 6
_MAX_LINES = 10
_MAX_JUNCTIONS = 6
_MAX_RECTANGLES = 2
_MAX_STEPS = 3
_MAX_LABELS = 4
_PIXEL_GAP = 2


def _rows(value):
    return value if isinstance(value, (list, tuple)) else ()


def _id(prefix, *parts):
    return prefix + blake2s(repr(parts).encode('utf-8'), digest_size=8).hexdigest()


def _box(value, *, integer=True):
    if len(_rows(value)) != 4:
        return None
    if any(type(v) is not int and (integer or type(v) is not float or not isfinite(v))
           for v in value):
        return None
    x, y, width, height = value
    return tuple(value) if min(x, y) >= 0 and min(width, height) > 0 else None


def _within(outer, inner):
    x, y, w, h = outer
    a, b, c, d = inner
    return x <= a and y <= b and a + c <= x + w and b + d <= y + h


def _point_inside(box, point):
    x, y, w, h = box
    a, b = point
    return x <= a < x + w and y <= b < y + h


def _lines(box, crops):
    by_axis = (set(), set())
    for crop in _rows(crops):
        crop_box = _box(crop.get('box')) if isinstance(crop, dict) else None
        if not crop_box or not _within(box, crop_box):
            continue
        for axis, key in enumerate(('horizontal', 'vertical')):
            for line in _rows(crop.get(key)):
                if len(_rows(line)) != 4 or any(type(v) is not int for v in line):
                    continue
                first, last = sorted((tuple(line[:2]), tuple(line[2:])))
                if (first != last and first[1 - axis] == last[1 - axis]
                        and _point_inside(crop_box, first) and _point_inside(crop_box, last)):
                    by_axis[axis].add((*first, *last))
    return tuple(sorted(lines, key=lambda line: (-_length(line, axis), line))[:_MAX_LINES]
                 for axis, lines in enumerate(by_axis))


def _length(line, axis):
    return line[axis + 2] - line[axis]


def _near_end(coordinate, line, axis):
    return min(abs(coordinate - line[axis]), abs(coordinate - line[axis + 2])) <= _PIXEL_GAP


def _junctions(horizontal, vertical):
    for h in horizontal:
        for v in vertical:
            x, y = v[0], h[1]
            if not (h[0] - _PIXEL_GAP <= x <= h[2] + _PIXEL_GAP
                    and v[1] - _PIXEL_GAP <= y <= v[3] + _PIXEL_GAP):
                continue
            ends = int(_near_end(x, h, 0)) + int(_near_end(y, v, 1))
            yield h, v, (x, y), ('cross', 'tee', 'corner')[ends]


def _rectangles(horizontal, vertical, corners):
    found = []
    for top, bottom in combinations(sorted(horizontal, key=lambda line: (line[1], line)), 2):
        for left, right in combinations(sorted(vertical), 2):
            if min(bottom[1] - top[1], right[0] - left[0]) <= 2 * _PIXEL_GAP:
                continue
            pairs = ((top, left), (top, right), (bottom, right), (bottom, left))
            if all(pair in corners for pair in pairs):
                found.append(((top, right, bottom, left), tuple(corners[pair] for pair in pairs)))
    return found


def _open_steps(joins, axis):
    found = []
    for middle, side_junctions in joins.items():
        for (first, start), (last, end) in combinations(side_junctions, 2):
            if start[axis] > end[axis]:
                first, last, start, end = last, first, end, start
            if (end[axis] - start[axis] <= 2 * _PIXEL_GAP
                    or abs(start[axis] - middle[axis]) > _PIXEL_GAP
                    or abs(end[axis] - middle[axis + 2]) > _PIXEL_GAP):
                continue
            across = 1 - axis
            first_tip = max((first[:2], first[2:]), key=lambda p: abs(p[across] - start[across]))
            last_tip = max((last[:2], last[2:]), key=lambda p: abs(p[across] - end[across]))
            if ((first_tip[across] - start[across]) * (last_tip[across] - end[across])) >= 0:
                continue
            lines, points = (first, middle, last), (first_tip, start, end, last_tip)
            found.append((lines, points))
    return found


def _label_links(ocr, joins, axes, view_id, anchor_ids):
    ranked = []
    for candidate in _rows(ocr):
        box = _box(candidate.get('box'), integer=False) if isinstance(candidate, dict) else None
        identifier = candidate.get('id') if box else None
        if not isinstance(identifier, str) or not 0 < len(identifier) <= 32:
            continue
        x, y, w, h = box
        center = (x + w / 2, y + h / 2)
        for axis, lines in enumerate(axes):
            across = 1 - axis
            for line in lines:
                length = _length(line, axis)
                distance = abs(center[across] - line[across])
                if length < 12 or not line[axis] <= center[axis] <= line[axis + 2]:
                    continue
                if distance > min(24, max(8, length / 4)):
                    continue
                ends = [next((other for other, point in joins[line]
                              if abs(point[axis] - line[axis + 2 * end]) <= _PIXEL_GAP), None)
                        for end in range(2)]
                if not all(ends) or ends[0] == ends[1]:
                    continue
                support = [anchor_ids[stroke] for stroke in (line, *ends)]
                link = {'id': _id('d', view_id, identifier, *support), 'view_id': view_id,
                        'candidate_id': identifier, 'source_box': list(box), 'anchor_ids': support,
                        'relation': 'label_near_two_ended_stroke', 'reviewed': False}
                ranked.append((distance, -length, identifier, support, link))
    result = []
    assigned = set()
    for _, _, candidate_id, _, link in sorted(ranked, key=lambda item: item[:4]):
        if candidate_id not in assigned:
            assigned.add(candidate_id)
            result.append(link)
            if len(result) == _MAX_LABELS:
                break
    return result


def _view_evidence(view, box, regions, strokes, ocr):
    view_id = _id('v', box, *sorted(regions))
    axes = _lines(box, strokes)
    anchor_ids = {line: _id('s', view_id, line) for axis_lines in axes for line in axis_lines}
    junctions = list(_junctions(*axes))
    corners = {(h, v): p for h, v, p, kind in junctions if kind == 'corner'}
    corner_joins = defaultdict(list)
    all_joins = defaultdict(list)
    for h, v, p, kind in junctions:
        for first, last in ((h, v), (v, h)):
            all_joins[first].append((last, p))
            if kind == 'corner':
                corner_joins[first].append((last, p))

    observations = []

    def add(kind, lines, points, **details):
        anchor_refs = [anchor_ids[line] for line in lines]
        observations.append({'id': _id('g', view_id, kind, *sorted(anchor_refs)), 'view_id': view_id,
                             'kind': kind, 'anchor_ids': anchor_refs, 'points_px': [list(p) for p in points],
                             'reviewed': False, **details})

    rectangles = _rectangles(*axes, corners)
    for lines, points in rectangles[:_MAX_RECTANGLES]:
        add('rectangle', lines, points)
    steps = [step for axis, lines in enumerate(axes)
             for step in _open_steps({line: corner_joins[line] for line in lines}, axis)]
    for lines, points in steps[:_MAX_STEPS]:
        add('open_step', lines, points)
    prioritized = sorted(junctions, key=lambda row: (row[3] != 'corner', row[2], row[0], row[1]))
    for h, v, p, kind in prioritized[:_MAX_JUNCTIONS]:
        add('junction', (h, v), (p,), junction_kind=kind)

    labels = _label_links(ocr, all_joins, axes, view_id, anchor_ids)
    used = {identifier for item in (*observations, *labels) for identifier in item['anchor_ids']}
    anchors = [{'id': identifier, 'view_id': view_id, 'segment_px': list(line)}
               for line, identifier in anchor_ids.items() if identifier in used]
    source_view = {'id': view_id, 'role': view['role'], 'region_ids': list(regions), 'box': list(box),
                   'reviewed': False}
    return source_view, anchors, observations, labels


def drawing_feature_evidence(views, strokes, ocr_candidates):
    """Propose bounded stroke patterns and OCR associations without confirming geometry."""
    result = {'views': [], 'anchors': [], 'observations': [], 'ocr_links': []}
    seen = set()
    for view in _rows(views):
        box = _box(view.get('box')) if isinstance(view, dict) else None
        if not box or box in seen or view.get('role') not in DRAWING_VIEW_ROLES:
            continue
        regions = _rows(view.get('region_ids'))
        if not 1 <= len(regions) <= 3 or any(not isinstance(k, str) or not 0 < len(k) <= 32 for k in regions):
            continue
        seen.add(box)
        source, anchors, observations, labels = _view_evidence(view, box, regions, strokes, ocr_candidates)
        result['views'].append(source)
        result['anchors'].extend(anchors)
        result['observations'].extend(observations)
        result['ocr_links'].extend(labels)
        if len(result['views']) == _MAX_VIEWS:
            break
    return result
def drawing_circle_evidence(crops, ocr):
    """Summarize raster observations and nearby explicit diameter labels."""
    groups = []
    for crop in _rows(crops):
        box = _box(crop.get('box')) if isinstance(crop, dict) else None
        if not box:
            continue
        for row in _rows(crop.get('circles')):
            if not isinstance(row, dict):
                continue
            center, radius = row.get('center_px'), row.get('radius_px')
            if (len(_rows(center))!=2 or
                    any(type(value) not in (int,float) or not isfinite(value) for value in (*center,radius))
                    or radius<=0 or not _point_inside(box,center)):
                continue
            group = next((item for item in groups if hypot(*(a-b for a,b in zip(item[0],center)))<=4),None)
            if group is None:
                groups.append((tuple(center),[radius]))
            elif not any(abs(radius-prior)<=3 for prior in group[1]):
                group[1].append(radius)

    candidates = _rows(ocr.get('candidates')) if isinstance(ocr,dict) else ()
    labels = []
    for row in candidates:
        box = _box(row.get('box'),integer=False) if isinstance(row,dict) else None
        if not box or not isinstance(row.get('id'),str) or not isinstance(row.get('text'),str):
            continue
        if re.search(r'[Ø⌀ФΦ]\s*\d',row['text'], re.IGNORECASE):
            labels.append((row['id'], (box[0]+box[2]/2,box[1]+box[3]/2)))
    result=[]
    for center,radii in sorted(groups,key=lambda item:(-len(item[1]),-max(item[1]),item[0]))[:9]:
        nearby = [(abs(hypot(*(a-b for a,b in zip(center,point)))-max(radii)),identifier)
                  for identifier,point in labels]
        identifiers = [identifier for distance,identifier in sorted(nearby)[:2] if distance<=30]
        result.append({'center_px':[round(value,1) for value in center],
                       'radii_px':sorted(round(value,1) for value in radii)[:4],
                       **({'nearby_ocr_ids':identifiers} if identifiers else {})})
    return result


def drawing_draft_evidence(views, strokes, ocr):
    """Limit recovery input while retaining original candidate identities and review status."""
    source_ocr = ocr if isinstance(ocr, dict) else {}
    candidates = _rows(source_ocr.get('candidates'))
    evidence = drawing_feature_evidence(views, strokes, candidates)
    traces = [row for row in evidence['observations'] if row['kind'] in ('rectangle', 'open_step')]
    if not traces:
        return {}
    roles = {row['id']: row['role'] for row in evidence['views']}
    anchors = {anchor for row in traces for anchor in row['anchor_ids']}
    links = [row for row in evidence['ocr_links'] if set(row['anchor_ids']) & anchors]
    retained = {row['candidate_id'] for row in links}
    return {
        'raster_feature_evidence': [
            {'view_role': roles[row['view_id']], 'kind': row['kind'],
             'points_px': row['points_px'], 'reviewed': False}
            for row in traces
        ],
        'ocr': {
            'candidates': [row for row in candidates if isinstance(row, dict) and row.get('id') in retained],
            'scoped_to_traces': True,
            'original_candidate_count': len(candidates),
        },
    }
