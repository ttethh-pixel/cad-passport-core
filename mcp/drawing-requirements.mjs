const requirementKinds = new Set(['geometry', 'nominal_geometry', 'tolerance', 'manufacturing', 'sheet']);
const sourceKinds = new Set(['user_instruction', 'approved_drawing', 'approved_specification', 'model_measurement']);
const reviewStates = new Set(['checked', 'unresolved']);
const maxItems = 500;
const hasText = value => typeof value === 'string' && value.trim().length > 0;

function hasOnlyKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => keys.includes(key));
}

function getSourceIssue(requirement) {
  const {source, kind} = requirement;
  if (source === undefined) return 'missing_source';
  if (!hasOnlyKeys(source, ['kind', 'reference', 'locator']) || !sourceKinds.has(source.kind) ||
      !hasText(source.reference) || !hasText(source.locator)) {
    return 'invalid_source';
  }
  if (source.kind === 'model_measurement') {
    if (kind === 'geometry') return 'ambiguous_geometry_requirement';
    if (kind !== 'nominal_geometry') return 'ineligible_source';
  }
  return null;
}

/**
 * Compare a separately supplied checklist against the drawing review.
 * Each source gives the origin of a requirement: reference identifies the
 * instruction, document or model revision, and locator points to the item.
 * Review evidence identifies where or how the resulting drawing was checked.
 * Source eligibility uses the caller's declared requirement kind. The check
 * does not classify descriptions or authenticate sources or review evidence.
 */
export function checkDrawingRequirements(input = {}) {
  if (!hasOnlyKeys(input, ['requirements', 'reviews'])) {
    throw Error('Expected a drawing checklist object with requirements and reviews.');
  }
  const {requirements = [], reviews = []} = input;
  if (!Array.isArray(requirements) || !Array.isArray(reviews) ||
      requirements.length > maxItems || reviews.length > maxItems) {
    throw Error(`Expected arrays of drawing requirements and reviews with at most ${maxItems} entries each.`);
  }

  const expectedIds = new Set();
  for (const item of requirements) {
    if (!hasOnlyKeys(item, ['id', 'kind', 'description', 'source']) ||
        !hasText(item.id) || expectedIds.has(item.id) || !requirementKinds.has(item.kind) ||
        !hasText(item.description)) {
      throw Error('Each drawing requirement needs a unique ID, kind and description.');
    }
    expectedIds.add(item.id);
  }
  const reviewsById = new Map();
  for (const review of reviews) {
    if (!hasOnlyKeys(review, ['id', 'state', 'evidence']) || !hasText(review.id) ||
        (expectedIds.size > 0 && !expectedIds.has(review.id)) || reviewsById.has(review.id) ||
        !reviewStates.has(review.state) || (review.evidence !== undefined && typeof review.evidence !== 'string') ||
        (review.state === 'checked' && !hasText(review.evidence))) {
      throw Error('Each review needs a unique requirement ID and state. Checked reviews need evidence.');
    }
    reviewsById.set(review.id, review);
  }

  const disposition = 'training_draft';
  if (requirements.length === 0) {
    return {disposition, complete_for_listed_requirements:false, entries:[],
      issues:[{reason:'missing_requirements'}]};
  }

  const issues = [];
  const entries = requirements.map(requirement => {
    const {id, kind, description, source = null} = requirement;
    const review = reviewsById.get(id);
    const sourceIssue = getSourceIssue(requirement);
    if (sourceIssue) issues.push({id, reason:sourceIssue});
    if (!review) issues.push({id, reason:'not_reviewed'});
    else if (review.state === 'unresolved') issues.push({id, reason:'unresolved'});
    return {id, kind, description, source:sourceIssue === 'invalid_source' ? null : source,
      review_state:review?.state ?? 'not_reviewed',
      evidence:review?.evidence ?? null, confirmed:!sourceIssue && review?.state === 'checked'};
  });
  return {disposition, complete_for_listed_requirements:issues.length === 0, entries, issues};
}
