#!/usr/bin/env node
/** Plan new independent documents; immutable failures and unresolved UUIDs remain evidence. */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateScenes,hashValue} from './coverage-runner.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const terminal=new Set(['succeeded','failed','verification_failed','committed_unverified','cancelled']);
const infrastructure=error=>/^tflex_(get_context|bind_document|measure|list_documents):.*fetch failed/.test(error||'')||/EPERM:.*rename/.test(error||'');
export async function prepareMissingRuns({matrixDirectory,auditFile,outputDirectory,scope='all_missing'}={}){
 const folder=path.resolve(matrixDirectory),manifestBytes=await readFile(path.join(folder,'manifest.json')),manifest=JSON.parse(manifestBytes),auditBytes=await readFile(auditFile),audit=JSON.parse(auditBytes);
 if(manifest.kind!=='tflex-coverage-matrix'||!Array.isArray(audit.checks))throw Error('Matrix and explicit persisted native audit required');
 if(!['all_missing','reviewed_failures_only'].includes(scope))throw Error('Invalid missing run scope');
 const tasks=[],deferred=[],outOfScope=[];let missingPasses=0;
 for(const chunk of manifest.chunks){
  if(path.basename(chunk.file)!==chunk.file||!/^chunk-\d{3}\.json$/.test(chunk.file))throw Error('Unsafe original chunk name');
  const suiteFile=path.join(folder,chunk.file),proofFile=path.join(folder,chunk.file.replace('.json','-run'),'evidence.json');
  let proofBytes;try{proofBytes=await readFile(proofFile);}catch(e){if(e.code==='ENOENT')throw Error('Missing original evidence: '+chunk.file);throw e;}
  const state=JSON.parse(proofBytes);if(state.status==='passed')continue;
  if(!['failed','outcome_unknown'].includes(state.status))throw Error('Original package is not terminal: '+chunk.file);
  const bytes=await readFile(suiteFile);if(sha(bytes)!==chunk.sha256||state.suite_sha256!==chunk.sha256)throw Error('Original failed suite changed');
  const suite=validateScenes(JSON.parse(bytes)),keys=new Set();
  for(const p of state.passes){if(keys.has(p.key)||!suite.scenes.some(s=>p.key==='1:'+s.id||p.key==='2:'+s.id))throw Error('Duplicate or foreign completed pass');keys.add(p.key);if(p.status!=='passed'||!p.source_closed||!p.reopened_closed||sha(await readFile(p.saved_path))!==p.artifact_sha256)throw Error('Previous completed model changed or lifecycle incomplete');}
  const missing=suite.scenes.flatMap(s=>[1,2].filter(n=>!keys.has(n+':'+s.id)).map(n=>n+':'+s.id));missingPasses+=missing.length;
  const category=state.status==='outcome_unknown'?'historical_unknown':infrastructure(state.error)?'infrastructure':'geometry_or_semantic';
  if(scope==='reviewed_failures_only'&&category==='infrastructure'){outOfScope.push({chunk:chunk.file,missing_keys:missing,reason:'Infrastructure passes belong to the separate transport plan'});continue;}
  const review=(audit.independent_attempt_reviews||[]).find(r=>r.original_chunk===chunk.file&&r.source_evidence_sha256===sha(proofBytes)&&r.preserve_historical_failure===true&&typeof r.reason==='string'&&r.reason.trim());
  if(category!=='infrastructure'&&!review){deferred.push({chunk:chunk.file,status:state.status,reason:category==='historical_unknown'?'Persisted audit does not resolve the old model or authorize replay':'Geometry or semantic failure requires investigation, not replacement by a passing run',error:state.error||null,missing_keys:missing,operation_ids:Object.values(state.mutations).filter(m=>m.operation_id&&['intent','running','outcome_unknown'].includes(m.status)).map(m=>m.operation_id)});continue;}
  const excluded=new Map();
  for(const row of Object.values(state.mutations).filter(r=>r.operation_id)){
   const matches=audit.checks.filter(c=>c.operation_id===row.operation_id&&c.result?.instance_id===state.ownership.instance_id);
   if(matches.length!==1)throw Error('Unconfirmed mutation in '+chunk.file+' UUID '+row.operation_id+': exact lifetime audit required');
   const native=matches[0].result,entry=native.evidence?.find(e=>e.source==='operations.jsonl'),observed=entry||native.evidence?.find(e=>e.source==='client-journal.jsonl');
   if(hashValue(row.request)!==row.request_sha256||row.request.operation_id!==row.operation_id||native.operation_id!==row.operation_id||native.retry_allowed!==false||!observed||observed.request_hash!==row.result?.request_hash)throw Error('Unconfirmed mutation in '+chunk.file+' UUID '+row.operation_id+': request or native evidence mismatch');
   if(!terminal.has(native.status)){
    const scene=suite.scenes.find(s=>row.key?.startsWith('1:'+s.id+':')||row.key?.startsWith('2:'+s.id+':'));
    if(category!=='historical_unknown'||!scene)throw Error('Unconfirmed mutation in '+chunk.file+' UUID '+row.operation_id+': no fresh test attempt may be planned');
    excluded.set(scene.id,row.operation_id);continue;
   }
   if(!entry||entry.persisted_status!==native.status||(!['intent','running','outcome_unknown'].includes(row.status)&&(row.status!==native.status||row.result?.status!==native.status)))throw Error('Unconfirmed mutation in '+chunk.file+' UUID '+row.operation_id+': native outcome mismatch');
  }
  if(excluded.size)deferred.push({chunk:chunk.file,status:state.status,reason:'Unresolved native outcome remains excluded; no replay or replacement of its scene',operation_ids:[...excluded.values()],missing_keys:missing.filter(k=>[...excluded.keys()].some(id=>k==='1:'+id||k==='2:'+id))});
  const unstarted=[],second=[];
  for(const scene of suite.scenes){if(excluded.has(scene.id))continue;const a=keys.has('1:'+scene.id),b=keys.has('2:'+scene.id);if(!a&&b)throw Error('Second pass without first');if(!a)unstarted.push(scene);else if(!b)second.push(scene);}
  const provenance={original_chunk:chunk.file,source_evidence:proofFile,source_evidence_sha256:sha(proofBytes),historical_status:state.status,historical_error:state.error||null,failure_category:category,review:review||null};
  if(unstarted.length)tasks.push({...provenance,mode:'fresh_two_independent_documents',suite:validateScenes({version:1,scenes:unstarted}),missing_keys:unstarted.flatMap(s=>['1:'+s.id,'2:'+s.id])});
  if(second.length)tasks.push({...provenance,mode:'fresh_second_document_with_hashed_predecessor',suite:validateScenes({version:1,execution_passes:[2],continuation:{source_evidence:proofFile,source_sha256:sha(proofBytes),source_suite:suiteFile},scenes:second}),missing_keys:second.map(s=>'2:'+s.id)});
 }
 const output=path.resolve(outputDirectory);await mkdir(output,{recursive:false});
 const rows=[];for(const [i,{suite,...task}]of tasks.entries()){const file='task-'+String(i+1).padStart(3,'0')+'.json',bytes=Buffer.from(JSON.stringify(suite,null,2));await writeFile(path.join(output,file),bytes);rows.push({...task,file,sha256:sha(bytes),planned_passes:task.missing_keys.length});}
 const result={version:1,kind:'tflex-missing-independent-test-runs',original_matrix:folder,original_manifest_sha256:sha(manifestBytes),native_audit_file:path.resolve(auditFile),native_audit_sha256:sha(auditBytes),tasks:rows,scope,out_of_scope_packages:outOfScope,out_of_scope_passes:outOfScope.reduce((n,r)=>n+r.missing_keys.length,0),deferred_packages:deferred,missing_passes:missingPasses,planned_passes:rows.reduce((n,r)=>n+r.planned_passes,0),deferred_passes:deferred.reduce((n,r)=>n+r.missing_keys.length,0),policy:'New independent test documents with new UUIDs only. No old UUID is resent. Historical failures and unknown model outcomes remain immutable; independent tests do not reconcile models, fix failures or grant batch approval.'};
 if(result.planned_passes+result.deferred_passes+result.out_of_scope_passes!==missingPasses)throw Error('Missing pass accounting mismatch');
 await writeFile(path.join(output,'manifest.json'),JSON.stringify(result,null,2));return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const result=await prepareMissingRuns({matrixDirectory:process.argv[2],auditFile:process.argv[3],outputDirectory:process.argv[4],scope:process.argv[5]||'all_missing'});console.log(JSON.stringify({tasks:result.tasks.length,planned_passes:result.planned_passes,deferred_passes:result.deferred_passes}));}catch(e){console.error(e.message);process.exitCode=1;}
}


