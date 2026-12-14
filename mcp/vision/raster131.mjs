import {local122} from './local122.mjs';

// Faint pixels may complete a witness or the broad end of an arrow. A weak
// trace on its own must never seed the first dimension or a physical axis.
function mask(src,threshold,data){
 const pixels=src.data;
 for(let k=0;k<data.length;k+=4){
  const dark=(765-pixels[k]-pixels[k+1]-pixels[k+2])*pixels[k+3];
  data[k]=data[k+1]=data[k+2]=dark>threshold*765?0:255;
  data[k+3]=255;
 }
 return {width:src.width,height:src.height,data};
}
function strongCores({width,height,data},line){
 const [a,b]=line.anchors;
 const vertical=a[0]===b[0];
 return [a,b].every(([x,y])=>{
  // Short dimensions can have external arrows. In either direction require
  // at least three solid pixels in the first twelve pixels near the tip.
  return [-1,1].some(sign=>{
   let count=0;
   for(let n=1;n<=12;n++){
    const u=x+(vertical?0:n*sign),v=y+(vertical?n*sign:0);
    if(u<0||v<0||u>=width||v>=height)break;
    const k=4*(v*width+u);
    if((765-data[k]-data[k+1]-data[k+2])*data[k+3]>127*765)count++;
   }
   return count>=3;
  });
 });
}
function close(a,b,tolerance){
 return [0,1].some(k=>a.anchors.every(([x,y],i)=>{
  const [u,v]=b.anchors[i^k];
  return Math.hypot(x-u,y-v)<=tolerance;
 }));
}
export function raster131(src,sheet,labels){
 const d=sheet?.dimensions,local=d?.local122;
 if(!local?.local_links?.length||!Array.isArray(local.questions)||
    sheet.roles?.layout!=null||d.links?.length||!Array.isArray(labels))return;
 const {width,height,data}=src??{};
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
    width*height>6_000_000||data?.length!==4*width*height)return;
 const buffer=new Uint8Array(data.length);
 const probe=t=>local122(mask(src,t,buffer),labels,sheet);
 const first=probe(15),second=probe(12);
 const seen=[...local.local_links,...d.links??[],...local.pending??[],...d.frame_review??[],...d.alternate_review??[]];
 for(const l of first.local_links){
  if(seen.some(o=>o.label_id===l.label_id||o.anchors?.length===2&&close(l,o,3)))continue;
  const mate=second.local_links.find(m=>m.label_id===l.label_id&&m.view_id===l.view_id);
  if(!mate||!close(l,mate,1)||!strongCores(src,l))continue;
  let q=local.questions.find(q=>q.view_id===l.view_id);
  if(!q){
   const template=first.questions.find(q=>q.view_id===l.view_id);
   if(!template)continue;
   q={...template,label_ids:[]};
   local.questions.push(q);
  }
  q.label_ids.push(l.label_id);
  local.local_links.push({...l,raster131:{review_only:true,thresholds:[15,12]}});
  seen.push(l);
 }
}
