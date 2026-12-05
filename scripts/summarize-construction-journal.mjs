#!/usr/bin/env node
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

import {measureNativeMutations, sha256} from './measure-cad-scenario-coverage.mjs';

const batchTools = new Set(['tflex_codemode_execute', 'tflex_codemode_drawing']);
const observedCadTools = new Set(['tflex_run', ...batchTools, 'tflex_measure', 'tflex_list_faces',
  'tflex_list_edges', 'tflex_verify_model_features', 'tflex_get_context', 'tflex_inspect_flange_dimension_layout',
  'tflex_operation_status', 'tflex_operation_reconcile']);
const documentOperations = new Set(['create_document', 'open_document', 'close_test_document',
  'activate_test_document', 'save_document']);

function parseLines(bytes) {
  return bytes.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim())
    .map(line => {
      const row = JSON.parse(line);
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('Invalid JSONL record');
      return row;
    });
}

function indexed(rows, key) {
  const result = new Map();
  for (const row of rows) {
    if (typeof row[key] !== 'string' || !row[key] || result.has(row[key]))
      throw Error('Missing or duplicate journal identifier: ' + key);
    result.set(row[key], row);
  }
  return result;
}

const elapsed = value => Number.isFinite(value) && value >= 0;
const succeeded = row => row?.status === 'succeeded' && row.is_error !== true;
const unresolvedWrite = response => !response || ['exception','running','outcome_unknown'].includes(response.status);
const sum = values => values.reduce((total, value) => total + value, 0);

function providerMetrics(events, provider) {
  const unknown = {model_requests: null, provider_wall_s: null, input_tokens: null, output_tokens: null};
  if (provider !== 'API') return unknown;
  const requests = events.filter(row => row.kind === 'provider_request');
  if (!requests.length) return {...unknown, model_requests: 0, provider_wall_s: 0};
  const metrics = {...unknown, model_requests: requests.length};
  const responses = events.filter(row => row.kind === 'provider_response');
  const usages = events.filter(row => row.kind === 'usage' && row.provider === 'API');
  const haveKeys = [...requests, ...responses, ...usages].every(row => typeof row.item_id === 'string');
  if (!haveKeys) {
    if (responses.length === requests.length && responses.every(row => elapsed(row.duration_s)))
      metrics.provider_wall_s = sum(responses.map(row => row.duration_s));
    return metrics;
  }
  indexed(requests, 'item_id');
  const responseById = indexed(responses, 'item_id');
  const usageById = indexed(usages, 'item_id');
  const matched = requests.map(row => responseById.get(row.item_id));
  const reported = requests.map(row => usageById.get(row.item_id)?.usage);
  if (matched.every(row => elapsed(row?.duration_s))) metrics.provider_wall_s = sum(matched.map(row => row.duration_s));
  for (const [field, key] of [['input_tokens','prompt_tokens'], ['output_tokens','completion_tokens']]) {
    if (reported.every(usage => Number.isSafeInteger(usage?.[key]) && usage[key] >= 0))
      metrics[field] = sum(reported.map(usage => usage[key]));
  }
  return metrics;
}

