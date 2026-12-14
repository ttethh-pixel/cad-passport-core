import {captionAnswers124} from './caption124.mjs';

// Check one fixed column (or row) at a time. A wandering per-pixel
// maximum can bridge a break through an adjacent hatch or contour.
function trace(src,i,point,edges){
 const j=1-i,from=point[j],at=point[i];
 const stops=edges.flatMap(e=>e.interval_px);
 if(!stops.length||!src?.data||!point.every(Number.isSafeInteger))return {code:'NO_TRACE'};
 const to=from>Math.max(...stops)?Math.max(...stops):Math.min(...stops);
 const length=Math.abs(to-from),step=Math.sign(to-from);
 if(!Number.isSafeInteger(length)||length<6||length>Math.max(src.width,src.height))return {code:'NO_TRACE'};
 const sample=(u,v)=>{
  const x=i?v:u,y=i?u:v;
  if(x<0||y<0||x>=src.width||y>=src.height)return 0;
  const k=4*(y*src.width+x),p=src.data;
  return (765-p[k]-p[k+1]-p[k+2])*p[k+3]/195075;
 };
 let best;
 for(const x of [at,at-1,at+1]){
  let hits=0,longest=0,gap=0,distinct=0,breakAt=null;
  for(let k=0;k<=length;k++){
   const y=from+k*step,a=sample(x,y);
   if(a>=.16){
    hits++;gap=0;
    if(a-Math.max(sample(x-3,y),sample(x+3,y))>=.12)distinct++;
   }else if(++gap>longest){longest=gap;breakAt=y-(gap-1)*step}
  }
  const ok=hits>=.88*(length+1)&&distinct>=.6*(length+1)&&longest<=3;
  const result={code:ok?'CONTINUOUS':'CHECK_STROKE',boundary_ids:edges.map(e=>e.id),
   from_px:point,to_px:i?[to,x]:[x,to],samples:length+1,hits,distinct,max_gap_px:longest,
   ...(!ok&&breakAt!==null&&{break_px:i?[breakAt,x]:[x,breakAt]})};
  if(ok)return result;
  if(!best||best.hits<hits)best=result;
 }
 return best;
}

function assess(src,s,c){
 const i=c.direction==='horizontal'?0:1;
 const ids=[c.total_id,...c.part_ids];
 const v=s.material.views.find(e=>e.id===c.view_id);
 const local=s.dimensions.local122.local_links;
 const [total,...parts]=ids.map(id=>local.find(l=>l.view_id===c.view_id&&l.label_id===id));
 const traces=c.walls.map((wall,k)=>{
  const point=k===0?total.anchors[0]:k===parts.length?total.anchors[1]:parts[k].anchors[0];
  return trace(src,i,point,v.boundaries.filter(e=>wall.boundary_ids.includes(e.id)));
 });
 const cap=s.caption_evidence124;
 const captions=cap?.accepted.filter(a=>a.view_id===c.view_id)??[];
 const rows=s.local_review126?.rows.filter(r=>ids.includes(r.label_id))??[];
 const missing_ids=ids.filter(id=>!rows.some(r=>r.label_id===id));
 const data={view_id:c.view_id,total_id:c.total_id,part_ids:c.part_ids,traces,missing_ids};
 const fail=code=>({...data,code});
 const pending=cap?.pending.filter(p=>p.view_id===c.view_id)??[];
 if(pending.some(p=>p.reason!=='UNREAD')||captions.length>1)return fail('CHECK_CAPTION');
 if(!captions.length||pending.length)return fail('READ_CAPTION');
 const [a]=captions,requests=s.caption_review123?.requests??[];
 const request=requests.find(q=>q.view_id===a.view_id&&q.caption_id===a.caption_id);
 if(!request||!ids.every(id=>request.local_ids.includes(id)))return fail('CHECK_CAPTION');
 const literal=captionAnswers124([request],[a]).accepted[0];
 if(!literal?.axes||literal.role!==a.role||!literal.axes.every((axis,k)=>axis===a.axes?.[k]))return fail('CHECK_CAPTION');
 if(cap.accepted.some(q=>q.view_id!==c.view_id&&q.role===a.role))return fail('CHECK_VIEW');
 // Only compare views with a matched interval and explicit view readings.
 // Page position alone does not define a global coordinate direction.
 for(const p of s.dimensions.alignment129?.pairs??[]){
  if(!p.views.includes(c.view_id)||p.mapping==='undetermined')continue;
  const other=cap.accepted.find(q=>q.view_id!==c.view_id&&p.views.includes(q.view_id));
  const k=p.direction==='horizontal'?0:1;
  if(other?.axes&&a.axes[k]!==other.axes[k])return fail('CHECK_PROJECTION_AXIS');
 }
 if(rows.some(r=>r.codes.includes('VERIFY_DIRECTION')||r.possible_axis!==a.axes[i]))return fail('CHECK_AXIS');
 if(rows.length&&!missing_ids.length&&rows.length!==ids.length)return fail('CHECK_DUPLICATE');
 if(missing_ids.length)return fail(rows.length?'PARTIAL_CHAIN':'READ_CHAIN');
 if(c.code!=='REVIEW')return fail(c.code);
 if(traces.some(t=>t.code!=='CONTINUOUS'))return fail('CHECK_WITNESS');
 return {...data,code:'REVIEW',axis:a.axes[i]};
}

export function views132(src,sheet,labels){
 if(!sheet.local131?.chains.length)return sheet;
 const chains=sheet.local131.chains.map(c=>assess(src,sheet,c));
 const blocked=new Set(chains.filter(c=>c.code!=='REVIEW').flatMap(c=>[c.total_id,...c.part_ids]));
 const links=sheet.dimensions.links.filter(l=>l.origin!=='local_chain131'||!blocked.has(l.label_id));
 const result={...sheet,views132:{review_only:true,chains,
  instruction:'Сверь подпись, направление и непрерывность выносных до кромки. При разрыве проверь точку break_px по исходнику. REVIEW не разрешает построение.'}};
 if(links.length!==sheet.dimensions.links.length){
  result.dimensions={...sheet.dimensions,links};
  result.roles={...sheet.roles,views:sheet.roles.views.map(v=>{
   if(!v.caption131||links.some(l=>l.view_id===v.id&&l.origin==='local_chain131'))return v;
   const {caption131,...base}=v;
   return {...base,role:'unknown',axes:null};
  })};
  result.local131={...sheet.local131,chains:sheet.local131.chains.map((c,k)=>({...c,code:chains[k].code}))};
 }
 return result;
}
