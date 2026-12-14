import {ink} from './graphics.mjs';

const close = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const directions = Array.from({length: 64}, (_, i) => [Math.cos(i * Math.PI / 32), Math.sin(i * Math.PI / 32)]);

function circleBands(src, seed, box) {
  const [x, y] = seed.center;
  const max = Math.floor(Math.min(seed.radius * 2.25, 240,
    x - box[0] - 4, box[0] + box[2] - x - 4, y - box[1] - 4, box[1] + box[3] - y - 4));
  const min = Math.max(6, Math.floor(seed.radius * .44));
  const bands = [];
  for (let radius = min; radius <= max; radius++) {
    const sectors = Array(8).fill(0);
    for (const [i, [u, v]] of directions.entries()) {
      if (ink(src, x + radius * u, y + radius * v, 205)) sectors[i >> 3]++;
    }
    const count = sectors.reduce((total, n) => total + n, 0);
    if (count < 54 || sectors.some(n => n < 5)) continue;
    const previous = bands.at(-1);
    if (!previous || radius - previous.last > 2) bands.push({radius, last: radius, count});
    else {
      previous.last = radius;
      if (count > previous.count) {
        previous.radius = radius;
        previous.count = count;
      }
    }
  }
  return bands.map(band => band.radius);
}

function profiles(src, x, y, height, tolerance) {
  const options = [];
  for (let offset = -tolerance; offset <= tolerance; offset++) {
    const column = Math.round(x) + offset;
    const samples = [];
    for (let t = 2; t < height - 2; t++) {
      // Expect a narrow rail. Ignore rows on the silhouette or on a crossing stroke.
      if (ink(src, column, y + t, 232) && !ink(src, column - 4, y + t, 232) &&
          !ink(src, column + 4, y + t, 232)) samples.push(t);
    }
    if (samples.length < 9) continue;
    const first = samples[0], last = samples.at(-1), length = last - first + 1;
    const gaps = samples.slice(1).map((sample, i) => sample - samples[i]);
    if (samples.length / length < .48 || !gaps.some(gap => gap >= 3) ||
        gaps.some(gap => gap > Math.max(8, height * .075))) continue;
    options.push({column, first, last, hits: samples.length, offset: Math.abs(offset)});
  }
  return options.sort((a, b) => b.hits - a.hits || a.offset - b.offset)[0];
}

function rowSupport(src, y, left, right) {
  let hits = 0;
  for (let x = left; x <= right; x++) if (ink(src, x, y, 232)) hits++;
  return hits / (right - left + 1);
}

function checkDirection(src, rings, center, front, direction) {
  const [, y, , h] = front.box;
  const height = Math.round(h), top = Math.round(y);
  if (height < 25 || height > 2000) return;
  const tolerance = Math.min(5, Math.max(2, Math.round(rings[0] * .18)));
  const rails = rings.map(r => [-1, 1].map(sign => profiles(src, center + sign * r, top, height, tolerance)));
  if (rails.some(pair => pair.some(rail => !rail))) return;
  const [inner, outer] = rails;
  const [lo, hi] = direction === 'top' ? ['first', 'last'] : ['last', 'first'];
  const mouth = direction === 'top' ? 0 : height - 1;
  const exit = height - 1 - mouth;
  const shoulder = [...outer.map(rail => rail[hi]), ...inner.map(rail => rail[lo])];
  const joint = Math.round(shoulder.reduce((sum, v) => sum + v, 0) / shoulder.length);
  if (Math.min(joint, height - joint) < 10 || !outer.every(rail => close(rail[lo], mouth, 9)) ||
      !inner.every(rail => close(rail[hi], exit, 10)) ||
      shoulder.some(v => !close(v, joint, Math.max(9, height * .045)))) return;
  const [a, b, c, d] = [outer[0].column, inner[0].column, inner[1].column, outer[1].column];
  if (b - a < 5 || d - c < 5) return;
  for (let t = joint - 7; t <= joint + 7; t++) {
    if (rowSupport(src, top + t, a + 2, b - 2) < .7 || rowSupport(src, top + t, c + 2, d - 2) < .7) continue;
    return {
      entry_hint: direction === 'top' ? 'max' : 'min',
      front_view: front.id,
      front_box_px: [a - 3, top, d - a + 7, height],
      shoulder_y_px: top + t,
      shoulder_crosses_channel: rowSupport(src, top + t, b + 3, c - 3) > .35,
      rails_px: rails.map(pair => pair.map(rail => ({x: rail.column, y: [top + rail.first, top + rail.last]})))
    };
  }
}

// Two complete rims plus four separate rails and a transverse shoulder.
// The rear half of a shoulder can project across the smaller channel.
// This evidence never settles whether the cut has an exit in the solid.
export function steppedBores143(src, sheet, graphics) {
  if (!src?.data || sheet?.roles?.layout?.status !== 'candidate') return [];
  const {plan, front: frontId} = sheet.roles.layout;
  const views = sheet.material?.views ?? [];
  const face = views.find(view => view.id === plan), front = views.find(view => view.id === frontId);
  if (!face || !front || face === front ||
      !close(face.box[0], front.box[0], 4) || !close(face.box[2], front.box[2], 5)) return [];
  const seeds = (graphics?.circles ?? []).filter(c => c.layer !== 'outer' &&
    c.radius >= 6 && (c.peak_support ?? c.support) >= .8 && c.center.every((value, axis) =>
      value - face.box[axis] >= c.radius + 4 && face.box[axis] + face.box[axis + 2] - value >= c.radius + 4)).slice(0, 80);
  const result = [];
  const visited = [];
  for (const seed of seeds) {
    if (visited.some(point => distance(point, seed.center) <= 3)) continue;
    // Multiple face positions would reuse the same transverse evidence.
    if (seeds.some(other => close(other.center[0], seed.center[0], 4) && distance(other.center, seed.center) > 6)) continue;
    const bands = circleBands(src, seed, face.box);
    if (bands.length !== 2 || bands[1] - bands[0] < Math.max(5, bands[0] * .17)) continue;
    const evidence = ['top', 'bottom'].map(direction => checkDirection(src, bands, seed.center[0], front, direction)).filter(Boolean);
    if (evidence.length !== 1) continue;
    visited.push(seed.center);
    const [proof] = evidence;
    const [x, y] = seed.center.map(Math.round), radius = bands[1] + 3;
    result.push({kind: 'stepped_bore_candidate', status: 'review', review_only: true, view: plan, axis: 'Z',
      center_px: seed.center, rims_px: bands, face_box_px: [x - radius, y - radius, 2 * radius + 1, 2 * radius + 1],
      exit_status: 'verify_from_section_or_note', ...proof,
      request: 'Сверь оба диаметра, глубину ступени, вход и выход по обозначению и связанному виду. Номиналы нужны с чертежа.'});
  }
  return result;
}
