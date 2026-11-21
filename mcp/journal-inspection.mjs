import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** Offline evidence only: never reconnects, retries or declares a running mutation failed. */
export async function inspectInstanceJournal(dataDirectory, { instance_id, operation_id }) {
  if (!/^\d+-\d+$/.test(instance_id || '')) throw Error('Exact PID-startticks instance_id required');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operation_id || '')) throw Error('UUID v4 operation_id required');
  const folder = path.join(dataDirectory, 'instances', instance_id);
  const evidence = [];
  const warnings = [];
  for (const filename of ['operations.jsonl', 'client-journal.jsonl']) {
    let content;
    try { content = await readFile(path.join(folder, filename), 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; warnings.push(filename + ': missing'); continue; }
    let latest = null;
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      let row;
      try { row = JSON.parse(lines[i]); }
      catch { warnings.push(filename + ': unreadable record at line ' + (i + 1)); continue; }
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        warnings.push(filename + ': unreadable record at line ' + (i + 1));
        continue;
      }
      if (row.operation_id === operation_id) latest = row;
    }
    if (latest) evidence.push({ source: filename, persisted_status: latest.status, time: latest.time,
      operation: latest.id, request_hash: latest.request_hash, document_before: latest.document_before,
      document_after: latest.document_after });
  }
  // Native journal is authoritative over a transport timeout, but damaged journals need review.
  const native = evidence.find(row => row.source === 'operations.jsonl');
  const row = native || evidence[0];
  const terminal = new Set(['succeeded', 'failed', 'verification_failed', 'committed_unverified', 'cancelled']);
  const damaged = warnings.some(x => x.includes('unreadable'));
  const status = damaged ? 'outcome_unknown' : !row ? 'not_found' : !native || !terminal.has(row.persisted_status) ? 'outcome_unknown' : row.persisted_status;
  return { status, instance_id, operation_id, evidence, warnings, observation: 'persisted_journal_only',
    process_lifetime_verified: false, model_reconciled: false, retry_allowed: false,
    next_action: status === 'outcome_unknown' ? 'Do not repeat. Reconcile the same process lifetime if available; otherwise retain unknown outcome and inspect saved artifacts.' : 'Persisted outcome only. Inspect the current model separately before continuing construction.' };
}
