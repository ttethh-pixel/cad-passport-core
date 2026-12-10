import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {cp,mkdir,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {verifyFacetedStage} from '../mcp/faceted-passport-checks.mjs';
import {resolveWorkflowRefs} from '../mcp/workflow-refs.mjs';
import {previewWorkflowCandidate} from '../mcp/workflows.mjs';
import {McpClient} from '../tests/mcp-client.mjs';
import {launchOwned,validateOwnership} from './coverage-runner.mjs';
import {cadProcesses,stopEmptyOwned} from './run-owned-missing-packages.mjs';

const fixture=new Map([
  ['passport_two_ear_bracket',{size:[117,88,80],volume:159156.493,checks:20,stages:0}],
  ['passport_rounded_hex_support',{size:[120,60,70],volume:181843.248,checks:21,stages:0}],
  ['passport_faceted_y_x_stepped_hhhhnn',{size:[145,126,52],volume:224955.780,checks:41,stages:11}],
]);
const readJson=async file=>JSON.parse(await readFile(file,'utf8'));
const hashFile=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
const packet=process.argv.includes('--packet',2);
const [candidates,output,executable,preservedRegistration,...extra]=process.argv.slice(2).filter(arg=>arg!=='--packet');
const scope=packet?'Approved recipe executed with one Codemode call':'Expanded candidate steps through individual native MCP calls';
const summary={status:'failed',scope,routes:[],instances:[]};
let outputCreated=false;

async function qualify(record,draft,dataDirectory){
  const owned=await launchOwned({executable,registrationFile:path.join(output,record.name+'-owned.json'),waitMs:35000});
  const instance={id:owned.instance_id};
  summary.instances.push(instance);
  const client=new McpClient(path.resolve('mcp/engineer-server.mjs'),{
    env:{TFLEX_ASSISTANT_DATA:dataDirectory,TFLEX_RESEARCH_MODE:'1',
      ...(packet&&{LOCALAPPDATA:path.join(output,'profile')})},timeout:35000,
  });
  const call=(name,args={})=>client.tool(name,args);
  const registryDirectory=path.join(dataDirectory,'instances');
  const registryName=owned.process_id+'.json';
  const registryCopy=path.join(registryDirectory,registryName);
  let connected=false;
  let document, saved=false;
  const pin=()=>({document_id:document.document_id,expected_revision:document.revision});
  async function run(id,args={}){
    const operation_id=randomUUID();
    const reply=await call('tflex_run',{id,args,operation_id,...(document&&pin())});
    assert.equal(reply.status,'succeeded',JSON.stringify({id,operation_id,reply}).slice(0,2000));
    document=reply.context?.document;
    if(['create_document','open_document'].includes(id))saved=id==='open_document';
    if(id==='save_document')saved=true;
    return {reply,operation_id};
  }
  async function verify(record,draft){
    const proof=await call('tflex_verify_model_features',{...pin(),drawing_id:draft.drawing_id,
      passport_revision:draft.revision,features:[]});
    assert(proof.geometry_valid&&proof.body_count===1,JSON.stringify(proof).slice(0,1500));
    const verified=proof.features.filter(row=>row.status==='checks_passed');
    assert.deepEqual(verified.map(row=>row.feature_id).sort(),[...draft.built_features].sort());
    assert.deepEqual(proof.features.filter(row=>row.status!=='checks_passed').map(row=>row.feature_id).sort(),
      [...draft.deferred_features].sort());
    const {measurement}=await call('tflex_measure');
    assert(measurement.valid&&measurement.body_count===1);
    assert(measurement.size_mm.every((value,index)=>Math.abs(value-record.fixture.size[index])<.01));
    assert(Math.abs(measurement.volume_mm3-record.fixture.volume)<.03);
    return {size_mm:measurement.size_mm,volume_mm3:measurement.volume_mm3,
      checks:verified.reduce((total,row)=>total+row.checks.length,0),
      verified_features:verified.map(row=>row.feature_id),deferred_features:draft.deferred_features};
  }
  async function checkStage(draft,row,boundary,target,record){
    const spec=draft.checks?.[boundary]?.[row.key];
    if(!spec)return;
    const context=await call('tflex_get_context');
    const issue=await verifyFacetedStage(spec,context,target,{
      measure:target_ref=>call('tflex_measure',{target_ref}),
      faces:target_ref=>call('tflex_list_faces',{target_ref,include_bore_evidence:true}),
      sampleMaterial:(target_ref,points_mm)=>call('tflex_sample_material',{target_ref,points_mm}),
    });
    record.stage_checks.push({boundary,key:row.key,revision:context.document.revision,issue});
    assert.equal(issue,null,boundary+' '+row.key);
  }
  try {
    await mkdir(registryDirectory,{recursive:true});
    await cp(path.join(process.env.LOCALAPPDATA,'TflexAssistant','instances',registryName),
      registryCopy,{force:false,errorOnExist:true});
    await client.initialize();
    const connection=await call('tflex_connect',{process_id:owned.process_id});
    connected=true;
    assert.equal(connection.instance_id,owned.instance_id);
    assert.deepEqual(connection.documents,[]);
    instance.versions=connection.versions;
    const {name,bridge_sha256}=record;
    assert.equal(connection.versions.bridge_sha256.toLowerCase(),bridge_sha256);
    const file=path.join(output,name+'.grb');
    const matched=await call('tflex_match_passport_recipe',{drawing_id:draft.drawing_id});
    if(packet){
      assert.equal(matched.match?.id,'recipe:'+name);
      assert.equal(matched.match.revision,draft.revision);
      assert.equal(matched.match.source_sha256,record.recipe_sha256);
      assert.deepEqual(matched.match.args,draft.args);
    }else{
      assert.equal(matched.match,null,'Admission must remain off throughout candidate qualification.');
      assert.equal((matched.candidate??matched.stepwise)?.revision,draft.revision);
    }
    const started=performance.now();
    await run('create_document');
    await run('activate_test_document');
    if(packet){
      const operation_id=randomUUID();
      record.batch={operation_id,document_id:document.document_id,expected_revision:document.revision};
      const startBatch=performance.now();
      const result=await call('tflex_run',{...pin(),operation_id,id:matched.match.id,args:matched.match.args,
        passport_source:{drawing_id:draft.drawing_id,revision:draft.revision}});
      record.batch.seconds=(performance.now()-startBatch)/1000;
      assert.equal(result.status,'succeeded',JSON.stringify(result).slice(-2400));
      assert.equal(result.source_sha256,record.recipe_sha256);
      assert.equal(result.step_count,draft.steps.length);
      record.stage_checks=result.stage_checks??[];
      document=(await call('tflex_get_context')).document;
      assert.equal(document.document_id,record.batch.document_id);
    }else{
      const refs={};
      for(const row of draft.steps){
        const context=await call('tflex_get_context');
        assert.equal(context.document.revision,document.revision);
        assert.equal(context.document.document_id,document.document_id);
        const args=resolveWorkflowRefs(row.args,context,refs,new Map());
        await checkStage(draft,row,'before',args.target_ref??context.operations.find(op=>op.top_level)?.ref,record);
        const {reply,operation_id}=await run(row.id,args);
        refs[row.key]=reply.created_ref;
        record.operations.push({key:row.key,id:row.id,operation_id,revision:document.revision});
        await checkStage(draft,row,'after',reply.created_ref,record);
      }
    }
    assert.equal(record.stage_checks.length,record.fixture.stages);
    record.build=await verify(record,draft);
    assert.equal(record.build.checks,record.fixture.checks);
    await run('save_document',{path:file});
    record.seconds_to_save=(performance.now()-started)/1000;
    record.file_sha256=await hashFile(file);
    const builtDocumentId=document.document_id;
    await run('close_test_document');
    await run('open_document',{path:file,keep_file_links:true});
    assert.notEqual(document.document_id,builtDocumentId);
    record.reopened=await verify(record,draft);
    assert.equal(record.reopened.checks,record.build.checks);
    assert.deepEqual(record.reopened.verified_features,record.build.verified_features);
    assert.equal(await hashFile(file),record.file_sha256);
    await run('close_test_document');
    assert.deepEqual((await call('tflex_list_documents')).documents,[]);
  }catch(error){
    record.failure=error.message;
    throw error;
  }finally{
    try{
      if(document&&saved){
        const listed=(await call('tflex_list_documents')).documents;
        if(listed.some(row=>row.document_id===document.document_id&&!row.changed))await run('close_test_document');
      }
    }finally{
      try{
        if(connected)await call('tflex_disconnect');
      }finally{
        client.close();
        await rm(registryCopy,{force:true});
        await stopEmptyOwned(owned);
        instance.closed=true;
      }
    }
  }
}

try{
  assert(extra.length===0&&[candidates,output,executable,...(preservedRegistration?[preservedRegistration]:[])]
    .every(value=>value&&path.isAbsolute(value)),
    'Usage: qualify-example-passport-candidates.mjs <candidate folder> <new output folder> <isolated CAD exe> [preserved owned.json] [--packet]');
  const expectedProcesses=[];
  if(preservedRegistration){
    const preserved=validateOwnership(await readJson(preservedRegistration));
    const [currentExe,preservedExe]=await Promise.all([realpath(executable),realpath(preserved.executable_path)]);
    assert.notEqual(currentExe.toLowerCase(),preservedExe.toLowerCase(),'Use a separate CAD installation.');
    expectedProcesses.push({pid:preserved.process_id,start_ticks:preserved.process_start_ticks});
    summary.preserved_instance_id=preserved.instance_id;
  }
  const assertProcesses=async()=>assert.deepEqual(await cadProcesses(),expectedProcesses,
    'Unexpected CAD process or change in the preserved process lifetime.');
  await assertProcesses();
  const report=await readJson(path.join(candidates,'preview-report.json'));
  assert.equal(report.status,'previewed');
  await mkdir(output);
  outputCreated=true;
  const dataDirectory=path.join(output,'data');
  const passportRoot=path.join(dataDirectory,'drawing-passports');
  await mkdir(passportRoot,{recursive:true});
  if(packet)await cp(path.join(candidates,'verified'),path.join(output,'profile','TflexAssistant','recipes','verified'),
    {recursive:true,force:false,errorOnExist:true});
  const drafts=[];
  for(const route of report.routes){
    assert(fixture.has(route.recipe),'Unknown qualification fixture.');
    const file=path.join(candidates,'candidates',route.recipe,'recipe.json');
    const manifest=await readJson(file);
    assert.equal(manifest.status,'candidate');
    assert.equal(manifest.source_sha256,route.recipe_sha256);
    assert.equal(manifest.dependency_digest,route.dependency_digest);
    for(const dependency of manifest.dependencies)assert.equal(await hashFile(dependency.path),dependency.sha256);
    const draft=await readJson(path.join(candidates,route.recipe+'.preview.json'));
    assert.equal(draft.drawing_id,route.drawing_id);
    assert.equal(draft.revision,route.revision);
    assert.equal(draft.source_sha256,manifest.source_sha256);
    assert.equal(draft.dependency_digest,manifest.dependency_digest);
    const current=await previewWorkflowCandidate(route.recipe,draft.args,candidates);
    assert.equal(current.direct_run_allowed,false);
    assert.deepEqual(current.steps,draft.steps);
    assert.equal(current.steps.length,route.steps);
    await cp(path.dirname(route.passport_file),path.join(passportRoot,route.drawing_id),
      {recursive:true,force:false,errorOnExist:true});
    const record={...route,name:route.recipe,fixture:fixture.get(route.recipe),stage_checks:[],operations:[]};
    summary.routes.push(record);
    drafts.push({record,draft});
  }
  assert(drafts.length>0);
  for(const {record,draft} of drafts){
    await qualify(record,draft,dataDirectory);
    await assertProcesses();
    const instance=summary.instances.at(-1);
    const checks=[
      {id:packet?'codemode_packet':'candidate_operations',passed:true,count:packet?draft.steps.length:record.operations.length},
      {id:'native_geometry',passed:true,count:record.build.checks,features:record.build.verified_features},
      {id:'reopened_document',passed:true,count:record.reopened.checks,sha256:record.file_sha256},
      {id:'owned_process_closed',passed:instance.closed===true},
    ];
    if(record.stage_checks.length)checks.push({id:'stage_boundaries',passed:true,count:record.stage_checks.length});
    const evidence={status:'passed',scope:summary.scope,source_sha256:record.recipe_sha256,
      dependency_digest:record.dependency_digest,bridge_sha256:record.bridge_sha256,
      tflex_version:instance.versions.tflex_version,run_id:instance.id,checks,
      deferred_features:record.reopened.deferred_features};
    await writeFile(path.join(output,record.name+'.evidence.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});
  }
  summary.status='passed';
}catch(error){
  summary.error=error.message;
  console.error(JSON.stringify({status:'failed',message:error.message}));
  process.exitCode=1;
}finally{
  if(outputCreated)await writeFile(path.join(output,'evidence.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
}
