import {reject135} from './review135.mjs';
import {page132} from './queue132.mjs';
import {record133,summary133,local133} from './observations133.mjs';

const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const geometry=r=>[r.view_id,r.axis,r.kind,r.bases,r.anchors_px];

// Only a fresh observation on exactly the same two endpoints may resolve a numeric dispute.
export function correction134(state,ref,plan,args,render,checkLiteral){
 summary133(state,ref);
 const log=state.observations133,id=args.correct_label,old=log.entries.get(id);
 const page=plan.groups.find(p=>p.page===args.page);
 const item=page?.items.find(t=>t.label_id===id);
 if(!item||page.mode==='held'||old?.status!=='CONFLICT'||!old.conflict||
    args.retry_label!==undefined||args.context_label!==undefined||old.sources?.includes('local')||
    ![old,old.conflict].every(r=>r.mm>0&&equal(geometry(r),geometry(item))))throw Error('CORRECTION_NOT_ALLOWED');
 if(item.bases?.length!==2||item.bases.some(b=>!b||b==='unknown')||!item.view_id||!item.axis||
    item.anchors_px?.length!==2||equal(...item.anchors_px))throw Error('CHECK_BASES');
 if(old.history?.length>=8)throw Error('REVIEW_LIMIT');
 const sessions=log.corrections??=new Map();
 if(!sessions.has(id))sessions.set(id,{});
 const session=sessions.get(id);
 if(args.answers!==undefined&&(!equal(args.verify_bases,item.bases)||args.verify_axis!==item.axis||
   args.verify_view!==item.view_id||!equal(args.verify_anchors,item.anchors_px)))throw Error('CHECK_BASES');
 const one={groups:[{...page,items:[item]}],
  instruction:'Прочитай фрагмент заново. Сверь на листе вид, ось, обе базы и координаты концов. Верни correct_label, page, page_id, verify_view, verify_axis, verify_bases, verify_anchors и один ответ с frame_id. При сомнении value=null.'};
 const res=page132(session,ref,one,args,render,checkLiteral);
 if(res.items){session.items=res.items;return res}
 sessions.delete(id);
 const fresh=record133({},ref,session.items,res.accepted,'correction').items[0];
 if(fresh.status!=='REVIEW'||![old.mm,old.conflict.mm].some(v=>Math.abs(v-fresh.mm)<1e-8)){
  if(state.review135&&fresh.status==='REVIEW')reject135(old,fresh);
  return {...res,accepted:[],advice:'CHECK_CONFLICT',observations133:summary133(state,ref)};
 }
 const {history=[],...previous}=old;
 log.entries.set(id,{...fresh,history:[...history,structuredClone(previous)]});
 return {...res,observations133:summary133(state,ref)};
}

// A failed joint or changed value invalidates the entire connected local chain.
// Keep its old evidence until all members are checked again together.
export function local134(state,ref,sheet,views){
 const before=summary133(state,ref);
 if(!sheet.local_review126&&!sheet.caption_evidence124)return before;
 const log=state.observations133;
 const prior=log.chains??=[];
 const active=(sheet.views132?.chains??[]).filter(c=>c.code==='REVIEW')
  .map(c=>[c.total_id,...c.part_ids]);
 const incoming=local133({},ref,sheet).items;
 if(views&&(
   incoming.some(r=>!views.has(r.view_id))||
   active.flat().some(id=>{
    const current=incoming.find(r=>r.label_id===id),old=log.entries.get(id);
    return !current||!views.has(current.view_id)||(old&&!views.has(old.view_id));
   })
 ))throw Error('OUTSIDE_REVIEW_SCOPE');
 const blocked=new Set();
 // Partial confirmation cannot introduce a chain or silently reverse its view.
 const directions=log.directions135??=new Map();
 const direction=id=>sheet.roles.views.find(v=>v.id===id)?.caption131?.direction;
 for(const ids of [...prior,...active]){
  if(views&&!ids.some(id=>views.has(log.entries.get(id)?.view_id)||views.has(incoming.find(r=>r.label_id===id)?.view_id)))continue;
  const view=incoming.find(r=>r.label_id===ids[0])?.view_id;
  const changed=state.review135&&directions.has(view)&&directions.get(view)!==direction(view);
  if(changed||(views&&!prior.some(a=>equal(a,ids)))||!active.some(a=>equal(a,ids))||ids.some(id=>{
   const old=log.entries.get(id),row=incoming.find(r=>r.label_id===id);
   return !row||row.status!=='REVIEW'||(old&&(!['REVIEW','CHECK_CHAIN'].includes(old.status)||
    !equal(geometry(old),geometry(row))||Math.abs(row.mm-old.mm)>1e-8));
  }))for(const id of ids)blocked.add(id);
 }
 const chains=[...prior,...active];
 for(let size=-1;size!==blocked.size;){
  size=blocked.size;
  for(const ids of chains)if(ids.some(id=>blocked.has(id)))for(const id of ids)blocked.add(id);
 }
 for(const id of blocked){
  const old=log.entries.get(id);
  if(old?.sources?.includes('local')&&old.status==='REVIEW')old.status='CHECK_CHAIN';
 }
 for(const ids of active){
  if(ids.some(id=>blocked.has(id)))continue;
  if(!prior.some(a=>equal(a,ids)))prior.push(ids);
  if(state.review135){
   const view=incoming.find(r=>r.label_id===ids[0]).view_id;
   if(direction(view))directions.set(view,direction(view));
  }
  for(const id of ids){
   const old=log.entries.get(id);
   if(!old)log.entries.set(id,incoming.find(r=>r.label_id===id));
   else {old.status='REVIEW';if(!old.sources.includes('local'))old.sources.push('local')}
  }
 }
 if(blocked.size){
  sheet.dimensions={...sheet.dimensions,links:sheet.dimensions.links.filter(l=>l.origin!=='local_chain131'||!blocked.has(l.label_id))};
  for(const group of [sheet.views132,sheet.local131])if(group)for(const c of group.chains)
   if(c.code==='REVIEW'&&[c.total_id,...c.part_ids].some(id=>blocked.has(id)))c.code='CHECK_CHAIN';
  sheet.roles={...sheet.roles,views:sheet.roles.views.map(v=>{
   if(!v.caption131||sheet.dimensions.links.some(l=>l.view_id===v.id&&l.origin==='local_chain131'))return v;
   const {caption131,...rest}=v;
   return {...rest,role:'unknown',axes:null};
  })};
 }
 return summary133(state,ref);
}
