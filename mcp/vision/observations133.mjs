import {reject135} from './review135.mjs';
import {page132} from './queue132.mjs';

const factors=new Map([['mm',1],['мм',1],['cm',10],['см',10],['in',25.4],['дюйм',25.4]]);
const same=(a,b)=>a.view_id===b.view_id&&a.axis===b.axis&&a.kind===b.kind&&
 Math.abs(a.mm-b.mm)<1e-8&&JSON.stringify(a.anchors_px)===JSON.stringify(b.anchors_px)&&
 JSON.stringify(a.bases)===JSON.stringify(b.bases);

const referenceKey=ref=>JSON.stringify([ref.drawing_id,ref.revision]);
function ledger(state,ref){
 const key=referenceKey(ref);
 if(state.observations133?.key!==key)state.observations133={key,entries:new Map(),retry:new Map(),frames:new Map()};
 return state.observations133;
}

// One row per printed label. Multiple reports of the same value are provenance,
// never additional dimensions. Conflicting observations cannot vote each other out.
export function record133(state,ref,items,readings,source){
 const log=ledger(state,ref);
 for(const item of items){
  const {label_id:id,view_id,axis,kind,anchors_px,bases,frame_id,crop,rotation}=item;
  const answer=readings.find(r=>r.label_id===id);
  const old=log.entries.get(id);
  if(!answer){
   if(!old)log.entries.set(id,{label_id:id,view_id,axis,kind,anchors_px,bases,crop,rotation,frame_id,source,status:'UNREADABLE'});
   continue;
  }
  if(old?.status==='WAITING_SHEET_UNIT'&&!answer.literal_evidence)continue;
  const mm=answer.value*factors.get(answer.unit);
  const valid=Number.isFinite(mm)&&mm>0&&['linear',kind].includes(answer.kind)&&['overall','step'].includes(kind);
  const row={label_id:id,view_id,axis,kind,anchors_px,bases,crop,rotation,frame_id,source,
    value:answer.value,unit:answer.unit,reported_kind:answer.kind,mm:valid?mm:null,
    ...(answer.literal_evidence?{literal_evidence:answer.literal_evidence}:{})};
  if(old&&!['UNREADABLE','WAITING_SHEET_UNIT'].includes(old.status)){
   if(!valid||!same(old,row)){
     old.status='CONFLICT';
     if(state.review135&&old.conflict)reject135(old,row);
     old.conflict??=row;
   }else{
     if(!old.sources.includes(source))old.sources.push(source);
     if(frame_id&&(!old.frame_id||answer.literal_evidence&&!old.literal_evidence)){
       Object.assign(old,{frame_id,crop,rotation});
       if(answer.literal_evidence)old.literal_evidence=answer.literal_evidence;
     }
   }
  }else log.entries.set(id,{...row,sources:[source],status:valid?'REVIEW':'CHECK_KIND_OR_UNIT'});
 }
 return summary133(state,ref);
}

export function summary133(state,ref){
 const items=Array.from(ledger(state,ref).entries.values());
 const pending=items.filter(row=>row.status==='WAITING_SHEET_UNIT').map(row=>row.label_id);
 return {review_only:true,drawing_id:ref.drawing_id,revision:ref.revision,items,
  unreadable:items.filter(r=>r.status==='UNREADABLE').map(r=>r.label_id),
  conflicts:items.filter(r=>r.status==='CONFLICT').map(r=>r.label_id),
  ...(pending.length?{unit_question143:{label_ids:pending,tool:'tflex_read_sheet_unit143',
    question:'Уточни единицы для этих надписей по общему примечанию. Если на листе его нет, задай один вопрос пользователю.'}}:{}),
  instruction:'Черновик только текущего листа и ревизии в этой сессии. Для непрочитанной надписи повтори tflex_dimension_page с исходным page и retry_label. Сверь конфликты и базы до переноса в паспорт.'};
}

