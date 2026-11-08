import test from 'node:test';import assert from 'node:assert/strict';
import{mkdtemp,mkdir,writeFile,readFile,rm}from'node:fs/promises';import{tmpdir}from'node:os';import path from'node:path';import{randomUUID,createHash}from'node:crypto';
import{hashValue}from'../scripts/coverage-runner.mjs';import{prepareMissingRuns}from'../scripts/prepare-matrix-missing-runs.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
async function fixture(t){
 const folder=await mkdtemp(path.join(tmpdir(),'tflex-missing-'));t.after(()=>rm(folder,{recursive:true,force:true}));const run=path.join(folder,'chunk-001-run');await mkdir(run);
 const scene=id=>({id,steps:[{key:'block',id:'create_block',args:{x_mm:2,y_mm:2,z_mm:2}}],expected:{body_count:1,volume_mm3:8,size_mm:[2,2,2]}});
 const suite=JSON.stringify({version:1,scenes:[scene('a'),scene('b')]}),suiteHash=sha(suite);await writeFile(path.join(folder,'chunk-001.json'),suite);await writeFile(path.join(folder,'manifest.json'),JSON.stringify({kind:'tflex-coverage-matrix',chunks:[{file:'chunk-001.json',sha256:suiteHash}]}));
 const artifact=path.join(run,'a.grb');await writeFile(artifact,'OWN MOCK MODEL');const uuid=randomUUID(),request={id:'create_document',args:{},operation_id:uuid};
 const state={status:'failed',error:'tflex_get_context: fetch failed',suite_sha256:suiteHash,ownership:{instance_id:'123-456'},mutations:{a:{operation_id:uuid,status:'succeeded',request,request_sha256:hashValue(request),result:{operation_id:uuid,status:'succeeded',request_hash:'native-hash'}}},passes:[{key:'1:a',status:'passed',source_closed:true,reopened_closed:true,saved_path:artifact,artifact_sha256:sha('OWN MOCK MODEL')}]};
 const proof=path.join(run,'evidence.json');await writeFile(proof,JSON.stringify(state));const auditFile=path.join(folder,'audit.json');const audit={checks:[{operation_id:uuid,result:{operation_id:uuid,status:'succeeded',instance_id:'123-456',retry_allowed:false,model_reconciled:false,evidence:[{source:'operations.jsonl',persisted_status:'succeeded',request_hash:'native-hash'}]}}]};await writeFile(auditFile,JSON.stringify(audit));
 return{matrixDirectory:folder,auditFile,outputDirectory:path.join(folder,'new-attempts'),state,audit,proof,artifact};
}
test('missing-run plan preserves completed passes and native no-retry result while planning new independent documents',async t=>{
 const f=await fixture(t),r=await prepareMissingRuns(f);assert.equal(r.planned_passes,3);assert.equal(r.tasks.length,2);assert.deepEqual(r.tasks[0].missing_keys,['1:b','2:b']);assert.deepEqual(r.tasks[1].missing_keys,['2:a']);
 const second=JSON.parse(await readFile(path.join(f.outputDirectory,r.tasks[1].file)));assert.deepEqual(second.execution_passes,[2]);assert.equal(second.continuation.source_sha256,sha(await readFile(f.proof)));assert.equal(JSON.parse(await readFile(f.auditFile)).checks[0].result.retry_allowed,false);
});
test('missing-run plan rejects unaudited mutations and changed completed model artifacts',async t=>{
 const f=await fixture(t);await writeFile(f.auditFile,JSON.stringify({checks:[]}));await assert.rejects(prepareMissingRuns(f),/Unconfirmed mutation/);
 await writeFile(f.auditFile,JSON.stringify(f.audit));await writeFile(f.artifact,'changed');await assert.rejects(prepareMissingRuns(f),/Previous completed model changed/);
});
test('unknown package is visibly deferred, never transformed into a replay task',async t=>{
 const f=await fixture(t);f.state.status='outcome_unknown';Object.values(f.state.mutations)[0].status='outcome_unknown';await writeFile(f.proof,JSON.stringify(f.state));const result=await prepareMissingRuns(f);assert.equal(result.tasks.length,0);assert.equal(result.deferred_packages.length,1);assert.equal(result.deferred_packages[0].operation_ids.length,1);
});
test('geometry failures cannot be hidden by planning replacement passing runs',async t=>{
 const f=await fixture(t);f.state.error='2:a:after-open: invalid measurement';await writeFile(f.proof,JSON.stringify(f.state));const result=await prepareMissingRuns(f);assert.equal(result.tasks.length,0);assert.equal(result.deferred_packages.length,1);assert.match(result.deferred_packages[0].reason,/Geometry or semantic failure/);
});

