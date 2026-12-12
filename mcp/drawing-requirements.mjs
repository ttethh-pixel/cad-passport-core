const requirementKinds = new Set(['geometry', 'nominal_geometry', 'tolerance', 'manufacturing', 'sheet']);
const sourceKinds = new Set(['user_instruction', 'approved_drawing', 'approved_specification', 'approved_other', 'model_measurement', 'template_auto']);
const reviewStates = new Set(['checked', 'unresolved']);
const maxItems = 500;
const hasText = value => typeof value === 'string' && value.trim().length > 0;
// Recognize explicit deviations and common H/h and JS/js fits in a nominal value.
const explicitTolerance = /±|\+\s*\/\s*[-−]|\d\s*\+\s*\d|[Ø⌀]\s*\d+(?:[.,]\d+)?\s*[-−]\s*\d|\d\s*(?:[Hh]|JS|js)\d{1,2}\b/u;
const categories = {dimensional_tolerance:'tolerance', fit:'tolerance', geometric_tolerance:'tolerance',
  datum:'tolerance', modifier:'tolerance', roughness:'manufacturing', material:'manufacturing',
  coating:'manufacturing', technical_requirement:'manufacturing', mass:'manufacturing'};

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
  if (source.kind === 'template_auto') return 'unconfirmed_template_value';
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
  if (!hasOnlyKeys(input, ['requirements', 'reviews', 'context'])) {
    throw Error('Expected a drawing checklist object with requirements and reviews.');
  }
  const {requirements = [], reviews = [], context} = input;
  if (context !== undefined && (!hasOnlyKeys(context, ['model', 'text', 'image', 'passport', 'specification', 'other_approved', 'constraints']) ||
      Object.entries(context).some(([key, value]) => key === 'constraints'
        ? !hasOnlyKeys(value, ['format', 'scale', 'sheet_count', 'required_content']) ||
          Object.values(value).some(v => !(hasText(v) || (typeof v === 'number' && Number.isFinite(v) && v > 0) || (Array.isArray(v) && v.every(hasText))))
        : !hasText(value)))) throw Error('Invalid drawing input context.');
  if (!Array.isArray(requirements) || !Array.isArray(reviews) ||
      requirements.length > maxItems || reviews.length > maxItems) {
    throw Error(`Expected arrays of drawing requirements and reviews with at most ${maxItems} entries each.`);
  }

  const expectedIds = new Set();
  for (const item of requirements) {
    if (!hasOnlyKeys(item, ['id', 'kind', 'description', 'source', 'sources', 'value', 'unit', 'quantity', 'feature_ids', 'status', 'confidence', 'category', 'application', 'standard']) ||
        !hasText(item.id) || expectedIds.has(item.id) || !requirementKinds.has(item.kind) ||
        !hasText(item.description)) {
      throw Error('Each drawing requirement needs a unique ID, kind and description.');
    }
    if ((item.category !== undefined && (!Object.hasOwn(categories, item.category) || categories[item.category] !== item.kind)) ||
        (item.application !== undefined && (!hasOnlyKeys(item.application, ['scope','target']) ||
          !['general','local'].includes(item.application.scope) ||
          (item.application.target !== undefined && !hasText(item.application.target)))) ||
        (item.standard !== undefined && (!hasOnlyKeys(item.standard, ['designation','edition','clause','source']) ||
          Object.values(item.standard).some(value => !hasText(value)))) ||
        (item.status !== undefined && !['confirmed', 'proposed', 'conflict'].includes(item.status)) ||
        (item.confidence !== undefined && (typeof item.confidence !== 'number' || !Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1)) ||
        (item.value !== undefined && !(hasText(item.value) || (typeof item.value === 'number' && Number.isFinite(item.value)))) ||
        (item.unit !== undefined && !hasText(item.unit)) ||
        (item.quantity !== undefined && !['length', 'angle', 'other'].includes(item.quantity)) ||
        (item.feature_ids !== undefined && (!Array.isArray(item.feature_ids) || !item.feature_ids.every(hasText))) ||
        (item.sources !== undefined && (!Array.isArray(item.sources) || item.sources.length > 100 || item.sources.some(s => !hasOnlyKeys(s, ['kind','reference','locator','value']) || !('value' in s) || !(hasText(s.value) || (typeof s.value === 'number' && Number.isFinite(s.value)))))))
      throw Error('Invalid requirement details.');
    expectedIds.add(item.id);
  }
  const reviewsById = new Map();
  for (const review of reviews) {
    if (!hasOnlyKeys(review, ['id', 'state', 'evidence', 'observed_target']) || !hasText(review.id) ||
        (expectedIds.size > 0 && !expectedIds.has(review.id)) || reviewsById.has(review.id) ||
        !reviewStates.has(review.state) || (review.evidence !== undefined && typeof review.evidence !== 'string') ||
        (review.observed_target !== undefined && !hasText(review.observed_target)) ||
        (review.state === 'checked' && !hasText(review.evidence))) {
      throw Error('Each review needs a unique requirement ID and state. Checked reviews need evidence.');
    }
    reviewsById.set(review.id, review);
  }

  const disposition = 'training_draft';
  if (requirements.length === 0) {
    return {disposition, complete_for_listed_requirements:false, entries:[],
      issues:[{reason:'missing_requirements'}],
      ...(context !== undefined ? {context, clarification_request:{questions:[{reason:'missing_requirements'}]},
        completeness:'Only listed requirements were checked; source approval and drawing completeness require independent review.'} : {})};
  }

  const issues = [];
  const entries = requirements.map(requirement => {
    const {id, kind, description, source = null} = requirement;
    const review = reviewsById.get(id);
    const sourceIssue = getSourceIssue(requirement);
    if (kind === 'nominal_geometry' && typeof requirement.value === 'string' && explicitTolerance.test(requirement.value)) {
      issues.push({id, reason:'split_nominal_and_tolerance'});
    }
    const alternatives = requirement.sources ?? [];
    const alternativeIssues = alternatives.map(({value, ...source}) => getSourceIssue({...requirement, source}));
    const conflict = requirement.status === 'conflict' || new Set([...(requirement.value === undefined ? [] : [requirement.value]), ...alternatives.map(s => s.value)]).size > 1;
    if (requirement.category) {
      if (requirement.value === undefined) issues.push({id, reason:'missing_value'});
      if (!requirement.application || (requirement.application.scope === 'local' && !hasText(requirement.application.target))) issues.push({id, reason:'missing_application'});
      if (requirement.application?.scope === 'local' && hasText(requirement.application.target) && review?.state === 'checked' &&
          review.observed_target !== requirement.application.target) {
        issues.push({id,reason:review.observed_target ? 'local_target_mismatch' : 'missing_observed_target'});
      }
      if (!hasText(requirement.standard?.designation) || !hasText(requirement.standard?.edition)) issues.push({id, reason:'missing_standard'});
    }
    if (requirement.status === 'proposed') issues.push({id, reason:'proposed'});
    if (conflict) issues.push({id, reason:'source_conflict'});
    if (alternativeIssues.some(Boolean)) issues.push({id, reason:'invalid_or_ineligible_alternative_source'});
    if (sourceIssue) issues.push({id, reason:sourceIssue});
    if (!review) issues.push({id, reason:'not_reviewed'});
    else if (review.state === 'unresolved') issues.push({id, reason:'unresolved'});
    return {id, kind, description, source:sourceIssue === 'invalid_source' ? null : source,
      review_state:review?.state ?? 'not_reviewed',
      evidence:review?.evidence ?? null, confirmed:!issues.some(issue => issue.id === id),
      ...(review?.observed_target !== undefined && {observed_target:review.observed_target}),
      ...Object.fromEntries(['value','unit','quantity','feature_ids','status','confidence','sources','category','application','standard'].filter(key => requirement[key] !== undefined).map(key => [key, requirement[key]])),
      ...(requirement.unit === undefined && ['length','angle'].includes(requirement.quantity) ? {unit:requirement.quantity === 'angle' ? 'deg' : 'mm'} : {})};
  });
  return {disposition, complete_for_listed_requirements:issues.length === 0, entries, issues,
    ...(context !== undefined || requirements.some(item => item.sources || item.status || item.feature_ids || item.quantity || item.category || item.source?.kind === 'template_auto') ?
      {context:context ?? null, clarification_request:issues.length ? {questions:issues.map(issue => ({requirement_id:issue.id, reason:issue.reason}))} : null,
        completeness:'Only listed requirements were checked; source approval and drawing completeness require independent review.'} : {})};
}