export function dimension133(state,ref,plan,args,render,checkLiteral){
 const log=ledger(state,ref);
 const page=plan.groups.find(p=>p.page===args.page);
 if(!page)throw Error('UNKNOWN_PAGE');
 let session=state;
 const id=args.retry_label;
 if(id!==undefined){
  const item=page.items.find(t=>t.label_id===id);
  if(!item||page.mode==='held'||log.entries.get(id)?.status!=='UNREADABLE')throw Error('RETRY_NOT_ALLOWED');
  if(!log.retry.has(id))log.retry.set(id,{});
  session=log.retry.get(id);
  plan={...plan,groups:[{...page,items:[item]}]};
 }
 const res=page132(session,ref,plan,args,render,checkLiteral);
 if(res.items){
  if(!res.submitted)log.frames.set(res.page_id,res.items);
  return res;
 }
 const items=log.frames.get(res.page_id);
 if(!items)throw Error('MISSING_EVIDENCE');
 log.frames.delete(res.page_id);
 if(id!==undefined)log.retry.delete(id);
 let observations133=record133(state,ref,items,res.accepted,id===undefined?'page':'retry');
 for(const pending of res.pending_unit143??[]){
  const old=log.entries.get(pending.label_id);
  if(old?.status==='UNREADABLE'){
   log.entries.set(pending.label_id,{...old,status:'WAITING_SHEET_UNIT',literal:pending.literal,
    value:pending.value,reported_kind:pending.kind,
    ...(pending.symmetric_tolerance===undefined?{}:{symmetric_tolerance:pending.symmetric_tolerance})});
  }
 }
 if(res.pending_unit143?.length)observations133=summary133(state,ref);
 const blocked=new Set(observations133.items.filter(r=>r.status!=='REVIEW').map(r=>r.label_id));
 if(res.accepted.some(r=>blocked.has(r.label_id))){
  res.accepted=res.accepted.filter(r=>!blocked.has(r.label_id));
  res.advice='Проверь противоречие с предыдущим чтением.';
 }
 return {...res,observations133};
}

export function resumeUnit143(state,ref,note){
 const log=state?.observations133;
 if(log?.key!==referenceKey(ref)||!['mm','in'].includes(note?.unit)||typeof note.frame_id!=='string'||!note.frame_id)return null;
 const items=[...log.entries.values()].filter(row=>row.status==='WAITING_SHEET_UNIT');
 if(!items.length)return null;
 const answers=items.map(({label_id,value,reported_kind,literal,symmetric_tolerance})=>({label_id,value,unit:note.unit,kind:reported_kind,
  literal_evidence:{literal,unit_source:'sheet_note',unit_frame_id:note.frame_id,
    ...(symmetric_tolerance===undefined?{}:{symmetric_tolerance})}}));
 const observations133=record133(state,ref,items,answers,'unit_resume');
 return {resumed_labels:items.map(row=>row.label_id),observations133};
}

// Legacy answers have no frame receipt. Keep the weaker source explicit.
export function initial133(state,ref,plan,accepted){
 const items=plan.groups.filter(p=>p.mode==='first').flatMap(p=>p.items)
  .filter(t=>accepted.some(a=>a.label_id===t.label_id));
 return record133(state,ref,items,accepted,'initial');
}

export function local133(state,ref,sheet){
 const links=sheet.dimensions.links.filter(l=>l.origin==='local_chain131');
 const items=[],answers=[];
 for(const l of links){
  const r=sheet.local_review126?.rows.find(t=>t.label_id===l.label_id);
  if(!r||r.codes.length||r.kind!=='linear'||r.view_id!==l.view_id||r.possible_axis!==l.axis)continue;
  items.push({label_id:l.label_id,view_id:l.view_id,axis:l.axis,kind:l.kind,anchors_px:l.anchors,bases:r.bases});
  answers.push({label_id:l.label_id,kind:'linear',unit:'mm',value:r.reported_mm});
 }
 return record133(state,ref,items,answers,'local');
}