test('reviewed semantic failure plans new documents while preserving the failing outcome and provenance',async t=>{
 const f=await fixture(t);f.state.error='2:a:after-open: invalid measurement';const row=Object.values(f.state.mutations)[0];row.status=row.result.status='verification_failed';f.audit.checks[0].result.status='verification_failed';f.audit.checks[0].result.evidence[0].persisted_status='verification_failed';await writeFile(f.proof,JSON.stringify(f.state));
 f.audit.independent_attempt_reviews=[{original_chunk:'chunk-001.json',source_evidence_sha256:sha(await readFile(f.proof)),preserve_historical_failure:true,reason:'Measured result investigated; independent repetition records a separate outcome.'}];await writeFile(f.auditFile,JSON.stringify(f.audit));
 const original=await readFile(f.proof),r=await prepareMissingRuns(f);assert.equal(r.planned_passes,3);assert.equal(r.deferred_passes,0);assert.equal(r.tasks[0].failure_category,'geometry_or_semantic');assert.match(r.tasks[0].historical_error,/invalid measurement/);assert.deepEqual(await readFile(f.proof),original);
});

test('reviewed unknown scene stays excluded while unaffected missing scenarios get fresh tests',async t=>{
 const f=await fixture(t),row=Object.values(f.state.mutations)[0];f.state.status='outcome_unknown';row.key='2:a:create';row.status=row.result.status='outcome_unknown';const native=f.audit.checks[0].result;native.status='outcome_unknown';native.evidence[0].persisted_status='running';await writeFile(f.proof,JSON.stringify(f.state));
 f.audit.independent_attempt_reviews=[{original_chunk:'chunk-001.json',source_evidence_sha256:sha(await readFile(f.proof)),preserve_historical_failure:true,reason:'Unknown old model retained; only separate unaffected scenes authorized.'}];await writeFile(f.auditFile,JSON.stringify(f.audit));
 const r=await prepareMissingRuns(f);assert.equal(r.missing_passes,3);assert.equal(r.planned_passes,2);assert.equal(r.deferred_passes,1);assert.deepEqual(r.tasks[0].missing_keys,['1:b','2:b']);assert.deepEqual(r.deferred_packages[0].missing_keys,['2:a']);assert.equal(JSON.parse(await readFile(f.proof)).status,'outcome_unknown');
});

test('stale review cannot authorize semantic replacement and duplicate lifetime audits are rejected',async t=>{
 const f=await fixture(t);f.state.error='invalid measurement';await writeFile(f.proof,JSON.stringify(f.state));f.audit.independent_attempt_reviews=[{original_chunk:'chunk-001.json',source_evidence_sha256:'wrong',preserve_historical_failure:true,reason:'review'}];await writeFile(f.auditFile,JSON.stringify(f.audit));assert.equal((await prepareMissingRuns(f)).deferred_passes,3);
 f.state.error='tflex_get_context: fetch failed';await writeFile(f.proof,JSON.stringify(f.state));f.audit.checks.push(f.audit.checks[0]);await writeFile(f.auditFile,JSON.stringify(f.audit));await assert.rejects(prepareMissingRuns({...f,outputDirectory:path.join(f.matrixDirectory,'another-plan')}),/exact lifetime audit/);
});

