// Recover exterior datum witnesses only. A witness does not validate the
// dimension, change the measured interval, or authorize construction.
function raster(src, axis) {
  return (u, v) => {
    const [x, y] = axis ? [v, u] : [u, v];
    if (x < 0 || x >= src.width || y < 0 || y >= src.height) return 0;
    const n = (y * src.width + x) * 4;
    const a = src.data;
    return (765 - a[n] - a[n + 1] - a[n + 2]) * a[n + 3] / 195075;
  };
}

const side = index => index ? 'to' : 'from';
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const point = value => value?.length === 2 && value.every(Number.isFinite);

function returnEdge(boundaries, axis, station, stop) {
  return boundaries
    .filter(edge => edge.axis === (axis ? 'y' : 'x') && edge.layer === 'outer' &&
      near(edge.coordinate_px, stop, 6) && edge.interval_px?.length === 2 &&
      edge.interval_px[1] - edge.interval_px[0] >= 16 &&
      edge.interval_px.some(end => near(end, station, 8)))
    .sort((a, b) => Math.abs(a.coordinate_px - stop) - Math.abs(b.coordinate_px - stop))[0];
}

function physicalWall(view, station, axis, pixel) {
  const boundaries = view.boundaries ?? [];
  const wallAxis = axis ? 'x' : 'y';
  if (boundaries.some(edge => edge.axis === wallAxis &&
    near(edge.coordinate_px, station, 2) && ['axis', 'hatch', 'hidden'].includes(edge.layer))) return;
  const candidates = boundaries.filter(edge => edge.axis === wallAxis && edge.layer === 'outer' &&
    near(edge.coordinate_px, station, 3) && edge.interval_px?.length === 2 &&
    edge.interval_px[1] - edge.interval_px[0] >= 24);
  if (!candidates.length) return;
  // A rasterized wall often yields a long rail and shorter segments wholly
  // inside it. A second separated rail is still a conflicting candidate.
  const length = edge => edge.interval_px[1] - edge.interval_px[0];
  const longest = Math.max(...candidates.map(length));
  const complete = candidates.filter(edge => length(edge) >= .92 * longest);
  const bounds = [0, 1].map(k => Math.round(median(complete.map(edge => edge.interval_px[k]))));
  if (candidates.some(edge => edge.interval_px[0] < bounds[0] - 6 ||
    edge.interval_px[1] > bounds[1] + 6)) return;
  const [start, end] = bounds;
  if (start < view.box[1 - axis] - 1 || end > view.box[1 - axis] + view.box[3 - axis]) return;
  const corners = bounds.map(stop => returnEdge(boundaries, axis, station, stop));
  if (!corners.every(Boolean) || corners[0].id === corners[1].id) return;
  let solid = 0, count = 0;
  for (let v = start + 5; v <= end - 5; v++) {
    if (pixel(station - 1, v) + pixel(station, v) + pixel(station + 1, v) >= 1.45) solid++;
    count++;
  }
  if (solid < .88 * count) return;
  const edge = complete.sort((a, b) => Math.abs(a.coordinate_px - station) -
    Math.abs(b.coordinate_px - station))[0];
  return {segment: edge.id, interval_px: bounds, returns: corners.map(corner => corner.id)};
}

function datumCases(sheet) {
  const dimensions = sheet?.dimensions;
  const links = new Map((dimensions?.links ?? []).map(link => [link.label_id, link]));
  const views = new Map((sheet?.material?.views ?? []).map(view => [view.id, view]));
  const rejected = new Set(dimensions?.ambiguous);
  const cases = [];
  for (const datum of dimensions?.datums123 ?? []) {
    if (datum.status !== 'review' || datum.conditional126 || rejected.has(datum.label_id)) continue;
    const link = links.get(datum.label_id);
    if (!link?.axis || link.axis !== datum.axis || link.view_id !== datum.view_id ||
      link.kind !== 'step' || link.arrow_evidence?.length !== 2 || !link.arrow_evidence.every(Boolean) ||
      link.anchors?.length !== 2 || datum.evidence?.length !== 2 ||
      !link.anchors.every((p, k) => point(p) && p.every((n, i) =>
        Number.isSafeInteger(n) && n === datum.evidence[k].point_px?.[i]))) continue;
    const view = views.get(datum.view_id);
    if (view?.box?.length !== 4 || !view.box.every(Number.isSafeInteger) ||
      Math.min(...view.box.slice(2)) < 24 || Math.max(...view.box.slice(2)) > 4096) continue;
    const [p, q] = link.anchors;
    const axis = p[0] === q[0] ? 1 : 0;
    if (p[1 - axis] !== q[1 - axis] || Math.abs(p[axis] - q[axis]) < 8) continue;
    const [left, right] = [view.box[axis], view.box[axis] + view.box[axis + 2] - 1];
    for (const [k, evidence] of datum.evidence.entries()) {
      if (evidence.kind !== 'unknown' || evidence.source !== 'unverified_support' ||
        datum[side(k)] !== 'unknown') continue;
      const station = link.anchors[k][axis];
      if (Math.min(Math.abs(station - left), Math.abs(station - right)) > 3) continue;
      const t = p[1 - axis];
      const first = view.box[1 - axis];
      const last = first + view.box[3 - axis] - 1;
      if (t >= first && t <= last) continue;
      const unseen = [...views.values()].some(other => other.id !== view.id &&
        station >= other.box[axis] - 2 && station <= other.box[axis] + other.box[axis + 2] + 2 &&
        other.box[1 - axis] <= Math.max(t, t < first ? first : last) &&
        other.box[1 - axis] + other.box[3 - axis] >= Math.min(t, t < first ? first : last));
      if (unseen) continue;
      cases.push({datum, link, view, axis, k, station, t, first, last,
        toward: t < first ? 1 : -1, peerEnd: datum.evidence[1 - k]});
    }
  }
  return cases;
}

