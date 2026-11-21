// Usage: node scripts/simple-drawing-oracle.mjs <cylinder|bushing|plate_with_hole> <probe.json|journal.jsonl>
// Offline comparison only. Probe success is not drawing acceptance.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const nominal = {
  cylinder: {initial: {diameter: 36, length: 20}, changed: {diameter: 46, length: 30}},
  bushing: {initial: {outer: 40, bore: 20, length: 20}, changed: {outer: 40, bore: 24, length: 20}},
  plate_with_hole: {initial: {width: 40, height: 40, thickness: 20, bore: 20}},
};

/** Compare native probe output with independent fixture geometry. Never grants acceptance. */
export function compareSimpleDrawingProbe(scenario, evidence) {
  if (!Object.hasOwn(nominal, scenario)) throw new Error(`Unknown scenario: ${scenario}`);
  const checks = [];
  function number(name, actual, expected, tolerance, unit) {
    const present = Number.isFinite(actual);
    checks.push({name, expected, observed: present ? actual : null, tolerance, unit,
      status: actual === undefined ? 'missing' : !present ? 'mismatch' : Math.abs(actual - expected) <= tolerance ? 'matched' : 'mismatch'});
  }
  function flag(name, value) {
    checks.push({name, observed: value ?? null, status: value === undefined ? 'missing' : value === true ? 'matched' : 'mismatch'});
  }
  if (scenario === 'bushing') {
    const volume = ({outer, bore, length}) => Math.PI * (outer ** 2 - bore ** 2) * length / 4;
    for (const [stage, fixture] of [['before', nominal.bushing.initial], ['after', nominal.bushing.changed], ['reopened', nominal.bushing.changed]]) {
      number(`${stage}.volume`, evidence?.volume_mm3?.[stage], volume(fixture), 0.01, 'mm3');
    }
    for (const [index, stage] of ['before', 'after', 'reopened'].entries())
      number(`${stage}.bore`, evidence?.dimensions_mm?.bore?.[index], index ? 24 : 20, 0.001, 'mm');
    number('outer', evidence?.dimensions_mm?.outer, 40, 0.001, 'mm');
    number('length', evidence?.dimensions_mm?.length, 20, 0.001, 'mm');
  } else if (scenario === 'plate_with_hole') {
    const p = nominal.plate_with_hole.initial;
    const resized = evidence?.resize?.status === 'checked';
    flag('resize.stage', resized ? true : undefined);
    const volume = bore => p.width * p.height * p.thickness - Math.PI * (bore / 2) ** 2 * p.thickness;
    for (const [stage, model, bore] of [
      ['build', evidence?.build?.model, 20],
      ['resize.after', evidence?.resize?.after_model, 24],
      ['reopen', evidence?.reopen?.model, resized ? 24 : 20],
    ]) {
      const m = model?.measurement;
      flag(`${stage}.measurement_valid`, m?.valid);
      number(`${stage}.body_count`, m?.body_count, 1, 0, 'count');
      number(`${stage}.volume`, m?.volume_mm3, volume(bore), 0.01, 'mm3');
      for (const [i, expected] of [40, 40, 20].entries()) number(`${stage}.size_${i}`, m?.size_mm?.[i], expected, 0.001, 'mm');
    }
    number('resize.hatch_area', evidence?.resize?.drawing?.hatch?.total_area_mm2, 320, 0.1, 'mm2');
  } else {
    // Shaft probe writes alternating request/result entries, not a summary file.
    const entries = Array.isArray(evidence) ? evidence : [];
    for (const [operation, fixture, stage, occurrence] of [['create_shaft_drawing', nominal.cylinder.initial, 'initial', 0], ['regenerate_shaft_drawing', nominal.cylinder.changed, 'changed', 0], ['regenerate_shaft_drawing', nominal.cylinder.changed, 'reopened', 1]]) {
      const indexes = entries.flatMap((entry, index) => entry?.request?.id === operation ? [index] : []);
      const index = indexes[occurrence];
      const result = index === undefined ? undefined : entries[index + 1]?.result;
      const dimensions = result?.drawing_evidence?.dimensions;
      const m=result?.measurement;
      flag(stage+'.measurement_valid',m?.valid);
      number(stage+'.body_count',m?.body_count,1,0,'count');
      number(stage+'.volume',m?.volume_mm3,Math.PI*fixture.diameter**2*fixture.length/4,0.01,'mm3');
      for(const [i,expected] of [fixture.diameter,fixture.diameter,fixture.length].entries())
        number(stage+'.size_'+i,m?.size_mm?.[i],expected,0.001,'mm');
      for (const [label, value, type] of [['diameter', fixture.diameter, 'CircularDimension'], ['length', fixture.length, 'LinearDimension']]) {
        const matches = dimensions?.filter(d => d.native_type === type && Number.isFinite(d.value) && Math.abs(d.value - value) <= 0.001);
        flag(`${stage}.${label}_dimension_present`, dimensions ? matches.length === 1 : undefined);
      }
    }
  }
  const stopped = Array.isArray(evidence) ? evidence.some(e => e?.status === 'stopped' || (e?.result?.status && e.result.status !== 'succeeded')) : evidence?.status === 'stopped';
  const mismatch = checks.some(c => c.status === 'mismatch');
  return {scenario, status: stopped || mismatch ? 'failed' : 'draft', checks,
    diagnostics: checks.filter(c => c.status === 'missing').map(c => ({code: 'missing_stage_or_observation', message: `Missing stage or observation: ${c.name}`})),
    missing_acceptance: ['complete initial/change/reopen evidence', 'GRB and PDF verification', 'sources and named engineering review'],
    note: 'Numerical matches are partial probe evidence, not acceptance or proof of artifact freshness.'};
}