function nativeMetrics(nativeBytes, calls) {
  if (!nativeBytes?.length) return {native_journal_sha256: null, cad_native_mutation_s: null, instances: []};
  const captured = parseLines(nativeBytes).filter(row => row.source === 'operations.jsonl');
  const observed = new Map();
  for (const row of captured) {
    if (!row.entry || row.entry.instance_id !== row.instance_id) throw Error('Invalid native journal wrapper');
    const group = observed.get(row.instance_id) ?? {rows: [], ids: new Set()};
    group.rows.push(row.entry);
    group.ids.add(row.entry.operation_id);
    observed.set(row.instance_id, group);
  }
  const selected = new Map();
  let unknown = false;
  for (const {request, response, receipt} of calls) {
    if (request.tool !== 'tflex_run' && !isBatch(request)) continue;
    const instance = response?.instance_id ?? request.instance_id;
    unknown ||= !receipt && unresolvedWrite(response);
    if (!instance) continue;
    const data = receipt ?? response?.result?.structuredContent;
    const inputs = isBatch(request) && Array.isArray(data?.children) ? data.children : [request.operation_id];
    const ids = selected.get(instance) ?? new Set();
    for (const id of inputs) {
      if (id && (receipt || succeeded(response) || observed.get(instance)?.ids.has(id))) ids.add(id);
    }
    if (ids.size) selected.set(instance, ids);
  }
  const instances = [...selected].map(([instance_id, ids]) => {
    const rows = observed.get(instance_id)?.rows ?? [];
    const journal = rows.map(row => JSON.stringify(row)).join('\n');
    return measureNativeMutations(journal, {instance_id, operation_ids: [...ids]});
  });
  return {
    native_journal_sha256: sha256(nativeBytes),
    cad_native_mutation_s: !unknown && instances.length && instances.every(row => elapsed(row.cad_native_mutation_s))
      ? sum(instances.map(row => row.cad_native_mutation_s)) : null,
    instances,
  };
}

const isBatch = request => batchTools.has(request.tool) || (request.tool === 'tflex_run' &&
  typeof request.arguments?.id === 'string' && request.arguments.id.startsWith('recipe:'));
const isStepwise = request => request.tool === 'tflex_run' && !isBatch(request) &&
  !documentOperations.has(request.arguments?.id);

function linkReconciledWrites(calls) {
  const pending = new Map();
  for (const call of calls) {
    const {request, response} = call;
    const instance = response?.instance_id ?? request.instance_id;
    if (!instance || !request.operation_id) continue;
    const key = JSON.stringify([instance, request.operation_id]);
    if (request.tool === 'tflex_run' || isBatch(request)) {
      if (unresolvedWrite(response)) pending.set(key, call);
      continue;
    }
    if (request.tool !== 'tflex_operation_reconcile') continue;
    const original = pending.get(key);
    const receipt = response?.result?.structuredContent;
    if (!original || !receipt || receipt.request_matches !== true) continue;
    const {operation_id, ...expected} = original.request.arguments ?? {};
    if (operation_id !== request.operation_id || response.operation_id !== operation_id
        || response.sequence <= (original.response?.sequence ?? original.request.sequence)
        || !isDeepStrictEqual(request.arguments?.expected_request, expected)) continue;
    const current = receipt.context?.document;
    if (current?.document_id !== expected.document_id || typeof current?.document_id !== 'string'
        || !Number.isSafeInteger(expected.expected_revision) || !Number.isSafeInteger(current.revision)
        || current.revision <= expected.expected_revision) continue;

    if (isBatch(original.request)) {
      if (receipt.operation_id !== operation_id || receipt.checkpoint_confirmed !== true
          || !Array.isArray(receipt.children) || !receipt.children.length
          || !['partial', 'succeeded'].includes(receipt.status)) continue;
      original.receipt = receipt;
    } else {
      const operation = receipt.operation;
      const after = operation?.document_after ?? operation?.context?.document;
      if (receipt.mutation_unblocked === false || operation?.operation_id !== operation_id
          || operation?.id !== expected.id || operation?.status !== 'succeeded'
          || after?.document_id !== current.document_id || after?.revision !== current.revision) continue;
      original.receipt = operation;
    }
    pending.delete(key);
  }
}

