import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

export function coverageTicket(record){
 return createHash('sha256').update(JSON.stringify([record.ocr.managed_reading.token,record.revision,record.source.sha256,'zones']))
  .digest('hex').slice(0,24);
}

export function draftTicket(record){
 return createHash('sha256').update(JSON.stringify([record.ocr.managed_reading.token,record.revision,'draft'])).digest('hex').slice(0,20);
}

export function readingRequest(args,required){
 return {tool:'tflex_passport_reading',arguments:args,...(required&&{required})};
}

export function nextGeometryStep(record,marks,evidence){
 const map=record.ocr.managed_reading?.coverage;
 if(!map?.complete)return readingRequest({action:'coverage'});
 const reviewed=new Set(evidence.support_options.filter(o=>o.status==='candidate').map(o=>o.ref));
 const options=new Map();
 for(const option of evidence.support_options)options.set(option.ref,(options.get(option.ref)??0)+1);
 const issues=[...evidence.support_missing,...evidence.support_options.filter(option=>option.status==='review'||options.get(option.ref)>1)];
 const ticket=coverageTicket(record);
 for(const {ref} of issues){
  if(reviewed.has(ref)&&options.get(ref)===1)continue;
  const mark=marks.find(item=>item.ref===ref&&item.field==='value');
  const labels=mark?map.labels.filter(label=>isDeepStrictEqual(label.box,mark.box)):[];
  if(labels.length!==1)continue;
  const [label]=labels;
  if(map.addressed_readbacks?.[label.id]?.some(row=>row.ref===ref&&row.original===mark.text&&
    row.source_sha256===record.source.sha256))continue;
  return readingRequest({action:'zone_detail',label_id:label.id,ref,ticket,revision:record.revision});
 }
 const conflicts=Object.values(map.addressed_readbacks??{}).flatMap(history=>history.slice(-1)).filter(row=>row.status==='READBACK_CONFLICT'&&
  row.source_sha256===record.source.sha256&&marks.some(mark=>mark.ref===row.ref&&mark.text===row.original&&isDeepStrictEqual(mark.box,row.box)));
 if(conflicts.length){
  const {label_id,ref,original,observed,box,view_id}=conflicts[0];
  return {stop:'READBACK_CONFLICT',label_id,ref,original,observed,box,view_id,
   question:'Какой размер указан в этой выноске и между какими двумя опорами? Если связь не видна, укажи «По чертежу не определить».'};
 }
 if(!marks.length)return {stop:'NO_CHECKABLE_READING',question:'Укажи надпись и область исходного вида, с которых можно начать проверку размеров.'};
 if(!reviewed.size&&issues.length){
  const {ref,box,view_id}=issues[0];
  return {stop:'SUPPORT_REVIEW_REQUIRED',ref,box:box??marks.find(mark=>mark.ref===ref)?.box,view_id,
   question:'Укажи обе геометрические опоры этой выноски или ответь «По чертежу не определить».'};
 }
 return readingRequest({action:'assess',draft_ticket:draftTicket(record)},['draft']);
}
