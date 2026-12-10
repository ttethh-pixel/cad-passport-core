/** Run selected official C2CAD reference translations in one freshly owned CAD. */
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../tests/mcp-client.mjs';
import {launchOwned} from './coverage-runner.mjs';
import {stopEmptyOwned} from './run-owned-missing-packages.mjs';
import {translateC2cadCase} from './translate-qwen-c2cad.mjs';

const server=fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url));
const project=(source,ids)=>{
  const cases=source.split(/\r?\n/).filter(line=>line.trim()).map(line=>JSON.parse(line));
  assert.equal(new Set(cases.map(row=>row.case_id)).size,cases.length,'Duplicate source case ID');
  return ids.map(id=>{
    const original=cases.find(row=>row.case_id===id);
    assert.ok(original,'Unknown C2CAD case: '+id);
    return translateC2cadCase(original);
  });
};

async function verifyClosedAndReopened(client,document,expected){
  const context=await client.tool('tflex_get_context');
  assert.equal(context.document?.document_id,document.document_id,'Unexpected active document after reopen');
  assert.equal(context.document.revision,document.revision,'Unexpected revision after reopen');
  const operations=context.operations.filter(operation=>operation.top_level&&operation.ref?.kind==='operation');
  assert.equal(operations.length,expected.length,'Unexpected number of top-level operations after reopen');
  const byName=new Map(operations.map(operation=>[operation.name,operation.ref]));
  assert.equal(byName.size,operations.length,'Duplicate operation names after reopen');
  const proofs=[];
  for(const body of expected){
    const label='Source body '+body.source_index+' ('+body.result_step+')';
    const target_ref=byName.get(body.result_step);
    assert.ok(target_ref,label+' is missing after reopen');
    assert.equal(target_ref.document_id,document.document_id,label);
    assert.equal(target_ref.revision,document.revision,label);
    const result=await client.tool('tflex_measure',{target_ref});
    assert.equal(result.status,'succeeded',label);
    assert.equal(result.context?.document?.document_id,document.document_id,label);
    assert.equal(result.context.document.revision,document.revision,label);
    const {measurement}=result;
    assert.equal(measurement.valid,true,label);
    assert.equal(measurement.body_count,1,label);
    for(const key of ['min_mm','max_mm']){
      assert.equal(measurement[key]?.length,3,label+' '+key);
      assert(measurement[key].every((actual,index)=>Number.isFinite(actual)&&
        Math.abs(actual-body[key][index])<=.01),label+' '+key+' differs from reference');
    }
    assert(Number.isFinite(measurement.volume_mm3)&&
      Math.abs(measurement.volume_mm3-body.volume_mm3)<=Math.max(.001,body.volume_mm3*1e-6),
    label+' volume differs from reference');
    let samples;
    if(body.samples?.length){
      const material=await client.tool('tflex_sample_material',{target_ref,points_mm:body.samples.map(row=>row.point_mm)});
      assert.equal(material.status,'succeeded',label);
      assert.deepEqual(material.target_ref,target_ref,label+' material target');
      samples=material.samples;
      assert.deepEqual(samples.map(row=>row.point_mm),body.samples.map(row=>row.point_mm),label+' sample points');
      assert.deepEqual(samples.map(row=>row.enclosure),body.samples.map(row=>row.enclosure),label+' material classification');
    }
    proofs.push({source_id:body.source_id,result_step:body.result_step,measurement,...(samples&&{samples})});
  }
  return proofs;
}

