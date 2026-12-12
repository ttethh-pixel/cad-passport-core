// This is a provenance assessment, not a CAD operation or proof of an annotation's link.
export function assessLeaderText({text, source, update_mode, model_binding_evidence} = {}) {
  const hasText = value => typeof value === 'string' && value.trim().length > 0;
  if (!hasText(text) || !['literal', 'model_parameter'].includes(update_mode)) {
    throw Error('Supply leader text and update_mode literal or model_parameter.');
  }
  const sourceKinds = ['user_instruction', 'approved_drawing', 'approved_specification', 'approved_other'];
  const sourceValid = source && typeof source === 'object' && !Array.isArray(source) &&
    Object.keys(source).every(key => ['kind','reference','locator'].includes(key)) &&
    sourceKinds.includes(source.kind) && hasText(source.reference) && hasText(source.locator);
  const issues = [];
  if (!sourceValid) issues.push('missing_or_unapproved_text_source');
  if (update_mode === 'model_parameter') issues.push('automatic_update_not_verified');
  return {text, source:sourceValid ? source : null, update_mode,
    ...(hasText(model_binding_evidence) ? {model_binding_evidence} : {}),
    source_eligible: Boolean(sourceValid), automatic_update: update_mode === 'literal' ? 'no' : 'not_verified',
    issues, scope:'Caller-declared source and binding evidence are not independently authenticated.'};
}
