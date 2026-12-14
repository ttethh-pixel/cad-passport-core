import {boundary122} from './boundary122.mjs';
import {short122} from './short122.mjs';
import {colour122} from './colour122.mjs';
import {local122} from './local122.mjs';
import {witness122} from './witness122.mjs';

export function study122(src,labels,sheet,mode){
 const d=sheet.dimensions;
 const enabled=name=>mode===name||mode==='combined';
 if(enabled('local')){
   const unknown=new Set(sheet.roles.views.filter(v=>!v.axes?.length).map(v=>v.id));
   const raw=local122(src,labels,sheet);
   const excluded=new Set([...(d.frame_review??[]),...(d.alternate_review??[])].map(l=>l.label_id));
   const local_links=raw.local_links.filter(l=>!excluded.has(l.label_id));
   const questions=raw.questions.map(q=>({...q,label_ids:q.label_ids.filter(id=>!excluded.has(id))})).filter(q=>q.label_ids.length);
   const pending=d.links.filter(l=>unknown.has(l.view_id)&&!l.ref&&l.nominal_mm==null);
   if(unknown.size||questions.length){
     d.local122={local_links,questions,pending};
     d.links=d.links.filter(l=>!pending.includes(l));
   }
 }
 const blocked=new Set([...d.links,...d.frame_review??[],...d.alternate_review??[]].map(l=>l.label_id));
 const extra=[];
 if(enabled('short'))extra.push(...short122(src,labels,sheet));
 if(enabled('colour'))extra.push(...colour122(src,labels,sheet));
 for(const link of extra){
   if(blocked.has(link.label_id))continue;
   if(d.links.some(l=>l.view_id===link.view_id&&l.axis===link.axis&&
     l.anchors?.every((a,i)=>Math.hypot(a[0]-link.anchors[i][0],a[1]-link.anchors[i][1])<3)))continue;
   d.links.push(link);blocked.add(link.label_id);
 }
 if(enabled('boundary')||mode==='offset')boundary122(sheet,mode==='boundary'?null:src,mode==='boundary'?null:labels);
 if(enabled('clear')||mode==='strict')witness122(src,labels,sheet,mode!=='strict',['edge','supported','combined'].includes(process.env.TFLEX_STUDY_123));
}
