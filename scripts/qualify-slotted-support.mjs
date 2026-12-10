
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {appendFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {resolveWorkflowRefs} from '../mcp/workflow-refs.mjs';
import {previewWorkflowCandidate, saveWorkflowCandidate} from '../mcp/workflows.mjs';
import {launchOwned} from './coverage-runner.mjs';
import {cadProcesses, stopEmptyOwned} from './run-owned-missing-packages.mjs';
import {McpClient} from '../tests/mcp-client.mjs';

const [output, executable, bridge, option] = process.argv.slice(2);
const name = 'example_slotted_support';
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
const hashFile = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const sides = [-1, 1];
const samples = [
  {feature: 'base', point_mm: [55, 20, 15], enclosure: 'inside'},
  {feature: 'tower', point_mm: [25, 10, 60], enclosure: 'inside'},
  {feature: 'tower', point_mm: [31, 10, 60], enclosure: 'outside'},
  {feature: 'slot', point_mm: [9, 18, 85], enclosure: 'outside'},
  {feature: 'slot', point_mm: [11, 18, 85], enclosure: 'inside'},
  {feature: 'slot', point_mm: [9, 18, 69], enclosure: 'inside'},
  {feature: 'bore', point_mm: [7, 0, 15], enclosure: 'outside'},
  {feature: 'bore', point_mm: [8, 0, 15], enclosure: 'inside'},
  {feature: 'bore', point_mm: [14, 0, 60], enclosure: 'outside'},
  {feature: 'bore', point_mm: [16, 0, 60], enclosure: 'inside'},
  ...sides.flatMap(sign => [
    {feature: 'notches', point_mm: [55 * sign, 0, 15], enclosure: 'outside'},
    {feature: 'notches', point_mm: [55 * sign, 16, 15], enclosure: 'inside'},
    {feature: 'ribs', point_mm: [37 * sign, 0, 45], enclosure: 'inside'},
    {feature: 'ribs', point_mm: [37 * sign, 5.5, 45], enclosure: 'outside'},
  ]),
];

const report = {status:'failed', scope:'Expanded candidate through individual MCP calls'};
let owned, client, document, saved, createdOutput, pending;
const file = output && path.join(output, 'slotted-support.grb');
const pin = () => ({document_id:document.document_id, expected_revision:document.revision});
const call = (tool, args = {}) => client.tool(tool, args);
const journal = row => appendFile(path.join(output,'mcp-operations.jsonl'),JSON.stringify(row)+'\n');
async function run(id, args = {}) {
  const request = {id,args,operation_id:randomUUID(),...(document && pin())};
  await journal({phase:'intent',...request});
  pending=request.operation_id;
  const reply = await call('tflex_run',request);
  pending=null;
  await journal({phase:'result',id,operation_id:request.operation_id,status:reply.status,document:reply.context?.document});
  assert.equal(reply.status,'succeeded',id);
  document = reply.context?.document ?? null;
  if (id === 'create_document' || id === 'close_test_document') saved = false;
  if (id === 'save_document' || id === 'open_document') saved = true;
  return reply;
}
async function verify() {
  const {context, measurement} = await call('tflex_measure');
  assert.equal(context.document.document_id,document.document_id);
  assert.equal(context.document.revision,document.revision);
  assert.equal(measurement.valid,true);
  assert.equal(measurement.body_count,1);
  assert.deepEqual(measurement.size_mm,[120,70,100]);
  assert(Math.abs(measurement.volume_mm3-367618.93533)<.03, 'Volume differs from independent Codex build');
  const top = context.operations.filter(row=>row.top_level);
  assert.equal(top.length,1);
  const proof = await call('tflex_sample_material',{target_ref:top[0].ref,points_mm:samples.map(row=>row.point_mm)});
  assert.equal(proof.status,'succeeded');
  assert.equal(proof.target_ref?.document_id,document.document_id);
  assert.equal(proof.target_ref?.revision,document.revision);
  assert.equal(proof.samples.length,samples.length);
  proof.samples.forEach((row,index)=>assert.equal(row.enclosure,samples[index].enclosure,JSON.stringify(samples[index])));
  return {size_mm:measurement.size_mm,volume_mm3:measurement.volume_mm3,samples};
}
try {
  assert([output,executable,bridge].every(file=>file && path.isAbsolute(file)),
    'Usage: qualify-slotted-support.mjs <new output> <CAD executable> <installed bridge DLL>');
  assert(option===undefined||option==='--allow-other-instances','Unknown argument');
  if (!option) assert.deepEqual(await cadProcesses(),[]);
  await mkdir(output);
  createdOutput=true;
  const definition=await readJson(new URL('../examples/slotted-support.workflow.json',import.meta.url));
  const registry=path.join(output,'recipes');
  const manifest=await saveWorkflowCandidate({name,title:'Опора с пазом и ступенчатым каналом',...definition},
    registry,[bridge, path.resolve('mcp/engineer-server.mjs')]);
  const preview=await previewWorkflowCandidate(name,{},registry);
  assert.equal(preview.direct_run_allowed,false);
  assert.deepEqual(preview.steps,definition.steps);
  owned=await launchOwned({executable,registrationFile:path.join(output,'owned.json'),waitMs:35000});
  client=new McpClient(path.resolve('mcp/engineer-server.mjs'),{env:{TFLEX_RESEARCH_MODE:'1'},timeout:35000});
  await client.initialize();
  const connection=await call('tflex_connect',{process_id:owned.process_id});
  assert.equal(connection.instance_id,owned.instance_id);
  assert.deepEqual(connection.documents,[]);
  assert.equal(connection.versions.bridge_sha256.toLowerCase(),await hashFile(bridge));
  Object.assign(report,{source_sha256:manifest.source_sha256,dependency_digest:manifest.dependency_digest,
    bridge_sha256:manifest.dependencies[0].sha256,tflex_version:connection.versions.tflex_version,run_id:owned.instance_id});
  const start=performance.now();
  await run('create_document');
  await run('activate_test_document');
  const refs={};
  for (const step of preview.steps) {
    const current=await call('tflex_get_context');
    assert.equal(current.document.document_id,document.document_id);
    assert.equal(current.document.revision,document.revision);
    const {created_ref}=await run(step.id,resolveWorkflowRefs(step.args,current,refs,new Map()));
    refs[step.key]=created_ref;
  }
  report.build=await verify();
  await run('save_document',{path:file});
  report.seconds_to_save=(performance.now()-start)/1000;
  report.file_sha256=await hashFile(file);
  await run('close_test_document');
  await run('open_document',{path:file,keep_file_links:true});
  report.reopened=await verify();
  assert.equal(await hashFile(file),report.file_sha256);
  await run('close_test_document');
  assert.deepEqual((await call('tflex_list_documents')).documents,[]);
  report.checks=[
    {id:'candidate_operations',passed:true,count:preview.steps.length},
    {id:'native_geometry',passed:true,count:samples.length},
    {id:'reopened_document',passed:true,count:samples.length},
  ];
} catch (error) {
  report.error=error.message;
  process.exitCode=1;
} finally {
  try {
    if (client) {
      if (document && !pending && !saved) await run('save_document',{path:path.join(output,'diagnostic.grb')});
      if (document && saved && !pending) await run('close_test_document');
      await call('tflex_disconnect');
    }
    if (owned) await stopEmptyOwned(owned);
    if (report.checks) {
      report.checks.push({id:'owned_process_closed',passed:true});
      report.status='passed';
    }
  } catch (error) {
    report.cleanup_error=error.message;
    process.exitCode=1;
  } finally {
    client?.close();
    if (createdOutput) await writeFile(path.join(output,'evidence.json'),JSON.stringify(report,null,2)+'\n');
    else console.error(JSON.stringify(report));
  }
}
