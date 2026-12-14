import {hasDetail125} from './supports125.mjs';

// Follow one thin extension to a heavier, continuous edge with two
// perpendicular returns. Never choose a closer edge off the witness line.
function trace(src,view,others,p,i,opposite){
 const j=1-i,b=view.box,u=p[i],t=p[j],a=b[j],z=a+b[j+2]-1;
 const dir=t<a?1:t>z?-1:0;
 if(!dir||u<0||u>=(i?src.height:src.width)||t<0||t>=(i?src.width:src.height)||Math.min(...b.slice(2))<32||Math.max(...b.slice(2))>4096)return;
 const near=dir===1?a:z,depth=Math.abs(near-t);
 const start=b[i],end=start+b[i+2]-1;
 const offset=Math.min(u-start,end-u);
 if(depth<9||depth>768||offset< -2||offset>3&&offset<6)return;
 const outer=offset<=3;
 if(!outer&&Math.abs((start+end)/2-u)<4)return;
 if(others.some(v=>v.id!==view.id&&u>=v.box[i]-2&&u<=v.box[i]+v.box[i+2]+2&&
    v.box[j]<=Math.max(near,t)&&v.box[j]+v.box[j+2]>=Math.min(near,t)))return;
 const walls=(view.boundaries??[]).filter(e=>e.axis===(i?'x':'y')&&Math.abs(e.coordinate_px-u)<=3);
 if(walls.some(e=>['hidden','hatch','axis'].includes(e.layer)))return;
 const ink=(h,v)=>{
  const x=i?v:h,y=i?h:v;
  if(x<0||y<0||x>=src.width||y>=src.height)return 0;
  const n=4*(y*src.width+x),d=src.data;
  return (765-d[n]-d[n+1]-d[n+2])*d[n+3]/195075;
 };
 const weight=v=>ink(u-2,v)+ink(u-1,v)+ink(u,v)+ink(u+1,v)+ink(u+2,v);
 let stop=0,stem=0,samples=0;
 for(let n=1;n<=depth-3;n++){
  const v=t+n*dir;
  if(ink(u-1,v)+ink(u,v)+ink(u+1,v)<.24)break;
  stop=n;
  if(n>=4&&n<=depth-5){stem+=weight(v);samples++}
 }
 if(stop<Math.max(5,depth/2)||depth-stop>14||!samples||stem/samples>1.75)return;
 const runs=[];
 let run;
 for(let v=a;v<=z;v++){
  const w=weight(v);
  if(w<1.05||Math.max(ink(u-1,v),ink(u,v),ink(u+1,v))<.47){run=undefined;continue}
  if(!run){run={lo:v,count:0,sum:0};runs.push(run)}
  run.hi=v;run.count++;run.sum+=w;
 }
 const valid=runs.filter(r=>r.count>=Math.max(16,.1*(z-a))&&r.sum/r.count>=Math.max(1.48,1.30*stem/samples));
 if(valid.length!==1)return;
 const {lo,hi,count,sum}=valid[0],contact=dir===1?lo:hi;
 for(let n=stop+1;n<Math.abs(contact-t);n++){
  const v=t+dir*n;
  if(ink(u-1,v)+ink(u,v)+ink(u+1,v)<.24)break;
  if(weight(v)>1.8)return;
  stop=n;
 }
 const gap=Math.abs(contact-t)-stop-1;
 if(gap>14||gap<0)return;
 for(let k=stop+1;k<Math.abs(contact-t)-1;k++)if(ink(u-1,t+dir*k)+ink(u,t+dir*k)+ink(u+1,t+dir*k)>.32)return;
 // A closed step can have a second extension continuing behind both corners.
 // Require both continuous sides all the way to the opposite observed edge.
 const paired=!outer&&opposite?.kind==='edge'&&opposite.source==='raster_return'&&
   opposite.interval_px?.every((v,k)=>Math.abs(v-[lo,hi][k])<=2)&&
   count>.9*(z-a)&&Math.abs(opposite.point_px[i]-u)>14;
 const turns=[];
 for(const [v,along] of [[lo,1],[hi,-1]]){
  const arms=[];
  for(const side of [-1,1]){
   if(u+side*10<start-1||u+side*10>end+1)continue;
   let on=0,off=0;
   for(let k=4;k<=10;k++){
    const h=u+k*side;
    if(ink(h,v-1)+ink(h,v)+ink(h,v+1)>=.85)on++;
    if(ink(h,v+along*5)>.25)off++;
   }
   if(on===7&&off<=2)arms.push(side);
  }
  if(paired){
   const towards=Math.sign(opposite.point_px[i]-u);
   if(!arms.includes(towards)||opposite.turn!==-towards)return;
   for(let h=u+towards*4;Math.abs(h-opposite.point_px[i])>=4;h+=towards)
    if(ink(h,v-1)+ink(h,v)+ink(h,v+1)<.85)return;
   turns.push(towards);
   continue;
  }
  if(arms.length!==1||outer&&arms[0]!==Math.sign((start+end)/2-u))return;
  turns.push(arms[0]);
 }
 if(turns[0]!==turns[1])return;
 for(const side of [-1,1]){
  let occupied=0;
  for(let v=lo+4;v<=hi-4;v++)if(ink(u+side*4,v)>.25)occupied++;
  if(occupied>.23*(count-8))return;
 }
 return {kind:outer?'outer':'edge',source:paired?'closed_rail135':'paired_return135',...(paired&&{opposite_px:opposite.point_px}),point_px:[...p],
  support_px:i?[contact,u]:[u,contact],interval_px:[lo,hi],turns,
  path:{dir,near,length:depth,gap},stem_width:+(stem/samples).toFixed(3),edge_width:+(sum/count).toFixed(3)};
}

export function edge135(src,sheet,labels){
 const d=sheet?.dimensions,views=sheet?.material?.views;
 if(!d?.datums123?.length||!views?.length||!src?.data||src.data.length!==4*src.width*src.height)return;
 const detail=new Map();
 for(const a of d.datums123){
  if(a.status!=='review'||a.conditional126||d.ambiguous?.includes(a.label_id))continue;
  const l=d.links.find(t=>t.label_id===a.label_id);
  if(l?.anchors?.length!==2||!['overall','step'].includes(l.kind)||!l.axis||l.axis!==a.axis||l.view_id!==a.view_id||!l.arrow_evidence?.[0]||!l.arrow_evidence?.[1])continue;
  const view=views.find(v=>v.id===a.view_id);
  if(!view?.box?.every(Number.isSafeInteger))continue;
  const [p,q]=l.anchors,i=p[0]===q[0]?1:0;
  if(p[1-i]!==q[1-i]||Math.abs(p[i]-q[i])<4||a.evidence?.length!==2||
     !l.anchors.every((pt,k)=>pt.length===2&&pt.every((v,m)=>Number.isSafeInteger(v)&&v===a.evidence[k]?.point_px?.[m])))continue;
  for(const [k,e] of a.evidence.entries()){
   if(e.kind!=='unknown'||e.source!=='unverified_support'||a[k?'to':'from']!=='unknown')continue;
   const hit=trace(src,view,views,l.anchors[k],i,a.evidence[1-k]);
   if(!hit)continue;
   if(!detail.has(view))detail.set(view,hasDetail125(src,view.box));
   if(!detail.get(view))continue;
   a.evidence[k]=hit;
   a[k?'to':'from']=hit.kind;
  }
 }
}