export function summarizeConstructionJournal(bytes, nativeBytes, {saveOperation} = {}) {
  const all = parseLines(bytes);
  const inputs = all.filter(row => row.kind === 'task_input');
  if (inputs.length !== 1) throw Error('Expected exactly one task input in the journal');
  const [input] = inputs;
  if (!input.task_id || !all.every((row, i) => row.task_id === input.task_id &&
      Number.isSafeInteger(row.sequence) && row.sequence > (all[i-1]?.sequence ?? 0)))
    throw Error('Invalid task or event sequence');
  const requests = indexed(all.filter(row => row.kind === 'mcp_request'), 'call_id');
  const responses = indexed(all.filter(row => row.kind === 'mcp_response'), 'call_id');
  for (const [id,response] of responses) {
    const request = requests.get(id);
    if (!request || request.sequence >= response.sequence || request.tool !== response.tool)
      throw Error('Invalid MCP response correlation: ' + id);
  }
  const saves = [...responses.values()].filter(response =>
    succeeded(response) && requests.get(response.call_id)?.arguments?.id === 'save_document');
  if (!saveOperation && saves.length > 1) throw Error('Several saves are confirmed. Choose a save UUID.');
  const save = saveOperation ? saves.find(row => row.operation_id === saveOperation) : saves[0];
  if (saveOperation && !save) throw Error('Specified save UUID has no confirmed success');
  const events = save ? all.filter(row => row.sequence <= save.sequence) : all;
  const calls = [...requests].filter(([,row]) => !save || row.sequence <= save.sequence)
    .map(([id, request]) => ({request, response: responses.get(id)}))
    .map(({request,response}) => ({request,response: !save || response?.sequence <= save.sequence ? response : undefined}));
  linkReconciledWrites(calls);
  const measuredCalls = calls.filter(({request}) => observedCadTools.has(request.tool));
  const cadWall = measuredCalls.every(({response}) => elapsed(response?.duration_s))
    ? sum(measuredCalls.map(({response}) => response.duration_s)) : null;
  const native = nativeMetrics(nativeBytes, calls);
  const timeToSave = save && (elapsed(save.monotonic_s) && elapsed(input.submitted_s)
    ? save.monotonic_s - input.submitted_s : (Date.parse(save.utc) - Date.parse(input.utc)) / 1000);
  const savePath = save ? requests.get(save.call_id).arguments.args?.path ?? null : null;
  return {
    version: 1, kind: 'observed_chat_journal', task_id: input.task_id, provider: input.provider, mode: input.mode,
    evidence_sha256: sha256(bytes), native_journal_sha256: native.native_journal_sha256,
    scope: save ? 'through_confirmed_save' : 'recorded_events_without_confirmed_save',
    save: save ? {operation_id: save.operation_id, path: savePath,
      clock: elapsed(save.monotonic_s) && elapsed(input.submitted_s) ? 'monotonic_from_submission' : 'utc_from_task_input'} : null,
    metrics: {...providerMetrics(events, input.provider), time_to_save_s: elapsed(timeToSave) ? timeToSave : null,
      cad_tool_wall_s: cadWall, cad_native_mutation_s: native.cad_native_mutation_s},
    calls: {
      codemode: calls.filter(({request}) => isBatch(request)).length,
      stepwise: calls.filter(({request}) => isStepwise(request)).length,
      codemode_succeeded: calls.filter(({request,response,receipt}) => isBatch(request) && succeeded(receipt ?? response)).length,
      stepwise_succeeded: calls.filter(({request,response,receipt}) => isStepwise(request) && succeeded(receipt ?? response)).length,
      incomplete: calls.filter(({response,receipt}) => !receipt && unresolvedWrite(response)).length,
      reconciled: calls.filter(({receipt}) => Boolean(receipt)).length,
    },
    native_operations: native.instances.flatMap(instance => instance.operations.map(operation =>
      ({instance_id: instance.instance_id, ...operation}))),
  };
}

async function main(args) {
  if (args.length < 1 || args.length > 2) throw Error('Usage: node scripts/summarize-construction-journal.mjs TASK_FOLDER [SAVE_UUID]');
  const [folder, saveOperation] = args;
  const [events, native] = await Promise.all([
    readFile(path.join(folder, 'events.jsonl')),
    readFile(path.join(folder, 'cad-operations.jsonl')).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    }),
  ]);
  console.log(JSON.stringify(summarizeConstructionJournal(events, native, {saveOperation}), null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { await main(process.argv.slice(2)); }
  catch (error) {
    console.error(JSON.stringify({status: 'invalid_input', message: error.message}));
    process.exitCode = 2;
  }
}
