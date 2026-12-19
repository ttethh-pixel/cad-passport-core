import {isDeepStrictEqual} from 'node:util';

const id = value => typeof value === 'string' && value.trim().length > 0;
const box = value => Array.isArray(value) && value.length === 4 &&
  value.every(Number.isFinite) && value[0] >= 0 && value[1] >= 0 && value[2] > 0 && value[3] > 0;

function valid(row) {
  return row && ['id', 'feature_id', 'view_id', 'kind', 'form'].every(key => id(row[key])) &&
    Number.isSafeInteger(row.count) && row.count > 0 && box(row.box);
}

const evidence = row => [row.feature_id, row.view_id, row.kind, row.form, row.count, row.box];

// Compare a transfer with an independently reviewed observation catalogue.
// Aggregate typed observations do not establish circle centers or radii.
export function typedContourIssues({expected, observations} = {}) {
  if (!Array.isArray(expected) || !expected.length || !Array.isArray(observations)) {
    return [{code: 'TYPED_CONTOUR_CATALOGUE_REQUIRED'}];
  }
  if ([expected, observations].some(rows =>
    !rows.every(valid) || new Set(rows.map(row => row.id)).size !== rows.length)) {
    return [{code: 'TYPED_CONTOUR_REFERENCE_INVALID'}];
  }
  const actual = new Map(observations.map(row => [row.id, row]));
  const trustedIds = new Set(expected.map(row => row.id));
  const issues = [];
  for (const row of expected) {
    const received = actual.get(row.id);
    if (!received || !isDeepStrictEqual(evidence(row), evidence(received))) {
      issues.push({
        code: received ? 'TYPED_CONTOUR_MISMATCH' : 'TYPED_CONTOUR_MISSING',
        id: row.id, feature_id: row.feature_id, view_id: row.view_id
      });
    }
  }
  for (const row of observations) {
    if (!trustedIds.has(row.id)) {
      issues.push({code: 'TYPED_CONTOUR_UNREVIEWED', id: row.id, view_id: row.view_id});
    }
  }
  return issues;
}
