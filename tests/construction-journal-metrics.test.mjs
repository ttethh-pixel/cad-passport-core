import assert from 'node:assert/strict';
import test from 'node:test';
import {summarizeConstructionJournal} from '../scripts/summarize-construction-journal.mjs';

const instance = '1700-999999';
const child = '77777777-7777-4777-8777-777777777777';
const save = '88888888-8888-4888-8888-888888888888';
const second = '99999999-9999-4999-8999-999999999999';
const t0 = '2026-12-04T00:00:00.000Z';
const t1 = '2026-12-04T00:00:01.000Z';
const t2 = '2026-12-04T00:00:02.000Z';
const bytes = rows => Buffer.from(rows.map(row => JSON.stringify(row)).join('\n')+'\n');
const log = rows => bytes(rows.map((row, i) => ({task_id:'test',sequence:i+1,utc:t0,...row})));
const input = {kind:'task_input',provider:'API',mode:'Codemode',submitted_s:1.6};
const request = (call_id, tool, op, operation_id) => ({kind:'mcp_request',call_id,tool,operation_id,
  instance_id:instance,arguments:{id:op,args:{path:'C:/test.grb'}}});
const response = (call_id, tool, operation_id, fields) => ({kind:'mcp_response',call_id,tool,operation_id,
  instance_id:instance,duration_s:0.25,status:'succeeded',...fields});
const journalRow = (operation_id,id,status='succeeded') => ({source:'operations.jsonl',instance_id:instance,
  entry:{instance_id:instance,operation_id,id,status,time:t0,finished:t1}});

test('measures API and native calls up to confirmed save, excluding a later reopen', () => {
  const events = log([
    input,
    {kind:'provider_request',item_id:'api-1'},
    {kind:'provider_response',item_id:'api-1',duration_s:0.125},
    {kind:'usage',provider:'API',item_id:'api-1',usage:{prompt_tokens:80,completion_tokens:17}},
    request('plan','tflex_codemode_execute','recipe:plate','parent'),
    response('plan','tflex_codemode_execute','parent',{result:{structuredContent:{children:[child]}}}),
    request('reject','tflex_run','create_cylinder','rejected'),
    response('reject','tflex_run','rejected',{status:'failed'}),
    request('save','tflex_run','save_document',save),
    response('save','tflex_run',save,{utc:t2,monotonic_s:4}),
    request('reopen','tflex_run','open_document',second),
    response('reopen','tflex_run',second),
  ]);
  const native = bytes([journalRow(child,'create_block'), journalRow(save,'save_document'),
    journalRow(second,'open_document')]);
  const measured = summarizeConstructionJournal(events,native);
  assert.equal(measured.scope,'through_confirmed_save');
  assert.deepEqual(measured.metrics,{model_requests:1,provider_wall_s:0.125,input_tokens:80,
    output_tokens:17,time_to_save_s:2.4,cad_tool_wall_s:0.75,cad_native_mutation_s:2});
  assert.deepEqual(measured.calls,{codemode:1,stepwise:1,codemode_succeeded:1,stepwise_succeeded:0,incomplete:0,reconciled:0});
  assert.equal(measured.native_operations.length,2);
});

test('uses null for missing token counts, save time and incomplete native operations', () => {
  const events = log([input,{kind:'provider_request',item_id:'api-1'},
    {kind:'provider_response',item_id:'api-1',duration_s:1},
    request('work','tflex_run','create_block',child)]);
  const measured = summarizeConstructionJournal(events,bytes([journalRow(child,'create_block','running')]));
  assert.equal(measured.metrics.input_tokens,null);
  assert.equal(measured.metrics.output_tokens,null);
  assert.equal(measured.metrics.time_to_save_s,null);
  assert.equal(measured.metrics.cad_tool_wall_s,null);
  assert.equal(measured.metrics.cad_native_mutation_s,null);
  assert.equal(measured.calls.incomplete,1);
});

