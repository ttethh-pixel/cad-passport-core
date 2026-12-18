import {createHash,randomUUID} from 'node:crypto';
import {link,readFile,rename,unlink,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {verifiedOperatorActor} from './operator-provenance.mjs';

const memory=new WeakMap();
const catalogues=new WeakMap();
const queue=new Map();
const key=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const order=values=>[...new Set(values.map(value=>JSON.stringify(value)))].sort();
const journalPath=(store,r)=>store.directory?path.join(store.directory(r.drawing_id),'managed-check-attempts.json'):undefined;
const checkpointKey=(r,action)=>key([r.drawing_id,r.source.sha256,action]);
const formatReasons=new Set(['MISSING_EVIDENCE','AMBIGUOUS_EVIDENCE','MISSING_LOCATOR','AMBIGUOUS_PARAMETER']);

function operations(r,action,a){
 if(action==='assess')return order(a.draft.ops.map((op,index)=>[index+1,op?.[0]]));
 return order(r.body.features.map(feature=>[feature.id,feature.label]));
}

function sourceParameter(r,parameter){
 const [feature,field]=parameter.split('.');
 return r.body.features.find(row=>row.id===feature)?.parameters?.[field];
}

function targetsFrom(r,result){
 const problems=[...(result.problems??[]),...(result.issues??[])];
 return [...new Map(problems.flatMap(row=>{
  const parameter=row.parameter??(typeof row.detail==='string'?row.detail:row.detail?.parameter);
  if(!parameter||!['CHECK_ANCHOR','DIMENSION_BINDING','UNCONFIRMED'].includes(row.code))return [];
  const ref=row.detail?.value;
  const p=sourceParameter(r,parameter);
  return [[parameter,{parameter,code:row.code,reason:row.reason??row.detail?.reason,
   refs:[...new Set([...(row.expected_refs??[]),...(row.candidates??[]).map(item=>item.id),
    ...(row.detail?.options??[]),...(p?.candidate_ids??[]),...(p?.source_ref?[p.source_ref]:[]),
    ...(typeof ref==='string'?[ref]:[])])],question:row.question}]];
 })).values()];
}

export function humanEvidence(record,target){
 const decisions=(record.ocr.managed_reading?.questions??[]).filter(q=>(q.parameter===target.parameter||
  q.support_review?.parameters?.some(p=>p.parameter===target.parameter)&&target.refs.includes(q.support_review.ref))&&
  q.drawing_id===record.drawing_id&&q.source_sha256===record.source.sha256).flatMap(q=>{
   const answer=q.decisions?.at(-1);
   return (verifiedOperatorActor(answer?.actor)||answer?.actor===undefined&&answer?.confirmation==='operator_reported')&&answer.scope!=='unknown'&&answer.observation!=='does_not_apply'&&
    (Number.isFinite(answer.value)||typeof answer.ref==='string')?
    [[answer.scope,answer.ref,answer.value,answer.unit,q.view_id]]:[];
 });
 const datum=record.ocr.managed_reading?.datum_review;
 if(datum?.decision?.choice==='confirmed'&&verifiedOperatorActor(datum.decision.actor)&&datum.decision.question_id===datum.id&&
    datum.decision.source_sha256===record.source.sha256&&datum.proposal?.sources?.some(ref=>target.refs.includes(ref))&&
    isDeepStrictEqual(datum.proposal.coordinate_system,record.body.passport?.engineering?.coordinate_system))
  decisions.push(['datum',datum.id,datum.proposal.coordinate_system]);
 return order(decisions);
}

function formatEvidence(target,rows){
 if(!formatReasons.has(target.reason))return [];
 return order(rows.flatMap(row=>{
  if(!row||row.support_id||!target.refs.includes(row.ref)||row.checked!==true||
     typeof row.view!=='string'||!(typeof row.locator==='string'&&row.locator.trim()||Array.isArray(row.locator)&&row.locator.length))return [];
  const parameter=typeof row.parameter==='string'&&row.parameter.includes('.')?row.parameter:`f${row.op}.${row.parameter??''}`;
  if(parameter!==target.parameter)return [];
  return [[row.ref,parameter,row.view,typeof row.locator==='string'?row.locator.trim().replace(/\s+/gu,' '):row.locator,row.checked===true]];
 }));
}

function geometricEvidence(target,rows,options){
 return order(rows.flatMap(row=>{
  if(!row?.support_id||!target.refs.includes(row.ref))return [];
  const p=typeof row.parameter==='string'&&row.parameter.includes('.')?row.parameter:`f${row.op}.${row.parameter??''}`;
  if(p!==target.parameter)return [];
  const matched=options.filter(o=>o.status==='candidate'&&o.ref===row.ref&&o.view_id===row.view);
  const [o]=matched;
  const axis=/^f\d+\.([xyz])$/i.exec(p)?.[1].toUpperCase();
  if(matched.length!==1||o.id!==row.support_id||axis&&(o.axis!==axis||o.kind!=='overall')||o.anchors_px?.length!==2)return [];
  const points=o.outer_support?.contacts??o.anchors_px;
  return [[o.ref,o.view_id,o.axis,o.kind,order(points)]];
 }));
}

function savedBinding(r,parameter){
 const p=sourceParameter(r,parameter),[id]=parameter.split('.');
 const feature=r.body.features.find(row=>row.id===id);
 if(p?.status!=='confirmed'||!p.source_ref||p.candidate_ids?.length!==1||!Array.isArray(feature?.view_ids))return;
 const views=r.body.passport.views.filter(view=>view.reviewed&&feature.view_ids.includes(view.id)).map(view=>view.id);
 if(views.length)return {ref:p.source_ref,views};
}

async function currentOptions(store,r,lookup){
 const id=key([r.drawing_id,r.source.sha256,r.revision]);
 const prior=catalogues.get(store);
 if(prior?.id===id)return prior.options;
 const result=await lookup();
 const options=result.revision===r.revision?result.support_options??[]:[];
 catalogues.set(store,{id,options});
 return options;
}

async function readJournal(store,file){
 if(!file){if(!memory.has(store))memory.set(store,{});return memory.get(store);}
 try{return JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code==='ENOENT')return {};throw error;}
}

