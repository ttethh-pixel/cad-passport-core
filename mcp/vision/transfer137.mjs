import {captionAnswers124} from './caption124.mjs';

const roles={front:'front',back:'front',top:'plan',bottom:'plan',left:'side',right:'side'};
const normal=text=>text.trim().toUpperCase().replace(/\s+/g,' ');
const one=(rows,predicate)=>{
 const matches=rows.filter(predicate);
 return matches.length===1?matches[0]:undefined;
};

export function issueCaptionContext137(context,ref,fragment,view_id,caption_id){
 const id=fragment.frame_id;
 if(!id||fragment.purpose!=='caption_context137'||fragment.view_id!==view_id||!fragment.png)return;
 const frames=context.captionFrames137??=new Map();
 if(!frames.has(id)&&frames.size>=32)frames.delete(frames.keys().next().value);
 frames.set(id,{view_id,caption_id,drawing_id:ref.drawing_id,revision:ref.revision});
 return id;
}

export function transfer137(sheet,context,ref,confirmations,geometry){
 if(!confirmations?.length)return sheet;
 const evidence=sheet.caption_evidence124;
 const accepted=evidence?.accepted??[];
 const requests=sheet.caption_review123?.requests??[];
 const links=[],checks=[],confirmed=new Map();
 for(const answer of confirmations){
  const {view_id,caption_id,frame_id,text}=answer;
  const frame=context.captionFrames137?.get(frame_id);
  if(!frame||frame.drawing_id!==ref.drawing_id||frame.revision!==ref.revision||
     frame.caption_id!==caption_id||frame.view_id!==view_id)throw Error('UNKNOWN_CAPTION_CONTEXT');
  const caption=one(accepted,c=>c.view_id===view_id&&c.caption_id===caption_id);
  const request=one(requests,r=>r.view_id===view_id&&r.caption_id===caption_id);
  const fromContext=request&&captionAnswers124([request],[answer]).accepted[0];
  const view=one(sheet.local136?.views??[],v=>v.view_id===view_id&&v.caption_id===caption_id);
  if(confirmations.filter(a=>a.view_id===view_id).length!==1||!fromContext||!caption||
     !roles[caption.role]||fromContext.role!==caption.role||normal(text)!==normal(caption.text)||
     evidence.pending.some(r=>r.view_id===view_id)||accepted.some(r=>r.view_id!==view_id&&r.role===caption.role)){
   checks.push({view_id,caption_id,status:'CHECK_CAPTION'});
   continue;
  }
  if(!view?.chains.length){
   checks.push({view_id,caption_id,status:'CHECK_WITNESSES'});
   continue;
  }
  for(const chain of view.chains){
   const match=geometry(sheet,view_id,chain.direction);
   const i=chain.direction==='horizontal'?0:1;
   const peer=match&&one(accepted,c=>c.view_id===match.peer_view_id);
   if(!match||match.orientation!=='unresolved'||peer&&peer.axes?.[i]!==caption.axes[i]){
    checks.push({view_id,caption_id,total_id:chain.total_id,status:'CHECK_PROJECTION'});
    continue;
   }
   const ids=[chain.total_id,...chain.part_ids];
   const rows=ids.map(id=>one(view.items,l=>l.label_id===id&&l.status==='CONTINUOUS_WITNESSES'&&l.rotation_matches));
   if(new Set(ids).size!==ids.length||rows.some(r=>!r)||ids.some(id=>sheet.dimensions.links.some(l=>l.label_id===id)||links.some(l=>l.label_id===id)))continue;
   const supported=[...match.view_extent_px,...match.stations.map(station=>station.position_px)];
   const retained=rows.map((row,index)=>({row,index})).filter(({row})=>
    row.anchors_px?.length===2&&row.anchors_px.every(p=>supported.some(x=>Math.abs(x-p[i])<=2)));
   if(!retained.length){
    checks.push({view_id,caption_id,total_id:chain.total_id,status:'CHECK_WITNESSES'});
    continue;
   }
   for(const {row,index:k} of retained)links.push({
    label_id:row.label_id,view_id,axis:caption.axes[i],kind:k?'step':'overall',
    anchors:row.anchors_px,box:row.text_box_px,span_px:row.span_px,
    segment:'view-chain-'+row.label_id,status:'review',nominal_mm:null,ref:null,
    origin:'view_chain137',caption_id
   });
   confirmed.set(view_id,caption);
   checks.push({view_id,caption_id,frame_id,total_id:chain.total_id,status:'LINKS_FOR_REVIEW',
    axis:caption.axes[i],geometry:match,labels:retained.map(({row})=>row.label_id)});
  }
 }
 const result={...sheet,transfer137:{review_only:true,checks}};
 if(!links.length)return result;
 return {...result,dimensions:{...sheet.dimensions,links:[...sheet.dimensions.links,...links]},
  roles:{...sheet.roles,views:sheet.roles.views.map(v=>{
   const caption=confirmed.get(v.id);
   return caption?{...v,role:roles[caption.role],axes:caption.axes,caption137:{
    id:caption.caption_id,source:'confirmed_literal',direction:caption.role,review_only:true
   }}:v;
  })}};
}
