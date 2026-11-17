const alignmentToleranceMm = 0.001;
const viewSpacingMm = 95;

export function shaftDrawingPositions({sheet_format = 'A3', side_position_mm, end_position_mm} = {}) {
  const side = side_position_mm ?? (end_position_mm
    ? [end_position_mm[0], end_position_mm[1] - viewSpacingMm]
    : [sheet_format === 'A4' ? 105 : 210, 110]);
  const end = end_position_mm ?? [side[0], side[1] + viewSpacingMm];
  if (Math.abs(end[0] - side[0]) > alignmentToleranceMm || end[1] <= side[1]) {
    throw Error('SHAFT_VIEW_POSITION_MISMATCH: the bottom view must be above the front view on the same vertical axis');
  }
  return {side_position_mm: side, end_position_mm: end};
}

export function checkShaftSheetBounds(frontBounds, bottomBounds) {
  if (frontBounds === undefined && bottomBounds === undefined) return false;
  for (const bounds of [frontBounds, bottomBounds]) {
    if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(Number.isFinite)
      || bounds[0] >= bounds[2] || bounds[1] >= bounds[3]) {
      throw Error('Invalid shaft view bounds in sheet coordinates');
    }
  }
  const centerX = bounds => (bounds[0] + bounds[2]) / 2;
  if (Math.abs(centerX(frontBounds) - centerX(bottomBounds)) > alignmentToleranceMm
    || bottomBounds[1] < frontBounds[3] + 5) {
    throw Error('Shaft sheet placement requires aligned view centers and the bottom view at least 5 mm above the front view');
  }
  return true;
}
