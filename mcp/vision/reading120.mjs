import {callout120} from './callout120.mjs';
import {focus120} from './focus120.mjs';
import {upright120} from './upright120.mjs';
import {colorText120,sameRegion} from './colorText120.mjs';

// Keep original anchor references stable, including the IDs of unrelated labels.
// The reading window is deliberately separate from geometric evidence.
export function reading120(src,labels,mode=process.env.TFLEX_STUDY_120){
 const active=k=>mode===k||mode==='combined';
 if(!['focus','upright','color','transfer','isolate','callout'].some(active))return labels;
 const extra=[], hints=new Map();
 if(active('color')||active('transfer')){
   for(const candidate of colorText120(src)){
     const matches=labels.filter(l=>sameRegion(candidate.box,l));
     if(!matches.length){
       extra.push({...candidate,id:'L'+(labels.length+extra.length+1),review120:'colour_component'});
     }else if(matches.length===1){
       const [l]=matches;
       hints.set(l,hints.has(l)?null:candidate);
     }
   }
 }
 if(active('callout'))for(const l of callout120(src,labels))extra.push({...l,id:'L'+(labels.length+extra.length+1)});
 return [...labels,...extra].map(l=>{
   const hint=active('transfer')?(l.review120?l:hints.get(l)):null;
   const focus=hint?.box??(l.review120?l.box:(active('focus')||active('isolate'))?focus120(src,l.box,active('isolate')):null);
   const turn=l.turn120??(active('upright')?upright120(src,focus??l.box):null)??hint?.rotation;
   if(!focus&&turn==null)return l;
   return {...l,...(focus&&{reading_box120:focus}),...(turn!=null&&{turn120:turn})};
 });
}
