import test from 'node:test';
import assert from 'node:assert/strict';
import {compareSimpleDrawingProbe as compare} from '../scripts/simple-drawing-oracle.mjs';

test('bushing summary compares measured volumes independently and remains draft', () => {
  const v = d => Math.PI * (40 ** 2 - d ** 2) * 20 / 4;
  const result = compare('bushing', {status: 'native_checks_passed', volume_mm3: {before:v(20), after:v(24), reopened:v(24)}, dimensions_mm: {bore:[20,24,24], outer:40, length:20}});
  assert.equal(result.status, 'draft');
  assert.ok(result.checks.every(c => c.status === 'matched'));
});

test('missing and stopped evidence never passes', () => {
  for (const name of ['cylinder', 'bushing', 'plate_with_hole']) {
    assert.equal(compare(name, {}).status, 'draft');
    assert.ok(compare(name, {}).checks.some(c => c.status === 'missing'));
  }
  assert.equal(compare('plate_with_hole', {status:'stopped'}).status, 'failed');
  assert.equal(compare('cylinder', [{status:'stopped'}]).status, 'failed');
});

test('incorrect observation fails and plate uses actual probe measurement shape', () => {
  const m = {valid:true, body_count:1, volume_mm3:0, size_mm:[40,40,20]};
  const result = compare('plate_with_hole', {status:'native_checks_passed', build:{model:{measurement:m}}, reopen:{model:{measurement:m}}});
  assert.equal(result.status, 'failed');
  assert.ok(result.checks.some(c => c.name === 'build.volume' && c.status === 'mismatch'));
});

function cylinderDrawing(d,l){
  return {status:'succeeded',
    measurement:{valid:true,body_count:1,size_mm:[d,d,l],volume_mm3:Math.PI*d*d*l/4},
    drawing_evidence:{dimensions:[{native_type:'CircularDimension',value:d},{native_type:'LinearDimension',value:l}]}};
}

test('cylinder reads actual journal request and result pairs', () => {
  const result = compare('cylinder', [{request:{id:'create_shaft_drawing'}},{result:cylinderDrawing(36,20)}, {request:{id:'regenerate_shaft_drawing'}},{result:cylinderDrawing(46,30)}]);
  assert.equal(result.status, 'draft');
  assert.ok(result.checks.filter(c => !c.name.startsWith('reopened.')).every(c => c.status === 'matched'));
  assert.ok(result.checks.some(c => c.name === 'reopened.diameter_dimension_present' && c.status === 'missing'));
});

import {spawnSync} from 'node:child_process';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

 test('CLI reads native JSON and JSONL, reports missing stages and exits safely', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'drawing-oracle-'));
  const cli = path.resolve('scripts/simple-drawing-oracle.mjs');
  const run = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {encoding:'utf8'});
    assert.equal(result.stderr, '');
    return {code:result.status, report:JSON.parse(result.stdout)};
  };
  try {
    const partial = path.join(dir, 'probe.json');
    writeFileSync(partial, JSON.stringify({status:'native_checks_passed', dimensions_mm:{outer:40}}));
    let r = run('bushing', partial);
    assert.equal(r.code, 0);
    assert.equal(r.report.status, 'draft');
    assert.ok(r.report.diagnostics.some(d => d.code === 'missing_stage_or_observation' && d.message.includes('before.volume')));
    const journal = path.join(dir, 'journal.jsonl');
    const v = d => Math.PI * (40 ** 2 - d ** 2) * 20 / 4;
    const summary = {phase:'summary', status:'native_checks_passed', volume_mm3:{before:v(20),after:v(24),reopened:v(24)}, dimensions_mm:{bore:[20,24,24],outer:40,length:20}};
    writeFileSync(journal, [JSON.stringify({phase:'plan'}), JSON.stringify(summary)].join('\n'));
    r = run('bushing', journal);
    assert.equal(r.code, 0);
    assert.equal(r.report.status, 'draft');
    summary.volume_mm3.after = 1;
    writeFileSync(journal, [JSON.stringify({phase:'plan'}),JSON.stringify(summary)].join('\n'));
    assert.equal(run('bushing', journal).code, 1);
    writeFileSync(partial, '{}');
    assert.equal(run('bushing', partial).code, 1);
    writeFileSync(partial, '{invalid');
    assert.equal(run('bushing', partial).code, 1);
    assert.equal(run().code, 2);
  } finally { rmSync(dir, {recursive:true, force:true}); }
});

test('plate resize and reopen compare changed volume and hatch; legacy reopen remains baseline', () => {
  const volume = d => 40 * 40 * 20 - Math.PI * (d / 2) ** 2 * 20;
  const model = d => ({measurement:{valid:true, body_count:1, size_mm:[40,40,20], volume_mm3:volume(d)}});
  const old = compare('plate_with_hole', {build:{model:model(20)}, reopen:{model:model(20)}});
  assert.equal(old.status, 'draft');
  assert.equal(old.checks.find(c => c.name === 'resize.stage').status, 'missing');
  assert.equal(old.checks.find(c => c.name === 'reopen.volume').status, 'matched');
  const data = {build:{model:model(20)}, resize:{status:'checked', after_model:model(24), drawing:{hatch:{total_area_mm2:320}}}, reopen:{model:model(24)}};
  const changed = compare('plate_with_hole', data);
  assert.equal(changed.status, 'draft');
  assert.ok(changed.checks.every(c => c.status === 'matched'));
  data.reopen.model = model(20);
  assert.equal(compare('plate_with_hole', data).status, 'failed');
  data.reopen.model = model(24);
  data.resize.drawing.hatch.total_area_mm2 = 400;
  assert.equal(compare('plate_with_hole', data).status, 'failed');
});

test('second cylinder regeneration is checked against changed dimensions', () => {
  const entries = [{request:{id:'create_shaft_drawing'}},{result:cylinderDrawing(36,20)}, {request:{id:'regenerate_shaft_drawing'}},{result:cylinderDrawing(46,30)}, {request:{id:'regenerate_shaft_drawing'}},{result:cylinderDrawing(46,30)}];
  assert.ok(compare('cylinder', entries).checks.every(c => c.status === 'matched'));
  entries[5].result = cylinderDrawing(36,20);
  assert.equal(compare('cylinder', entries).status, 'failed');
});
