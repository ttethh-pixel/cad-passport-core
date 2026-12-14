import {createHash,randomUUID} from 'node:crypto';
import {bindReadings} from './read112.mjs';

const digest=s=>createHash('sha256').update(s).digest('hex');
export function queue132(sheet){
 const d=sheet.dimensions,held=new Set(d.ambiguous);
 const groups=new Map(),first=new Set(sheet.reading_tasks.map(t=>t.label_id));
 const counts=new Map();
 for(const l of d.links)counts.set(l.label_id,(counts.get(l.label_id)??0)+1);
 const seen=new Set();
 for(const l of d.links){
  const id=l.label_id;
  if(!['overall','step'].includes(l.kind)||!id||seen.has(id))continue;
  seen.add(id);
  const ambiguous=held.has(id)||counts.get(id)>1||!l.axis||!l.view_id||l.anchors?.length!==2;
  const mode=ambiguous?'held':first.has(id)?'first':'next';
  const key=mode==='first'?mode:JSON.stringify([mode,l.view_id]);
  if(!groups.has(key))groups.set(key,{mode,items:[]});
  const datum=d.datums123?.find(a=>a.label_id===id);
  groups.get(key).items.push({label_id:id,view_id:l.view_id,axis:l.axis,kind:l.kind,
   anchors_px:l.anchors,bases:[datum?.from??'unknown',datum?.to??'unknown'],
   reason:ambiguous?'CHECK_BINDING':l.kind==='overall'?'VERIFY_OUTER_LIMITS':'VERIFY_BOTH_BASES'});
 }
 const pages=[];
 for(const mode of ['first','next','held'])for(const g of groups.values()){
  if(g.mode!==mode)continue;
  if(mode==='first')g.items.sort((a,b)=>sheet.reading_tasks.findIndex(t=>t.label_id===a.label_id)-sheet.reading_tasks.findIndex(t=>t.label_id===b.label_id));
  for(let k=0;k<g.items.length;k+=4)pages.push({page:pages.length+1,mode,items:g.items.slice(k,k+4)});
 }
 return {review_only:true,tool:'tflex_dimension_page',pages:pages.map(({page,mode,items})=>({page,mode,label_ids:items.map(x=>x.label_id)})),
  instruction:'Запроси page по номеру. Для next прочитай каждую надпись и верни page_id и answers с label_id, frame_id, value, unit, kind. При сомнении value=null. Для held проверь связь визуально. Не назначай номинал.' ,groups:pages};
}

export function page132(state,ref,plan,args,render,checkLiteral){
 const page=plan.groups.find(p=>p.page===args.page);
 if(!page)throw Error('UNKNOWN_PAGE');
 const receipts=state.receipts132??=new Map();
 const key=JSON.stringify([ref.drawing_id,ref.revision,page]);
 const issued=receipts.get(key);
 if(args.answers!==undefined||args.page_id!==undefined){
  if(page.mode==='held')throw Error('CHECK_BINDING');
  if(!issued||args.page_id!==issued.id)throw Error('STALE_PAGE');
  if(issued.closed)throw Error('ALREADY_SUBMITTED');
  const rows=args.answers;
  if(!Array.isArray(rows)||rows.length!==page.items.length||new Set(rows.map(x=>x?.label_id)).size!==rows.length)
    throw Error('INCOMPLETE_OR_DUPLICATE');
  for(const r of rows){
   if(!r||!issued.frames.has(r.label_id)||r.frame_id!==issued.frames.get(r.label_id))throw Error('WRONG_FRAME');
   if(r.value!==null&&(!['linear',page.items.find(t=>t.label_id===r.label_id).kind].includes(r.kind)||r.value===undefined))
     throw Error('CHECK_KIND');
  }
  const verified=new Map(),questions=[],pendingUnit=[];
  const screened=checkLiteral?rows.map(row=>{
    const evidence=checkLiteral(row);
    if(!evidence.error){verified.set(row.label_id,evidence);return row}
    if(evidence.pending)pendingUnit.push({label_id:row.label_id,frame_id:row.frame_id,kind:row.kind,...evidence.pending});
    if(evidence.error!=='UNREADABLE')questions.push({label_id:row.label_id,frame_id:row.frame_id,code:evidence.error});
    return {...row,value:null};
  }):rows;
  const bound=bindReadings(page.items,screened);
  if(checkLiteral){
    bound.accepted=bound.accepted.map(row=>({...row,literal_evidence:verified.get(row.label_id)}));
    bound.reading_questions143=questions;
    if(pendingUnit.length)bound.pending_unit143=pendingUnit;
  }
  if(bound.rejected.some(r=>r.code!=='UNREADABLE'))throw Error('CHECK_READING');
  issued.closed=true;
  return {...bound,page_id:issued.id,review_only:true,fragments:[],evidence:page.items.map(t=>({...t,frame_id:issued.frames.get(t.label_id)}))};
 }
 const fragments=page.items.map(t=>render(t.label_id));
 const id=issued?.id??randomUUID(),frames=new Map();
 const items=page.items.map((t,k)=>{
  const f=fragments[k];
  if(f?.label_id!==t.label_id||!f.png)throw Error('MISSING_FRAGMENT');
  const frame_id=digest(JSON.stringify([id,t,f.crop,f.rotation,f.png]));
  if(issued&&issued.frames.get(t.label_id)!==frame_id)throw Error('FRAME_CHANGED');
  frames.set(t.label_id,frame_id);
  return {...t,crop:f.crop,rotation:f.rotation,frame_id};
 });
 if(!issued)receipts.set(key,{id,frames,closed:false});
 return {...page,items,review_only:true,page_id:id,submitted:!!issued?.closed,fragments,
   instruction:page.mode==='held'?'Сверь концы с выносными на исходнике. Ввод заблокирован.':plan.instruction+
     (checkLiteral?' '+(plan.literal_instruction143??'Передай буквальную надпись в literal. Для номинала без суффикса сначала подтверди общее примечание через tflex_read_sheet_unit143.'):'')};
}
