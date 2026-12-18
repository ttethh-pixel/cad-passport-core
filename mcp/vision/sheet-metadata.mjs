import {isDeepStrictEqual} from 'node:util';
import {effectiveReadings} from '../reading-source.mjs';
import {readUnit} from './chain-frames140.mjs';
import {ink} from './graphics.mjs';
import {operatorActor,verifiedOperatorActor} from './operator-provenance.mjs';

const caption=/^(?:(?:TOP|FRONT|RIGHT|LEFT|REAR|BOTTOM|END) VIEW|AXIAL SECTION|ОСЕВОЙ РАЗРЕЗ|ВИД (?:СВЕРХУ|СПЕРЕДИ|СПРАВА|СЛЕВА|СЗАДИ|СНИЗУ))$/u;
const title=/^\p{L}[\p{L} -]{2,59}$/u;
const same=isDeepStrictEqual;
const overlaps=([x,y,w,h],[a,b,c,d])=>x<a+c&&a<x+w&&y<b+d&&b<y+h;
const normalized=s=>s.trim().replace(/\s+/gu,' ').toUpperCase();
const metadataUnit=s=>readUnit(s)||(/^(?:mm|мм)$/iu.test(s.trim())?'mm':null);

function footerCell(src,box){
 const [x,y,w,h]=box;
 const rail=(from,to,at,horizontal)=>{
  let dark=0;
  for(let p=from;p<=to;p++)if(ink(src,horizontal?p:at,horizontal?at:p,190))dark++;
  return dark>=(to-from+1)*.95;
 };
 let top,bottom,left,right;
 for(let i=y-1;i>=Math.max(0,y-3*h);i--)if(rail(x,x+w-1,i,true)){top=i;break}
 for(let i=y+h;i<Math.min(src.height,y+4*h);i++)if(rail(x,x+w-1,i,true)){bottom=i;break}
 if(top===undefined||bottom===undefined)return;
 for(let i=x-1;i>=0;i--)if(rail(top,bottom,i,false)){left=i;break}
 for(let i=x+w;i<src.width;i++)if(rail(top,bottom,i,false)){right=i;break}
 if(left===undefined||right===undefined||!rail(left,right,top,true)||!rail(left,right,bottom,true))return;
 return [left,top,right-left+1,bottom-top+1];
}

function matchingViews(record,[x,y,w,h]){
 return record.body.passport.views.filter(v=>{
  const [vx,vy,vw,vh]=v.box;
  return v.reviewed&&['view','section','detail'].includes(v.kind)&&
   Math.min(Math.abs(y-(vy+vh)),Math.abs(y+h-(vy+vh)))<=h&&Math.abs(x+w/2-vx-vw/2)<=vw*.42;
 });
}
function harmlessReading(readings,box,literal){
 const near=readings.filter(c=>overlaps(c.box,box));
 return !near.length||near.length===1&&near[0].role==='note'&&same(near[0].box,box)&&
  (near[0].text==='?'||near[0].text===literal);
}
function receiptFor(record,map,label){
 const detail=map.detail_frames?.[label.id],response=map.responses?.[label.id];
 return detail&&response?.frame_revision===detail.revision&&detail.source_sha256===record.source.sha256&&
  response.source_sha256===record.source.sha256&&same(detail.box,label.box)&&same(response.box,label.box)&&
  response.role==='note'&&response.kind==='note'&&response.text!=='?'?response:null;
}
function viewMatches(record,item){
 const views=matchingViews(record,item.box);
 return views.length===1&&views[0].id===item.view_id&&same(views[0].box,item.view_box);
}
function footerMatches(record,item){
 return record.body.passport.views.some(v=>v.reviewed)&&
  record.body.passport.views.every(v=>!v.reviewed||v.box[1]+v.box[3]<=item.cell_box[1]);
}

function primaryNote(record,map,label){
 const zone=map.zones.find(z=>z.kind==='fallback'&&z.status==='read'&&z.inspection?.source_sha256===record.source.sha256&&z.labels?.includes(label.id));
 const matches=effectiveReadings(record).filter(c=>overlaps(c.box,label.box));
 const [note]=matches;
 if(!zone||matches.length!==1||note.role!=='note'||note.kind!=='note'||note.source!=='model_vision'||!same(note.box,label.box))return;
 return {zone:zone.id,source_ref:note.id,box:note.box,text:note.text,source_sha256:record.source.sha256};
}

function standaloneContext(record,map,label){
 const notes=map.labels.flatMap(l=>{const note=primaryNote(record,map,l);return note?[{label_id:l.id,...note}]:[];});
 const units=notes.filter(n=>metadataUnit(n.text));
 const titles=notes.filter(n=>title.test(n.text.trim())&&!caption.test(normalized(n.text))&&!metadataUnit(n.text));
 if(units.length!==1||titles.length!==1)return;
 const [u]=units,[t]=titles;
 if(![u.label_id,t.label_id].includes(label.id)||u.zone!==t.zone)return;
 const [x,y,w,h]=u.box,[a,b,c,d]=t.box, gap=b-y-h;
 if(gap<3||gap>2*Math.max(h,d)||x+w/2<a||x+w/2>a+c)return;
 const views=record.body.passport.views.filter(v=>['view','section','detail','isometry'].includes(v.kind));
 if(!views.length||views.some(v=>!v.reviewed))return;
 const bottom=Math.max(...views.map(v=>v.box[1]+v.box[3]));
 if(y-bottom<Math.max(h,d))return;
 const box=[Math.min(x,a),y,Math.max(x+w,a+c)-Math.min(x,a),b+d-y];
 if(map.labels.some(l=>![u.label_id,t.label_id].includes(l.id)&&overlaps(l.box,box)))return;
 return {unit:u,title:t,box,views:views.map(v=>[v.id,v.box]),view_bottom:bottom};
}

