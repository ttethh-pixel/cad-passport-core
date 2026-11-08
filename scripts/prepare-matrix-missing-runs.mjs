#!/usr/bin/env node
/** Plan NEW independent test documents only after a persisted native-outcome audit. */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateScenes,hashValue} from './coverage-runner.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function prepareMissingRuns({matrixDirectory,auditFile,outputDirectory}={}){
 const folder=path.resolve(matrixDirectory),manifestBytes=await readFile(path.join(folder,'manifest.json')),manifest=JSON.parse(manifestBytes),auditBytes=await readFile(auditFile),audit=JSON.parse(auditBytes);
 if(manifest.kind!=='tflex-coverage-matrix'||!Array.isArray(audit.checks))throw Error('Matrix and explicit persisted native audit required');
 const tasks=[],deferred=[];
 for(const chunk of manifest.chunks){
  const suiteFile=path.join(folder,chunk.file),proofFile=path.join(folder,chunk.file.replace('.json','-run'),'evidence.json');
  let proofBytes;try{proofBytes=await readFile(proofFile);}catch(e){if(e.code==='ENOENT')continue;throw e;}
  const state=JSON.parse(proofBytes);if(state.status==='outcome_unknown'){deferred.push({chunk:chunk.file,status:state.status,reason:'Persisted audit does not resolve the old model or authorize replay',operation_ids:Object.values(state.mutations).filter(m=>m.operation_id&&['intent','running','outcome_unknown'].includes(m.status)).map(m=>m.operation_id)});continue;}if(state.status!=='failed')continue;
  if(!/^tflex_(get_context|bind_document|measure|list_documents):.*fetch failed/.test(state.error||'')&&!/EPERM:.*rename/.test(state.error||'')){deferred.push({chunk:chunk.file,status:state.status,reason:'Geometry or semantic failure requires investigation, not replacement by a passing run',error:state.error||null});continue;}
  const bytes=await readFile(suiteFile);if(sha(bytes)!==chunk.sha256||state.suite_sha256!==chunk.sha256)throw Error('Original failed suite changed');
  const suite=validateScenes(JSON.parse(bytes));
  for(const row of Object.values(state.mutations).filter(r=>r.operation_id)){
   const native=audit.checks.find(c=>c.operation_id===row.operation_id)?.result;
   if(row.status!=='succeeded'||row.result?.status!=='succeeded'||row.result.operation_id!==row.operation_id||hashValue(row.request)!==row.request_sha256||native?.status!=='succeeded'||native.instance_id!==state.ownership.instance_id||native.operation_id!==row.operation_id||!native.evidence.some(e=>e.source==='operations.jsonl'&&e.persisted_status==='succeeded'&&e.request_hash===row.result.request_hash))throw Error('Unconfirmed mutation in '+chunk.file+' UUID '+row.operation_id+': no fresh test attempt may be planned');
  }
  for(const p of state.passes){if(p.status!=='passed'||!p.source_closed||!p.reopened_closed||sha(await readFile(p.saved_path))!==p.artifact_sha256)throw Error('Previous completed model changed or lifecycle incomplete');}
  const unstarted=[],second=[];
  for(const scene of suite.scenes){const a=state.passes.find(p=>p.key==='1:'+scene.id),b=state.passes.find(p=>p.key==='2:'+scene.id);if(!a&&b)throw Error('Second pass without first');if(!a)unstarted.push(scene);else if(!b)second.push(scene);}
  if(unstarted.length)tasks.push({original_chunk:chunk.file,mode:'fresh_two_independent_documents',suite:validateScenes({version:1,scenes:unstarted}),missing_keys:unstarted.flatMap(s=>['1:'+s.id,'2:'+s.id])});
  if(second.length)tasks.push({original_chunk:chunk.file,mode:'fresh_second_document_with_hashed_predecessor',suite:validateScenes({version:1,execution_passes:[2],continuation:{source_evidence:proofFile,source_sha256:sha(proofBytes),source_suite:suiteFile},scenes:second}),missing_keys:second.map(s=>'2:'+s.id)});
 }
 const output=path.resolve(outputDirectory);await mkdir(output,{recursive:false});
 const rows=[];for(const [i,task]of tasks.entries()){const file='task-'+String(i+1).padStart(3,'0')+'.json',bytes=Buffer.from(JSON.stringify(task.suite,null,2));await writeFile(path.join(output,file),bytes);rows.push({file,sha256:sha(bytes),original_chunk:task.original_chunk,mode:task.mode,missing_keys:task.missing_keys,planned_passes:task.missing_keys.length});}
 const result={version:1,kind:'tflex-missing-independent-test-runs',original_matrix:folder,original_manifest_sha256:sha(manifestBytes),native_audit_file:path.resolve(auditFile),native_audit_sha256:sha(auditBytes),tasks:rows,deferred_packages:deferred,planned_passes:rows.reduce((n,r)=>n+r.planned_passes,0),policy:'New test documents with new UUIDs only. No old UUID is resent. Persisted journal does not reconcile an old model or grant retry permission. Previous successful runs remain immutable; continued evidence is not automatic batch approval.'};
 await writeFile(path.join(output,'manifest.json'),JSON.stringify(result,null,2));return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const result=await prepareMissingRuns({matrixDirectory:process.argv[2],auditFile:process.argv[3],outputDirectory:process.argv[4]});console.log(JSON.stringify({tasks:result.tasks.length,planned_passes:result.planned_passes}));}catch(e){console.error(e.message);process.exitCode=1;}
}
