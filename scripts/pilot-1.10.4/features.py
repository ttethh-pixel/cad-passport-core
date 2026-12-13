"""B-Rep feature audit. No drawing, model answer, catalogue or label input.

One item per contiguous full cylindrical stage. Split STEP seams are joined.
A through counterbore has two items. Opposite blind drills are separate.
The straight portion of a drill ends before its pointed tip. Breaks at the
outside end due to a chamfer/round are measured to the local exterior plane
when that transition reaches the part envelope. Through/blind uses visibility
along the centre line. Planar recesses use a closed floor and bosses a closed
raised inner wire on a support plane. Compare their span, area and perimeter.
This is not a general feature recognizer. Fillets, threads, cones, free-form,
partial cylindrical faces, sloping axes, open slots and overall planar outline
are not independently scored. Intersecting bores may defeat the axis test.
Coordinates are millimetres relative to each part's bounding box centre.

One signed axis permutation with determinant +1 for the whole part. Select
the rotation and one-to-one assignment with most matches, without rescaling.
Tolerance max(0.02 mm, 0.01%) per linear parameter, including square root of
area. Empty extractions have no evidence for an exact match. A failed build
is scored as an empty list. Check dimensions and volume separately.
"""
from collections import defaultdict
from itertools import permutations, product
from math import pi, sqrt
import cadquery as cq
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.BRepIntCurveSurface import BRepIntCurveSurface_Inter
from OCP.gp import gp_Lin, gp_Dir, gp_Pnt

EPS = 1e-5
AXES = 'XYZ'


def _bounds(shape):
    b = shape.BoundingBox()
    return ((b.xmin, b.xmax), (b.ymin, b.ymax), (b.zmin, b.zmax))


def _axis(v):
    return next((k for k, x in enumerate(v) if abs(abs(x) - 1) < 1e-10), None)


def _intersections(shape, p, axis):
    line = gp_Lin(gp_Pnt(*p), gp_Dir(*(int(k == axis) for k in range(3))))
    query = BRepIntCurveSurface_Inter()
    query.Init(shape.wrapped, line, 1e-7)
    while query.More():
        yield query.Pnt().Coord()[axis]
        query.Next()


def _exterior(pieces, neighbors, bounds, envelope, k, sign, start):
    """Follow a circular break or a sequence of chamfer and round to an end."""
    last = envelope[k][int(sign > 0)]
    pending = [(p, start) for p in pieces]
    seen = set(pieces)
    while pending:
        face, value = pending.pop()
        for edge in face.Edges():
            if edge.geomType() != 'CIRCLE':
                continue
            for adj in neighbors[edge]:
                if adj in seen or adj.geomType() not in ('TORUS','CONE'):
                    continue
                a,b = bounds[adj][k]
                if sign < 0:
                    a,b = b,a
                if abs(a-value) > EPS or sign*(b-value) <= EPS:
                    continue
                if abs(b-last) < EPS:
                    return last
                seen.add(adj)
                pending.append((adj,b))
    return start


