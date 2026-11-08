import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inspectInstanceJournal } from '../mcp/journal-inspection.mjs';
const operation_id = '4060d3ac-0bff-4a77-8e1e-8102efc5bf7a';
const instance_id = '15572-639297406378613989';
test('offline journal preserves uncertainty and native terminal result wins over client timeout', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tflex-journal-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = path.join(root, 'instances', instance_id); await mkdir(folder, { recursive: true });
  const row = status => JSON.stringify({ operation_id, status, id: 'revolve_profile' }) + '\n';
  await writeFile(path.join(folder, 'operations.jsonl'), row('running'));
  await writeFile(path.join(folder, 'client-journal.jsonl'), row('outcome_unknown'));
  let result = await inspectInstanceJournal(root, { instance_id, operation_id });
  assert.equal(result.status, 'outcome_unknown'); assert.equal(result.retry_allowed, false);
  await writeFile(path.join(folder, 'operations.jsonl'), row('running') + row('succeeded'));
  result = await inspectInstanceJournal(root, { instance_id, operation_id });
  assert.equal(result.status, 'succeeded'); assert.equal(result.model_reconciled, false);
  await writeFile(path.join(folder, 'operations.jsonl'), row('succeeded') + '{broken');
  assert.equal((await inspectInstanceJournal(root, { instance_id, operation_id })).status, 'outcome_unknown');
});
test('offline lookup rejects traversal and does not invent an outcome for missing journal', async () => {
  await assert.rejects(inspectInstanceJournal(os.tmpdir(), { instance_id: '../bad', operation_id }), /instance_id/);
  await assert.rejects(inspectInstanceJournal(os.tmpdir(), { instance_id, operation_id: 'bad' }), /UUID/);
  const result = await inspectInstanceJournal(os.tmpdir(), { instance_id, operation_id });
  assert.equal(result.status, 'not_found'); assert.equal(result.retry_allowed, false);
});
