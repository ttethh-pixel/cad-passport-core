"""Offline supplementary diagnostic. Run after score.py in each panel directory.

For every distinct reference pocket, sample a 4 x 4 grid on the floor's
bounding rectangle. Keep points on the trimmed face only. Cast outward
along the normal. This tests line of sight, not cutter clearance. Thin or
concave floors can miss every sample. An obstruction can be a tangent or
an island. Neither visibility nor occlusion proves the manufacturing route.
No scores, features or matches are modified. No drawing or model I/O.
"""
import csv
import hashlib
import json
import os
from itertools import product
from pathlib import Path

import cadquery as cq
from features import AXES, _intersections

TOL = 1e-4  # mm, above the rounding in the serialized feature descriptors
GRID = (-.3, -.1, .1, .3)
COLUMNS = ('id', 'feature_index', 'axis', 'side', 'depth_mm',
           'sampled', 'valid', 'visible', 'blocked', 'status')


def sample(solid, item):
    """Only accept a uniquely matched planar floor at the saved location."""
    k = AXES.index(item['axis'])
    sign = 1 if item['side'] == 'max' else -1
    origin = solid.BoundingBox().center.toTuple()
    center = [a+b for a, b in zip(origin, item['center_mm'])]
    center[k] -= sign * item['depth_mm'] / 2
    axes = [j for j in range(3) if j != k]
    floors = []
    for face in solid.Faces():
        if face.geomType() != 'PLANE' or sign * face.normalAt().toTuple()[k] < 1 - 1e-10:
            continue
        wire = face.outerWire()
        box = wire.BoundingBox()
        if abs(wire.Length() - item['perimeter_mm']) > TOL:
            continue
        if any(abs(a-b) > TOL for a,b in zip(center, box.center.toTuple())):
            continue
        if any(abs(a-b) > TOL for a,b in zip(item['size_mm'], (box.xlen,box.ylen,box.zlen))):
            continue
        floors.append(face)

    valid = visible = 0
    if len(floors) == 1:
        for offsets in product(GRID, repeat=2):
            point = center.copy()
            for j, delta in zip(axes, offsets):
                point[j] += delta * item['size_mm'][j]
            vertex = cq.Vertex.makeVertex(*point)
            if floors[0].distance(vertex) > TOL:
                continue
            if any(edge.distance(vertex) <= TOL for edge in floors[0].Edges()):
                continue
            hits = [sign*(z - point[k]) for z in _intersections(solid, point, k)]
            if not any(abs(z) <= TOL for z in hits):
                continue
            valid += 1
            visible += int(not any(z > TOL for z in hits))
    status = ('unresolved' if valid == 0 else 'occluded' if visible == 0 else
              'visible' if visible == valid else 'mixed')
    return dict(sampled=len(GRID)**2, valid=valid, visible=visible,
                blocked=valid-visible, status=status)


def run(results=Path('results')):
    """Use each STEP once, even when score.py ran several scenarios."""
    library = Path(os.environ.get('CAD_PACKAGES', 'CAD-Packages'))
    hashes, refs, rows = {}, {}, []
    with (results/'1.10.7.csv').open(encoding='utf8') as src:
        for record in csv.DictReader(src):
            i = int(record['id'])
            digest = record['reference_sha256']
            if hashes.setdefault(i,digest) != digest:
                raise ValueError(f'Conflicting reference SHA-256 for {i}')
    source = results/'1.10.7-features.json'
    for record in json.loads(source.read_text(encoding='utf8')):
        i, ref = int(record['id']), record['reference']
        if refs.setdefault(i,ref) != ref:
            raise ValueError(f'Conflicting reference features for {i}')
    if not refs or refs.keys() != hashes.keys():
        raise ValueError('Run score.py on this panel first')
    for i, ref in refs.items():
        pockets = [(n,f) for n,f in enumerate(ref) if f['kind'] == 'pocket']
        if not pockets:
            continue
        path = library/str(i)/'reference.step'
        if hashlib.sha256(path.read_bytes()).hexdigest() != hashes[i]:
            raise ValueError(f'Reference STEP has changed for {i}')
        solid, = cq.importers.importStep(str(path)).val().Solids()
        for index, item in pockets:
            row = dict(id=i, feature_index=index, axis=item['axis'], side=item['side'],
                       depth_mm=item['depth_mm'], **sample(solid,item))
            rows.append(row)
            print(i, index, row['status'], f"{row['visible']}/{row['valid']}")
    with (results/'1.10.7-accessibility.csv').open('w',newline='',encoding='utf8') as out:
        writer = csv.DictWriter(out,fieldnames=COLUMNS,lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)


if __name__ == '__main__':
    run()
