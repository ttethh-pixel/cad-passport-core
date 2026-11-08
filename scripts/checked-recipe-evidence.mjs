/** Read-only recipe evidence: independent observations never overwrite historical failures. */
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {hashValue,checkMeasurement,validateScenes,validateOwnership} from './coverage-runner.mjs';
import {validateMissingTask} from './run-matrix-missing-task.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/i.test(s);
const need=(ok,message)=>{if(!ok)throw Error(message);};
const uuid=s=>/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s||'');
function checkRunIdentity(state){
 need(state.version===1&&state.run_id&&state.version_source==='bridge_connect'&&state.tflex_version===state.versions?.tflex_version,'Actual bridge/version provenance missing');
 validateOwnership(state.ownership);need(state.ownership.tflex_version===state.tflex_version,'Owned registration version differs');
 need(state.ownership?.owned===true&&state.ownership.registered_by==='coverage-runner'&&state.ownership_sha256===hashValue(state.ownership),'Owned-run provenance missing');
 need(hex(state.source_sha256)&&Array.isArray(state.sources)&&state.sources.length>0&&state.sources.every(s=>typeof s.path==='string'&&hex(s.sha256))&&state.source_sha256===hashValue({node_version:state.runtime?.node_version,sources:state.sources}),'Recorded source fingerprint invalid');
 need(hex(state.loaded_bridge_sha256)&&state.loaded_bridge_sha256.toLowerCase()===state.expected_bridge?.sha256?.toLowerCase()&&state.loaded_bridge_sha256.toLowerCase()===state.versions?.bridge_sha256?.toLowerCase(),'Loaded bridge fingerprint mismatch');
}
function concreteArgument(value,parameters){
 if(Array.isArray(value)){const values=value.map(v=>concreteArgument(v,parameters));return values.some(v=>v===undefined)?undefined:values;}
 if(value&&typeof value==='object'){if('$param' in value)return parameters?.[value.$param];if(Object.keys(value).some(k=>k.startsWith('$')))return undefined;const values=Object.entries(value).map(([k,v])=>[k,concreteArgument(v,parameters)]);return values.some(([,v])=>v===undefined)?undefined:Object.fromEntries(values);}
 return value;
}
function checkMutation(row,state){
 need(row?.status==='succeeded'&&row.result?.status==='succeeded'&&uuid(row.operation_id)&&row.request?.operation_id===row.operation_id&&row.result.operation_id===row.operation_id&&row.request_sha256===hashValue(row.request),'Failed, unknown or corrupt lifecycle/scene mutation');
 need(row.result.instance_id===state.ownership.instance_id,'Mutation process lifetime mismatch');
}
export async function validateRecipePass(state,scene,p){
 checkRunIdentity(state);const prefix=p.pass+':'+scene.id;
 need([1,2].includes(p.pass)&&p.key===prefix&&p.scene_id===scene.id&&p.status==='passed'&&p.source_closed===true&&p.reopened_closed===true&&p.document_id&&p.reopened_document_id&&p.document_id!==p.reopened_document_id,'Independent complete document lifecycle required');
 const selected=Object.values(state.mutations||{}).filter(m=>m.key?.startsWith(prefix+':'));need(selected.length>0,'Pass mutation journal missing');for(const row of selected)checkMutation(row,state);
 const mutation=(suffix,id)=>{const row=state.mutations[prefix+':'+suffix];checkMutation(row,state);need(row.request.id===id,'Lifecycle or scene journal operation mismatch: '+suffix);return row;};
 const created=mutation('create','create_document'),saved=mutation('save','save_document'),opened=mutation('open','open_document');
 need(created.result.context?.document?.document_id===p.document_id&&opened.result.context?.document?.document_id===p.reopened_document_id,'Created/reopened document identities differ');
 need(saved.request.document_id===p.document_id&&path.resolve(saved.request.args?.path||'')===path.resolve(p.saved_path)&&path.resolve(opened.request.args?.path||'')===path.resolve(p.saved_path),'Save/open artifact binding differs');
 for(const [suffix,doc]of [['close',p.document_id],['close-reopened',p.reopened_document_id]]){const row=mutation(suffix,'close_test_document');need(row.request.document_id===doc&&row.result.closed_document?.document_id===doc&&row.result.context?.document===null&&row.result.result_evidence?.verified===true&&row.result.result_evidence.state==='closed','Native owned-document closure missing');}
 for(const step of scene.steps.filter(s=>s.id)){const row=mutation('step:'+step.key,step.id);need(row.request.document_id===p.document_id,'Scene mutation belongs to another document');for(const [key,value]of Object.entries(step.args||{})){const expected=concreteArgument(value,scene.parameters);if(expected!==undefined)need(hashValue(expected)===hashValue(row.request.args?.[key]),'Recorded scene arguments differ: '+step.key+'.'+key);}}
 const checks=(state.checks||[]).filter(c=>c.label?.startsWith(prefix+':'));need(checks.length>0&&checks.every(c=>c.passed===true)&&['before-save','after-open'].every(phase=>checks.some(c=>c.label===prefix+':'+phase)),'Lifecycle geometry checks missing or failed');
 need(hex(p.artifact_sha256)&&sha(await readFile(p.saved_path))===p.artifact_sha256,'Changed model artifact');checkMeasurement(p.before_save,scene.expected,'recipe before');checkMeasurement(p.after_open,scene.expected,'recipe reopen');
 if(scene.result_step){const result=state.mutations[prefix+':step:'+scene.result_step]?.result,kind=scene.expected.kind||'solid',nativeKind=kind==='helical_solid'?'solid':kind;need(result?.result_evidence?.verified===true&&result.result_evidence.expected_kind===nativeKind&&result.result_evidence.actual_kind===nativeKind,'Native final result evidence mismatch');}
 return selected.map(r=>r.operation_id);
}
export async function loadRecipeObservations({matrixDirectory,missingPlanDirectories=[],freshPairDirectories=[]}={}){
 const folder=path.resolve(matrixDirectory),manifestBytes=await readFile(path.join(folder,'manifest.json')),manifest=JSON.parse(manifestBytes);need(manifest.kind==='tflex-coverage-matrix','Original coverage matrix required');
 const historicalStates=[];const chunks=[],originalUUIDs=new Set(),additionalUUIDs=new Set(),documents=new Set(),history=[],planEvidence=[];let originalPassed=0,additionalPassed=0;
 const registerDocuments=p=>{for(const id of [p.document_id,p.reopened_document_id]){need(!documents.has(id),'Observed document cycles are not independent');documents.add(id);}};
 for(const chunk of manifest.chunks){
  need(path.basename(chunk.file)===chunk.file,'Unsafe matrix chunk');const bytes=await readFile(path.join(folder,chunk.file));need(sha(bytes)===chunk.sha256,'Changed matrix chunk');const suite=validateScenes(JSON.parse(bytes)),evidenceFile=path.join(folder,chunk.file.replace('.json','-run'),'evidence.json'),evidenceBytes=await readFile(evidenceFile),state=JSON.parse(evidenceBytes);need(state.suite_sha256===chunk.sha256,'Evidence suite mismatch');
  historicalStates.push(state);const observations=new Map();for(const row of Object.values(state.mutations||{}))if(row.operation_id){need(!originalUUIDs.has(row.operation_id),'Duplicate original mutation UUID');originalUUIDs.add(row.operation_id);}
  for(const p of state.passes){const scene=suite.scenes.find(s=>s.id===p.scene_id);need(scene&&!observations.has(p.key),'Duplicate or foreign original pass');await validateRecipePass(state,scene,p);registerDocuments(p);observations.set(p.key,{pass:p,state,evidence_file:evidenceFile,evidence_sha256:sha(evidenceBytes),origin:'original_matrix'});originalPassed++;}
  if(state.status!=='passed')history.push({chunk:chunk.file,status:state.status,error:state.error||null,evidence_file:evidenceFile,evidence_sha256:sha(evidenceBytes)});
  chunks.push({chunk,suite,state,observations});
 }
 const seenPlans=new Set();for(const directory of missingPlanDirectories){
  const planDirectory=path.resolve(directory);need(!seenPlans.has(planDirectory),'Duplicate missing plan');seenPlans.add(planDirectory);const planBytes=await readFile(path.join(planDirectory,'manifest.json')),plan=JSON.parse(planBytes);need(plan.version===1&&plan.kind==='tflex-missing-independent-test-runs'&&Array.isArray(plan.tasks),'Audited missing plan required');need(path.resolve(plan.original_matrix)===folder&&plan.original_manifest_sha256===sha(manifestBytes),'Missing plan belongs to another original matrix');
  for(const task of plan.tasks){
   const validated=await validateMissingTask({planDirectory,taskFile:task.file});const evidenceFile=path.join(planDirectory,task.file.replace('.json','-run'),'evidence.json');let bytes;try{bytes=await readFile(evidenceFile);}catch(e){if(e.code==='ENOENT')continue;throw e;}const state=JSON.parse(bytes);historicalStates.push(state);
   if(!['passed','continued'].includes(state.status)){history.push({plan:planDirectory,task:task.file,status:state.status,error:state.error||null,evidence_file:evidenceFile,evidence_sha256:sha(bytes)});continue;}
   need(state.suite_sha256===task.sha256,'New attempt suite fingerprint mismatch');const taskSuite=JSON.parse(await readFile(validated.scenesFile));if(taskSuite.continuation)need(state.status==='continued'&&state.continuation?.source_sha256===taskSuite.continuation.source_sha256&&state.continuation?.source_evidence===taskSuite.continuation.source_evidence,'New second-pass continuation provenance differs');else need(state.status==='passed','Fresh two-pass attempt must be a complete passed run');checkRunIdentity(state);need(state.checks?.length>0&&state.checks.every(c=>c.passed===true),'New attempt has failed or missing checks');
   const mutations=Object.values(state.mutations||{});need(mutations.length>0,'New attempt journal missing');for(const row of mutations){checkMutation(row,state);need(!originalUUIDs.has(row.operation_id)&&!additionalUUIDs.has(row.operation_id),'New attempt reuses historical or additional UUID');additionalUUIDs.add(row.operation_id);}
   const actual=state.passes.map(p=>p.key).sort();need(JSON.stringify(actual)===JSON.stringify([...task.missing_keys].sort())&&new Set(actual).size===actual.length,'New attempt does not exactly cover planned missing keys');
   const source=chunks.find(c=>c.chunk.file===task.original_chunk);need(source,'New attempt has unknown source chunk');
   for(const p of state.passes){const scene=source.suite.scenes.find(s=>s.id===p.scene_id),planned=taskSuite.scenes.find(s=>s.id===p.scene_id);need(scene&&planned&&hashValue(scene)===hashValue(planned)&&!source.observations.has(p.key),'New attempt duplicates or changes original scene');await validateRecipePass(state,scene,p);registerDocuments(p);source.observations.set(p.key,{pass:p,state,evidence_file:evidenceFile,evidence_sha256:sha(bytes),origin:'new_independent_attempt',plan_directory:planDirectory,task:task.file});additionalPassed++;}
   planEvidence.push({plan_directory:planDirectory,plan_sha256:sha(planBytes),task:task.file,evidence_file:evidenceFile,evidence_sha256:sha(bytes),confirmed_passes:state.passes.length});
  }
 }
 const sourceMismatches=[];for(const row of chunks)for(const scene of row.suite.scenes){const pair=[1,2].map(p=>row.observations.get(p+':'+scene.id));if(pair.every(Boolean)&&(pair[0].state.source_sha256!==pair[1].state.source_sha256||pair[0].state.loaded_bridge_sha256.toLowerCase()!==pair[1].state.loaded_bridge_sha256.toLowerCase()||pair[0].state.tflex_version!==pair[1].state.tflex_version))sourceMismatches.push({chunk:row.chunk.file,scene_id:scene.id,reason:'Source, bridge or T-FLEX version differs between independent observations'});}

 const freshEvidence=[],freshSelections=new Set(),seenFresh=new Set(),allUUIDs=new Set([...originalUUIDs,...additionalUUIDs].map(id=>id.toLowerCase())),allDocuments=new Set([...documents].map(id=>id.toLowerCase()));
 const documentIDs=state=>new Set([...(state.owned_documents||[]),...(state.passes||[]).flatMap(p=>[p.document_id,p.reopened_document_id]),...Object.values(state.mutations||{}).flatMap(r=>[r.request?.document_id,r.result?.context?.document?.document_id,r.result?.closed_document?.document_id])].filter(Boolean));
 for(const state of historicalStates){for(const row of Object.values(state.mutations||{}))if(row.operation_id)allUUIDs.add(row.operation_id.toLowerCase());for(const id of documentIDs(state))allDocuments.add(id.toLowerCase());}
 const runIDs=new Set(historicalStates.map(s=>s.run_id).filter(Boolean)),artifactPaths=new Set(historicalStates.flatMap(s=>(s.passes||[]).map(p=>p.saved_path).filter(Boolean)).map(p=>path.resolve(p).toLowerCase()));
 const freshIdentity=state=>hashValue({source_sha256:state.source_sha256,sources:state.sources,runtime:state.runtime,versions:state.versions,loaded_bridge_sha256:state.loaded_bridge_sha256,tflex_version:state.tflex_version});
 for(const directory of freshPairDirectories){
  const freshDirectory=path.resolve(directory);need(!seenFresh.has(freshDirectory)&&freshDirectory!==folder,'Duplicate fresh pair directory');seenFresh.add(freshDirectory);
  const freshBytes=await readFile(path.join(freshDirectory,'manifest.json')),fresh=JSON.parse(freshBytes),binding=fresh.fresh_pair_binding;
  need(fresh.version===1&&fresh.kind==='tflex-coverage-matrix'&&binding?.kind==='tflex-fresh-paired-revalidation'&&binding.version===1,'Explicit fresh paired revalidation manifest required');
  need(path.isAbsolute(binding.original_matrix||'')&&path.resolve(binding.original_matrix)===folder&&binding.original_manifest_sha256===sha(manifestBytes),'Fresh pair belongs to another original manifest');
  need(hashValue(fresh.source_suites)===hashValue(manifest.source_suites),'Fresh source suite binding differs');
  for(const source of fresh.source_suites){need(path.basename(source.file)===source.file,'Unsafe fresh source suite');const bytes=await readFile(new URL('../examples/'+source.file,import.meta.url));need(sha(bytes)===source.sha256,'Changed fresh source suite');}
  need(Array.isArray(binding.mapping)&&binding.mapping.length>0&&Array.isArray(fresh.chunks)&&fresh.chunks.length>0,'Fresh scene mapping and chunks required');
  const mappings=new Map();for(const mapping of binding.mapping){const original=chunks.find(c=>c.chunk.file===mapping.original_chunk),scene=original?.suite.scenes.find(s=>s.id===mapping.scene_id);need(scene&&hex(mapping.canonical_scene_sha256)&&hashValue(scene)===mapping.canonical_scene_sha256&&!mappings.has(scene.id),'Unknown, duplicate or changed fresh scene mapping');const originalPair=[1,2].map(n=>original.observations.get(n+':'+scene.id));need(!originalPair.every(Boolean)||sourceMismatches.some(p=>p.chunk===mapping.original_chunk&&p.scene_id===scene.id),'Fresh pair may only select an originally missing or incompatible pair');need(!freshSelections.has(scene.id),'Duplicate fresh scene selection');freshSelections.add(scene.id);mappings.set(scene.id,{original,scene});}
  const covered=new Set(),files=new Set(),pending=[];let confirmed=0,identity=null;
  for(const chunk of fresh.chunks){
   need(typeof chunk.file==='string'&&path.basename(chunk.file)===chunk.file&&chunk.file.endsWith('.json')&&!files.has(chunk.file),'Unsafe or duplicate fresh chunk');files.add(chunk.file);
   const bytes=await readFile(path.join(freshDirectory,chunk.file));need(sha(bytes)===chunk.sha256,'Changed fresh chunk');const suite=validateScenes(JSON.parse(bytes));need(!suite.continuation&&hashValue(suite.execution_passes||[1,2])===hashValue([1,2]),'Fresh pair requires two standalone complete passes');
   for(const scene of suite.scenes){const mapped=mappings.get(scene.id);need(mapped&&!covered.has(scene.id)&&hashValue(scene)===hashValue(mapped.scene),'Unrecognized, duplicate or changed fresh scene');covered.add(scene.id);}
   const evidenceFile=path.join(freshDirectory,chunk.file.replace('.json','-run'),'evidence.json');let evidenceBytes;try{evidenceBytes=await readFile(evidenceFile);}catch(e){if(e.code==='ENOENT')continue;throw e;}const state=JSON.parse(evidenceBytes);need(state.suite_sha256===chunk.sha256,'Fresh evidence suite fingerprint mismatch');need(uuid(state.run_id)&&!runIDs.has(state.run_id),'Fresh attempt reuses historical or additional run identity');runIDs.add(state.run_id);for(const p of state.passes||[]){need(typeof p.saved_path==='string'&&!artifactPaths.has(path.resolve(p.saved_path).toLowerCase()),'Fresh attempt reuses historical or additional artifact path');artifactPaths.add(path.resolve(p.saved_path).toLowerCase());}
   for(const row of Object.values(state.mutations||{})){need(uuid(row.operation_id)&&!allUUIDs.has(row.operation_id.toLowerCase()),'Fresh attempt reuses historical or additional UUID');allUUIDs.add(row.operation_id.toLowerCase());}
   for(const id of documentIDs(state)){need(!allDocuments.has(id.toLowerCase()),'Fresh attempt reuses historical document identity');allDocuments.add(id.toLowerCase());}
   if(state.status!=='passed'){history.push({fresh_pair_directory:freshDirectory,chunk:chunk.file,status:state.status,error:state.error||null,evidence_file:evidenceFile,evidence_sha256:sha(evidenceBytes)});continue;}
   checkRunIdentity(state);need(!state.continuation&&state.checks?.length>0&&state.checks.every(c=>c.passed===true),'Fresh pair has failed checks or continuation');
   for(const source of state.sources){need(path.isAbsolute(source.path)&&sha(await readFile(source.path))===source.sha256,'Changed fresh runtime source');}need(path.isAbsolute(state.expected_bridge?.path||'')&&sha(await readFile(state.expected_bridge.path))===state.loaded_bridge_sha256.toLowerCase(),'Changed fresh bridge artifact');
   const signature=freshIdentity(state);need(identity===null||identity===signature,'Fresh pair source, runtime or bridge versions differ');identity=signature;
   const expected=suite.scenes.flatMap(s=>[1,2].map(n=>n+':'+s.id)).sort(),actual=(state.passes||[]).map(p=>p.key).sort();need(hashValue(actual)===hashValue(expected),'Fresh pair must exactly cover both complete pass keys');
   const allowedMutationKeys=new Set(suite.scenes.flatMap(scene=>[1,2].flatMap(n=>['create','save','open','close','close-reopened',...scene.steps.filter(s=>s.id).map(s=>'step:'+s.key)].map(suffix=>n+':'+scene.id+':'+suffix))));for(const [key,row]of Object.entries(state.mutations||{})){need(allowedMutationKeys.has(key)&&row.key===key,'Fresh mutation journal contains foreign or mismatched keys');checkMutation(row,state);}
   const freshDocuments=new Set();for(const p of state.passes){const scene=suite.scenes.find(s=>s.id===p.scene_id);await validateRecipePass(state,scene,p);for(const id of [p.document_id,p.reopened_document_id]){need(!freshDocuments.has(id.toLowerCase()),'Fresh document cycles are not independent');freshDocuments.add(id.toLowerCase());}pending.push({scene_id:scene.id,key:p.key,observation:{pass:p,state,evidence_file:evidenceFile,evidence_sha256:sha(evidenceBytes),origin:'fresh_paired_revalidation',fresh_pair_directory:freshDirectory,fresh_manifest_sha256:sha(freshBytes),original_manifest_sha256:binding.original_manifest_sha256,canonical_scene_sha256:hashValue(scene)}});confirmed++;}
  }
  need(covered.size===mappings.size,'Fresh mapping does not exactly cover supplied scenes');need(fresh.planned_passes===mappings.size*2,'Fresh planned pass count differs from exact paired mapping');
  // Each card switches atomically to two new observations. Original journals/maps and counts remain intact.
  for(const [sceneID,{original}]of mappings){const pair=pending.filter(p=>p.scene_id===sceneID);if(pair.length!==2)continue;original.recipe_observations??=new Map(original.observations);for(const p of pair)original.recipe_observations.set(p.key,p.observation);}
  freshEvidence.push({fresh_pair_directory:freshDirectory,manifest_sha256:sha(freshBytes),original_manifest_sha256:binding.original_manifest_sha256,mapping:binding.mapping,confirmed_passes:confirmed,selected_pairs:[...mappings.keys()].filter(id=>pending.filter(p=>p.scene_id===id).length===2).length});
 }
 return {manifest,chunks,original_passed:originalPassed,additional_passed:additionalPassed,completed_passes:originalPassed+additionalPassed,historical_failures:history,new_attempt_evidence:planEvidence,incompatible_pairs:sourceMismatches,fresh_pair_evidence:freshEvidence,fresh_pair_confirmed_passes:freshEvidence.reduce((n,e)=>n+e.confirmed_passes,0),fresh_pair_selected_pairs:freshEvidence.reduce((n,e)=>n+e.selected_pairs,0)};
}


