export {
  version as scopeVersion,
  checkRevision,
  checkSupportId,
  checkClarification,
  sameSupportEvidence
} from './v1.mjs';

export {
  version as geometryVersion,
  descendants,
  provenanceIssues,
  invalidateDependentFacts,
  contourIssues
} from './geometry.mjs';

export {typedContourIssues} from './typed-contours.js';
