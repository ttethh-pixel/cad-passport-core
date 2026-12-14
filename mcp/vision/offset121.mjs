import {offsetEnds121} from './upright120.mjs';

// Size numbers placed off the shaft require a different test from inline
// numbers. Reuse the matched pair of tips found during orientation testing.
export function offset121(src,labels,sheet,strict=false){
 const dims=sheet.dimensions;
 const blocked=new Set([...dims.frame_review??[],...dims.alternate_review??[]].map(l=>l.label_id));
 const links=new Map(dims.links.map(l=>[l.label_id,l]));
 const held=[];
 for(const label of labels){
   const {id,reading_box120:box}=label,old=links.get(id);
   if(!box||blocked.has(id)||label.review120||old?.origin||old?.ref||old?.nominal_mm!=null||
     old&&!['overall','step'].includes(old.kind))continue;
   const i=label.rotation%180?1:0,j=1-i;
   const pair=offsetEnds121(src,box,!!i);
   if(!pair)continue;
   const [p,q]=pair.ends,l=p[i],r=q[i],v=p[j],h=box[j+2];
   if(strict&&(box[i+2]>r-l+h*.4||pair.outside&&r-l>2.5*h))continue;
   if(v<box[j]+.7*h||v>box[j]+1.8*h)continue;
   const choices=[];
   for(const view of sheet.material.views){
     const axis=sheet.roles.views.find(a=>a.id===view.id)?.axes?.[i];
     if(!axis)continue;
     const x=view.box[i],y=view.box[j],u=x+view.box[i+2],z=y+view.box[j+2];
     if(l<x-5||r>u+5)continue;
     const gap=Math.max(0,y-v,v-z);
     if(gap>15*h)continue;
     const overall=Math.abs(l-x)<=5&&Math.abs(r-u)<=5;
     choices.push({gap,view_id:view.id,axis,kind:overall?'overall':'step'});
   }
   choices.sort((a,b)=>a.gap-b.gap);
   if(!choices.length||choices[1]?.gap<=choices[0].gap+h*.5)continue;
   const {view_id,axis,kind}=choices[0];
   if(old&&old.kind===kind&&old.view_id===view_id&&old.anchors.every((a,k)=>
       Math.hypot(a[0]-pair.ends[k][0],a[1]-pair.ends[k][1])<=4))continue;
   if(old)held.push(old);
   links.set(id,{view_id,axis,kind,box:label.box,label_id:id,span_px:r-l,segment:'offset-'+id,
     anchors:pair.ends,arrow_evidence:[true,true],status:'review',score:1,nominal_mm:null,
     ref:null,origin:'offset_shaft',outside_arrows:pair.outside});
 }
 sheet.dimensions={...dims,links:[...links.values()],offset_review:held};
}
