import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectBatchManifest } from './batch-verification.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Recheck hashes on each request; a historical label must never bypass the acceptance gate. */
export async function catalogEvidence({ projectRoot = root } = {}) {
  const directory = path.join(projectRoot, 'catalog', 'batches');
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return { batches: [], modes: [] }; throw error; }
  const batches = [];
  for (const entry of entries.filter(entry => entry.isFile() && entry.name.endsWith('.json')).sort((a, b) => a.name.localeCompare(b.name))) {
    const result = await inspectBatchManifest(path.join(directory, entry.name), { projectRoot });
    batches.push({ manifest: entry.name, ...result });
  }
  return { batches, modes: batches.filter(batch => batch.recommended === true).flatMap(batch => batch.recommendations.map(mode => ({ ...mode, batch_id: batch.batch_id, source_sha256: batch.source_sha256, evidence_sha256: batch.evidence_sha256 }))) };
}

export function annotateOperation(operation, evidence) {
  const modes = evidence.modes.filter(mode => mode.operation_id === operation.id);
  return { ...operation, acceptance: { recommended: modes.length > 0, verified_modes: modes,
    scope: 'Only listed parameter-scoped modes are accepted; the entire operation is not certified.',
    note: modes.length ? 'Current sources, bridge, saved artifacts and named review match.' : 'No currently valid reviewed package. Existing implementation and historical evidence remain available.' } };
}
