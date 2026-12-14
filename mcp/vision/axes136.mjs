import {ring124} from './ring124.mjs';

function darkness(src,x,y){
 x=Math.round(x);y=Math.round(y);
 if(x<0||y<0||x>=src.width||y>=src.height)return 0;
 const p=4*(x+y*src.width),d=src.data;
 return (765-d[p]-d[p+1]-d[p+2])*d[p+3]/195075;
}

function centerMark(src,{center,radius}){
 return [0,1].every(i=>[-1,1].every(sign=>{
  let marked=0;
  for(let k=2;k<=6;k++){
   const offset=sign*Math.max(2,Math.round(k*radius/9));
   const [x,y]=center;
   if(darkness(src,x+(i?0:offset),y+(i?offset:0))>.13)marked++;
  }
  return marked>=4;
 }));
}

function dashes(ink,u,lo,hi){
 const runs=[];
 for(let v=lo;v<=hi;){
  if(ink(u,v)<.23){v++;continue}
  const start=v++;
  while(v<=hi&&ink(u,v)>=.23)v++;
  if(start>lo&&v<=hi)runs.push([start,v-start]);
 }
 if(runs.length<3)return;
 const lengths=runs.map(r=>r[1]),steps=runs.slice(1).map(([start],i)=>start-runs[i][0]);
 const period=Math.min(...steps);
 if(period<4||Math.max(...steps)-period>Math.max(2,period*.17)||
  Math.max(...lengths)-Math.min(...lengths)>Math.max(2,.27*Math.min(...lengths))||
  Math.max(...lengths)>period-2||runs.at(-1)[0]+runs.at(-1)[1]-runs[0][0]<.44*(hi-lo))return;
 return {runs,period_px:steps.reduce((a,b)=>a+b,0)/steps.length};
}

function matchingRails(ink,u,r,lo,hi){
 for(const shift of [0,-1,1]){
  const rails=[-1,1].map(sign=>{
   const expected=Math.round(u+shift+sign*r);
   for(const offset of [0,-1,1,-2,2]){
    const coordinate=expected+offset;
    const pattern=dashes(ink,coordinate,lo,hi);
    if(pattern)return {coordinate_px:coordinate,...pattern};
   }
  });
  if(!rails.every(Boolean)||Math.abs((rails[0].coordinate_px+rails[1].coordinate_px)/2-u)>1.5||
   Math.abs(rails[0].period_px-rails[1].period_px)>1)continue;
  const align=rails[0].runs.filter(([start,length])=>rails[1].runs.some(([s,n])=>Math.abs(start-s)<=2&&Math.abs(length-n)<=3));
  if(align.length>=3&&align.length>=.7*Math.max(...rails.map(x=>x.runs.length)))return rails;
 }
}

function extension(ink,u,tip,near){
 const distance=Math.abs(near-tip),direction=Math.sign(near-tip);
 if(distance<10||distance>240)return;
 for(const shift of [0,-1,1]){
  let seen=0,end=0,miss=0,maxGap=0;
  for(let i=3;i<distance-3;i++){
   if(ink(u+shift,tip+i*direction)>.13){
    seen++;end=i;maxGap=Math.max(maxGap,miss);miss=0;
   }else miss++;
  }
  if(seen>=distance-19&&seen>=.5*distance&&maxGap<=2&&distance-end<=13)
   return {offset_px:shift,run_px:seen,gap_px:distance-end-1};
 }
}

function projectedPositions(v,w,i,j,u){
 if(i===j){
  if(Math.abs(v.box[i]-w.box[j])>4||Math.abs(v.box[i+2]-w.box[j+2])>4)return [];
  return [u];
 }
 if(v.axes[i]!=='Y'||Math.abs(v.box[i+2]-w.box[j+2])>Math.max(4,.025*v.box[i+2]))return [];
 const fraction=(u-v.box[i])/v.box[i+2];
 return [...new Set([fraction,1-fraction].map(q=>Math.round(w.box[j]+q*w.box[j+2])))];
}

