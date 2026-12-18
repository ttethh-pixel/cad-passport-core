import {passportScope} from './passport-context.mjs';
import {review} from '../vision-sweep.mjs';
import {createHash} from 'node:crypto';
import {appendFile,readFile} from 'node:fs/promises';
import path from 'node:path';

const transientCodes=new Set(['EAGAIN','EBUSY','ETIMEDOUT','ECONNRESET','ECONNREFUSED','EPIPE']);
export const transientPassportError=error=>transientCodes.has(error?.code);
export async function readWithSingleRetry(read){
 try{return await read();}
 catch(error){if(!transientPassportError(error))throw error;return read();}
}

export function lastConfirmed(record){
 if(!record)return null;
 const session=record.ocr?.managed_reading,coverage=session?.coverage;
 let unread=null;
 try{unread=record.ocr?.reading_mode==='model_vision'?review(record).pending:[];}catch{}
 return {...passportScope(record),resume_token:session?.token??null,phase:session?.phase??'imported',
  candidates:record.ocr?.candidates?.length??0,unread_tiles:unread,
  zones:{total:coverage?.zones?.length??0,inspected:coverage?.zones?.filter(z=>z.status==='read'&&!!z.inspection).length??0},
  unresolved_questions:session?.questions?.filter(q=>!q.resolved).map(q=>({id:q.id,parameter:q.parameter,answered:!!q.decisions?.length}))??[],
  features:record.body?.features?.length??0};
}

export function resumeRequest(checkpoint){
 if(!checkpoint)return {tool:'tflex_prepare_drawing_passport',required:['image_path']};
 return {tool:'tflex_passport_reading',arguments:checkpoint.resume_token?
  {action:'resume',resume_token:checkpoint.resume_token}:{action:'open',drawing_id:checkpoint.drawing_id,source_sha256:checkpoint.source_sha256}};
}

// The journal records only acknowledged state and failure/stop information. It
// never authorizes a CAD mutation or changes the passport revision.
export async function recordInterruption(store,record,action,reason,kind){
 const point=lastConfirmed(record);
 if(typeof store.directory!=='function'||!point)return false;
 const entry={kind,action,reason,revision:point.revision,drawing_id:point.drawing_id,source_sha256:point.source_sha256,
  resume_token:point.resume_token,at:new Date().toISOString()};
 entry.fingerprint=createHash('sha256').update(JSON.stringify([kind,action,reason,point.drawing_id,point.revision])).digest('hex');
 try{
  const file=path.join(store.directory(point.drawing_id),'passport-interruptions.jsonl');
  const previous=await readFile(file,'utf8').catch(error=>{if(error.code==='ENOENT')return '';throw error;});
  if(previous.split('\n').filter(Boolean).some(line=>{try{return JSON.parse(line).fingerprint===entry.fingerprint;}catch{return false;}}))return true;
  await appendFile(file,JSON.stringify(entry)+'\n');return true;
 }
 catch{return false;}
}

export async function interruptedPassport(store,record,action,error,before){
 const checkpoint=lastConfirmed(record);
 const stale=error?.code==='PASSPORT_REVISION_MISMATCH'||/^Passport revision changed/i.test(error?.message??'');
 const changed=Number.isInteger(before)&&!!checkpoint&&checkpoint.revision>before;
 const reason=stale?'PASSPORT_REVISION_MISMATCH':error?.code??'PASSPORT_STEP_FAILED';
 const recorded=await recordInterruption(store,record,action,reason,'technical_error');
 return {status:stale?'REFRESH_CURRENT_REVISION':changed?'PASSPORT_WRITE_OUTCOME_UNKNOWN':'PASSPORT_TECHNICAL_ERROR',
  state:stale?'stopped_resumable':'technical_error',ready_for_construction:false,fragments:[],
  ...(checkpoint&&{drawing_id:checkpoint.drawing_id,revision:checkpoint.revision,resume_token:checkpoint.resume_token}),
  error:{code:reason,message:error?.message??String(error),action},last_confirmed:checkpoint,interruption_recorded:recorded,
  write_state:changed?'revision_advanced':checkpoint?'last_revision_observed':'unavailable',
  continuation:resumeRequest(checkpoint),
  instruction:changed?'Редакция изменилась. Восстанови сохранённое состояние и проверь результат операции, не повторяй запись.':
   'Исправь указанную техническую причину и продолжи с сохранённой точки. Повторно читать весь лист не требуется.'};
}

export async function passportCheckpoint(store,record,action){
 const point=lastConfirmed(record);
 const recorded=action==='stop'?await recordInterruption(store,record,action,'USER_STOP','stopped_resumable'):false;
 return {status:action==='stop'?'PASSPORT_STOPPED':'PASSPORT_CHECKPOINT',state:'stopped_resumable',ready_for_construction:false,fragments:[],
  drawing_id:point.drawing_id,revision:point.revision,resume_token:point.resume_token,last_confirmed:point,
  ...(action==='stop'&&{reason:'USER_STOP',interruption_recorded:recorded}),continuation:resumeRequest(point),
  instruction:'Сохранённая редакция доступна для продолжения. Уже записанные чтения повторять не требуется.'};
}