test('requires selecting a save when a task has multiple confirmed saves', () => {
  const events = log([input,request('one','tflex_run','save_document',save),
    response('one','tflex_run',save,{utc:t1}),request('two','tflex_run','save_document',second),
    response('two','tflex_run',second,{utc:t2})]);
  assert.throws(()=>summarizeConstructionJournal(events),/Choose a save UUID/);
  const measured = summarizeConstructionJournal(events,undefined,{saveOperation:save});
  assert.equal(measured.metrics.time_to_save_s,1);
  assert.equal(measured.save.clock,'utc_from_task_input');
});

test('keeps Codex provider counters unknown when only turn and thread usage are visible', () => {
  const events = log([{...input,provider:'Codex'},{kind:'model_turn_input'},
    {kind:'usage',usage:{total:{inputTokens:1200}}}]);
  const measured = summarizeConstructionJournal(events);
  assert.equal(measured.metrics.model_requests,null);
  assert.equal(measured.metrics.input_tokens,null);
});

test('rejects responses for a different request or task', () => {
  const events = log([input,request('work','tflex_run','create_block',child),
    response('work','tflex_measure',child)]);
  assert.throws(()=>summarizeConstructionJournal(events),/correlation/);
  assert.throws(()=>summarizeConstructionJournal(log([input,{kind:'usage',task_id:'other'}])),/sequence/);
});

test('recovers an exact native write from the task journal without repeating it in metrics', () => {
  const work = request('work','tflex_run','create_block',child);
  Object.assign(work.arguments,{document_id:'doc',expected_revision:0,operation_id:child});
  const {operation_id, ...expected_request} = work.arguments;
  const context = {document:{document_id:'doc',revision:1}};
  const reconcile = {...request('check','tflex_operation_reconcile',null,child),
    arguments:{operation_id,expected_request}};
  const receipt = response('check','tflex_operation_reconcile',child,{
    result:{structuredContent:{request_matches:true,context,operation:{
      operation_id, id:'create_block', status:'succeeded', document_after:context.document,
    }}},
  });
  const rows = [input,work,response('work','tflex_run',child,{status:'exception'}),reconcile,receipt,
    request('save','tflex_run','save_document',save),response('save','tflex_run',save,{utc:t2})];
  const native = bytes([journalRow(child,'create_block'),journalRow(save,'save_document')]);
  const measured = summarizeConstructionJournal(log(rows),native);
  assert.equal(measured.metrics.cad_tool_wall_s,.75);
  assert.equal(measured.metrics.cad_native_mutation_s,2);
  assert.equal(measured.calls.stepwise_succeeded,1);
  assert.equal(measured.calls.reconciled,1);
  assert.equal(measured.calls.incomplete,0);

  reconcile.arguments.expected_request={...expected_request,expected_revision:2};
  const mismatch=summarizeConstructionJournal(log(rows),native);
  assert.equal(mismatch.calls.reconciled,0);
  assert.equal(mismatch.calls.incomplete,1);
  assert.equal(mismatch.metrics.cad_native_mutation_s,null);
});

test('partial package reconciliation and continuation never double-count native children', () => {
  const batch = request('package','tflex_codemode_execute','recipe:plate','parent');
  Object.assign(batch.arguments,{document_id:'doc',expected_revision:0,operation_id:'parent'});
  const {operation_id, ...expected_request} = batch.arguments;
  const events = log([input,batch,
    response('package','tflex_codemode_execute','parent',{status:'outcome_unknown'}),
    {...request('check','tflex_operation_reconcile',null,'parent'),arguments:{operation_id,expected_request}},
    response('check','tflex_operation_reconcile','parent',{status:'partial',result:{structuredContent:{
      status:'partial',operation_id,request_matches:true,checkpoint_confirmed:true,
      children:[child],context:{document:{document_id:'doc',revision:1}},
    }}}),
    request('resume','tflex_codemode_execute','recipe:plate','new-parent'),
    response('resume','tflex_codemode_execute','new-parent',{result:{structuredContent:{children:[child,second]}}}),
  ]);
  const summary=summarizeConstructionJournal(events,bytes([journalRow(child,'create_block'),journalRow(second,'boolean')]));
  assert.equal(summary.calls.codemode,2);
  assert.equal(summary.calls.codemode_succeeded,1);
  assert.equal(summary.calls.reconciled,1);
  assert.equal(summary.metrics.cad_native_mutation_s,2);
});