async function qualify(sourceFile,output,executable,ids){
  assert(sourceFile&&output&&path.isAbsolute(executable??'')&&ids.length&&
    new Set(ids).size===ids.length&&ids.every(id=>/^[a-z][a-z0-9_]+$/.test(id)),
  'Usage: qualify-qwen-c2cad-translation.mjs <cases.jsonl> <new-output-dir> <absolute-CAD-exe> <case-id> [...]');
  output=path.resolve(output);
  await mkdir(output);
  const report={status:'failed',source_kind:'c2cad_bench_goldens',scope:'independent_native_solids',cases:[]};
  let owned,client,document,pendingMutation;
  const pin=()=>({document_id:document.document_id,expected_revision:document.revision});
  const run=async(id,args={})=>{
    pendingMutation={id,args,operation_id:randomUUID(),...(document&&pin())};
    const result=await client.tool('tflex_run',pendingMutation);
    assert.equal(result.status,'succeeded',id);
    const completed=pendingMutation.operation_id;
    pendingMutation=null;
    document=result.context?.document??null;
    return completed;
  };
  try {
    const source=await readFile(sourceFile,'utf8');
    report.source_sha256=createHash('sha256').update(source).digest('hex');
    const translations=project(source,ids);
    report.cases=translations.map(({id,status,unsupported})=>({id,translation_status:status,unsupported,status:'not_run'}));
    for(const row of translations){
      assert.equal(row.status,'ready',row.id+' cannot be verified as a complete case');
      assert.equal(row.checks?.length>=row.expected_geometry.length,true,row.id+' lacks native checks');
      assert.ok(row.steps.length&&row.steps.length<=20,row.id+' exceeds the MCP plan size');
    }
    owned=await launchOwned({executable,registrationFile:path.join(output,'owned.json')});
    client=new McpClient(server,{env:{TFLEX_RESEARCH_MODE:'1'}});
    await client.initialize();
    const connection=await client.tool('tflex_connect',{process_id:owned.process_id});
    assert.equal(connection.instance_id,owned.instance_id);
    assert.deepEqual(connection.documents,[]);
    report.tflex_version=owned.tflex_version;
    for(const [index,row] of translations.entries()){
      const result=report.cases[index];
      result.status='failed';
      await run('create_document');
      await run('activate_test_document');
      const plan=await client.tool('tflex_check_build_plan',{...pin(),steps:row.steps,checks:row.checks});
      assert.ok(plan.plan_id,row.id+' failed MCP preflight');
      let command=plan.first_call;
      let progress;
      for(const step of row.steps){
        assert.equal(command?.id,step.id,row.id);
        assert.equal(command.document_id,document.document_id,row.id);
        assert.equal(command.expected_revision,document.revision,row.id);
        const operation_id=await run(command.id,command.args);
        progress=await client.tool('tflex_next_build_step',{plan_id:plan.plan_id,operation_id});
        command=progress.next_call;
      }
      assert.equal(progress.execution_finished,true,row.id);
      assert.equal(progress.completed.reduce((count,step)=>count+step.checks_passed,0),row.checks.length,row.id);
      const file=path.join(output,row.id+'.grb');
      await run('save_document',{path:file});
      const previous=document.document_id;
      await run('close_test_document');
      await run('open_document',{path:file});
      assert.notEqual(document.document_id,previous,row.id+' must have reopened the GRB');
      result.bodies=await verifyClosedAndReopened(client,document,row.expected_geometry);
      result.status='passed';
      await run('close_test_document');
    }
    report.status='passed';
  } catch(error) {
    report.error=error.message;
    report.pending_mutation=pendingMutation;
    process.exitCode=1;
  } finally {
    try {
      if(client){
        if(document&&!pendingMutation){
          await run('save_document',{path:path.join(output,'diagnostic.grb')});
          await run('close_test_document');
        }
        await client.tool('tflex_disconnect');
      }
      if(owned&&!pendingMutation)await stopEmptyOwned(owned);
    } catch(error) {
      report.cleanup_error=error.message;
      process.exitCode=1;
    } finally {
      client?.close();
      await writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
    }
  }
}

const [sourceFile,output,executable,...ids]=process.argv.slice(2);
try { await qualify(sourceFile,output,executable,ids); }
catch(error){console.error(error.message);process.exitCode=1;}