export function axes136(src,sheet){
 const d=sheet.dimensions;
 const views=sheet.roles.views.flatMap(role=>{
  const view=sheet.material.views.find(v=>v.id===role.id);
  return role.axes?.length===2&&!role.isometric&&!role.section&&role.role!=='unknown'&&view?.box?.every(Number.isSafeInteger)?
   [{...view,axes:role.axes}]:[];
 });
 const searched=new Map();
 for(const datum of d.datums123??[]){
  if(datum.status!=='review'||datum.conditional126||d.ambiguous?.includes(datum.label_id))continue;
  const link=d.links.find(l=>l.label_id===datum.label_id);
  const view=views.find(v=>v.id===datum.view_id);
  const i=view?.axes.indexOf(datum.axis);
  if(!view||i<0||link?.kind!=='step'||link.view_id!==view.id||link.arrow_evidence?.length!==2||!link.arrow_evidence.every(Boolean))continue;
  const j=1-i,lo=view.box[j],hi=lo+view.box[j+2]-1;
  if(hi-lo<35||hi-lo>1000||Math.abs(link.anchors[0][j]-link.anchors[1][j])>2)continue;
  const ink=i?(u,v)=>darkness(src,v,u):(u,v)=>darkness(src,u,v);
  for(const [side,current] of datum.evidence.entries()){
   if(current.kind!=='unknown'||current.source!=='unverified_support')continue;
   const [u,tip]=[current.point_px[i],current.point_px[j]];
   if(!Number.isInteger(u)||!Number.isInteger(tip)||u<view.box[i]+9||u>view.box[i]+view.box[i+2]-9||tip>=lo&&tip<=hi)continue;
   const near=tip<lo?lo:hi;
   if(views.some(other=>other.id!==view.id&&u>=other.box[i]&&u<=other.box[i]+other.box[2+i]&&
    other.box[j]<Math.max(near,tip)&&other.box[j]+other.box[2+j]>Math.min(near,tip)))continue;
   const trace=extension(ink,u,tip,near);
   if(!trace)continue;
   let centerInk=0;
   for(let p=lo+4;p<=hi-4;p++)if(ink(u+trace.offset_px,p)>.23)centerInk++;
   if(centerInk>.2*(hi-lo))continue;
   const matches=[];
   for(const other of views){
    const otherAxis=other.axes.indexOf(datum.axis);
    if(other===view||otherAxis<0)continue;
    for(const pos of projectedPositions(view,other,i,otherAxis,u)){
     const key=JSON.stringify([other.id,otherAxis,pos]);
     if(!searched.has(key)){
      if(searched.size>=48)continue;
      searched.set(key,ring124(src,other.box,otherAxis,pos).filter(hit=>hit.hits>=30&&hit.clear>=22&&
       Math.abs(hit.center[otherAxis]-pos)<=2&&centerMark(src,hit)));
     }
     const rings=searched.get(key);
     for(const ring of rings){
      if(rings.some(q=>Math.hypot(...q.center.map((p,k)=>p-ring.center[k]))<=3&&Math.abs(q.radius-ring.radius)>3))continue;
      const rails=matchingRails(ink,u,ring.radius*view.box[i+2]/other.box[otherAxis+2],lo+3,hi-3);
      if(rails)matches.push({view_id:other.id,center_px:ring.center,radius_px:ring.radius,coordinate_px:pos,rails});
     }
    }
   }
   if(!matches.length)continue;
   if(matches.some(m=>Math.abs(m.radius_px-matches[0].radius_px)>3||m.coordinate_px!==matches[0].coordinate_px||m.view_id!==matches[0].view_id))continue;
   datum.evidence[side]={...current,kind:'axis',source:'projected_dashed_pair136',extension:trace,matches};
   datum[side?'to':'from']='axis';
  }
 }
}
