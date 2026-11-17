const toleranceMm = 0.001;
const halfLengthMm = 10;
const outerRadiusMm = 20;

function fail(code, message) {
  throw Object.assign(new Error(`${code}: ${message}`), {code});
}

function samePoint([ax, ay], [bx, by]) {
  return Math.hypot(ax - bx, ay - by) <= toleranceMm + 128 * Number.EPSILON;
}

function readEdge(segment) {
  const line = segment?.line;
  if (segment?.type !== 'Line' || !Array.isArray(line) || line.length !== 4 ||
      !Array.from(line).every(Number.isFinite)) {
    fail('HATCH_GEOMETRY_UNAVAILABLE', 'Each hatch segment must have four finite line coordinates');
  }
  const [x1, y1, x2, y2] = line;
  return [[x1, y1], [x2, y2]];
}

function matchRectangle(edges, bottom, top) {
  const corners = [[-halfLengthMm, bottom], [halfLengthMm, bottom], [halfLengthMm, top], [-halfLengthMm, top]];
  const first = corners.findIndex(corner => samePoint(corner, edges[0][0]));
  const second = corners.findIndex(corner => samePoint(corner, edges[0][1]));
  if (first < 0 || second < 0) return null;

  // The next edge determines which way to traverse the first native line.
  const reverseFirst = edges[1].some(point => samePoint(corners[first], point));
  const [start, end] = reverseFirst ? [second, first] : [first, second];
  const step = (end - start + 4) % 4;
  if (step !== 1 && step !== 3) return null;

  const perimeter = [];
  for (const [index, [a, b]] of edges.entries()) {
    const from = corners[(start + step * index) % 4];
    const to = corners[(start + step * (index + 1)) % 4];
    if (samePoint(a, from) && samePoint(b, to)) perimeter.push(a, b);
    else if (samePoint(b, from) && samePoint(a, to)) perimeter.push(b, a);
    else return null;
  }

  let twiceArea = 0;
  for (const [index, [x, y]] of perimeter.entries()) {
    const [nextX, nextY] = perimeter[(index + 1) % perimeter.length];
    if (index % 2 === 1 && !samePoint([x, y], [nextX, nextY])) return null;
    twiceArea += x * nextY - nextX * y;
  }

  const xs = perimeter.map(([x]) => x);
  const ys = perimeter.map(([, y]) => y);
  return {
    bounds_mm: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    area_mm2: Math.abs(twiceArea) / 2,
    segment_count: edges.length,
  };
}

export function checkBushingHatch(areaGeometryCandidate, diameterMm, scale = 1) {
  if ((diameterMm !== 20 && diameterMm !== 24) || scale !== 1) {
    fail('HATCH_GEOMETRY_UNAVAILABLE', 'The hatch check requires a Ø20 or Ø24 bore at scale 1:1');
  }

  const areas = areaGeometryCandidate?.areas;
  if (areaGeometryCandidate?.status !== 'candidate_unverified' || !Array.isArray(areas) ||
      areas.length === 0) {
    fail('HATCH_GEOMETRY_UNAVAILABLE', 'The projection did not provide hatch contours');
  }

  const loops = [];
  for (const area of areas) {
    if (!Array.isArray(area) || area.length === 0) {
      fail('HATCH_GEOMETRY_UNAVAILABLE', 'A projection hatch area has no contours');
    }
    for (const contour of area) {
      if (!Array.isArray(contour) || contour.length !== 4) {
        fail('HATCH_GEOMETRY_MISMATCH', 'Each hatch contour must have exactly four edges');
      }
      loops.push(Array.from(contour, readEdge));
    }
  }
  if (loops.length !== 2) {
    fail('HATCH_GEOMETRY_MISMATCH', 'The axial section must have exactly two hatch contours');
  }

  const radius = diameterMm / 2;
  const [first, second] = loops;
  const lowerFirst = matchRectangle(first, -outerRadiusMm, -radius);
  const lower = lowerFirst ?? matchRectangle(second, -outerRadiusMm, -radius);
  const upper = matchRectangle(lowerFirst ? second : first, radius, outerRadiusMm);
  if (!lower || !upper) {
    fail('HATCH_GEOMETRY_MISMATCH', `The hatch loops do not bound both material walls of the Ø${diameterMm} bore`);
  }

  return {
    area_count: areas.length,
    contour_count: loops.length,
    total_area_mm2: lower.area_mm2 + upper.area_mm2,
    contours: [lower, upper],
  };
}
