import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,lstat} from 'node:fs/promises';
import {checkedPath} from '../pdm/io.mjs';
import {inventory,componentPackage,placements} from './catalog.mjs';
import {inspectAssembly} from './native.mjs';

const digest=s=>createHash('sha256').update(s).digest('hex');
const uuid=/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const stop=(reason,extra={})=>({status:'blocked',reason,cad_changed:false,...extra});
const must=(ok,message)=>{if(!ok)throw Error(message);};
const refusal=/^(нет|отмена|стоп)|не (?:надо|встав|включ|собир|стро|постр)/iu;
async function persist(file,job){
  await checkedPath(file,{mayCreate:true});
  await mkdir(path.dirname(file),{recursive:true});
  const tmp=file+'.'+randomUUID();
  await writeFile(tmp,JSON.stringify(job),{flag:'wx',mode:0o600});
  await rename(tmp,file);
}
function proposal(report,job){
  if(job.policy!=='auto')return {action:'read_sheet',question:'Приложите исходный лист для независимого разбора.'};
  const needs=report.items.filter(i=>i.missing&&!job.results[i.code]?.saved);
  const trials=needs.filter(i=>i.passport.experimental&&!i.conflicts.length);
  const ready=Object.keys(job.results).filter(k=>job.results[k].saved&&!job.results[k].partial);
  if(ready.length)return {action:'insert',codes:ready,question:'Включить в сборку проверенные детали '+ready.join(', ')+'?'};
  if(trials.length)return {action:'recover',codes:trials.map(i=>i.code),experimental:true,
    question:'Разрешить проверочное построение в отдельных документах: '+trials.map(i=>i.stem).join(', ')+'?'};
  if(needs.length)return {action:'review',codes:needs.map(i=>i.code),question:'Уточните источники для отсутствующих позиций.'};
  return {action:'assemble',codes:report.items.map(i=>i.code),question:'Собрать новое изделие из найденных компонентов?'};
}

