import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { catalogEvidence, annotateOperation } from '../mcp/catalog-evidence.mjs';
test('missing and malformed acceptance manifests cannot promote historical operation labels', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tflex-acceptance-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let evidence = await catalogEvidence({ projectRoot: root });
  assert.deepEqual(evidence.modes, []);
  const historical = { id: 'extrude', status: 'verified', verification: { old: true } };
  assert.equal(annotateOperation(historical, evidence).acceptance.recommended, false);
  const folder = path.join(root, 'catalog', 'batches'); await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, 'invalid.json'), '{broken');
  evidence = await catalogEvidence({ projectRoot: root });
  assert.equal(evidence.batches[0].status, 'invalid'); assert.deepEqual(evidence.modes, []);
});
test('accepted evidence attaches only exact matching operation modes', () => {
  const modes = [{ operation_id: 'extrude', mode: 'depth-5', parameters: { depth_mm: 5 } }];
  assert.deepEqual(annotateOperation({ id: 'extrude' }, { modes }).acceptance.verified_modes, modes);
  assert.equal(annotateOperation({ id: 'create_block' }, { modes }).acceptance.recommended, false);
});
