import {focus120} from './focus120.mjs';
import {upright120} from './upright120.mjs';
import {colorText120} from './colorText120.mjs';

// Keep original anchor references stable, including the IDs of unrelated labels.
// The reading window is deliberately separate from geometric evidence.
export function reading120(src,labels,mode=process.env.TFLEX_STUDY_120){
 const active=k=>mode===k||mode==='combined';
 if(!['focus','upright','color'].some(active))return labels;
 const extra=active('color')?colorText120(src,labels).map((l,i)=>({
   ...l,id:'L'+(labels.length+i+1),review120:'colour_component'
 })):[];
 return [...labels,...extra].map(l=>{
   const focus=l.review120?l.box:active('focus')?focus120(src,l.box):null;
   const turn=active('upright')?upright120(src,focus??l.box):null;
   if(!focus&&!turn)return l;
   return {...l,...(focus&&{reading_box120:focus}),...(turn&&{turn120:turn})};
 });
}
