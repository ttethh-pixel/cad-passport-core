import {rasterEdge123} from './edge123.mjs';
// Verify an overall size against an external shaft and two distinct edges.
// A bounded clearance is allowed only next to the part, never mid-witness.
export function trace(src,v,p,i,side,clearance){
 const j=1-i,[x,y,w,h]=v.box;
 const min=[x,y],max=[x+w-1,y+h-1];
 const near=p[j]<min[j]?min[j]:p[j]>max[j]?max[j]:null;
 if(near===null)return {reason:'INTERIOR_SHAFT'};
 const dir=Math.sign(near-p[j]),length=Math.abs(near-p[j]);
 if(length<6||length>1000)return {reason:'WITNESS_LENGTH'};
 const limit=side?max[i]:min[i];
 if(Math.abs(p[i]-limit)>5)return {reason:'NOT_EXTREME'};
 function ink(u,t){
   const a=i?t:u,b=i?u:t;
   if(a<0||b<0||a>=src.width||b>=src.height)return false;
   const k=4*(b*src.width+a),d=src.data;
   return (765-d[k]-d[k+1]-d[k+2])*d[k+3]>135*255;
 }
 let best=0;
 for(let d=-2;d<=2;d++){
   let covered=0,missing=0;
   for(let t=1;t<=length;t++){
     if(ink(p[i]+d,p[j]+dir*t)){covered=t;missing=0}
     else if(++missing>1)break;
   }
   best=Math.max(best,covered);
 }
 const gap=length-best;
 if(gap>clearance||best<Math.max(5,.5*length))return {reason:'BROKEN_WITNESS',length,gap};
 const candidates=[];
 for(const e of v.boundaries??[]){
   if(e.layer!=='outer'||e.axis!==['x','y'][j]||Math.abs(e.coordinate_px-limit)>5||
      Math.abs(e.coordinate_px-p[i])>5)continue;
   const [a,b]=e.interval_px,u=Math.round(e.coordinate_px);
   const low=Math.max(min[j],Math.ceil(a)),high=Math.min(max[j],Math.floor(b));
   const start=dir>0?low:high,n=high-low+1;
   if(n<10||Math.abs(start-near)>clearance+5)continue;
   let count=0;
   for(let t=0;t<Math.min(n,36);t++){
     const at=start+t*dir;
     if(ink(u,at)||ink(u-1,at)||ink(u+1,at))count++;
   }
   if(count>=.90*Math.min(n,36))candidates.push({edge:e.id,side,length,gap,contact:start});
 }
 return candidates[0]??{reason:'NO_OUTER_EDGE',length,gap};
}

export function witness122(src,labels,sheet,clear=true,raster=false){
 const {links,ambiguous=[]}=sheet.dimensions;
 const byId=new Map(labels.map(l=>[l.id,l]));
 for(const l of links){
   if(l.kind!=='overall')continue;
   // This check cannot automatically validate marks or uncalibrated views.
   const label=byId.get(l.label_id),box=label?.reading_box120;
   const v=sheet.material.views.find(v=>v.id===l.view_id);
   const axes=sheet.roles.views.find(v=>v.id===l.view_id)?.axes;
   const [a,b]=l.anchors??[];
   const fail=reason=>{l.status='review';l.witness122={reason}};
   if(!a||!b||!v||!box||!axes||!a.concat(b).every(Number.isSafeInteger)){
     fail('MISSING_EVIDENCE');continue;
   }
   const i=Math.abs(a[0]-b[0])>Math.abs(a[1]-b[1])?0:1,j=1-i;
   if(!l.axis||l.axis!==axes[i]||i!==Number(!!(label.rotation%180))||
      Math.abs(a[j]-b[j])>2||Math.abs(a[i]-b[i])<12||Math.abs(Math.abs(a[i]-b[i])-l.span_px)>1){
     fail('AXIS_CONFLICT');continue;
   }
   if(ambiguous.includes(l.label_id)||links.some(q=>q!==l&&q.view_id===l.view_id&&
      q.axis===l.axis&&q.anchors?.every((p,k)=>Math.hypot(p[0]-l.anchors[k][0],p[1]-l.anchors[k][1])<4))){
     fail('AMBIGUOUS_WITNESS');continue;
   }
   if(l.arrow_evidence?.length!==2||!l.arrow_evidence.every(Boolean)){
     fail('UNPAIRED_ARROWS');continue;
   }
   const clearance=clear?Math.min(12,Math.ceil(box[j+2]*.55)):1;
   const ends=[a,b].map(p=>{
     const side=Number(p[i]>(a[i]+b[i])/2);
     const primary=trace(src,v,p,i,side,clearance);
     if(!raster||primary.reason!=='NO_OUTER_EDGE')return primary;
     return rasterEdge123(src,v,p,i,side,clearance)??primary;
   });
   const ok=ends.every(e=>e.edge)&&ends[0].edge!==ends[1].edge;
   l.witness122={ends,verified:!!ok};
   l.status=ok?'candidate':'review';
   if(ok)l.supports=ends;
 }
}
