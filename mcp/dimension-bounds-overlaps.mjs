function usableBounds(bounds) {
  return Array.isArray(bounds) && bounds.length === 4 &&
    Array.from(bounds).every(Number.isFinite) &&
    bounds[0] < bounds[2] && bounds[1] < bounds[3];
}

export function checkDimensionBoundsOverlaps(dimensions) {
  if (!Array.isArray(dimensions)) {
    return {status: 'unavailable', reason: 'dimensions_unavailable'};
  }

  const available = [];
  const unassessed = [];
  for (const [index, dimension] of dimensions.entries()) {
    const objectId = dimension?.object_id;
    if (typeof objectId !== 'string' || !objectId.trim()) {
      unassessed.push({dimension_index: index, reason: 'object_id_unavailable'});
      continue;
    }
    const candidate = dimension.sheet_bounds_candidate;
    if (candidate?.status !== 'sheet_page' && candidate?.status !== 'candidate_unverified') {
      unassessed.push({object_id: objectId, reason: candidate?.status ?? 'sheet_bounds_unavailable'});
      continue;
    }
    if (!usableBounds(candidate.bounds_mm)) {
      unassessed.push({object_id: objectId, reason: 'bounds_invalid'});
      continue;
    }
    available.push({objectId, bounds: candidate.bounds_mm, source: candidate.status});
  }

  const candidateOverlaps = [];
  const candidateContacts = [];
  let checkedPairCount = 0;
  for (const [index, first] of available.entries()) {
    for (let next = index + 1; next < available.length; next++) {
      const second = available[next];
      checkedPairCount++;
      const intersection = [
        Math.max(first.bounds[0], second.bounds[0]),
        Math.max(first.bounds[1], second.bounds[1]),
        Math.min(first.bounds[2], second.bounds[2]),
        Math.min(first.bounds[3], second.bounds[3]),
      ];
      if (intersection[0] > intersection[2] || intersection[1] > intersection[3]) continue;
      const pair = {
        object_ids: [first.objectId, second.objectId],
        bounds_sources: [first.source, second.source],
      };
      if (intersection[0] === intersection[2] || intersection[1] === intersection[3]) {
        candidateContacts.push({...pair, contact_bounds_mm: intersection});
      } else {
        candidateOverlaps.push({...pair, overlap_bounds_mm: intersection});
      }
    }
  }

  return {
    status: 'preliminary',
    checked_pair_count: checkedPairCount,
    unassessed_pair_count: dimensions.length < 2 ? 0 :
      dimensions.length * (dimensions.length - 1) / 2 - checkedPairCount,
    candidate_overlaps: candidateOverlaps,
    candidate_contacts: candidateContacts,
    unassessed_dimensions: unassessed,
    scope: 'Сравниваются доступные габариты перечисленных размеров в координатах листа. Наложение текста, стрелок и выносных линий проверяется по экспорту.',
  };
}
