import {isDeepStrictEqual} from 'node:util';
import {acceptedNumericGraphics} from './numeric-graphics-source.mjs';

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
 if(!selections?.length)return raw;
 const active=new Map(selections.flatMap(item=>{
  const choice=readingSelection(record,item);
  return choice?[[choice.original.id,choice.candidate]]:[];
 }));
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
