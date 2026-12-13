// An aggregate detector box can include several parallel captions. Only
// transfer the shaft to a unique, oriented component immediately beside it.
export function colourLink121(labels,sheet){
 const dims=sheet.dimensions;
 const hints=labels.filter(l=>l.review120==='colour_component');
 if(!hints.length)return;
 const blocked=new Set([...dims.frame_review??[],...dims.alternate_review??[],...dims.links].map(l=>l.label_id));
 const selected=new Map();
 for(const old of dims.review121??[]){
   if(blocked.has(old.label_id)||!old.axis||!old.view_id||old.ref||old.nominal_mm!=null)continue;
   const [p,q]=old.anchors,i=Math.abs(p[0]-q[0])>Math.abs(p[1]-q[1])?0:1,j=1-i;
   if(Math.abs(p[j]-q[j])>2)continue;
   const candidates=hints.filter(({id,box:b,rotation})=>{
     if(blocked.has(id)||i!==Number(!!(rotation%180)))return false;
     const h=b[j+2],c=b[i]+b[i+2]/2,d=p[j]-b[j];
     return d>=.65*h&&d<=1.45*h&&Math.abs(c-(p[i]+q[i])/2)<=.65*h&&
       c>=old.box[i]&&c<=old.box[i]+old.box[i+2]&&
       b[j]<old.box[j]+old.box[j+2]&&b[j]+h>old.box[j];
   });
   if(candidates.length!==1)continue;
   const [{id,box}]=candidates;
   const link={...old,box,label_id:id,status:'review',origin:'colour_witness',previous_id:old.label_id};
   selected.set(id,selected.has(id)?null:link);
 }
 dims.links.push(...[...selected.values()].filter(Boolean));
}
