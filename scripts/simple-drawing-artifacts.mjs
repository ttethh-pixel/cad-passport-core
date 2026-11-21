// Offline integrity evidence only; this does not inspect native GRB structure or grant acceptance.
import {readFile,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';

export async function verifySimpleDrawingArtifacts(scenario, evidence, {baseDir = process.cwd()} = {}) {
  const checks = [], diagnostics = [];
  const fail = (name, message) => { checks.push({name, status: 'failed'}); diagnostics.push({code: 'invalid_artifact_evidence', message}); };
  let required;
  if (scenario === 'cylinder') {
    const stages = ['initial', 'rebuilt', 'reopened'];
    required = stages.flatMap(stage => {
      const rows = Array.isArray(evidence) ? evidence.filter(row => row?.stage === stage) : [];
      if (rows.length !== 1) fail(stage, `Expected exactly one ${stage} artifact stage`);
      return ['grb', 'pdf'].map(type => [`${stage}.${type}`, rows[0]?.[type], type]);
    });
    if (Array.isArray(evidence) && evidence.some(row => row?.status === 'stopped' || (row?.result?.status && row.result.status !== 'succeeded'))) fail('journal', 'Journal records a stopped or unsuccessful operation');
  } else if (scenario === 'bushing') {
    if (evidence?.status !== 'native_checks_passed') fail('summary', 'Successful summary is missing');
    required = ['baseline', 'updated', 'reopened'].flatMap(stage => [[`${stage}.grb`, evidence?.[stage], 'grb'], [`${stage}.pdf`, evidence?.pdf?.[stage], 'pdf']]);
  } else if (scenario === 'plate_with_hole') {
    if (evidence?.status !== 'native_checks_passed' || evidence?.resize?.status !== 'checked') fail('summary', 'Successful resize summary is missing');
    required = [['initial.grb', evidence?.build?.saved, 'grb'], ['initial.pdf', evidence?.build?.exports?.pdf, 'pdf'],
      ['updated.grb', evidence?.saved, 'grb'], ['updated.pdf', evidence?.resize?.exports?.pdf, 'pdf'],
      ['reopened.grb', evidence?.reopen?.saved, 'grb'], ['reopened.pdf', evidence?.reopen?.exports?.pdf, 'pdf']];
  } else throw new Error(`Unknown scenario: ${scenario}`);
  // Include any additional declared GRB/PDF evidence, including nested journal records.
  const mandatoryCount=required.length;
  const seen = new Set(required.map(([, obj]) => obj).filter(Boolean));
  function collect(value, name) {
    if (!value || typeof value !== 'object') return;
    const filename = value.file ?? value.path;
    if (typeof filename === 'string' && /\.(grb|pdf)$/i.test(filename) && ('sha256' in value || 'bytes' in value)) {
      if (!seen.has(value)) { seen.add(value); required.push([name, value, path.extname(filename).slice(1).toLowerCase()]); }
      return;
    }
    for (const [key, child] of Object.entries(value)) collect(child, `${name}.${key}`);
  }
  collect(evidence, 'evidence');
  const root=await realpath(baseDir);
  const requiredPaths=new Set();
  for (const [index,[name,item,type]] of required.entries()) {
    const filename = item?.file ?? item?.path;
    if (typeof filename !== 'string' || !filename || path.extname(filename).toLowerCase() !== `.${type}` ||
        !Number.isSafeInteger(item?.bytes) || item.bytes <= 0 || !/^[a-f\d]{64}$/i.test(item?.sha256 ?? '')) {
      fail(name, `Missing or invalid ${type.toUpperCase()} evidence: ${name}`); continue;
    }
    try {
      const resolved=await realpath(path.resolve(root,filename));
      const relative=path.relative(root,resolved);
      if(!relative||path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep)){
        fail(name,`Artifact is outside its run directory: ${name}`);continue;
      }
      if(index<mandatoryCount){
        if(requiredPaths.has(resolved)){fail(name,`Artifact path is reused between required stages: ${name}`);continue;}
        requiredPaths.add(resolved);
      }
      const data=await readFile(resolved);
      if (data.length !== item.bytes || createHash('sha256').update(data).digest('hex') !== item.sha256.toLowerCase() ||
          (type === 'pdf' && !data.subarray(0, 5).equals(Buffer.from('%PDF-')))) {
        fail(name, `Content, size, digest or type mismatch: ${name}`); continue;
      }
      checks.push({name, status: 'verified', bytes: data.length, sha256: item.sha256.toLowerCase()});
    } catch { fail(name, `Cannot read artifact: ${name}`); }
  }
  return {status: diagnostics.length ? 'failed' : 'verified', checks, diagnostics,
    note: 'File integrity only; GRB native format, drawing correctness and engineering approval require independent review.'};
}
