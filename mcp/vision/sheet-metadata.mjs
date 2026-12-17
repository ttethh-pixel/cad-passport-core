import {isDeepStrictEqual} from 'node:util';
import {effectiveReadings} from '../reading-source.mjs';
import {readUnit} from './chain-frames140.mjs';
import {ink} from './graphics.mjs';

const caption=/^(?:(?:TOP|FRONT|RIGHT|LEFT|REAR|BOTTOM|END) VIEW|AXIAL SECTION|ОСЕВОЙ РАЗРЕЗ|ВИД (?:СВЕРХУ|СПЕРЕДИ|СПРАВА|СЛЕВА|СЗАДИ|СНИЗУ))$/u;
const title=/^\p{L}[\p{L} -]{2,59}$/u;
const same=isDeepStrictEqual;
const overlaps=([x,y,w,h],[a,b,c,d])=>x<a+c&&a<x+w&&y<b+d&&b<y+h;
const normalized=s=>s.trim().replace(/\s+/gu,' ').toUpperCase();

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

export function confirmedMetadata(record,map=record.ocr?.managed_reading?.coverage){
 const result=new Map();
 if(!map?.metadata_dispositions?.length||map.sha256!==record.source.sha256||!map.complete)return result;
 const readings=effectiveReadings(record);
 for(const item of map.metadata_dispositions){
  const label=map.labels.find(l=>l.id===item.label_id);
  if(!label||item.source_sha256!==record.source.sha256||!same(label.box,item.box)||
     !same(receiptFor(record,map,label),item.receipt)||!harmlessReading(readings,item.box,item.literal))continue;
  if(item.kind==='view_caption'?!viewMatches(record,item):!footerMatches(record,item))continue;
  result.set(item.label_id,item);
 }
 return result;
}

export function confirmMetadata(record,map,src,a){
 if(a.revision!==record.revision||a.drawing_id!==record.drawing_id||a.source_sha256!==record.source.sha256||map.sha256!==record.source.sha256)
  return {status:'METADATA_CONTEXT_STALE'};
 if(!map.complete)return {status:'ZONE_SWEEP_PENDING'};
 if(a.operator_confirmed!==true)return {status:'OPERATOR_CONFIRMATION_REQUIRED'};
 const label=map.labels.find(l=>l.id===a.label_id),receipt=label&&receiptFor(record,map,label);
 if(!receipt||!harmlessReading(effectiveReadings(record),label.box,receipt.text))return {status:'METADATA_READING_REQUIRED'};
 const current=confirmedMetadata(record,map).get(label.id);
 if(current)return current.kind===a.metadata_kind&&current.view_id===a.view_id?
  {status:'METADATA_CONFIRMED',metadata:current,cached:true}:{status:'METADATA_ALREADY_CONFIRMED'};
 const item={label_id:label.id,box:label.box,literal:receipt.text,kind:a.metadata_kind,source_sha256:record.source.sha256,
  checked_revision:record.revision,receipt,operator_confirmed:true};
 if(item.kind==='view_caption'){
  if(!caption.test(normalized(item.literal)))return {status:'METADATA_LITERAL_MISMATCH'};
  const views=matchingViews(record,label.box);
  if(views.length!==1||views[0].id!==a.view_id)return {status:'METADATA_VIEW_MISMATCH'};
  Object.assign(item,{view_id:views[0].id,view_box:views[0].box});
 }else if(['sheet_unit','sheet_title'].includes(item.kind)){
  if(item.kind==='sheet_unit'){
   const unit=readUnit(item.literal);
   if(!unit)return {status:'METADATA_LITERAL_MISMATCH'};
   item.unit=unit;
  }else if(!title.test(item.literal.trim())||caption.test(normalized(item.literal))||readUnit(item.literal))
   return {status:'METADATA_LITERAL_MISMATCH'};
  item.cell_box=footerCell(src,label.box);
  if(!item.cell_box||!footerMatches(record,item))return {status:'METADATA_CELL_UNPROVED'};
 }else return {status:'METADATA_KIND_REQUIRED'};
 const metadata=structuredClone(item);
 (map.metadata_dispositions??=[]).push(metadata);
 return {status:'METADATA_CONFIRMED',metadata,cached:false};
}