async function saveJournal(store,file,journal){
 if(!file){memory.set(store,journal);return;}
 const staged=file+'.'+randomUUID();
 try{await writeFile(staged,JSON.stringify(journal),{flag:'wx'});await rename(staged,file);}
 finally{await unlink(staged).catch(error=>{if(error.code!=='ENOENT')throw error;});}
}

async function claimJournal(file){
 if(!file)return ()=>{};
 const guard=file+'.lock',staged=guard+'.'+randomUUID();
 await writeFile(staged,String(process.pid),{flag:'wx'});
 try{
  try{await link(staged,guard);}
  catch(error){
   if(error.code!=='EEXIST')throw error;
   const owner=await readFile(guard,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;return '';});
   const pid=Number(owner);
   if(pid>0){
    try{process.kill(pid,0);return null;}catch(e){if(e.code!=='ESRCH')return null;}
    const reclaim=guard+'.reclaim';
    try{await link(staged,reclaim);}catch(e){if(e.code==='EEXIST')return null;throw e;}
    try{
     if(await readFile(guard,'utf8').catch(()=>null)!==owner)return null;
     await unlink(guard);
    }finally{await unlink(reclaim);}
   }else if(owner)return null;
   try{await link(staged,guard);}catch(e){if(e.code==='EEXIST')return null;throw e;}
  }
  return ()=>unlink(guard);
 }finally{await unlink(staged);}
}

function stopped(r,checkpoint){
 const blockers=checkpoint.targets.map(target=>({parameter:target.parameter,code:target.code,reason:target.reason,
  candidate_ids:target.refs,attempts:target.attempts,question:target.question??`Укажи выноску, вид и обе опоры для ${target.parameter}.`}));
 const final_answer=blockers.map(row=>`${row.parameter} (${row.reason??row.code}). ${row.question}`).join('\n');
 return {status:'PASSPORT_EVIDENCE_REQUIRED',drawing_id:r.drawing_id,revision:r.revision,fragments:[],ready_for_construction:false,
  terminal:true,final_answer,blockers,continuation:{stop:'PASSPORT_EVIDENCE_REQUIRED',question:blockers[0]?.question},
  draft_checkpoint:!!checkpoint.draft,
  retry:{automatic:false,reason:'NO_NEW_EVIDENCE_OR_LIMIT',resume:'Продолжи с этого поля после новых подтверждённых данных.'}};
}

