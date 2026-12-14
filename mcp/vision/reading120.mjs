import {frame120} from './frame120.mjs';
import {callout120} from './callout120.mjs';
import {focus120} from './focus120.mjs';
import {upright120} from './upright120.mjs';
import {colorText120,sameRegion} from './colorText120.mjs';

// Keep original anchor references stable, including the IDs of unrelated labels.
// The reading window is deliberately separate from geometric evidence.
export function reading120(src,labels,mode=process.env.TFLEX_STUDY_120){
 if(mode==='guard'||mode==='conflict')return reading120(src,labels,'context');
 if(mode==='frames'||mode==='stubs'||mode==='context'){
   const result=reading120(src,labels,'refine');
   for(const l of result.slice(0,labels.length)){
     if(l.rotation!==0)continue;
     const frame=mode!=='stubs'&&l.reading_box120&&frame120(src,l.reading_box120);
     const box=frame||
       (mode!=='frames'&&focus120(src,l.box,false,'stubs'));
     if(!box||result.some(other=>sameRegion(box,{box:other.reading_box120??other.box})))continue;
     result.push({id:'L'+(result.length+1),box,reading_box120:box,rotation:0,turn120:0,
       review120:frame?'frame_context':'reading_context',value_label:l.id});
     if(result.length>=labels.length+160)break;
   }
   return result;
 }
 const aligned=['aligned','chain','wide','close','refine'].includes(mode);
 const active=k=>mode===k||mode==='combined'||aligned;
 if(!['focus','upright','color','transfer','isolate','callout'].some(active))return labels;
 const extra=[], hints=new Map();
 if(active('color')||active('transfer')){
   let components=colorText120(src);
   // JPEG can leave a low-chroma halo that joins separate glyphs and
   // exceeds the sparse-colour budget. Retry only after an empty detection.
   if(!components.length&&['halo','combined'].includes(process.env.TFLEX_STUDY_123))
     components=colorText120(src,[],32);
   for(const candidate of components){
     const matches=labels.filter(l=>sameRegion(candidate.box,l));
     if(!matches.length){
       extra.push({...candidate,id:'L'+(labels.length+extra.length+1),review120:'colour_component'});
     }else if(matches.length===1){
       const [l]=matches;
       hints.set(l,hints.has(l)?null:candidate);
     }
   }
 }
 if(active('callout'))for(const l of callout120(src,labels,mode==='chain'||mode==='refine'))extra.push({...l,id:'L'+(labels.length+extra.length+1)});
 return [...labels,...extra].map(l=>{
   const hint=active('transfer')?(l.review120?l:hints.get(l)):null;
   const focus=hint?.box??(l.review120?l.box:(active('focus')||active('isolate'))?focus120(src,l.box,active('isolate'),mode):null);
   const turn=l.turn120??(active('upright')?upright120(src,focus??l.box):null)??hint?.rotation;
   if(aligned){
     // A tall digit alone is weak evidence. Require agreement of the
     // detector neighbourhood and the actual ink, or a separate cue.
     const [,,w,h]=l.box;
     const vertical=h>w*1.65||(h>w*1.25&&focus&&focus[3]>focus[2]*1.65);
     const rotation=turn??(vertical?90:0);
     return {...l,rotation,turn120:rotation,...(focus&&{reading_box120:focus})};
   }
   if(!focus&&turn==null)return l;
   return {...l,...(focus&&{reading_box120:focus}),...(turn!=null&&{turn120:turn})};
 });
}

// These values may be tolerances. Never use them to establish stock size
// or drawing scale until the reviewer has established their semantic role.
export function reviewFrames120(dimensions,labels,checkSpan=false){
 const contexts=new Map(labels.filter(l=>l.review120==='frame_context'&&l.value_label)
   .map(l=>[l.value_label,l.id]));
 if(!contexts.size)return dimensions;
 const links=[],frame_review=[];
 for(const l of dimensions.links){
   const context_id=contexts.get(l.label_id);
   if(!context_id){links.push(l);continue}
   frame_review.push({...l,status:'review',context_id,reason:'POSSIBLE_GEOMETRIC_TOLERANCE'});
 }
 if(!frame_review.length)return dimensions;
 const conflicts=[];
 const retained=checkSpan?links.filter(l=>{
   if(l.kind!=='overall'||!l.view_id||!l.axis||!Number.isFinite(l.span_px)||l.span_px<=0)return true;
   const other=frame_review.find(f=>f.kind===l.kind&&f.axis===l.axis&&f.view_id===l.view_id&&
     Math.abs(l.span_px-f.span_px)<=Math.max(2,.01*l.span_px));
   if(!other)return true;
   conflicts.push({...l,status:'review',conflict_with:other.label_id,reason:'UNVERIFIED_ALTERNATE_OVERALL'});
   return false;
 }):links;
 return {...dimensions,links:retained,frame_review,...(conflicts.length&&{alternate_review:conflicts}),
   ambiguous:[...new Set([...dimensions.ambiguous,...frame_review.concat(conflicts).map(l=>l.label_id)])]};
}