import {runMissingTask} from '../scripts/run-matrix-missing-task.mjs';
test('new-task runner executes only one exact task and refuses replay even after failure',async t=>{
 const f=await fixture(t),plan=await prepareMissingRuns(f);let calls=0;
 const execute=async options=>{calls++;assert.equal(options.scenesFile,path.join(f.outputDirectory,plan.tasks[0].file));return {status:'failed',passes:[{key:'1:b',status:'passed'}]};};
 const options={planDirectory:f.outputDirectory,taskFile:plan.tasks[0].file,registrationFile:path.join(f.matrixDirectory,'owned.json'),execute};
 const r=await runMissingTask(options);assert.equal(r.status,'failed');assert.equal(r.historical_evidence_unchanged,true);assert.deepEqual(r.passed_missing_keys,['1:b']);assert.match(r.historical_error,/fetch failed/);
 await assert.rejects(runMissingTask(options),/EEXIST/);assert.equal(calls,1);
});

test('new-task runner checks immutable audit, historical evidence and task before any CAD call',async t=>{
 const f=await fixture(t),plan=await prepareMissingRuns(f);let calls=0;const options={planDirectory:f.outputDirectory,taskFile:plan.tasks[0].file,registrationFile:'owned.json',execute:async()=>{calls++;throw Error('must not execute');}};
 const auditBytes=await readFile(f.auditFile);await writeFile(f.auditFile,'{}');await assert.rejects(runMissingTask(options),/native audit changed/);await writeFile(f.auditFile,auditBytes);
 const proofBytes=await readFile(f.proof);await writeFile(f.proof,'{}');await assert.rejects(runMissingTask(options),/Historical evidence changed/);await writeFile(f.proof,proofBytes);
 await writeFile(path.join(f.outputDirectory,plan.tasks[0].file),'{}');await assert.rejects(runMissingTask(options),/Planned task changed/);assert.equal(calls,0);
});

test('new-task runner will not label an incomplete passing result as completed missing coverage',async t=>{
 const f=await fixture(t),plan=await prepareMissingRuns(f);
 await assert.rejects(runMissingTask({planDirectory:f.outputDirectory,taskFile:plan.tasks[0].file,registrationFile:'owned.json',execute:async()=>({status:'passed',passes:[{key:'1:b',status:'passed'}]})}),/does not match/);
});

test('client-only unknown audit excludes its scene without claiming a native terminal result',async t=>{
 const f=await fixture(t),row=Object.values(f.state.mutations)[0];f.state.status='outcome_unknown';row.key='2:a:create';row.status=row.result.status='outcome_unknown';const native=f.audit.checks[0].result;native.status='outcome_unknown';native.evidence[0].source='client-journal.jsonl';native.evidence[0].persisted_status='outcome_unknown';await writeFile(f.proof,JSON.stringify(f.state));
 f.audit.independent_attempt_reviews=[{original_chunk:'chunk-001.json',source_evidence_sha256:sha(await readFile(f.proof)),preserve_historical_failure:true,reason:'Client-only uncertainty retained; unaffected scene is independent.'}];await writeFile(f.auditFile,JSON.stringify(f.audit));
 const r=await prepareMissingRuns(f);assert.equal(r.planned_passes,2);assert.deepEqual(r.deferred_packages[0].missing_keys,['2:a']);
});

test('reviewed-failures-only scope keeps infrastructure keys outside the additional plan',async t=>{
 const f=await fixture(t),r=await prepareMissingRuns({...f,scope:'reviewed_failures_only'});assert.equal(r.planned_passes,0);assert.equal(r.deferred_passes,0);assert.equal(r.out_of_scope_passes,3);assert.equal(r.missing_passes,3);
 assert.equal(r.out_of_scope_packages[0].chunk,'chunk-001.json');
});