// Bind a proposal to a host chat AND a server session. A restart needs a new
// report before consent; an interrupted operation stays locked in its journal.
export function jobs({post,status,execute,run,session=randomUUID()}){
  const owned=new Set(),latest=new Map();
  function owner(a){return digest(a.chat_id||session);}
  function file(io,id){
    must(uuid.test(id),'INVALID_JOB_ID');
    return path.join(io.cache,'jobs',id+'.json');
  }
  async function start(io,a,match,policy='auto'){
    const id=randomUUID(),job={id,owner:owner(a),product:match.product,policy,results:{},components:{},
      origin:match.match?.method,requires_confirmation:!!match.requires_confirmation};
    const report=await inventory(io,job.product,{policy});
    if(report.reason)return stop(report.reason);
    owned.add(id);
    return refresh(io,job,report,{match:match.match,candidates:match.candidates});
  }
  async function refresh(io,job,report,extra={}){
    job.revision=report.revision;
    job.proposal=proposal(report,job);
    job.proposal_id=randomUUID();
    latest.set(job.owner,job.id);
    job.session=session;
    for(const i of report.items){
      job.components[i.code]??={component_job_id:randomUUID()};
      Object.assign(job.components[i.code],{quantity:i.qty,occurrences:i.occurrences,route:i.action,passport:i.passport.package_id});
      i.component_job_id=job.components[i.code].component_job_id;
      i.result=job.results[i.code];
    }
    await persist(file(io,job.id),job);
    return {...report,status:'succeeded',kind:'assembly',source:'pdm',policy:job.policy,assembly_job_id:job.id,
      proposal_id:job.proposal_id,proposal:job.proposal,requires_confirmation:job.requires_confirmation,...extra};
  }
  async function recover(io,job,entry,active){
    const {code}=entry;
    const pkg=await componentPackage(io,job.product,code);
    must(pkg.steps&&pkg.data?.experimental&&pkg.package_id===entry.passport.package_id,'PACKAGE_CHANGED');
    must(uuid.test(job.components[code].component_job_id),'INVALID_COMPONENT_ID');
    const jobFile=file(io,job.id),dir=path.join(io.output,job.id,job.components[code].component_job_id);
    await checkedPath(dir,{mayCreate:true});
    await mkdir(dir,{recursive:true});
    const target=path.join(dir,'model.grb');
    try{await lstat(target);throw Error('OUTPUT_EXISTS');}catch(e){if(e.code!=='ENOENT')throw e;}
    const result=job.results[code]={partial:pkg.data.partial,operations:[],saved:false};
    async function invoke(phase,fn){
      must(active(),'PDM_CONTEXT_CHANGED');
      const op={phase,id:randomUUID(),status:'pending'};
      result.operations.push(op);
      job.pending=op.id;
      await persist(jobFile,job);
      const r=await fn(op.id);
      op.status=r.status;
      if(!['outcome_unknown','running','pending'].includes(r.status))delete job.pending;
      result.status=r.status;
      result.error=r.error?.code||r.verification_error;
      await persist(jobFile,job);
      return r;
    }
    const created=await invoke('create',operation_id=>run({operation_id,id:'create_document',args:{}}));
    if(created.status!=='succeeded')return;
    const doc=created.context?.document;
    must(doc?.document_id&&Number.isInteger(doc.revision)&&!doc.path,'EMPTY_DOCUMENT_REQUIRED');
    result.document_id=doc.document_id;
    const current=await componentPackage(io,job.product,code);
    must(current.package_id===pkg.package_id,'PACKAGE_CHANGED');
    const built=await invoke('build',operation_id=>execute({operation_id,document_id:doc.document_id,expected_revision:doc.revision},current));
    result.measurement=built.measurement;
    if(built.status!=='succeeded')return;
    must(built.document?.document_id===doc.document_id,'DOCUMENT_CHANGED');
    const m=built.measurement,expected=current.data.expected;
    if(!m?.valid||!Number.isFinite(m.volume_mm3)||!Array.isArray(m.size_mm)||m.size_mm.length!==3||!m.size_mm.every(Number.isFinite)||m.body_count!==current.data.expected_bodies||
        !expected.size_mm.every((n,i)=>Math.abs(n-m.size_mm[i])<=Math.max(.02,n*.0001))||
        (!result.partial&&Math.abs(m.volume_mm3-expected.volume_mm3)>Math.max(.01,expected.volume_mm3*.0001))){
      result.status='verification_failed';return;
    }
    must((await componentPackage(io,job.product,code)).package_id===pkg.package_id,'PACKAGE_CHANGED');
    await checkedPath(dir);
    const saved=await invoke('save',operation_id=>run({operation_id,id:'save_document',document_id:doc.document_id,
      expected_revision:built.document.revision,args:{path:target}}));
    if(saved.status==='succeeded'){
      must((await lstat(await checkedPath(target))).isFile(),'SAVE_NOT_CONFIRMED');
      result.saved=true; result.path=target;
      result.status=result.partial?'partial':'trial_saved';
    }
  }
  async function resume(cfg,a,action,active){
    const {io}=cfg,id=a.assembly_job_id;
    const jobFile=await checkedPath(file(io,id));
    const job=JSON.parse(await readFile(jobFile,'utf8'));
    if(job.id!==id||job.owner!==owner(a))return stop('CHAT_MISMATCH');
    const report=await inventory(io,job.product,{policy:job.policy});
    if(report.reason)return stop(report.reason);
    if(job.pending){
      let outcome;
      try{outcome=await status(job.pending);}catch{}
      return stop('OUTCOME_UNKNOWN',{operation_id:job.pending,observed:outcome?.status,needs_reconciliation:true});
    }
    if(!owned.has(id)||job.session!==session||job.revision!==report.revision){
      owned.add(id);
      const previous=job.revision;
      if(previous!==report.revision)job.results={};
      return refresh(io,job,report,{reason:previous===report.revision?'RECONFIRM_SESSION':'SOURCES_CHANGED',previous_revision:previous});
    }
    if(action==='report')return refresh(io,job,report);
    if(action==='verify'||action==='reconcile')return inspectAssembly({...a,action,items:report.items},{post,status});
    if(latest.get(job.owner)!==id||!a.proposal_id||a.proposal_id!==job.proposal_id)return stop('STALE_PROPOSAL');
    const text=(a.user_request||'').trim().toLowerCase();
    if(refusal.test(text)){
      job.proposal_id=null;await persist(jobFile,job);
      return stop('CANCELLED');
    }
    if(job.policy!=='auto')return stop('PDM_POLICY_DENIED');
    if(job.requires_confirmation&&!text.includes(job.product.toLowerCase()))return stop('CONFIRM_PRODUCT',{product:job.product});
    if(action==='continue')action=job.proposal.action;
    if(action!==job.proposal.action&&!(action==='insert'&&job.proposal.action==='assemble'))return stop('ACTION_NOT_OFFERED');
    if(text.includes('?'))return stop('CONFIRM_ACTION');
    if(action==='recover'){
      if(!cfg.experimental)return stop('EXPERIMENTAL_DISABLED');
      if(!/(проверочн|пробн|экспериментальн)/u.test(text)||!/(постро|разреш|сдела|запуст|выполн)/u.test(text))return stop('EXPLICIT_TRIAL_REQUIRED');
      const codes=a.codes??job.proposal.codes;
      if(!Array.isArray(codes)||new Set(codes).size!==codes.length||!codes.length||codes.some(k=>!job.proposal.codes.includes(k)))return stop('ACTION_NOT_OFFERED');
      if(codes.some(k=>job.results[k]))return stop('ALREADY_ATTEMPTED');
      job.proposal_id=null;job.requires_confirmation=false;
      await persist(jobFile,job);
      for(const entry of report.items.filter(i=>codes.includes(i.code))){
        try{await recover(io,job,entry,active);}
        catch(e){
          const r=job.results[entry.code]??={};
          r.status=job.pending?'outcome_unknown':'blocked';r.reason=e.message;
        }
        await persist(jobFile,job);
        if(job.pending||!active())break;
      }
      const complete=codes.every(k=>job.results[k]?.saved&&!job.results[k].partial);
      return refresh(io,job,report,{status:job.pending?'outcome_unknown':complete?'succeeded':'partial',
        results:job.results,cad_changed:job.pending?null:Object.values(job.results).some(r=>r.document_id!=null)});
    }
    if(!['insert','assemble'].includes(action)||!(/^(да|подтверждаю)[.!]?$/.test(text)||/включи|вставь|собери|собирай|восстанови ссылк/.test(text)))return stop('CONFIRM_ACTION');
    const mounting=await placements(io,job.product);
    if(!mounting.occurrences)return stop('MISSING_MOUNTING_DATA',{question:'Укажите базовую деталь и монтажные плоскости или локальные системы координат.'});
    return inspectAssembly({...a,items:report.items,action:a.relink?'relink':'insert'},{post,status});
  }
  return {start,resume};
}