export async function resumePassportAttempt(store,r){
 const journal=await readJournal(store,journalPath(store,r));
 const checkpoint=journal[checkpointKey(r,'assess')];
 return checkpoint?.draft?{draft:structuredClone(checkpoint.draft),blockers:stopped(r,checkpoint).blockers}:null;
}

export async function runPassportAttempt(store,r,action,a,run,lookup,finish,sourceViewLookup){
 const file=journalPath(store,r);
 const lock=file??store;
 const previous=queue.get(lock)??Promise.resolve();
 const current=previous.catch(()=>{}).then(async()=>{
  const release=await claimJournal(file);
  if(!release)return {status:'PASSPORT_CHECK_BUSY',drawing_id:r.drawing_id,revision:r.revision,fragments:[],
   ready_for_construction:false,instruction:'Этот паспорт проверяет другой сеанс.'};
  try{
   const journal=await readJournal(store,file);
   const id=checkpointKey(r,action);
   const saved=journal[id];
   const currentOps=operations(r,action,a);
   const draftRows=Array.isArray(a.draft?.evidence)?a.draft.evidence:[];
   const rows=draftRows.filter(row=>row?.support_id);
   const binding=target=>action==='verify'?savedBinding(r,target.parameter):undefined;
   let options=[];
   if(rows.length||saved?.targets.some(binding))options=await currentOptions(store,r,lookup);
   const recovered=sourceViewLookup&&saved?.targets.some(t=>t.reason==='OUTSIDE_VIEW')?await sourceViewLookup():[];
   const evidence=target=>{
    const confirmed=binding(target);
    const selected=confirmed?options.filter(o=>o.ref===confirmed.ref&&confirmed.views.includes(o.view_id))
     .map(o=>({ref:o.ref,view:o.view_id,support_id:o.id,parameter:target.parameter})):rows;
    const viewEvidence=target.reason==='OUTSIDE_VIEW'?recovered.filter(p=>p.scope==='gapped_extension_observation'&&
     p.source_sha256===r.source.sha256&&target.refs.includes(p.ref)&&(!p.parameter||p.parameter===target.parameter))
     .map(p=>['source_view',p.ref,p.view_id,p.anchors_px,p.contacts_px]):[];
    return {human:humanEvidence(r,target),geometry:[...geometricEvidence(target,selected,options),...order(viewEvidence)],format:formatEvidence(target,draftRows)};
   };
   const resumable=(target,now)=>now.human.some(answer=>!target.human.includes(answer))||
    target.attempts<2&&(now.geometry.some(support=>!target.geometry.includes(support))||
     now.format.some(row=>!(target.format??[]).includes(row)));
   const eligible=new Set(saved?.targets.filter(target=>resumable(target,evidence(target))).map(target=>target.parameter)??[]);
   if(saved&&!eligible.size&&currentOps.every(op=>saved.operations.includes(op)))return stopped(r,saved);
   const result=await run();
   const targets=targetsFrom(r,result);
   const response=await finish(result);
   if(!targets.length){if(saved){delete journal[id];await saveJournal(store,file,journal);}return response;}
   if(!saved&&targets.some(binding))options=await currentOptions(store,r,lookup);
   journal[id]={operations:[...new Set([...(saved?.operations??[]),...currentOps])],
    ...(action==='assess'&&{draft:structuredClone(a.draft)}),targets:targets.map(issue=>{
    const target=saved?.targets.find(row=>row.parameter===issue.parameter),now=evidence(issue);
    if(target&&!eligible.has(issue.parameter))return {...target,...issue};
    const restart=target&&now.human.some(answer=>!target.human.includes(answer));
    return {...issue,...now,attempts:restart?1:(target?.attempts??0)+1};
   })};
   await saveJournal(store,file,journal);
   const stop=stopped(r,journal[id]);
   const independent=(result.links??[]).some(link=>!journal[id].targets.some(target=>target.parameter===link.parameter));
   const canRetry=journal[id].targets.some(target=>target.attempts<2);
   return independent||canRetry?{...response,attempt_blockers:stop.blockers}:stop;
  }finally{await release();}
 });
 queue.set(lock,current);
 try{return await current;}finally{if(queue.get(lock)===current)queue.delete(lock);}
}
