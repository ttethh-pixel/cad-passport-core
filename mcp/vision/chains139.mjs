import {captionAnswers124} from './caption124.mjs';

const one=(rows,match)=>{
 const found=rows.filter(match);
 return found.length===1?found[0]:null;
};

function verifyChain(source,chain){
 const {direction,total_id,part_ids,stations_px,extent_px,rows,traces}=chain;
 const axis=direction==='horizontal'?0:direction==='vertical'?1:-1;
 if(axis<0||!Array.isArray(part_ids)||part_ids.length<2||!Array.isArray(rows)||
    !Array.isArray(stations_px)||!Array.isArray(extent_px)||!Array.isArray(traces))return false;
 const ids=[total_id,...part_ids];
 if(new Set(ids).size!==ids.length||stations_px.length!==ids.length||traces.length!==ids.length||
    rows.length!==ids.length||extent_px.length!==2||!stations_px.every((p,k)=>Number.isFinite(p)&&(!k||p>stations_px[k-1])))return false;
 const point=p=>Array.isArray(p)&&p.length===2&&p.every((n,k)=>Number.isFinite(n)&&n>=0&&n<(k?source.height:source.width));
 const near=(a,b)=>Math.abs(a-b)<=3;
 if(!extent_px.every((p,i)=>near(p,i?stations_px.at(-1):stations_px[0])))return false;
 for(const [k,id] of ids.entries()){
  const row=one(rows,r=>r.label_id===id);
  if(!row?.anchors_px||row.anchors_px.length!==2||!row.anchors_px.every(point))return false;
  const [a,b]=row.anchors_px;
  const expected=k?[stations_px[k-1],stations_px[k]]:extent_px;
  if(!near(a[1-axis],b[1-axis])||!near(a[axis],expected[0])||!near(b[axis],expected[1]))return false;
 }
 return traces.every((t,k)=>point(t.from_px)&&point(t.to_px)&&near(t.from_px[axis],stations_px[k])&&
  near(t.from_px[axis],t.to_px[axis])&&Math.abs(t.from_px[1-axis]-t.to_px[1-axis])>=6);
}

function captionState(sheet,context,ref,request,confirmations,registration,direction){
 const answer=one(confirmations,a=>a.view_id===request.view_id&&a.caption_id===request.caption_id);
 if(!answer)return {status:'READ_CAPTION'};
 const receipt=context.captionFrames137?.get(answer.frame_id);
 if(!receipt||receipt.drawing_id!==ref.drawing_id||receipt.revision!==ref.revision||
    receipt.view_id!==answer.view_id||receipt.caption_id!==answer.caption_id)throw Error('UNKNOWN_CAPTION_CONTEXT');
 const evidence=sheet.caption_evidence124;
 const literal=one(evidence?.accepted??[],a=>a.view_id===request.view_id&&a.caption_id===request.caption_id);
 const overview=captionAnswers124([request],[answer]).accepted[0];
 const norm=text=>text.trim().replace(/\s+/g,' ').toUpperCase();
 if(!literal?.axes||!overview?.axes||literal.role!==overview.role||norm(literal.text)!==norm(answer.text)||
    evidence.pending.some(q=>q.view_id===request.view_id)||
    evidence.accepted.some(q=>q.view_id!==request.view_id&&q.role===literal.role))return {status:'CHECK_CAPTION'};
 const peer=one(evidence.accepted,a=>a.view_id===registration?.peer_view_id);
 if(peer?.axes){
  const axis=direction==='horizontal'?0:1;
  if(peer.axes[axis]!==literal.axes[axis])return {status:'CHECK_PROJECTION_CAPTIONS'};
 }
 return {status:'CAPTION_READ',literal:literal.text,frame_id:answer.frame_id};
}

export function chains139(source,sheet,context,ref,confirmations,pipeline){
 const proposals=[...pipeline.monochrome(source,sheet),...pipeline.colour(source,sheet)];
 if(!proposals.length)return undefined;
 const checks=[];
 const requests=sheet.caption_review123?.requests??[];
 for(const chain of proposals){
  const request=one(requests,q=>q.view_id===chain.view_id);
  if(!request||!verifyChain(source,chain))continue;
  const registration=pipeline.registration(source,sheet,chain);
  const aligned=registration?.orientation==='unresolved'&&registration.certainty==='projection_review'&&
    typeof registration.peer_view_id==='string'&&registration.peer_view_id!==chain.view_id&&
    registration.stations?.length>=2&&registration.view_extent_px?.length===2&&
    registration.peer_extent_px?.length===2&&chain.extent_px.every((x,k)=>Math.abs(x-registration.view_extent_px[k])<=3);
  const reading=captionState(sheet,context,ref,request,confirmations??[],registration,chain.direction);
  checks.push({view_id:chain.view_id,caption_id:request.caption_id,chain,registration:aligned?registration:null,
   reading,status:!aligned?'CHECK_PROJECTION':reading.status==='CAPTION_READ'?'CHAIN_FOR_REVIEW':reading.status});
 }
 return checks.length?{review_only:true,checks}:undefined;
}
