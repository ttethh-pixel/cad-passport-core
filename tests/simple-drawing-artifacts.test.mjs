import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {verifySimpleDrawingArtifacts} from '../scripts/simple-drawing-artifacts.mjs';

test('full-cycle artifact integrity rejects damaged, missing and mistyped evidence', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'drawing-evidence-'));
  try {
    async function artifact(name, contents) {
      const data = Buffer.from(contents); await writeFile(path.join(dir, name), data);
      return {file: name, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex')};
    }
    const items = {};
    for (const stage of ['baseline', 'updated', 'reopened']) {
      items[stage] = await artifact(`${stage}.grb`, `native fixture ${stage}`);
      items[`${stage}Pdf`] = await artifact(`${stage}.pdf`, `%PDF-1.4\n${stage}`);
    }
    const summary = {status:'native_checks_passed', baseline:items.baseline, updated:items.updated, reopened:items.reopened,
      pdf:{baseline:items.baselinePdf, updated:items.updatedPdf, reopened:items.reopenedPdf}};
    const verify = () => verifySimpleDrawingArtifacts('bushing', summary, {baseDir:dir});
    assert.equal((await verify()).status, 'verified');
    await writeFile(path.join(dir, 'updated.pdf'), '%PDF-tampered');
    assert.equal((await verify()).status, 'failed');
    await writeFile(path.join(dir, 'updated.pdf'), '%PDF-1.4\nupdated');
    await rm(path.join(dir, 'reopened.grb'));
    assert.equal((await verify()).status, 'failed');
    await writeFile(path.join(dir, 'reopened.grb'), 'native fixture reopened');
    delete summary.pdf.reopened;
    assert.equal((await verify()).status, 'failed');
    summary.pdf.reopened = await artifact('bad.pdf', 'not a PDF');
    assert.equal((await verify()).status, 'failed');
  } finally { await rm(dir, {recursive:true, force:true}); }
});

test('shaft and plate require their distinct complete stages', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'drawing-stages-'));
  try {
    async function item(name, data) { await writeFile(path.join(dir,name),data); return {path:name, bytes:Buffer.byteLength(data), sha256:createHash('sha256').update(data).digest('hex')}; }
    const shaft=[];
    for(const stage of ['initial','rebuilt','reopened']){
      shaft.push({stage,grb:await item(stage+'.grb','fixture '+stage),pdf:await item(stage+'.pdf','%PDF-1.4 '+stage)});
    }
    assert.equal((await verifySimpleDrawingArtifacts('cylinder',shaft,{baseDir:dir})).status,'verified');
    assert.equal((await verifySimpleDrawingArtifacts('cylinder',shaft.slice(0,2),{baseDir:dir})).status,'failed');
    const [initial,updated,reopened]=shaft;
    const plate = {status:'native_checks_passed',saved:updated.grb,
      build:{saved:initial.grb,exports:{pdf:initial.pdf}},
      resize:{status:'checked',exports:{pdf:updated.pdf}},
      reopen:{saved:reopened.grb,exports:{pdf:reopened.pdf}}};
    const reused=shaft.map(row=>({...row,pdf:initial.pdf}));
    assert.equal((await verifySimpleDrawingArtifacts('cylinder',reused,{baseDir:dir})).status,'failed');
    assert.equal((await verifySimpleDrawingArtifacts('plate_with_hole',plate,{baseDir:dir})).status,'verified');
    delete plate.resize.exports.pdf;
    assert.equal((await verifySimpleDrawingArtifacts('plate_with_hole',plate,{baseDir:dir})).status,'failed');
  } finally { await rm(dir,{recursive:true,force:true}); }
});