// JSON summaries and the cylinder journal are native JSON; bushing and plate
// journals are JSONL and contain a phase=summary record on successful completion.
async function main(args) {
  const usage = 'Usage: node scripts/simple-drawing-oracle.mjs <cylinder|bushing|plate_with_hole> <probe.json|journal.jsonl>';
  if (args.length !== 2 || !Object.hasOwn(nominal, args[0]))
    return {exit: 2, report: {status: 'error', diagnostics: [{code: 'usage', message: usage}]}};
  try {
    const raw = await readFile(args[1], 'utf8');
    let data;
    try { data = JSON.parse(raw.replace(/^\uFEFF/, '')); }
    catch {
      const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim());
      if (!lines.length) throw new Error('Empty input');
      data = lines.map(line => JSON.parse(line));
    }
    const scenario = args[0];
    if (scenario !== 'cylinder' && Array.isArray(data)) {
      if (data.some(row => row?.phase === 'stopped' || row?.unresolved_request))
        throw new Error('Journal records a stopped or unresolved operation');
      const summaries = data.filter(row => row?.phase === 'summary');
      if (summaries.length !== 1) throw new Error('Expected exactly one phase=summary record in JSONL');
      data = summaries[0];
    }
    if (scenario === 'cylinder' ? !Array.isArray(data) : !data || typeof data !== 'object' || Array.isArray(data))
      throw new Error('Input does not have the expected probe shape');
    const report = compareSimpleDrawingProbe(scenario, data);
    if (!report.checks.some(check => check.status === 'matched')) {
      report.status = 'failed';
      report.diagnostics.push({code: 'no_comparable_observations', message: 'No comparable observations were found in the probe evidence'});
    }
    return {exit: report.status === 'draft' ? 0 : 1, report};
  } catch (error) {
    return {exit: 1, report: {scenario: args[0], status: 'error', diagnostics: [{code: 'invalid_evidence', message: String(error.message)}]}};
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {exit, report} = await main(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(report)}\n`);
  process.exitCode = exit;
}
