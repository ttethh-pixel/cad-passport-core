import {effectiveReadings} from '../reading-source.mjs';
import {dimensions} from './graphics.mjs';
import {contains,center} from './regions.mjs';
import {outerSupportsInView} from './split-outer-dimension.mjs';

import {nominal} from '../dimension-text.mjs';
import {parseMark} from './batch.mjs';

function graphNominal(text){
  const mark=parseMark(text);
  if(!mark?.through)return nominal(text);
  return {mm:mark.value_mm,kind:'diameter',through:true,...(mark.quantity>1&&{count:mark.quantity})};
}
export const orthos=r=>r.body.passport.views.filter(v=>v.reviewed&&['section','view','detail'].includes(v.kind));
const median=a=>{const b=a.slice().sort((x,y)=>x-y);return (b[b.length>>1]+b[(b.length-1)>>1])/2;};
const round=n=>+n.toFixed(4);
// One vote per independent dimension line. Fit without using alternative OCR values.
export function calibration(edges){
  const votes=new Map();
  for(const e of edges){
    const o=e.line;
    if(!o||e.flags?.includes('CHECK_ALTERNATE_LINE')||o.length<18||!o.extensions.every(Boolean)||e.count||e.through||e.kind==='radius'||e.mm<=0)continue;
    votes.set(o.segment,o.length/e.mm);
  }
  const data=[...votes.values()];
  const clusters=data.map(v=>data.filter(x=>Math.abs(x/v-1)<.075)).sort((a,b)=>b.length-a.length);
  const c=clusters[0];
  if(!c||c.length<3||c.length*2<data.length||clusters.some(d=>d.length===c.length&&Math.abs(median(d)/median(c)-1)>.1))return null;
  const k=median(c),mad=median(c.map(v=>Math.abs(v-k)));
  return {px_per_mm:round(k),mad:round(mad),inliers:c.length,votes:data.length};
}
function chooseView(views,o,c){
  const contacts=o?.outer_support?.contacts??o?.anchors??[];
  const candidates=views.filter(v=>!o?.outer_support||outerSupportsInView(o,v.box)).map(v=>{
    const [x,y,w,h]=v.box,pad=Math.min(w,h)*.05;
    const inView=p=>contains([x-pad,y-pad,w+2*pad,h+2*pad],p);
    return {id:v.id,n:contacts.filter(inView).length*2+Number(inView(center(c.box)))+contacts.filter(p=>contains(v.box,p)).length};
  }).sort((a,b)=>b.n-a.n);
  return candidates[0]?.n&&candidates[0].n!==candidates[1]?.n?candidates[0].id:null;
}
export function dimensionGraph(r,src,g,{includeLocations=false,locationIds}={}){
  const readings=effectiveReadings(r).filter(c=>!r.body.ignored_ids?.includes(c.id)&&(!c.role||c.role==='size'||includeLocations&&c.role==='location'&&(!locationIds||locationIds.has(c.id)))&&graphNominal(c.text));
  if(readings.length>500)throw Error('Split a dense drawing into sheets (500 dimensions maximum)');
  const views=orthos(r);
  const ds=dimensions(src,g,readings);
  const edges=readings.map((c,i)=>{
    const value=graphNominal(c.text);
    const lines=ds[i].options.filter(l=>l.axis!=='oblique').map(l=>{
      const a=l.axis==='x'?0:1;
      if(l.arrow_pair_observed&&l.outer_support&&!views.some(v=>outerSupportsInView(l,v.box))){
        // A local closed contour does not prove the full extent of a view
        // whose detected bounds also include annotations.
        const {outer_support,shaft_segments,...rest}=l;
        l={...rest,local_outer_support:outer_support};
      }
      return {...l,span:l.anchors.map(p=>p[a]),length:Math.abs(l.anchors[1][a]-l.anchors[0][a])};
    });
    const line=lines[0],view_id=chooseView(views,line,c);
    const parameters=r.body.features.flatMap(f=>Object.entries(f.parameters).filter(([,p])=>p.candidate_ids?.includes(c.id))
      .map(([key])=>f.id+'.'+key));
    const competing=line?.outer_support&&lines.slice(1).some(other=>other.outer_support);
    return {id:c.id,box:c.box,role:c.role,...value,view_id,parameters,line,alternatives:lines.slice(1),
     flags:competing?['CHECK_ALTERNATE_LINE']:[]};
  });
  // Use a leave-one-out estimate only to rank alternate line attachments, never to change OCR.
  const raw=edges.map(e=>({...e,flags:e.flags.slice()}));
  for(const e of edges){
    if(!e.view_id||e.kind==='radius'||e.count||e.through||!e.line||e.flags.includes('CHECK_ALTERNATE_LINE'))continue;
    const fit=calibration(raw.filter(p=>p.view_id===e.view_id&&p.line?.segment!==e.line.segment));
    if(!fit)continue;
    const err=l=>Math.abs(l.length-e.mm*fit.px_per_mm);
    const alt=e.alternatives.filter(l=>l.score>1).find(l=>l.extensions.every(Boolean)&&err(l)<Math.max(4,l.length*.05));
    if(alt&&err(e.line)>Math.max(5,e.line.length*.08)){
      e.alternatives=[e.line,...e.alternatives.filter(l=>l!==alt)];
      e.line=alt;e.view_id=chooseView(views,alt,e);e.flags.push('CHECK_ALTERNATE_LINE');
    }
  }
  for(const e of edges)e.alternatives=e.alternatives.slice(0,2);
  const scales=views.map(v=>({view_id:v.id,fit:calibration(edges.filter(e=>e.view_id===v.id))}));
  const relations=[];
  for(const e of edges){
    const l=e.line;
    if(!e.view_id)e.flags.push('CHECK_VIEW');
    if(e.count||e.through||e.kind==='radius'){e.flags.push('CHECK_LEADER');continue;}
    if(!l){e.flags.push('NO_LINE');continue;}
    if(!l.extensions.every(Boolean)||!l.arrow_evidence.every(Boolean))e.flags.push('CHECK_ENDPOINTS');
    const peers=edges.filter(b=>b.view_id===e.view_id&&b.line?.segment!==l.segment);
    const fit=e.view_id&&calibration(peers);
    if(fit){
      e.span_mm=round(l.length/fit.px_per_mm);
      if(Math.abs(e.mm-e.span_mm)>Math.max(4/fit.px_per_mm,e.mm*Math.max(.06,4*fit.mad/fit.px_per_mm)))e.flags.push('SCALE_OUTLIER');
    }else e.flags.push('NO_INDEPENDENT_SCALE');
    if(!e.view_id||!l.extensions.every(Boolean)||e.flags.includes('SCALE_OUTLIER'))continue;
    const near=(a,b)=>Math.abs(a-b)<=3;
    const [lo,hi]=l.span;
    const parallel=peers.filter(p=>p.line?.axis===l.axis&&!p.count&&!p.through&&p.kind!=='radius'&&p.line.extensions.every(Boolean)).sort((p,q)=>Math.abs(p.line.anchors[0][l.axis==='x'?1:0]-l.anchors[0][l.axis==='x'?1:0])-Math.abs(q.line.anchors[0][l.axis==='x'?1:0]-l.anchors[0][l.axis==='x'?1:0])).slice(0,20);
    for(const p of parallel){
      const [a,b]=p.line.span;
      if(near(a,lo)&&near(b,hi)&&p.id<e.id)relations.push({kind:'equal',ids:[e.id,p.id],residual_mm:round(e.mm-p.mm)});
      if((near(a,lo)&&b<hi-4)||(near(b,hi)&&a>lo+4)){
        relations.push({kind:'nested',ids:[e.id,p.id],remaining_mm:round(e.mm-p.mm),role_hint:'outer_and_partial_span'});
        if(near(a,lo))for(const q of parallel.filter(q=>near(q.line.span[0],b)&&near(q.line.span[1],hi)).slice(0,3))
          relations.push({kind:'sum',ids:[e.id,p.id,q.id],residual_mm:round(e.mm-p.mm-q.mm)});
      }
    }
  }
  const conflicts=relations.filter(t=>t.remaining_mm<=0||Math.abs(t.residual_mm)>1e-6);
  return {scales,edges,relations,conflicts,scope:'Опоры и связи предположительные. Выброс требует перечитать надпись и проверить выносные. Не заменять номинал измерением растра.'};
}

export function nearbyDimensionTip(box,edges){
 const [cx,cy]=center(box),[, ,w,h]=box;
 let match;
 for(const edge of edges){
  const line=edge.line;
  if(edge.kind!=='linear'||!edge.view_id||!line?.extensions.every(Boolean)||
     edge.flags.some(f=>['SCALE_OUTLIER','CHECK_ALTERNATE_LINE'].includes(f)))continue;
  const labelHeight=Math.min(edge.box[2],edge.box[3]);
  if(Math.max(w,h)>.55*labelHeight||line.length<=2*Math.hypot(w,h))continue;
  for(const [i,point] of line.anchors.entries()){
   if(Math.abs(point[0]-cx)>w/2+4||Math.abs(point[1]-cy)>h/2+4)continue;
   if(match)return null;
   match={candidate_id:edge.id,point_px:point,arrow_tip_detected:line.arrow_evidence[i]};
  }
 }
 return match??null;
}
