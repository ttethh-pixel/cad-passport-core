function isFinitePair(value) {
  return Array.isArray(value) && value.length === 2 &&
    Number.isFinite(value[0]) && Number.isFinite(value[1]);
}

/** Plan the prism over the convex hull of two disks in world XY. */
export function planRoundEndedPrism({
  centers_mm, radii_mm, axial_start_mm, axial_end_mm
} = {}) {
  if (!Array.isArray(centers_mm) || centers_mm.length !== 2 ||
      !isFinitePair(centers_mm[0]) || !isFinitePair(centers_mm[1])) {
    throw new TypeError('centers_mm must contain two finite [X, Y] points');
  }
  if (!isFinitePair(radii_mm) || radii_mm.some(radius => radius <= 0)) {
    throw new RangeError('radii_mm must contain two positive finite radii');
  }
  if (!Number.isFinite(axial_start_mm) || !Number.isFinite(axial_end_mm) ||
      axial_end_mm <= axial_start_mm) {
    throw new RangeError('axial_end_mm must be greater than axial_start_mm');
  }

  const [first, second] = centers_mm;
  const [r1, r2] = radii_mm;
  const dx = second[0] - first[0];
  const dy = second[1] - first[1];
  const distance = Math.hypot(dx, dy);
  const radiusDifference = r1 - r2;
  if (!Number.isFinite(distance) || distance <= Math.abs(radiusDifference)) {
    throw new RangeError('Circles must have distinct centers and must not be nested or internally tangent');
  }
  if (distance === r1 + r2) {
    throw new RangeError('Externally tangent circles are outside this route');
  }

  const height = axial_end_mm - axial_start_mm;
  const axialCenter = axial_start_mm + height / 2;
  const ux = dx / distance;
  const uy = dy / distance;
  // Equal supporting-line offsets require n·(second - first) = r1 - r2.
  const axialNormal = radiusDifference / distance;
  const transverseNormal = Math.sqrt((1 - Math.abs(axialNormal)) * (1 + Math.abs(axialNormal)));
  const left = [axialNormal * ux - transverseNormal * uy, axialNormal * uy + transverseNormal * ux];
  const right = [axialNormal * ux + transverseNormal * uy, axialNormal * uy - transverseNormal * ux];
  const supportPoint = (center, radius, normal) => center.map((coordinate, axis) =>
    coordinate + radius * normal[axis]);
  const tangent_points_mm = [
    supportPoint(first, r1, right),
    supportPoint(second, r2, right),
    supportPoint(second, r2, left),
    supportPoint(first, r1, left)
  ];

  const cylinder_args = centers_mm.map(([x, y], index) => ({
    diameter_mm: 2 * radii_mm[index], height_mm: height, center_mm: [x, y, axialCenter], axis: 'Z'
  }));
  const polygon_args = {
    plane: 'Top',
    points_mm: tangent_points_mm.map(point => point.map(coordinate => coordinate === 0 ? 0 : -coordinate))
  };
  const extrude_args = { depth_mm: height, start_mm: axial_start_mm };

  // The two exterior circular sectors plus the straight tangent contribution.
  const area_mm2 = r1 ** 2 * Math.acos(-axialNormal) + r2 ** 2 * Math.acos(axialNormal) +
    (r1 + r2) * (distance * transverseNormal);
  const volume_mm3 = area_mm2 * height;
  const min_mm = [Math.min(first[0] - r1, second[0] - r2), Math.min(first[1] - r1, second[1] - r2), axial_start_mm];
  const max_mm = [Math.max(first[0] + r1, second[0] + r2), Math.max(first[1] + r1, second[1] + r2), axial_end_mm];
  const size_mm = max_mm.map((coordinate, axis) => coordinate - min_mm[axis]);
  const distinctTangencies = new Set(tangent_points_mm.map(point => point.join(',')));
  if (![area_mm2, volume_mm3, axialCenter, ...min_mm, ...max_mm, ...size_mm,
    ...tangent_points_mm.flat(), ...cylinder_args.map(args => args.diameter_mm)].every(Number.isFinite) ||
    area_mm2 <= 0 || volume_mm3 <= 0 || size_mm.some(size => size <= 0) ||
    distinctTangencies.size !== tangent_points_mm.length ||
    axialCenter <= axial_start_mm || axialCenter >= axial_end_mm) {
    throw new RangeError('Derived geometry is degenerate or outside numeric range');
  }

  return {
    cylinder_args, polygon_args, extrude_args, tangent_points_mm,
    expected: { area_mm2, volume_mm3, min_mm, max_mm, size_mm }
  };
}
