const toleranceMm = 0.001;

function isId(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function uniqueIds(rows, key) {
  const ids = rows.map(row => row?.[key]);
  return ids.every(isId) && new Set(ids).size === ids.length;
}

function validPlan(plan) {
  if (!isId(plan?.document_id) || !Array.isArray(plan.stations) || plan.stations.length < 2 ||
      !Array.isArray(plan.dimensions) || !plan.dimensions.length ||
      !uniqueIds(plan.stations, 'id') || !uniqueIds(plan.stations, 'ref') ||
      !uniqueIds(plan.dimensions, 'label_id') ||
      !uniqueIds(plan.dimensions, 'ref')) return false;
  const stationIds = new Set(plan.stations.map(station => station.id));
  return plan.dimensions.every(dimension =>
    stationIds.has(dimension.from_id) && stationIds.has(dimension.to_id) &&
    dimension.from_id !== dimension.to_id &&
    Number.isFinite(dimension.value_mm) && dimension.value_mm > 0
  );
}

function finitePoint(point) {
  return Array.isArray(point) && point.length === 3 &&
    Number.isFinite(point[0]) && Number.isFinite(point[1]) && Number.isFinite(point[2]);
}

// reopened is supplied by the CAD reader after closing and opening the file.
// The verifier uses only coordinates read from that document for measurements.
export function verifyChainCad141(expected, reopened) {
  const issues = [];
  const measurements = [];
  const result = () => ({
    status: issues.length ? 'CHECK_CAD_CHAIN' : 'CAD_CHAIN_FOR_REVIEW',
    ready_for_construction: false,
    review_only: true,
    tolerance_mm: toleranceMm,
    measurements,
    issues
  });
  if (!validPlan(expected)) {
    issues.push({code: 'INVALID_EXPECTED_CHAIN'});
    return result();
  }
  if (reopened?.reopened !== true || reopened.document_id !== expected.document_id ||
      !Array.isArray(reopened.stations) || !Array.isArray(reopened.dimensions)) {
    issues.push({code: 'CHECK_REOPENED_DOCUMENT', document_id: expected.document_id});
    return result();
  }

  const expectedById = new Map(expected.stations.map(station => [station.id, station]));
  const observedById = new Map();
  const refCounts = new Map();
  for (const row of reopened.stations) {
    if (!expectedById.has(row?.id)) {
      issues.push({code: 'UNEXPECTED_STATION', station_id: row?.id ?? null});
    } else {
      const records = observedById.get(row.id) ?? [];
      records.push(row);
      observedById.set(row.id, records);
    }
    if (isId(row?.ref)) refCounts.set(row.ref, (refCounts.get(row.ref) ?? 0) + 1);
  }

  const resolved = new Map();
  for (const {id, ref} of expected.stations) {
    const records = observedById.get(id) ?? [];
    const affected = expected.dimensions.filter(d => d.from_id === id || d.to_id === id);
    const report = code => issues.push({code, station_id: id, labels: affected.map(d => d.label_id)});
    if (records.length !== 1) {
      report(records.length ? 'DUPLICATE_STATION' : 'MISSING_STATION');
      continue;
    }
    const [row] = records;
    if (row.ref !== ref) {
      report('WRONG_STATION_REFERENCE');
      continue;
    }
    if (refCounts.get(ref) !== 1) {
      report('DUPLICATE_STATION_REFERENCE');
      continue;
    }
    if (!finitePoint(row.point_mm)) {
      report('INVALID_STATION_COORDINATES');
      continue;
    }
    resolved.set(id, row.point_mm);
  }

  const expectedLabels = new Set(expected.dimensions.map(dimension => dimension.label_id));
  const observedDimensions = new Map();
  const dimensionRefCounts = new Map();
  for (const row of reopened.dimensions) {
    if (!expectedLabels.has(row?.label_id)) {
      issues.push({code: 'UNEXPECTED_CAD_DIMENSION', label_id: row?.label_id ?? null});
    } else {
      const records = observedDimensions.get(row.label_id) ?? [];
      records.push(row);
      observedDimensions.set(row.label_id, records);
    }
    if (isId(row?.ref)) dimensionRefCounts.set(row.ref, (dimensionRefCounts.get(row.ref) ?? 0) + 1);
  }

  for (const {label_id, ref, from_id, to_id, value_mm} of expected.dimensions) {
    const records = observedDimensions.get(label_id) ?? [];
    if (records.length !== 1) {
      issues.push({code: records.length ? 'DUPLICATE_CAD_DIMENSION' : 'MISSING_CAD_DIMENSION', label_id});
      continue;
    }
    const [dimension] = records;
    if (!isId(dimension.ref) || ref !== dimension.ref ||
        dimensionRefCounts.get(dimension.ref) !== 1) {
      issues.push({code: 'WRONG_CAD_DIMENSION_REFERENCE', label_id});
      continue;
    }
    const expectedRefs = [expectedById.get(from_id).ref, expectedById.get(to_id).ref];
    if (dimension.from_id !== from_id || dimension.to_id !== to_id ||
        dimension.from_ref !== expectedRefs[0] || dimension.to_ref !== expectedRefs[1] ||
        !Array.isArray(dimension.support_refs) || dimension.support_refs.length !== 2 ||
        dimension.support_refs.some((support, index) => support !== expectedRefs[index])) {
      issues.push({code: 'WRONG_CAD_DIMENSION_BASIS', label_id, station_ids: [from_id, to_id],
        observed_station_ids: [dimension.from_id ?? null, dimension.to_id ?? null]});
      continue;
    }
    const a = resolved.get(from_id);
    const b = resolved.get(to_id);
    if (!a || !b) continue;
    const measured = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (!Number.isFinite(measured)) {
      issues.push({code: 'INVALID_MEASUREMENT', label_id, station_ids: [from_id, to_id]});
      continue;
    }
    const error = measured - value_mm;
    const nativeValue = Number.isFinite(dimension.value_mm) ? dimension.value_mm : null;
    const nativeMatches = nativeValue !== null && Math.abs(nativeValue - value_mm) <= toleranceMm;
    const nativeAgreesWithGeometry = nativeValue !== null && Math.abs(nativeValue - measured) <= toleranceMm;
    const geometryMatches = Math.abs(error) <= toleranceMm;
    measurements.push({label_id, station_ids: [from_id, to_id], expected_mm: value_mm,
      measured_mm: measured, native_mm: nativeValue, error_mm: error,
      matches: geometryMatches && nativeMatches && nativeAgreesWithGeometry});
    if (!nativeAgreesWithGeometry || (geometryMatches && !nativeMatches)) {
      issues.push({code: 'CAD_NATIVE_VALUE_MISMATCH', label_id, expected_mm: value_mm,
        measured_mm: measured, native_mm: nativeValue});
    }
    if (!geometryMatches) issues.push({code: 'CAD_DISTANCE_MISMATCH', label_id, station_ids: [from_id, to_id],
      expected_mm: value_mm, measured_mm: measured, error_mm: error});
  }
  return result();
}
