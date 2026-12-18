import {isDeepStrictEqual} from 'node:util';
import {acceptedNumericGraphics} from './numeric-graphics-source.mjs';
import {parseMark} from './vision/passport-core/observations.mjs';

export function readingSelection(record, selection){
 const {ocr,source,body}=record;
 if(!selection||selection.source_sha256!==source.sha256)return;
 const coverage=ocr.managed_reading?.coverage;
 if(!coverage?.complete||coverage.sha256!==source.sha256)return;
 const zones=coverage.zones.filter(z=>z.view_id===selection.view_id&&z.status==='read'&&z.inspection?.source_sha256===source.sha256);
 if(zones.length!==1||!Array.isArray(selection.view_box)||!isDeepStrictEqual(zones[0].raw_box,selection.view_box))return;
 if(selection.scale_readings?.length!==2||selection.scale_readings.some(c=>!c||body.ignored_ids?.includes(c.id)||
    !isDeepStrictEqual(c,ocr.candidates.find(raw=>raw.id===c.id))))return;
 const views=body.passport.views.filter(v=>v.id===selection.view_id);
 if(body.passport.views.length&&(views.length!==1||!views[0].reviewed||
    !['view','detail','section'].includes(views[0].kind)))return;
 const {original,candidate}=selection;
 const raw=ocr.candidates.filter(c=>isDeepStrictEqual(c.box,candidate.box));
 if(raw.length!==1||!isDeepStrictEqual(raw[0],original)||!body.candidate_ids?.includes(candidate.id)||
    body.ignored_ids?.some(id=>id===candidate.id||id===original.id))return;
 return selection;
}

export function readingsBeforeGraphics(record){
 const raw=record.ocr?.candidates??[];
 const selections=record.ocr?.managed_reading?.reading_selections;
 const active=new Map((selections??[]).flatMap(item=>{
  const choice=readingSelection(record,item);
  return choice?[[choice.original.id,choice.candidate]]:[];
 }));
 const coverage=record.ocr?.managed_reading?.coverage;
 for(const proof of record.ocr?.managed_reading?.reading_confirmations??[]){
  if(proof.actor!=='human'||proof.operator_confirmed!==true||proof.source_sha256!==record.source.sha256||
     !coverage?.complete||coverage.sha256!==proof.source_sha256||!proof.original||
     !coverage.labels?.some(label=>label.id===proof.label_id&&isDeepStrictEqual(label.box,proof.box)))continue;
  const original=raw.find(row=>row.id===proof.original.id);
  const normalized=typeof proof.literal==='string'&&parseMark(proof.literal);
  if(!original||record.body.ignored_ids?.includes(original.id)||!isDeepStrictEqual(original,proof.original)||
     !normalized||!Number.isFinite(normalized.value_mm)||normalized.value_mm<=0||!isDeepStrictEqual(normalized,proof.normalization))continue;
  if(active.has(original.id))continue;
  active.set(original.id,{...original,text:proof.literal,role:'size',kind:normalized.kind,observation:normalized,
   source_readback:{actor:'human',label_id:proof.label_id,revision:proof.revision,raw:original.text}});
 }
 return raw.map(c=>active.get(c.id)??c);
}

export function numericGraphicsDispositions(record,map=record.ocr?.managed_reading?.coverage){
 return acceptedNumericGraphics(record,map,readingsBeforeGraphics(record));
}

export function effectiveReadings(record){
 const readings=readingsBeforeGraphics(record);
 const excluded=new Set([...acceptedNumericGraphics(record,record.ocr?.managed_reading?.coverage,readings).values()].map(q=>q.candidate_id));
 return excluded.size?readings.filter(c=>!excluded.has(c.id)):readings;
}