import {runOwnedMissingPackages} from '../scripts/run-owned-missing-packages.mjs';
test('owned task orchestration accepts continued status and closes only completed empty owned process',async t=>{
 const f=await fixture(t);await prepareMissingRuns(f);const calls=[];let pid=100,live=[];
 const result=await runOwnedMissingPackages({planDirectory:f.outputDirectory,firstTask:1,executable:path.resolve('mock.exe'),processes:async()=>live,launch:async()=>{calls.push('launch');live=[{pid:++pid,start_ticks:'123'}];return {instance_id:String(pid),process_id:pid,process_start_ticks:'123'};},execute:async()=>{calls.push('execute');return {status:'continued',passed_missing_keys:[]};},stopOwned:async()=>{calls.push('stop');live=[];}});
 assert.equal(result.status,'completed');assert.deepEqual(calls,['launch','execute','stop','launch','execute','stop']);
 // Package marker survives completion and blocks every replay even if a stub made no registration.
 await assert.rejects(runOwnedMissingPackages({planDirectory:f.outputDirectory,firstTask:1,executable:path.resolve('mock.exe'),processes:async()=>[],launch:async()=>{throw Error('must not launch');}}),/EEXIST/);
});

test('owned task orchestration preserves failed live model and never launches the following task',async t=>{
 const f=await fixture(t);await prepareMissingRuns(f);let launchCount=0,processCalls=0;
 const result=await runOwnedMissingPackages({planDirectory:f.outputDirectory,firstTask:1,executable:path.resolve('mock.exe'),processes:async()=>++processCalls===1?[]:[{pid:100,start_ticks:'123'}],launch:async()=>{launchCount++;return {process_id:100,process_start_ticks:'123',instance_id:'100-123'};},execute:async()=>({status:'outcome_unknown',passed_missing_keys:[]}),stopOwned:async()=>{throw Error('must preserve failed live instance');}});
 assert.equal(result.status,'stopped_live_failure');assert.equal(launchCount,1);assert.equal(result.attempts[0].cleanup,'failed_live_instance_preserved');
});

test('owned task orchestration advances from failed exited process to a separate unstarted task only',async t=>{
 const f=await fixture(t);await prepareMissingRuns(f);let launches=0,executions=0,stops=0,live=[];
 const result=await runOwnedMissingPackages({planDirectory:f.outputDirectory,firstTask:1,executable:path.resolve('mock.exe'),processes:async()=>live,launch:async()=>({process_id:++launches,process_start_ticks:'123',instance_id:launches+'-123'}),execute:async()=>{const status=++executions===1?'failed':'continued';live=status==='continued'?[{pid:launches,start_ticks:'123'}]:[];return {status,passed_missing_keys:[]};},stopOwned:async()=>{stops++;live=[];}});
 assert.equal(result.status,'queue_exhausted_with_failures');assert.equal(launches,2);assert.equal(stops,1);
});

test('successful package whose owned lifetime already exited is recorded and advances without reconnecting',async t=>{
 const f=await fixture(t);await prepareMissingRuns(f);let launches=0,stops=0;
 const result=await runOwnedMissingPackages({planDirectory:f.outputDirectory,firstTask:1,executable:path.resolve('mock.exe'),processes:async()=>[],launch:async()=>({process_id:++launches,process_start_ticks:'123',instance_id:launches+'-123'}),execute:async()=>({status:'passed',passed_missing_keys:['owned-complete-cycle']}),stopOwned:async()=>{stops++;throw Error('No reconnect to an exited lifetime');}});
 assert.equal(result.status,'completed');assert.equal(launches,2);assert.equal(stops,0);assert.ok(result.attempts.every(a=>a.status==='passed'&&a.cleanup==='already_exited_after_success'));
 const persisted=JSON.parse(await readFile(path.join(f.outputDirectory,'task-001-package.json')));assert.equal(persisted.status,'passed');assert.equal(persisted.cleanup,'already_exited_after_success');
});

