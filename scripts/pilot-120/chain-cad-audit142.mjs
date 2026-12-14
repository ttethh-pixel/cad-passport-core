import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

// Offline scoring. The reference assessment is never supplied to the planner or CAD.
const [reportPath, assessmentPath, cadDir] = process.argv.slice(2);
assert(reportPath && assessmentPath && cadDir, 'Expected MCP report, offline assessment and CAD output directory');
const read = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const fromCad = file => read(join(cadDir, file));
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const report = read(reportPath);
const assessment = read(assessmentPath);
const plan = fromCad('plan.json');
const reopened = fromCad('reopened.json');
const summary = fromCad('summary.json');
const build = fromCad('build.json');

const sameSource = report.source === assessment.input_sha256 && report.source === plan.source_sha256 &&
  report.view === plan.view_id && report.view === assessment.view;
const samePlan = summary.plan_sha256 === hash(join(cadDir, 'plan.json'));
const grbHash = hash(join(cadDir, 'chain141.grb'));
const sameGrb = summary.original_sha256 === grbHash && build.sha256 === grbHash && reopened.sha256 === grbHash;
const verifiedReopen = sameGrb && build.closed === true && reopened.reopened === true &&
  reopened.document_id === build.document_id && summary.cad?.initial_documents === 0;

const stationRefs = new Map(build.stations.map(row => [row.id, row.ref]));
const rows = assessment.rows.map(row => {
  const id = row.observed_label;
  const expected = plan.dimensions.find(d => id && d.label_id === id);
  const frame = report.frames.find(f => f.frame_id === expected?.frame_id);
  const plannedFrame = !!frame && frame.label_id === id && frame.sha256 === expected.image_sha256;
  const dimension = reopened.dimensions.find(d => id && d.label_id === id);
  const nativeRefs = expected && [stationRefs.get(expected.from_id), stationRefs.get(expected.to_id)];
  const nativeSupport = !!dimension && !!nativeRefs && nativeRefs.every(Boolean) &&
    dimension.from_ref === nativeRefs[0] && dimension.to_ref === nativeRefs[1] &&
    dimension.support_refs?.length === 2 && dimension.support_refs.every((ref, i) => ref === nativeRefs[i]);
  const measurement = summary.original?.measurements.find(m => id && m.label_id === id);
  const nativeDistance = !!measurement && measurement.matches && Number.isFinite(measurement.native_mm) &&
    dimension?.value_mm === measurement.native_mm;
  return {
    label_id: id, reference_label: row.expected_label, expected_mm: expected?.value_mm ?? null,
    cad_mm: measurement?.measured_mm ?? null, cad_native_mm: measurement?.native_mm ?? null,
    frame_matches: plannedFrame && row.frame_matches && row.model_matches,
    source_geometry_matches: row.element_matches, native_support_matches: nativeSupport,
    passed: !!(row.passed && row.model_matches && plannedFrame && nativeSupport && nativeDistance)
  };
});
const agreed = rows.filter(row => row.passed).length;
const expectedCount = assessment.expected;
const controls = Object.fromEntries(Object.entries(summary.controls).map(([variant, result]) =>
  [variant, {status:result.status, issues:result.issues ?? [], measurements:result.measurements ?? []}]));
const passed = sameSource && samePlan && verifiedReopen && assessment.passed && assessment.model_observations &&
  summary.original?.status === 'CAD_CHAIN_FOR_REVIEW' && summary.original.ready_for_construction === false &&
  plan.dimensions.length === expectedCount && agreed === expectedCount &&
  Object.values(controls).length === 3 && Object.values(controls).every(row => row.status === 'CHECK_CAD_CHAIN');
console.log(JSON.stringify({id:assessment.id, passed, confirmed:agreed, expected:expectedCount,
  verified_reopen:verifiedReopen, same_source:sameSource, same_plan:samePlan, ready_for_construction:false,
  rows, controls}, null, 2));
if (!passed) process.exitCode = 1;