function isolatedFooter(src,context){
 const [x,y,w,h]=context.box,pad=4;
 const inBox=(u,v,[a,b,c,d])=>u>=a&&u<a+c&&v>=b&&v<b+d;
 const counts=[0,0];
 for(let v=Math.max(0,context.view_bottom);v<Math.min(src.height,y+h+pad);v++)
  for(let u=Math.max(0,x-pad);u<Math.min(src.width,x+w+pad);u++){
   if(!ink(src,u,v,190))continue;
   const index=[context.unit.box,context.title.box].findIndex(box=>inBox(u,v,box));
   if(index<0)return false;
   counts[index]++;
  }
 return counts.every(n=>n>0);
}

export function confirmedMetadata(record,map=record.ocr?.managed_reading?.coverage){
 const result=new Map();
 if(!map?.metadata_dispositions?.length||map.sha256!==record.source.sha256||!map.complete)return result;
 const readings=effectiveReadings(record);
 for(const item of map.metadata_dispositions){
  const label=map.labels.find(l=>l.id===item.label_id);
  if(!label||item.source_sha256!==record.source.sha256||!same(label.box,item.box)||!harmlessReading(readings,item.box,item.literal))continue;
  if(item.standalone){
   if(!verifiedOperatorActor(item.actor)||item.operator_confirmed!==true||!same(standaloneContext(record,map,label),item.standalone)||
      !same(primaryNote(record,map,label),item.receipt))continue;
  }else if(!same(receiptFor(record,map,label),item.receipt)||
   (item.kind==='view_caption'?!viewMatches(record,item):!footerMatches(record,item)))continue;
  result.set(item.label_id,item);
 }
 return result;
}

export function confirmMetadata(record,map,src,a){
 if(a.revision!==record.revision||a.drawing_id!==record.drawing_id||a.source_sha256!==record.source.sha256||map.sha256!==record.source.sha256)
  return {status:'METADATA_CONTEXT_STALE'};
 if(!map.complete)return {status:'ZONE_SWEEP_PENDING'};
 if(a.operator_confirmed!==true)return {status:'OPERATOR_CONFIRMATION_REQUIRED'};
 const label=map.labels.find(l=>l.id===a.label_id),receipt=label&&(receiptFor(record,map,label)||primaryNote(record,map,label));
 if(!receipt||!harmlessReading(effectiveReadings(record),label.box,receipt.text))return {status:'METADATA_READING_REQUIRED'};
 const current=confirmedMetadata(record,map).get(label.id);
 if(current)return current.kind===a.metadata_kind&&current.view_id===a.view_id?
  {status:'METADATA_CONFIRMED',metadata:current,cached:true}:{status:'METADATA_ALREADY_CONFIRMED'};
 const item={label_id:label.id,box:label.box,literal:receipt.text,kind:a.metadata_kind,source_sha256:record.source.sha256,
  checked_revision:record.revision,receipt,operator_confirmed:true,actor:operatorActor()};
 if(item.kind==='view_caption'){
  if(!caption.test(normalized(item.literal)))return {status:'METADATA_LITERAL_MISMATCH'};
  const views=matchingViews(record,label.box);
  if(views.length!==1||views[0].id!==a.view_id)return {status:'METADATA_VIEW_MISMATCH'};
  Object.assign(item,{view_id:views[0].id,view_box:views[0].box});
 }else if(['sheet_unit','sheet_title'].includes(item.kind)){
  if(item.kind==='sheet_unit'){
   const unit=metadataUnit(item.literal);
   if(!unit)return {status:'METADATA_LITERAL_MISMATCH'};
   item.unit=unit;
  }else if(!title.test(item.literal.trim())||caption.test(normalized(item.literal))||metadataUnit(item.literal))
   return {status:'METADATA_LITERAL_MISMATCH'};
  item.cell_box=footerCell(src,label.box);
  if(!item.cell_box||!footerMatches(record,item)){
   const context=standaloneContext(record,map,label),note=primaryNote(record,map,label);
   if(!context||!note||!isolatedFooter(src,context))return {status:'METADATA_CELL_UNPROVED'};
   if(a.text!==note.text)return {status:'METADATA_LITERAL_MISMATCH'};
   delete item.cell_box;
   item.standalone=context;item.receipt=note;
  }else if(!receiptFor(record,map,label))return {status:'METADATA_READING_REQUIRED'};
 }else return {status:'METADATA_KIND_REQUIRED'};
 const metadata=structuredClone(item);
 (map.metadata_dispositions??=[]).push(metadata);
 return {status:'METADATA_CONFIRMED',metadata,cached:false};
}
