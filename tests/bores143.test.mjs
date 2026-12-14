import test from 'node:test';
import assert from 'node:assert/strict';
import {steppedBores143} from '../mcp/vision/bores143.mjs';

function fixture({missingRail = false, noShoulder = false, blind = false, continuous = false,
  sameProjection = false, flip = false} = {}) {
  const width = 170, height = 230;
  const data = new Uint8Array(width * height * 4).fill(255);
  const front = [10, 15, 150, 62], face = [10, 93, 150, 132], x = 67;
  const put = (x, y) => data.fill(125, 4 * (y * width + x), 4 * (y * width + x) + 3);
  const ring = (cx, cy, radius) => {
    for (let a = cx - radius - 2; a <= cx + radius + 2; a++) {
      for (let b = cy - radius - 2; b <= cy + radius + 2; b++) {
        if (Math.abs(Math.hypot(a - cx, b - cy) - radius) < 1) put(a, b);
      }
    }
  };
  const circles = [];
  for (const y of sameProjection ? [124, 186] : [124]) {
    ring(x, y, 10);
    ring(x, y, 18);
    circles.push({center: [x,y], radius: 18, peak_support: 1});
  }
  const draw = (u, v) => put(u, flip ? front[1] + front[3] - 1 - v : front[1] + v);
  for (const [offset, a, b] of [[-18, 2, 23], [18, 2, 23], [-10, 25, blind ? 42 : 59], [10, 25, blind ? 42 : 59]]) {
    if (missingRail && offset === 18) continue;
    for (let t = a; t <= b; t++) if (continuous || (t - a) % 7 < 5) draw(x + offset, t);
  }
  if (!noShoulder) for (let u = x - 18; u <= x + 18; u++) draw(u, 24);
  return {
    src: {width, height, data},
    sheet: {roles: {layout: {status: 'candidate', plan: 'plan', front: 'front'}},
      material: {views: [{id: 'plan', box: face}, {id: 'front', box: front}]}},
    graphics: {circles}
  };
}

function recognize(options) {
  const {src, sheet, graphics} = fixture(options);
  return steppedBores143(src, sheet, graphics);
}

test('two complete rims and paired walls localize one stepped bore without deciding its nominal or exit', () => {
  const [bore, extra] = recognize();
  assert.equal(extra, undefined);
  assert.deepEqual(bore.rims_px, [10, 18]);
  assert.equal(bore.entry_hint, 'max');
  assert.equal(bore.shoulder_crosses_channel, true);
  assert.equal(bore.exit_status, 'verify_from_section_or_note');
  assert.equal(bore.review_only, true);
  assert.equal(bore.depth_mm, undefined);
  assert.equal(bore.diameter_mm, undefined);
  assert.equal(recognize({flip: true})[0].entry_hint, 'min');
});

test('requires both wall pairs and a shoulder continuing into both annuli', () => {
  assert.deepEqual(recognize({missingRail: true}), []);
  assert.deepEqual(recognize({noShoulder: true}), []);
  assert.deepEqual(recognize({blind: true}), []);
  assert.deepEqual(recognize({continuous: true}), []);
});

test('does not assign the same front-view walls to two face positions', () => {
  assert.deepEqual(recognize({sameProjection: true}), []);
});
