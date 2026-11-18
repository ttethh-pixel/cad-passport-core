const requirementKinds = new Set(['geometry', 'manufacturing', 'sheet']);
const sourceKinds = new Set(['user_instruction', 'approved_drawing', 'approved_specification', 'model_measurement']);
const reviewStates = new Set(['checked', 'unresolved']);
const hasText = value => typeof value === 'string' && value.trim().length > 0;

function getSourceIssue(requirement) {
  const {source, kind} = requirement;
  if (source == null) return 'missing_source';
  if (!sourceKinds.has(source.kind) || !hasText(source.reference) || !hasText(source.locator)) {
    return 'invalid_source';
  }
  if (source.kind === 'model_measurement' && kind !== 'geometry') return 'ineligible_source';
  return null;
}

/**
 * Compare a separately supplied checklist against the drawing review.
 * Each source gives the origin of a requirement: reference identifies the
 * instruction, document or model revision, and locator points to the item.
 * Review evidence identifies where or how the resulting drawing was checked.
 */
export function checkDrawingRequirements({requirements, reviews = []} = {}) {
  if ((requirements != null && !Array.isArray(requirements)) || !Array.isArray(reviews)) {
    throw Error('Expected arrays of drawing requirements and reviews.');
  }
  const disposition = 'training_draft';
  if (!requirements?.length) {
    return {disposition, complete_for_listed_requirements:false, entries:[],
      issues:[{reason:'missing_requirements'}]};
  }

  const expectedIds = new Set();
  for (const item of requirements) {
    if (!hasText(item?.id) || expectedIds.has(item.id) || !requirementKinds.has(item.kind) ||
        !hasText(item.description)) {
      throw Error('Each drawing requirement needs a unique ID, kind and description.');
    }
    expectedIds.add(item.id);
  }
  const reviewsById = new Map();
  for (const review of reviews) {
    if (!expectedIds.has(review?.id) || reviewsById.has(review.id) || !reviewStates.has(review.state) ||
        (review.state === 'checked' && !hasText(review.evidence))) {
      throw Error('Each review needs a unique requirement ID and state. Checked reviews need evidence.');
    }
    reviewsById.set(review.id, review);
  }

  const issues = [];
  const entries = requirements.map(requirement => {
    const {id, kind, description, source = null} = requirement;
    const review = reviewsById.get(id);
    const sourceIssue = getSourceIssue(requirement);
    if (sourceIssue) issues.push({id, reason:sourceIssue});
    if (!review) issues.push({id, reason:'not_reviewed'});
    else if (review.state === 'unresolved') issues.push({id, reason:'unresolved'});
    return {id, kind, description, source, review_state:review?.state ?? 'not_reviewed',
      evidence:review?.evidence ?? null, confirmed:!sourceIssue && review?.state === 'checked'};
  });
  return {disposition, complete_for_listed_requirements:issues.length === 0, entries, issues};
}