def _cylinders(faces, neighbors, bounds, envelope, solid):
    # Group only concentric parts with the same orientation and radius.
    groups = defaultdict(list)
    for face in faces:
        if face.geomType() != 'CYLINDER':
            continue
        surf = BRepAdaptor_Surface(face.wrapped)
        cyl = surf.Cylinder()
        direction = cq.Vector(cyl.Axis().Direction())
        k = _axis(direction.toTuple())
        if k is None:
            continue
        u = (surf.FirstUParameter() + surf.LastUParameter()) / 2
        v = (surf.FirstVParameter() + surf.LastVParameter()) / 2
        p = cq.Vector(surf.Value(u, v))
        delta = p - cq.Vector(cyl.Location())
        inner = (delta - direction.multiply(delta.dot(direction))).dot(face.normalAt(p)) < 0
        xy = tuple(round(x, 6) if i != k else 0 for i, x in enumerate(cyl.Location().Coord()))
        groups[(inner, k, xy, round(cyl.Radius(), 6))].append(face)

    for (inner, k, xy, radius), members in groups.items():
        spans = []
        for face in sorted(members, key=lambda f: bounds[f][k]):
            a, b = bounds[face][k]
            if spans and a <= spans[-1][1] + EPS:
                spans[-1][1] = max(b, spans[-1][1])
                spans[-1][2].append(face)
            else:
                spans.append([a, b, [face]])
        for lo, hi, pieces in spans:
            # A single quarter-round or a half-cylinder at a slot end
            # must not count as an independent hole. Require a full wrap.
            if hi - lo <= EPS or radius <= EPS:
                continue
            if any(min(bounds[f][i][0] for f in pieces) > x - radius + EPS or
                   max(bounds[f][i][1] for f in pieces) < x + radius - EPS
                   for i, x in enumerate(xy) if i != k):
                continue
            if sum(f.Area() for f in pieces) < .80 * 2 * pi * radius * (hi - lo):
                continue
            lo = _exterior(pieces,neighbors,bounds,envelope,k,-1,lo)
            hi = _exterior(pieces,neighbors,bounds,envelope,k,1,hi)
            center = list(xy)
            center[k] = (lo + hi) / 2
            kind, side = 'outer', 'none'
            if inner:
                # Offset rays avoid the cone apex singularity in OCCT.
                stops = []
                for j in range(3):
                    probe = center.copy()
                    if j != k:
                        probe[j] += radius * .001
                    stops.extend(_intersections(solid, probe, k))
                below = any(z <= lo + EPS for z in stops)
                above = any(z >= hi - EPS for z in stops)
                if below and above:
                    kind, side = 'closed', 'none'
                elif below or above:
                    kind, side = 'blind', 'max' if below else 'min'
                else:
                    kind, side = 'through', 'both'
            yield dict(kind=kind, axis=AXES[k], side=side, center_mm=center,
                       diameter_mm=2*radius, depth_mm=hi-lo)


def _planar(faces, neighbors, bounds, solid):
    for face in faces:
        if face.geomType() != 'PLANE':
            continue
        normal = face.normalAt().toTuple()
        k = _axis(normal)
        if k is None:
            continue
        sign = 1 if normal[k] > 0 else -1
        base = face.Center().toTuple()[k]
        for wire, kind in [(face.outerWire(), 'pocket')] + [(w, 'boss') for w in face.innerWires()]:
            edges = wire.Edges()
            if not any(e.geomType() == 'LINE' for e in edges):
                continue
            # A floor or a boss support has walls on every edge, pointing
            # along the outward normal. Excludes open edges and side walls.
            rises = []
            for e in edges:
                wall = [q for q in neighbors[e] if not q.isSame(face)]
                if len(wall) != 1:
                    break
                offsets = [sign*(x-base) for x in bounds[wall[0]][k]]
                if min(offsets) < -EPS or max(offsets) <= EPS:
                    break
                rises.append(max(offsets))
            if len(rises) != len(edges):
                continue
            box = _bounds(wire)
            center = [(a+b)/2 for a,b in box]
            rise = max(rises)
            if kind == 'boss':
                # An upper fillet may end above the vertical side walls.
                exits = [sign*(v-base) for v in _intersections(solid, center, k)
                         if sign*(v-base) >= rise - EPS]
                if exits:
                    rise = min(exits)
            center[k] = base + sign*rise/2
            yield dict(kind=kind, axis=AXES[k], side='max' if sign > 0 else 'min',
                       center_mm=center, depth_mm=rise, size_mm=[b-a for a,b in box],
                       area_mm2=cq.Face.makeFromWires(wire).Area(), perimeter_mm=wire.Length())


