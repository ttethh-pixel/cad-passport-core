// Offline declarations only: identities, sources and observations are not authenticated here.
const kinds = new Set(['linear', 'diameter', 'radius', 'angle', 'chamfer', 'thread', 'hole']);
const units = {linear: 'mm', diameter: 'mm', radius: 'mm', angle: 'deg'};
const text = value => typeof value === 'string' && value.trim().length > 0;

function directionKey(value) {
  if (!Array.isArray(value) || value.length !== 3 || value.some(n => typeof n !== 'number' || !Number.isFinite(n))) return null;
  const length = Math.hypot(...value);
  if (!Number.isFinite(length) || length === 0) return null;
  let vector = value.map(n => n / length);
  const first = vector.find(n => n !== 0);
  if (first < 0) vector = vector.map(n => -n);
  // Exact normalized directions only: no inferred geometric equivalence or tolerances.
  return vector.map(n => Object.is(n, -0) ? 0 : n).join(',');
}

/** Check declarations and identify exact candidate duplicate spans; does not query CAD. */
export function inspectDimensionSpecifications(specifications) {
  if (!Array.isArray(specifications) || specifications.length > 500) throw new TypeError('specifications must be an array of at most 500 entries');
  const ids = new Set();
  const spans = new Map();
  const entries = specifications.map((spec, index) => {
    const issues = [];
    const need = (condition, code) => { if (!condition) issues.push(code); };
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return {index, status: 'error', issues: ['invalid_specification']};
    need(text(spec.id), 'missing_id');
    if (text(spec.id)) { if (ids.has(spec.id)) issues.push('duplicate_id'); ids.add(spec.id); }
    need(kinds.has(spec.kind), 'unsupported_kind');
    need(spec.classification === 'actual' || spec.classification === 'reference', 'missing_classification');
    need(text(spec.document_id) && Number.isInteger(spec.revision) && spec.revision >= 0, 'missing_document_revision');
    need(text(spec.model_element_ref), 'missing_model_element_ref');
    need(text(spec.view_ref), 'missing_view_ref');
    need(Array.isArray(spec.supports) && spec.supports.length === 2 && spec.supports.every(text) && spec.supports[0] !== spec.supports[1], 'missing_two_distinct_supports');
    const direction = directionKey(spec.direction);
    need(direction !== null, 'missing_direction');
    need(typeof spec.nominal === 'number' && Number.isFinite(spec.nominal) && spec.nominal > 0, 'invalid_nominal');
    need(text(spec.unit) && (!units[spec.kind] || spec.unit === units[spec.kind]), 'invalid_unit');
    need(text(spec.source), 'missing_source');
    need(text(spec.dimension_ref), 'missing_dimension_ref');
    need(Array.isArray(spec.contour_refs) && spec.contour_refs.length > 0 && spec.contour_refs.every(text), 'missing_contour_refs');
    const unchecked = [];
    for (const stage of ['initial', 'rebuild', 'reopen']) {
      const evidence = spec.evidence?.[stage];
      if (!evidence || evidence.value_matches !== true || evidence.association_preserved !== true || !text(evidence.source) ||
          !Number.isFinite(evidence.expected) || !Number.isFinite(evidence.observed) || !Number.isFinite(evidence.tolerance) ||
          evidence.tolerance < 0 || Math.abs(evidence.expected - evidence.observed) > evidence.tolerance || !text(evidence.dimension_ref)) unchecked.push(stage);
    }
    if (spec.kind === 'linear' && text(spec.document_id) && Number.isInteger(spec.revision) && spec.revision >= 0 &&
        Array.isArray(spec.supports) && spec.supports.length === 2 && spec.supports.every(text) && spec.supports[0] !== spec.supports[1] && direction) {
      const key = JSON.stringify([spec.document_id, spec.revision, [...spec.supports].sort(), direction]);
      const group = spans.get(key) || []; group.push(index); spans.set(key, group);
    }
    return {index, id: spec.id, status: issues.length ? 'error' : 'unverified', issues, unchecked_stages: unchecked};
  });
  const duplicate_candidates = [...spans.values()].filter(group => group.length > 1).map(indices => ({indices, ids: indices.map(i => specifications[i].id), status: 'candidate'}));
  return {status: entries.some(entry => entry.status === 'error') ? 'error' : 'unverified', entries, duplicate_candidates,
    observation: 'declared_data_only', cad_verified: false, duplicates_exhaustively_checked: false};
}
