export const bracketDimensionKeys = Object.freeze([
  'axis_distance', 'overall_height', 'lower_arm_height', 'left_outer_radius', 'arm_width',
  'left_bore_diameter', 'left_bore_depth', 'stem_diameter', 'stem_through_bore',
  'counterbore_diameter', 'counterbore_depth', 'flange_center_diameter', 'flange_thickness',
  'mounting_hole_distance', 'mounting_hole_diameter', 'flange_ear_radius',
  'channel_width', 'channel_height', 'channel_floor_height'
]);

/** Plan the symmetric bracket in world XYZ from its drawing dimensions in mm. */
export function planBracket(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) {
    throw new TypeError('Bracket dimensions must be an object');
  }
  for (const key of bracketDimensionKeys) {
    if (!Object.hasOwn(d, key) || !Number.isFinite(d[key]) || d[key] <= 0) {
      throw new RangeError(key + ' must be positive and finite');
    }
  }

  const x = d.axis_distance;
  const flangeBottom = d.overall_height - d.flange_thickness;
  const flangeMiddle = d.overall_height - d.flange_thickness / 2;
  const leftBoreBottom = d.lower_arm_height - d.left_bore_depth;
  const counterboreBottom = d.overall_height - d.counterbore_depth;
  const channelCeiling = d.channel_floor_height + d.channel_height;
  const left = d.left_outer_radius;
  const stem = d.stem_diameter / 2;
  const r = d.flange_center_diameter / 2;
  const ear = d.flange_ear_radius;
  const pitch = d.mounting_hole_distance / 2;
  const leftBore = d.left_bore_diameter / 2;
  const throughBore = d.stem_through_bore / 2;
  const counterbore = d.counterbore_diameter / 2;
  const mount = d.mounting_hole_diameter / 2;
  const channelHalfWidth = d.channel_width / 2;

  if (d.arm_width / 2 > Math.min(left, stem) || x <= left + stem) {
    throw new RangeError('The arm must fit between the distinct rounded ends without overhanging their widths');
  }
  if (r <= stem || !(d.lower_arm_height < flangeBottom && flangeBottom < flangeMiddle &&
      flangeMiddle < d.overall_height)) {
    throw new RangeError('The flange must leave an exposed, narrower stem above the arm');
  }
  if (!(leftBore > 0 && leftBore < left && leftBoreBottom > 0 && leftBoreBottom < d.lower_arm_height)) {
    throw new RangeError('The left blind bore must leave wall and floor material');
  }
  if (!(throughBore > 0 && throughBore < counterbore && counterbore < stem &&
      d.lower_arm_height < counterboreBottom && counterboreBottom < flangeBottom)) {
    throw new RangeError('The stepped bore must leave wall material and a shoulder in the exposed stem');
  }
  if (!(channelHalfWidth > 0 && channelHalfWidth < Math.min(d.arm_width / 2, leftBore, throughBore) &&
      leftBoreBottom < d.channel_floor_height && d.channel_floor_height < channelCeiling &&
      channelCeiling < d.lower_arm_height)) {
    throw new RangeError('The channel must stay inside the arm and enter both bores across its full width and height');
  }

  // Each ear is united before its tangent web. The two cylinders must overlap in area.
  if (!(r > ear && r - ear < pitch && pitch < r + ear && ear < pitch)) {
    throw new RangeError('Each flange ear must partially overlap the center disk and stay separate from the opposite ear');
  }
  if (!(mount > 0 && mount < ear && stem + mount < pitch)) {
    throw new RangeError('Mounting holes must fit inside the ears and clear the stem and counterbore');
  }

  const flangeRadiusX = Math.max(r, ear);
  const halfWidth = Math.max(left, r, pitch + ear);
  const min_mm = [Math.min(-left, x - flangeRadiusX), -halfWidth, 0];
  const max_mm = [x + flangeRadiusX, halfWidth, d.overall_height];
  const size_mm = max_mm.map((value, axis) => value - min_mm[axis]);
  const throughHeight = d.overall_height + 2;
  const mountingHeight = d.flange_thickness + 2;
  const ny = (r - ear) / pitch;
  const nx = Math.sqrt(1 - ny ** 2);
  if (![...size_mm, 2 * left, 2 * ear, throughHeight, mountingHeight].every(Number.isFinite) ||
      !(throughHeight > d.overall_height && mountingHeight > d.flange_thickness &&
        nx > 0 && x - ear * nx < x + ear * nx && x - r * nx < x + r * nx)) {
    throw new RangeError('Derived bracket geometry is degenerate or outside numeric range');
  }

  const steps = [];
  const add = (key, id, args) => {
    steps.push({key, id, args: {name: key, ...args}});
    return key;
  };
  const ref = key => ({$step: key});
  const cylinder = (key, diameter, height, center) => add(key, 'create_cylinder', {
    diameter_mm: diameter, height_mm: height, center_mm: center, axis: 'Z'
  });
  const block = (key, [length, width, height], center) => add(key, 'create_block', {
    x_mm: length, y_mm: width, z_mm: height, center_mm: center
  });
  let body = cylinder('left_boss', 2 * left, d.lower_arm_height, [0, 0, d.lower_arm_height / 2]);
  const combine = (key, tool, type = 'Unite', expected) => {
    body = add(key, 'boolean', {
      target_ref: ref(body), tool_ref: ref(tool), type, ...(expected && {expected})
    });
  };

  combine('lower_arm', block('arm_blank', [x, d.arm_width, d.lower_arm_height], [x / 2, 0, d.lower_arm_height / 2]));
  combine('with_stem', cylinder('stem', d.stem_diameter, flangeBottom, [x, 0, flangeBottom / 2]));
  combine('with_flange', cylinder('flange', 2 * r, d.flange_thickness, [x, 0, flangeMiddle]));
  const sides = [['plus', 1], ['minus', -1]];
  for (const [side, sign] of sides) {
    combine('with_ear_' + side, cylinder('ear_' + side, 2 * ear, d.flange_thickness, [x, sign * pitch, flangeMiddle]));
    const points = [
      [x - r * nx, sign * r * ny],
      [x + r * nx, sign * r * ny],
      [x + ear * nx, sign * (pitch + ear * ny)],
      [x - ear * nx, sign * (pitch + ear * ny)]
    ].map(([u, v]) => [-u, -v]);
    if (sign > 0) points.reverse();
    const profile = add('flange_profile_' + side, 'create_polygon_profile', {points_mm: points});
    combine('with_tangent_' + side, add('flange_tangent_' + side, 'extrude', {
      profile_ref: ref(profile), depth_mm: d.flange_thickness, start_mm: flangeBottom
    }));
  }

  combine('with_left_bore', cylinder('left_bore', d.left_bore_diameter, d.left_bore_depth,
    [0, 0, d.lower_arm_height - d.left_bore_depth / 2]), 'Subtract');
  combine('with_through_bore', cylinder('through_bore', d.stem_through_bore, throughHeight,
    [x, 0, d.overall_height / 2]), 'Subtract');
  combine('with_counterbore', cylinder('counterbore', d.counterbore_diameter, d.counterbore_depth,
    [x, 0, d.overall_height - d.counterbore_depth / 2]), 'Subtract');
  combine('with_channel', block('channel', [x, d.channel_width, d.channel_height],
    [x / 2, 0, d.channel_floor_height + d.channel_height / 2]), 'Subtract');
  for (const [side, sign] of sides) {
    const tool = cylinder('mount_' + side, d.mounting_hole_diameter, mountingHeight, [x, sign * pitch, flangeMiddle]);
    const last = side === 'minus';
    combine(last ? 'bracket' : 'with_mount_plus', tool, 'Subtract',
      last ? {body_count: 1, size_mm, tolerance_mm: 0.01} : undefined);
  }

  return {steps, min_mm, max_mm, size_mm};
}
