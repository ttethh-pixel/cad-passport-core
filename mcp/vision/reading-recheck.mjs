import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {parseMark} from './passport-core/observations.mjs';
import {confirmedMetadata} from './sheet-metadata.mjs';
import {calloutDispositions} from './callout-dispositions.mjs';
import {contextual,coverageWindow} from './coverage.mjs';
import {effectiveReadings} from '../reading-source.mjs';
import {labelCrop} from './regions.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Line geometry is a reason to read again, not proof of the nominal or of the target feature.
export function suspiciousReadings(record){
 const coverage=record.ocr.managed_reading?.coverage;
 if(!coverage?.complete||coverage.sha256!==record.source.sha256)return [];
 const effective=effectiveReadings(record);
 if(!coverage.labels?.length)return [];
 const excluded=new Set([...confirmedMetadata(record,coverage).keys(),...calloutDispositions(record,coverage).keys()]);
 return coverage.labels.flatMap(label=>{
  if(excluded.has(label.id))return [];
  const rows=record.ocr.candidates.filter(row=>isDeepStrictEqual(row.box,label.box));
  if(rows.length>1||rows.some(row=>record.body.ignored_ids?.includes(row.id)))return [];
  const raw=rows[0]??null, text=raw?.text??'';
  const active=effective.find(row=>raw?.id===row.id);
  const measurement=active&&['size','location'].includes(active.role)&&parseMark(active.text);
  if(measurement)return [];
  const line=label.anchors?.length===2&&label.extensions?.filter(Boolean).length===2&&new Set(label.extensions).size===2;
  const compound=/^\s*\d+\s*[xх×]\s*\d/i.test(text)&&/\bTHR(?:U|OUGH)\b|сквоз/iu.test(text)&&!parseMark(text);
  const prefix=/^\s*[|Il.]?\s*[OОQGD]\s*\d+(?:[.,]\d+)?\s*$/iu.test(text);
  const metadata=/^(?:[A-ZА-Я]\s*[-–]\s*[A-ZА-Я]|mm|мм|\d+\s*:\s*\d+)$/iu.test(text.trim());
  if(!compound&&!prefix&&(!line||metadata))return [];
  const reason=compound?'AMBIGUOUS_COMPOUND_SYMBOL':prefix?'AMBIGUOUS_DIMENSION_PREFIX':
   !raw||text==='?'||!parseMark(text)?'READING_ON_DIMENSION_LINE':'DIMENSION_ROLE_UNCERTAIN';
  const target={label_id:label.id,box:label.box,context:label.context??label.box,anchors_px:label.anchors,extension_ids:label.extensions,
   original:raw,reason,source_sha256:record.source.sha256};
  return [{...target,key:digest(target)}];
 }).sort((a,b)=>Number(b.reason.startsWith('AMBIGUOUS'))-Number(a.reason.startsWith('AMBIGUOUS')));
}

export function readbackPacket(record,src,found,base,includeImage=true){
 const targets=suspiciousReadings(record),history=record.ocr.managed_reading?.reading_rechecks??[];
 const pending=targets.filter(target=>!history.some(row=>row.key===target.key));
 if(!pending.length)return null;
 const batch=pending.slice(0,4);
 const ticket=digest([record.drawing_id,record.revision,record.source.sha256,batch.map(t=>t.key)]);
 return {...base,status:'READING_RECHECK_REQUIRED',state:'needs_reading',ticket,
  reading_targets:batch.map(({label_id,box,context,original,reason})=>({label_id,box,context,raw:original?.text??null,reason})),
  fragments:includeImage?batch.flatMap(target=>{
   const crops=contextual(src,found,record.ocr.managed_reading.coverage,target.label_id);
   const context=crops.find(crop=>crop.purpose==='supports')??{label_id:target.label_id,purpose:'reading_context',...coverageWindow(src,target.context)};
   const foundLabel=found.find(label=>label.id===target.label_id);
   return [{...labelCrop(src,{...foundLabel,id:target.label_id,box:target.box,reading_box120:undefined}),purpose:'reading_recheck'},context];
  }):[],
  continuation:{tool:'tflex_passport_reading',arguments:{action:'submit_readback',drawing_id:record.drawing_id,
   source_sha256:record.source.sha256,revision:record.revision,ticket},requires:['readings']},
  instruction:'Перечитай только указанные фрагменты один раз. Передай буквальные строки или «?» через submit_readback. Символ диаметра и числа нельзя восстанавливать по предположению.'};
}

export function remainingReadingReviews(record){
 const history=record.ocr.managed_reading?.reading_rechecks??[];
 return suspiciousReadings(record).flatMap(target=>{
  const row=history.find(item=>item.key===target.key);
  return row?[row]:[];
 });
}

export function scopedReadback(record,packet,input){
 if(!packet||input.ticket!==packet.ticket)return {status:'READBACK_CONTEXT_STALE'};
 if(!Array.isArray(input.readings)||!input.readings.length||input.readings.length>4)return {status:'READBACK_ROWS_INVALID'};
 const ids=new Set(packet.reading_targets.map(row=>row.label_id));
 const targets=suspiciousReadings(record);
 const rows=[],errors=[];
 const seen=new Set();
 for(const [index,row] of input.readings.entries()){
  if(!Array.isArray(row)||row.length!==2||!ids.has(row[0])||seen.has(row[0])||
     typeof row[1]!=='string'||!row[1].trim()||row[1].length>120||/[\x00-\x1f]/u.test(row[1])){
   errors.push({row:index+1,reason:'READBACK_ROW_INVALID'});continue;
  }
  seen.add(row[0]);
  const target=targets.find(t=>t.label_id===row[0]);
  const literal=row[1].trim(), normalization=parseMark(literal);
  rows.push({...target,literal,normalization,actor:'reader',binding:'unverified',revision:record.revision});
 }
 return {rows,errors};
}
