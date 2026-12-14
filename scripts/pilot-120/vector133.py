"""Offline diagnostic on landscape PDF regions already supplied to the MCP.
No inferred measurements are published to the server. No source PDF is copied.
"""
import csv
import hashlib
import itertools
import json
import math
import os
from pathlib import Path

import pymupdf as pdf

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / 'docs/results'


def candidates(lines, arrow, magnification):
    hits = {}
    for u, v in itertools.combinations(lines, 2):
        j = u[0]
        if v[0] != j or u[4] == v[4] or abs(u[5]-v[5]) > .05:
            continue
        d = abs(u[1]-v[1])
        if d < .1 or abs(d*magnification-arrow) > 2:
            continue
        a, b = max(u[2], v[2]), min(u[3], v[3])
        if b-a < 3*u[5]:
            continue
        low, high = sorted([u[1], v[1]])
        # Require two aligned shaft fragments on opposite sides of both witnesses.
        for left, right in itertools.permutations(lines, 2):
            if not left[0] == right[0] == 1-j or abs(left[1]-right[1]) > .05 or not a <= left[1] <= b:
                continue
            if left[3] >= low or right[2] <= high or abs((low-left[3])-(right[2]-high)) > u[5]:
                continue
            if max(low-left[3], right[2]-high) > 8*u[5]:
                continue
            hits[(j, low, high, left[1])] = (d*magnification, u[5]*magnification)
    return hits


def segments(paths, box, scale):
    x, y, w, h = box
    for k, path in enumerate(paths):
        if path['type'] != 's':
            continue
        for line in path['items']:
            if line[0] != 'l':
                continue
            u, v = [tuple(d*scale for d in q) for q in line[1:]]
            for j in [0, 1]:
                m = 1-j
                if abs(u[j]-v[j]) > .05 or not (x,y)[j] < u[j] < (x+w,y+h)[j]:
                    continue
                start, end = max(min(u[m],v[m]),(x,y)[m]), min(max(u[m],v[m]),(x+w,y+h)[m])
                if end-start > 5:
                    yield (j, round(u[j],3), round(start,2), round(end,2), k, path['width']*scale)


def scan(rows):
    for key in sorted(set(r['id'] for r in rows)):
        source = Path(os.environ['CAD_PACKAGES'])/key/'drawing'/'drawing.pdf'
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        with pdf.open(source) as doc:
            p = doc[0]
            assert not p.rotation and p.rect.width > p.rect.height
            scale = 3072/p.rect.width
            paths = p.get_drawings()
            for r in rows:
                if r['id'] != key or r['status'] != 'COVERED':
                    continue
                assert digest == r['pdf_sha256']
                box = [int(t) for t in r['source_box'].split()]
                lines = list(segments(paths, box, scale))
                assert len(lines) <= 100
                zoom = float(r['scale_x'])
                arrow = float(r['arrow_span_px'])
                found = candidates(lines, arrow, zoom)
                # Negative controls remove an entire direction, or corrupt the arrow gap.
                assert not candidates([l for l in lines if not l[0]], arrow, zoom)
                assert not candidates([l for l in lines if l[0]], arrow, zoom)
                bad = len(candidates(lines, arrow*2, zoom))
                yield r, found, scale, bad


def evaluate(samples):
    # The annotations are accessed only once all candidates have been recorded.
    truth = json.loads((HERE/'bindings.json').read_text(encoding='utf8'))
    panel = json.loads((HERE.parent/'pilot-1.10.8/regions.json').read_text(encoding='utf8'))
    yield ['id','label','reference','distinct','arrow_px','spacing_px','stroke_px','clearance_px','max_error_original_px','double_span_hits']
    for r, found, scale, bad in samples:
        row = [r['id'],r['label'],r['reference'],len(found),r['arrow_span_px']]
        if len(found) != 1:
            yield row + ['']*4 + [bad]
            continue
        (j, low, high, axis), (gap, stroke) = next(iter(found.items()))
        width = next(p['width'] for p in panel if str(p['id']) == r['id'])
        actual = [[q*width/3072 for q in ([axis,c] if j else [c,axis])] for c in (low,high)]
        target = next(t['ends'] for t in truth[r['id']] if str(t['n']) == r['reference'])
        error = min(max(math.dist(p, target[i^k]) for i,p in enumerate(actual)) for k in [0,1])
        yield row + [round(n,4) for n in (gap,stroke,gap-stroke,error)] + [bad]


if __name__ == '__main__':
    with (OUT/'detail-pdf133.csv').open(encoding='utf8') as f:
        samples = list(scan(list(csv.DictReader(f))))
    with (OUT/'vector133.csv').open('w',newline='',encoding='utf8') as f:
        csv.writer(f,lineterminator='\n').writerows(evaluate(samples))
