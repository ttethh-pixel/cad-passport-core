import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {McpClient,payload} from '../../tests/mcp-client.mjs';
const [,,labPath,chatRepo,passportFolder,revisionText,bridgeHash]=process.argv;
if(!labPath||!chatRepo||!passportFolder||!/^\d+$/.test(revisionText??'')||!/^[a-f0-9]{64}$/i.test(bridgeHash??''))
 throw Error('Usage: node native/reserve/run-lab.mjs <lab> <ChatRepo> <synthetic-passport-folder> <revision> <bridge-sha256>');
const lab=path.resolve(labPath),checkout=fileURLToPath(new URL('../..',import.meta.url)),id=path.basename(path.resolve(passportFolder)),revision=Number(revisionText);
const {launchOwned}=await import(pathToFileURL(path.join(path.resolve(chatRepo),'scripts','coverage-runner.mjs')).href);
const manifest={folder:path.resolve(passportFolder)};
const data=path.join(lab,'mcp-data');await fs.mkdir(data);await fs.mkdir(path.join(data,'drawing-passports'));
await fs.cp(manifest.folder,path.join(data,'drawing-passports',id),{recursive:true,filter:src=>{const m=/^revision-(\d+)\.json$/.exec(path.basename(src));return !m||Number(m[1])<=revision;}});
const env={TFLEX_RESERVE_LAB_ROOT:lab,TFLEX_RESERVE_LAB_MODE:'normal_then_unsupported',TFLEX_RESERVE_LAB_DRAWING_ID:id,TFLEX_RESERVE_LAB_REVISION:String(revision),TFLEX_ASSISTANT_DATA:path.join(lab,'bridge-data'),LOCALAPPDATA:path.join(lab,'profile-local'),APPDATA:path.join(lab,'profile-roaming')};
const owned=await launchOwned({executable:path.join(lab,'host','Program','TFlexCad.exe'),registrationFile:path.join(lab,'owned-cad-combined.json'),env,waitMs:35000});
console.log(JSON.stringify({stage:'owned',pid:owned.process_id,instance:owned.instance_id}));
const trace=[];let c;
const persist=()=>fs.writeFile(path.join(lab,'live-trace.json'),JSON.stringify(trace,null,2));
try{
 c=new McpClient(path.join(checkout,'mcp','engineer-server.mjs'),{args:['--dsh-vision'],timeout:60000,env:{TFLEX_ASSISTANT_DATA:data,TFLEX_BRIDGE_DATA:path.join(lab,'bridge-data'),TFLEX_CSHARP_RESERVE:undefined,TFLEX_CSHARP_RESERVE_PROFILE_AUTHORIZATION:JSON.stringify({drawing_id:id,revision,template:'centered-block-v1',instance_id:owned.instance_id}),TFLEX_DISABLE_OPTIONAL_OCR:'1',TFLEX_RESEARCH_MODE:'1',TFLEX_PDM_CONFIG:'',TFLEX_PDM_BENCHMARK:'0'}});
 await c.initialize();
 async function call(name,args={},label=name){const t=performance.now();let result;try{const raw=await c.request('tools/call',{name,arguments:args});result=payload(raw);trace.push({name,label,args,result,error:raw.isError,ms:performance.now()-t});await persist();console.log(JSON.stringify({stage:label,status:result?.status,ready:result?.ready_for_construction,error:result?.error,revision:result?.context?.document?.revision,ms:Math.round(performance.now()-t)}));if(raw.isError)throw Error(name+': '+JSON.stringify(result));return result;}catch(e){if(!result){trace.push({name,label,args,error:e.message});await persist();}throw e;}}
 const connect=await call('tflex_connect',{process_id:owned.process_id});assert.equal(connect.instance_id,owned.instance_id);assert.equal(connect.csharp_reserve_test_profile,true);assert.equal(connect.csharp_reserve_version,1);
 const loaded=connect.versions?.bridge_loaded_path;assert(loaded&&path.resolve(loaded).toLowerCase().startsWith(path.join(lab,'host').toLowerCase()),'The loaded DLL must be from the test host');
 assert.equal((connect.versions.bridge_sha256??'').toLowerCase(),bridgeHash.toLowerCase());
 assert.equal(connect.documents.length,0,'No other document in the isolated process');
 const verified=await call('tflex_verify_passport',{drawing_id:id,revision});assert.equal(verified.ready_for_construction,true);
 async function mutate(operation,args,document,label,operation_id=randomUUID()){const a={id:operation,args,operation_id,...(document&&{document_id:document.document_id,expected_revision:document.revision})};return call('tflex_run',a,label);}
 function checkMeasurement(m){assert(m?.valid);assert.equal(m.body_count,1);for(const [actual,expected] of [[m.size_mm,[66,38,18]],[m.min_mm,[-33,-19,-9]],[m.max_mm,[33,19,9]]]){assert.equal(actual?.length,3);for(let i=0;i<3;i++)assert(Math.abs(actual[i]-expected[i])<=.001);}assert(Math.abs(m.volume_mm3-45144)<=.01);}
 for(const mode of ['normal','reserve']){
  const created=await mutate('create_document',{prototype:'stock_3d_part'},null,mode+'-new');assert.equal(created.status,'succeeded');
  const context=await call('tflex_get_context',{},mode+'-initial');assert.equal(context.document.isolated_test_document,true,JSON.stringify(context.document));assert.equal(context.operations.length,0);
  const plan=await call('tflex_prepare_passport_build_plan',{drawing_id:id,passport_revision:revision,document_id:context.document.document_id,expected_revision:context.document.revision},mode+'-plan');assert.equal(plan.first_call.id,'create_block');
  const args={...plan.first_call,operation_id:randomUUID()};const built=await call('tflex_run',args,mode+'-create');assert.equal(built.status,'succeeded',JSON.stringify({error:built.error,reserve:built.reserve,status:built.status}));
  if(mode==='normal')assert(!built.reserve?.attempted);else assert(built.reserve?.attempted);
  const measured=await call('tflex_measure',{},mode+'-measure');checkMeasurement(measured.measurement);
  if(mode==='reserve'){const again=await call('tflex_run',args,'reserve-idempotency');assert.equal(again.status,'succeeded');const unchanged=await call('tflex_get_context',{},'reserve-unchanged');assert.equal(unchanged.document.revision,measured.context.document.revision);assert.equal(unchanged.operations.length,1);}
  const completed=await call('tflex_next_build_step',{plan_id:plan.plan_id,operation_id:args.operation_id},mode+'-plan-completed');assert.equal(completed.status,'succeeded');
  const target=path.join(lab,'models',mode+'.grb');const saved=await mutate('save_document',{path:target},measured.context.document,mode+'-save');assert.equal(saved.status,'succeeded');assert((await fs.stat(target)).size>0);
  const afterSave=await call('tflex_get_context',{},mode+'-saved-context');const closed=await mutate('close_test_document',{},afterSave.document,mode+'-close');assert.equal(closed.status,'succeeded');
  if(mode==='reserve'){
   const reopen=await mutate('open_document',{path:target},null,'reserve-reopen');assert.equal(reopen.status,'succeeded');
   const readback=await call('tflex_measure',{},'reserve-reopened-measure');checkMeasurement(readback.measurement);
   assert.equal(readback.context.operations.length,1);
   await mutate('close_test_document',{},readback.context.document,'reserve-reopened-close');
  }
 }
 await call('tflex_disconnect');console.log(JSON.stringify({stage:'COMPLETED',valid:true}));
}finally{await persist();if(c)c.close();}