function remoteExtremity(candidate, wall, pixel) {
  if (candidate.peerEnd.kind !== 'axis' || candidate.peerEnd.source !== 'projected_center') return;
  const {first, last, toward, t, station} = candidate;
  const entry = toward > 0 ? first : last;
  const contact = wall.interval_px[toward > 0 ? 0 : 1];
  const setback = toward * (contact - entry);
  const length = Math.abs(entry - t);
  if (setback < 12 || setback > .35 * (last - first) || length < 12 || length > 180) return;
  const width = v => pixel(station - 1, v) + pixel(station, v) + pixel(station + 1, v);
  let marker = 0;
  for (let n = 2; n < length; n++) {
    const w = width(t + toward * n);
    if (w >= 1.45) return;
    if (w >= .16) {
      if (n > marker + 2 && marker) {
        if (length - n <= 2) continue;
        return;
      }
      if (!marker && n > 4) return;
      marker = n;
    }
  }
  if (marker < 6 || length - marker > 13) return;
  let interference = 0;
  for (let v = entry; v !== contact - toward * 3; v += toward) {
    if (width(v) >= .16) interference++;
  }
  if (interference > 2) return;
  return {contact, marker_end_px: t + toward * marker};
}

function matchedRemote(a, b, roles) {
  if (a.view.id === b.view.id || a.link.axis === b.link.axis || a.toward !== b.toward ||
    !near(a.first, b.first, 4) || !near(a.last, b.last, 4) ||
    !near(a.hit.contact, b.hit.contact, 4) ||
    !a.wall.interval_px.every((end, k) => near(end, b.wall.interval_px[k], 4)) ||
    !near(a.link.span_px, b.link.span_px, 4)) return false;
  if (roles.layout?.status !== 'candidate' ||
    ![roles.layout.front, roles.layout.side].every(view => [a.view.id, b.view.id].includes(view))) return false;
  const localA = roles.views?.find(row => row.id === a.view.id);
  const localB = roles.views?.find(row => row.id === b.view.id);
  if (!localA?.axes || !localB?.axes || localA.axes[a.axis] !== a.link.axis ||
    localB.axes[b.axis] !== b.link.axis || localA.axes[1 - a.axis] !== localB.axes[1 - b.axis]) return false;
  const observations = data => data.peerEnd.projections?.filter(hit =>
    hit.view_id === roles.layout.plan && hit.centers_px?.every(point) && Number.isFinite(hit.radius_px));
  const ap = observations(a), bp = observations(b);
  return ap?.length === 1 && bp?.length === 1 &&
    near(ap[0].radius_px, bp[0].radius_px, Math.max(3, .05 * ap[0].radius_px)) &&
    ap[0].centers_px.length && bp[0].centers_px.length &&
    ap[0].centers_px.every(p => bp[0].centers_px.some(q =>
      Math.hypot(p[0] - q[0], p[1] - q[1]) <= Math.min(8, Math.max(4, .06 * ap[0].radius_px))));
}

function matchedHidden(a, b) {
  const from = a.peerEnd, to = b.peerEnd;
  if (from.kind !== 'edge' || from.source !== 'hidden_tee' || to.kind !== 'edge' || to.source !== 'hidden_tee' ||
    !from.segment || from.segment !== to.segment || from.path?.opposite !== b.link.label_id ||
    to.path?.opposite !== a.link.label_id || a.view.id !== b.view.id || a.axis !== b.axis ||
    a.toward === b.toward || !near(a.station, b.station, 2)) return false;
  const union = [Math.min(a.wall.interval_px[0], b.wall.interval_px[0]),
    Math.max(a.wall.interval_px[1], b.wall.interval_px[1])];
  return a.wall.segment === b.wall.segment && near(union[0], a.first, 9) && near(union[1], a.last, 9) &&
    union[1] - union[0] >= .9 * (a.last - a.first) &&
    Math.abs(a.t - (a.toward > 0 ? a.first : a.last)) <= 60 &&
    Math.abs(b.t - (b.toward > 0 ? b.first : b.last)) <= 60;
}

export function outerSupports143(src, sheet) {
  if (!src?.data || src.data.length !== 4 * src.width * src.height) return 0;
  const cases = datumCases(sheet).flatMap(candidate => {
    const pixel = raster(src, candidate.axis);
    const wall = physicalWall(candidate.view, candidate.station, candidate.axis, pixel);
    return wall ? [{...candidate, wall, hit: remoteExtremity(candidate, wall, pixel)}] : [];
  });
  const changed = [];
  for (const item of cases) {
    const peers = cases.filter(peer => peer !== item &&
      ((item.hit && peer.hit && matchedRemote(item, peer, sheet.roles ?? {})) || matchedHidden(item, peer)));
    if (peers.length !== 1) continue;
    const [peer] = peers;
    const sameView = item.view.id === peer.view.id;
    const contact = item.wall.interval_px[item.toward > 0 ? 0 : 1];
    const support = item.link.anchors[item.k].slice();
    support[1 - item.axis] = contact;
    const evidence = {kind: 'outer', source: sameView ? 'opposite_hidden143' : 'recessed_projection143',
      point_px: item.link.anchors[item.k], support_px: support, ...item.wall,
      corroboration: {view_id: peer.view.id, label_id: peer.link.label_id, segment: peer.wall.segment}};
    if (!sameView) evidence.marker_end_px = item.hit.marker_end_px;
    changed.push({datum: item.datum, index: item.k, evidence});
  }
  for (const {datum, index, evidence} of changed) {
    datum.evidence[index] = evidence;
    datum[side(index)] = evidence.kind;
  }
  return changed.length;
}