test('PID reuse after successful CAD work stops cleanup without killing another lifetime or launching next task',async t=>{
 const f=await fixture(t);await prepareMissingRuns(f);let observations=0,launches=0,stops=0;
 await assert.rejects(runOwnedMissingPackages({planDirectory:f.outputDirectory,firstTask:1,executable:path.resolve('mock.exe'),processes:async()=>++observations===1?[]:[{pid:100,start_ticks:'999'}],launch:async()=>{launches++;return {process_id:100,process_start_ticks:'123',instance_id:'100-123'};},execute:async()=>({status:'passed',passed_missing_keys:[]}),stopOwned:async()=>stops++}),/PID was reused/);
 assert.equal(launches,1);assert.equal(stops,0);const row=JSON.parse(await readFile(path.join(f.outputDirectory,'task-001-package.json')));assert.equal(row.status,'passed');assert.equal(row.cleanup,'owned_pid_reused_after_success');
});

test('timed out or invalid process observation after success never establishes process exit',async t=>{
 for(const observation of [async()=>{throw Error('process observation timeout');},async()=>null,async()=>[{pid:100,start_ticks:null}]]){
  const f=await fixture(t);await prepareMissingRuns(f);let calls=0,launches=0,stops=0;
  await assert.rejects(runOwnedMissingPackages({planDirectory:f.outputDirectory,firstTask:1,executable:path.resolve('mock.exe'),processes:async()=>++calls===1?[]:await observation(),launch:async()=>{launches++;return {process_id:100,process_start_ticks:'123',instance_id:'100-123'};},execute:async()=>({status:'continued',passed_missing_keys:[]}),stopOwned:async()=>stops++}),/observation (timeout|is incomplete)/);
  assert.equal(launches,1);assert.equal(stops,0);const row=JSON.parse(await readFile(path.join(f.outputDirectory,'task-001-package.json')));assert.equal(row.status,'continued');assert.equal(row.cleanup,'cleanup_not_confirmed');assert.ok(row.cleanup_error);
 }
});

test('cleanup connection race may continue only after a fresh authoritative observation confirms exit',async t=>{
 const f=await fixture(t);await prepareMissingRuns(f);let observations=0,stops=0,launches=0;
 const result=await runOwnedMissingPackages({planDirectory:f.outputDirectory,firstTask:1,executable:path.resolve('mock.exe'),processes:async()=>++observations===2?[{pid:100,start_ticks:'123'}]:[],launch:async()=>({process_id:++launches===1?100:200,process_start_ticks:'123',instance_id:launches+'-123'}),execute:async()=>({status:'passed',passed_missing_keys:[]}),stopOwned:async()=>{stops++;throw Error('STALE_INSTANCE');}});
 assert.equal(result.status,'completed');assert.equal(stops,1);assert.equal(result.attempts[0].cleanup,'already_exited_after_success');assert.equal(result.attempts[0].cleanup_attempt_error,'STALE_INSTANCE');
});

test('cleanup race with a timed-out follow-up observation preserves success but stops without declaring exit',async t=>{
 const f=await fixture(t);await prepareMissingRuns(f);let observations=0,launches=0,stops=0;
 await assert.rejects(runOwnedMissingPackages({planDirectory:f.outputDirectory,firstTask:1,executable:path.resolve('mock.exe'),processes:async()=>{observations++;if(observations===1)return [];if(observations===2)return [{pid:100,start_ticks:'123'}];throw Error('follow-up process observation timeout');},launch:async()=>{launches++;return {process_id:100,process_start_ticks:'123',instance_id:'100-123'};},execute:async()=>({status:'passed',passed_missing_keys:[]}),stopOwned:async()=>{stops++;throw Error('STALE_INSTANCE');}}),/follow-up process observation timeout/);
 assert.equal(launches,1);assert.equal(stops,1);const row=JSON.parse(await readFile(path.join(f.outputDirectory,'task-001-package.json')));assert.equal(row.status,'passed');assert.equal(row.cleanup,'cleanup_not_confirmed');
});