def features(shape):
    if shape is None:
        return []
    if isinstance(shape, cq.Workplane):
        shape = shape.val()
    solids = shape.Solids()
    if len(solids) != 1 or not solids[0].isValid():
        raise ValueError('expected one valid solid')
    solid = solids[0]
    envelope = _bounds(solid)
    origin = [(a+b)/2 for a,b in envelope]
    faces = solid.Faces()
    neighbors = defaultdict(list)
    bounds = {face:_bounds(face) for face in faces}
    for face in faces:
        for edge in face.Edges():
            neighbors[edge].append(face)
    result = list(_cylinders(faces, neighbors, bounds, envelope, solid))
    result.extend(_planar(faces, neighbors, bounds, solid))
    for f in result:
        f['center_mm'] = [p-q for p,q in zip(f['center_mm'],origin)]
        for key, value in f.items():
            if isinstance(value, list):
                f[key] = [round(x,6) for x in value]
            elif isinstance(value, float):
                f[key] = round(value,6)
    return sorted(result, key=lambda f:(f['kind'],f['axis'],f['center_mm'],f['depth_mm']))


def _rotations():
    for order in permutations(range(3)):
        parity = (-1)**sum(a>b for i,a in enumerate(order) for b in order[i+1:])
        for signs in product((1,-1),repeat=3):
            if signs[0]*signs[1]*signs[2]*parity == 1:
                yield order, signs


def _rotate(item, order, signs):
    f = dict(item)
    axis = order.index(AXES.index(f['axis']))
    f['axis'] = AXES[axis]
    if signs[axis] < 0 and f['side'] in ('min','max'):
        f['side'] = 'min' if f['side']=='max' else 'max'
    f['center_mm'] = [s*f['center_mm'][i] for i,s in zip(order,signs)]
    if 'size_mm' in f:
        f['size_mm'] = [f['size_mm'][i] for i in order]
    return f


def _distance(a, b, near=False):
    if any(a[k] != b[k] for k in ('kind','axis','side')):
        return float('inf')
    def parameters(f):
        yield from f['center_mm']
        yield f['depth_mm']
        if 'diameter_mm' in f:
            yield f['diameter_mm']
        else:
            yield from f['size_mm']
            yield sqrt(f['area_mm2'])
            yield f['perimeter_mm']
    minimum,fraction=(.5,.01) if near else (.02,.0001)
    return max(abs(x-y)/max(minimum,abs(x)*fraction) for x,y in zip(parameters(a),parameters(b)))


def _match(reference, candidate, near=False):
    # Augmenting paths, not nearest-neighbour reuse of the same hole.
    options = []
    for a in reference:
        distances = sorted((_distance(a,b,near),j) for j,b in enumerate(candidate))
        options.append([j for dist,j in distances if dist <= 1+1e-10])
    owner = {}
    def assign(i,seen):
        for j in options[i]:
            if j not in seen:
                seen.add(j)
                if j not in owner or assign(owner[j],seen):
                    owner[j] = i
                    return True
        return False
    for i in range(len(reference)):
        assign(i,set())
    return sorted((i,j) for j,i in owner.items())


def compare(reference_features, actual_features, *, near=False):
    ref, got = reference_features or [], actual_features or []
    best = None
    for order,signs in _rotations():
        rotated = [_rotate(f,order,signs) for f in got]
        pairs = _match(ref,rotated,near)
        error = sum(_distance(ref[i],rotated[j],near) for i,j in pairs)
        key = (len(pairs),-error)
        if best is None or key > best[0]:
            rotation = [('+' if s>0 else '-')+AXES[i] for i,s in zip(order,signs)]
            best = (key,pairs,rotation)
    _,pairs,rotation = best
    tp = len(pairs)
    fp, fn = len(got)-tp, len(ref)-tp
    return dict(tp=tp,fp=fp,fn=fn,exact=bool(tp and fp==fn==0),
                precision=tp/len(got) if got else 0.,recall=tp/len(ref) if ref else 0.,
                f1=2*tp/(len(got)+len(ref)) if got or ref else 0.,
                rotation=rotation,matches=[list(p) for p in pairs],
                missing=sorted(set(range(len(ref))) - {i for i,_ in pairs}),
                extra=sorted(set(range(len(got))) - {j for _,j in pairs}))
