import {dimensionGraph} from './graph.mjs';
import {verifyDimensionBindings,dimensionBindingEvidence} from './dimension-bindings.mjs';
import {repairInventoryCircle} from './inventory-repair.mjs';
import {repairReadClaim} from './claim-repair.mjs';
import {zones,mapSheet,contextual,packetFrames,earlyZoneFrame,applyZoneReports,ledger,zoneFeatureKindHint} from './coverage.mjs';
import {humanReview,unresolved,cachedQuestion,operatorReadingQuestion,operatorBindingReviews,selectReading} from './human-review.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {mapRows,pages,parseMark,renderBatch} from './batch.mjs';
import {review} from '../vision-sweep.mjs';
import {catalogue} from './shape.mjs';

const scopes=new WeakMap();
const roles=['size','location','reference','note','unknown'];
const kinds=['linear','diameter','radius','angle','chamfer','thread','hole'];
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,20);
const stateCode=(status,instruction,detail={})=>({status,ready_for_construction:false,instruction,...detail});
const revisionConflict=error=>error.code==='PASSPORT_REVISION_MISMATCH'||/^Passport revision changed/i.test(error.message);

export function selectReadingSource(store,id){
 const current=scopes.get(store);
 if(!current)scopes.set(store,{id});
 else if(current.id!==id)scopes.set(store,{ambiguous:true});
}

export async function managedReading(store,a,{source,labels,drawing,run}){
 if(!['open','resume','next','submit','frame','catalogue','assess','commit','verify','repair_binding','ask_dimension','answer_dimension','select_reading','coverage','zone_batch','zone_submit','zone_detail','zone_resolve','inventory','review_graphics','answer_graphics','repair_inventory','repair_claim','confirm_metadata','bind_inventory'].includes(a.action))
  return stateCode('READING_ACTION_REQUIRED','Укажи действие для текущего сеанса.');
 let state=scopes.get(store);
 const explicit=a.action==='open'||a.action==='resume';
 if(explicit){
  const token=a.resume_token?.split('/');
  const id=a.action==='open'?a.drawing_id:token?.length===2?token[0]:undefined;
  if(!id)return stateCode('READING_CONTEXT_REQUIRED','Укажи ID и SHA-256 исходника для open или токен для resume.');
  let saved;
  try{saved=await store.get(id)}
  catch{return stateCode('READING_CONTEXT_REQUIRED','Паспорт для продолжения не найден. Укажи ID и SHA-256 исходника или действующий токен.');}
  const matches=a.action==='open'?a.source_sha256===saved.source.sha256&&!!saved.source.sha256:
   a.resume_token===saved.ocr?.managed_reading?.token;
  if(!matches||saved.ocr?.reading_mode!=='model_vision')
   return stateCode('READING_CONTEXT_MISMATCH','Токен или SHA-256 не соответствует исходнику. Запись не выполнена.');
  state={id};
  scopes.set(store,state);
 }
 if(!state?.id)return stateCode('READING_CONTEXT_REQUIRED','Выбери паспорт через open с его ID и SHA-256 или восстанови через resume.');
 let record=await store.get(state.id);
 if(record.ocr?.reading_mode!=='model_vision')return stateCode('READING_CONTEXT_MISMATCH','Этот паспорт не использует чтение моделью.');
 if(['ask_dimension','answer_dimension'].includes(a.action)&&!record.ocr.managed_reading)return stateCode('READING_CONTEXT_REQUIRED','Сначала next.');
 if(!record.ocr.managed_reading){
  if(a.action==='submit'||a.action==='repair_binding')return stateCode('READING_CONTEXT_REQUIRED','Сначала запроси next. Ничего не записано.');
  const readingSession={phase:'primary',queue:[],token:record.drawing_id+'/'+randomUUID(),retry:[],binding_attempts:[]};
  if(!Object.keys(record.ocr.sweep??{}).length){
   const context=await source(store,record);
   readingSession.coverage=mapSheet(record,context.src,await labels(context),await drawing(context));
  }
  try{await store.addModelReadings(record.drawing_id,record.revision,[],{readingSession});}
  catch(error){if(!revisionConflict(error))throw error;}
  record=await store.get(state.id);
 }
 const base={drawing_id:record.drawing_id,revision:record.revision,resume_token:record.ocr.managed_reading.token,
  ready_for_construction:false};
 const ref={drawing_id:record.drawing_id,revision:record.revision};
 const session=record.ocr.managed_reading;
 const scanning=review(record).pending.length>0;
 const needsZones=session.coverage&&!session.coverage.complete;
 if(['coverage','zone_batch','zone_submit','zone_detail','zone_resolve','inventory','review_graphics','answer_graphics','confirm_metadata'].includes(a.action)||
    needsZones&&!scanning&&!['submit','ask_dimension','answer_dimension','select_reading','repair_inventory','repair_claim','bind_inventory'].includes(a.action)){
  if(scanning)return {...base,status:'READING_NOT_COMPLETE',fragments:[],instruction:'Заверши надписи через next.'};
  const context=await source(store,record);
  return zones(store,record,a,base,context.src,await labels(context),['review_graphics','answer_graphics'].includes(a.action)||!session.coverage?await drawing(context):null);
 }
 if(['repair_inventory','repair_claim','bind_inventory'].includes(a.action)){
  if(scanning)return {...base,status:'READING_NOT_COMPLETE',fragments:[]};
  const context=await source(store,record),{src}=context,marks=catalogue(record);
  const check=async()=>{
   const g=await drawing(context),analysis=dimensionGraph(record,src,g);
   return {...dimensionBindingEvidence(record,analysis,g,marks,src),analysis};
  };
  if(a.action!=='repair_claim')return repairInventoryCircle(store,record,a,base,src,check);
  return repairReadClaim(store,record,a,base,session.coverage?ledger(record,session.coverage):[],marks,check);
 }
 if(a.action==='select_reading'){
  if(scanning)return {...base,status:'READING_NOT_COMPLETE',fragments:[]};
  return selectReading(store,record,a,base,()=>run('tflex_shape_catalogue',ref),()=>source(store,record));
 }
 const local=async(revision,parameter)=>{
  const current=await store.get(record.drawing_id);
  if(current.revision!==revision)throw Object.assign(Error('stale'),{code:'PASSPORT_REVISION_MISMATCH'});
  const ctx=await source(store,current),g=await drawing(ctx),proofs={};
  const issues=verifyDimensionBindings(current,dimensionGraph(current,ctx.src,g),g,catalogue(current),ctx.src,proofs,parameter);
  if(!proofs.evaluated)issues.push({code:'DIMENSION_BINDING',parameter,expected_refs:[],candidates:[],reason:'SUPPORT_NOT_ESTABLISHED'});
  return {revision,issues,scope:parameter,ready_for_construction:false};
 };
 const human=(checked)=>humanReview(store,record,a,base,{source,run,local,repair:async(latest,parameter,ref,checked)=>{
  const ctx={...base,revision:latest.revision};
  const ticket=await repairBinding(store,latest,{parameter},ctx,run,source,checked,a.action==='answer_dimension'?local:undefined);
  if(!ticket.binding_ticket)return ticket;
  return repairBinding(store,latest,{parameter,ref,binding_ticket:ticket.binding_ticket},ctx,run,source,checked,a.action==='answer_dimension'?local:undefined);
 }},checked);
 if(['ask_dimension','answer_dimension'].includes(a.action)||a.action==='verify'&&
  (cachedQuestion(record)||review(record).pending.length||record.ocr.managed_reading.queue?.length))return human();
 if(['resume','next'].includes(a.action)&&!review(record).pending.length&&
    (unresolved(record)||record.ocr.managed_reading.queue?.length))return human();
 const actions={catalogue:'tflex_shape_catalogue',assess:'tflex_assess_shape',commit:'tflex_commit_shape',verify:'tflex_verify_passport'};
 if(actions[a.action]){
  const pending=review(record).pending;
  if(a.action!=='verify'&&pending.length)return {...base,status:'READING_NOT_COMPLETE',pending_tiles:pending};
  const draftTicket=hash([record.ocr.managed_reading.token,record.revision,'draft']);
  if(['assess','commit'].includes(a.action)&&a.draft_ticket!==draftTicket)
   return {...base,status:'DRAFT_CONTEXT_CHANGED',instruction:'Запроси catalogue и проверь черновик по текущему листу. Запись не выполнена.'};
  const result=await run(actions[a.action],{...ref,...(a.draft!==undefined&&{draft:a.draft})});
  if(a.action==='catalogue'){
   const conflicts=result.reading_conflicts??[];
   const operator_reviews=operatorBindingReviews(record,conflicts,result.items);
   const pending=conflicts.find(c=>!operator_reviews.some(review=>review.ref===c.ref&&review.status!=='SUPPORT_REVIEW_REQUIRED'));
   if(pending){
    const {src}=await source(store,record);
    const question=await operatorReadingQuestion(store,record,pending,src,base,a.include_image!==false);
    if(question)return question;
   }
   if(operator_reviews.length)return {...base,...result,draft_ticket:draftTicket,operator_reviews,
    instruction:'Для досверки используй coverage, затем zone_detail с текущим ticket и label_id из proposed_source. Ответ на вырезку сохрани через zone_resolve с новым ticket. Это наблюдение, оно не меняет каталог, черновик и допуск.'};
  }
  if(a.action==='verify'){
   if(result.compilation?.scenario?.issues?.length)return {...base,...result,status:'SCENARIO_BLOCKED',ready_for_construction:false,fragments:[],
    instruction:'Остановись. Ошибка выпуска сценария. Сохрани паспорт без повторного чтения и опроса.'};
   if(unresolved(record)||result.issues.some(i=>i.code==='DIMENSION_BINDING'))return human(result);
   return {...base,...result,fragments:[]};
  }
  if(a.action!=='commit')return {...base,...result,draft_ticket:draftTicket};
  return {...base,...result};
 }
 if(a.action==='repair_binding')return repairBinding(store,record,a,base,run,source);
 const context=await source(store,record);
 const found=await labels(context);
 const response=await readingPacket(store,record,a,base,context.src,found,explicit);
 if(response.status==='READING_COMPLETE'&&(needsZones||a.action==='submit'&&session.coverage?.complete)){
  const result=await managedReading(store,{action:'coverage'},{source,labels,drawing,run});
  return {...result,saved_rows:response.saved_rows,submission_errors:response.submission_errors,zone_report_error:response.zone_report_error,zone_accepted:response.zone_accepted,zone_errors:response.zone_errors};
 }
 if(response.status==='READING_COMPLETE'&&record.ocr.managed_reading.queue?.length){
  const result=await managedReading(store,{action:'verify'},{source,labels,drawing,run});
  return {...result,saved_rows:response.saved_rows,submission_errors:response.submission_errors,zone_report_error:response.zone_report_error,zone_accepted:response.zone_accepted,zone_errors:response.zone_errors};
 }
 return response;
}

function replaceStepSource(body,id,parameter,ref){
 const step=body.passport.steps.find(s=>s.feature_ids.length===1&&s.feature_ids[0]===id);
 const op=body.passport.engineering.construction.find(o=>o.feature_id===id);
 if(!step||!op)return false;
 let raw;
 try{raw=JSON.parse(step.operation)}catch{return false;}
 const positions={
  block:()=>op.size,
  ring:()=>[op.diameter,op.inner,op.height],
  hole:()=>[op.diameter,...op.center],
  pattern:()=>[op.diameter,...op.center,op.count,op.pcd],
  turn:()=>[op.stations]
 };
 const locate=(name,route)=>{
  if(name===parameter)return route;
  if(Array.isArray(name))for(const [i,value] of name.entries()){
   if(i===0&&['sum','sub','neg','half','min','max','axis+','axis-'].includes(value))continue;
   const found=locate(value,[...route,i]);
   if(found)return found;
  }
 };
 const work=positions[raw[0]]?.();
 const route=locate([null,...(work??[])],[]);
 if(!route?.length)return false;
 let target=raw;
 for(const index of route.slice(0,-1)){
  target=target?.[index];
  if(!Array.isArray(target))return false;
 }
 if(typeof target[route.at(-1)]!=='string')return false;
 target[route.at(-1)]=ref;
 step.operation=JSON.stringify(raw);
 return true;
}

async function repairBinding(store,record,a,base,run,source,checkedBefore,local){
 const state=record.ocr.managed_reading;
 const ref={drawing_id:record.drawing_id,revision:record.revision};
 const result=checkedBefore??await run('tflex_verify_passport',ref);
 const problem=result.issues.find(i=>i.code==='DIMENSION_BINDING'&&i.parameter===a.parameter);
 if(!problem)return {...base,status:'BINDING_NOT_PENDING',ready_for_construction:result.ready_for_construction};
 const ticket=hash([state.token,record.revision,problem.parameter,problem.expected_refs,problem.candidates]);
 if(state.binding_attempts.includes(a.parameter))return {...base,status:'BINDING_REVIEW_EXHAUSTED',issue:problem};
 if(a.binding_ticket===undefined){
  if(a.frame===true){
   const wanted=problem.candidates.find(c=>c.id===a.candidate_id);
   const candidate=record.ocr.candidates.find(c=>c.id===wanted?.id);
   if(!candidate)return {...base,status:'BINDING_FRAME_NOT_FOUND',issue:problem};
   const c=await source(store,record);
   return {...base,status:'BINDING_REVIEW',issue:problem,binding_ticket:ticket,fragments:renderBatch(c.src,[{id:candidate.id,box:candidate.box}],true)};
  }
  return {...base,status:'BINDING_REVIEW',issue:problem,binding_ticket:ticket,fragments:[]};
 }
 if(a.binding_ticket!==ticket)return {...base,status:'BINDING_CONTEXT_CHANGED',issue:problem};
 // Record one proposed link for review. Only an independently identified
 // catalogue field may replace a parameter, and only via the existing gate.
 const mark=catalogue(record).find(m=>m.ref===a.ref);
 const canReplace=problem.expected_refs.length===1&&problem.expected_refs[0]===a.ref&&mark;
 const readingSession={...state,binding_attempts:[...state.binding_attempts,a.parameter]};
 let saved;
 try{
  if(canReplace){
   const [id,key]=a.parameter.split('.');
   const body=structuredClone(record.body);
   const parameter=body.features.find(f=>f.id===id)?.parameters[key];
   if(parameter&&replaceStepSource(body,id,a.parameter,mark.ref)){
    Object.assign(parameter,{candidate_ids:[mark.candidate_id],source_ref:mark.ref,source_box:mark.box,
     note:mark.text,value:mark.value,unit:mark.unit,status:'confirmed'});
    for(const item of body.passport.source_requirements.filter(s=>parameter.requirement_ids?.includes(s.id)))item.box=mark.box;
    saved=await store.save({...body,drawing_id:ref.drawing_id,expected_revision:ref.revision},undefined,{readingSession});
   }
  }
  saved??=await store.addModelReadings(ref.drawing_id,ref.revision,[],{readingSession});
 }catch(error){
  if(!revisionConflict(error))throw error;
  return {...base,status:'BINDING_CONTEXT_CHANGED',issue:problem};
 }
 const checked=local?await local(saved.revision,a.parameter):await run('tflex_verify_passport',{...ref,revision:saved.revision});
 return {...base,cross_view:checked.cross_view,revision:saved.revision,status:'BINDING_RECHECKED',ready_for_construction:checked.ready_for_construction,
  issues:checked.issues,fragments:[]};
}

function readItem(item,row,index){
 const issue=(field,reason,allowed)=>({row:index+1,label_id:item.id,box:item.box,field,reason,allowed});
 if(!row||typeof row!=='object'||Array.isArray(row))return {error:issue('row','ROW_REQUIRED',['{text, role, kind?}'])};
 if(Object.keys(row).some(key=>!['text','role','kind'].includes(key)))return {error:issue('row','UNEXPECTED_FIELD',['text','role','kind'])};
 if(!roles.includes(row.role))return {error:issue('role','INVALID_ROLE',roles)};
 if(row.role==='unknown'&&(row.text===undefined||typeof row.text==='string'&&!row.text.trim()))row={...row,text:'?'};
 if(typeof row.text!=='string'||!row.text.trim()||row.text.length>120||/[\x00-\x1f\x7f]/u.test(row.text))
  return {error:issue('text','INVALID_TEXT',['непустая строка до 120 знаков','? для unknown'])};
 try{return {reading:mapRows([item],[row])[0]};}
 catch(error){
  if(!/^BATCH_(DIMENSION|PREFIX) 1$/.test(error.message))throw error;
  return {error:issue(error.message.includes('PREFIX')?'kind':'text',error.message.split(' ')[0],
   [...kinds,'role=unknown если не прочитано'])};
 }
}

function addressedRows(packet,rows){
 const errors=[],byLabel=new Map();
 for(const [index,row] of rows.entries()){
  const label=row?.[0];
  const item=packet.find(entry=>entry.id===label);
  if(!item){
   errors.push({row:index+1,...(typeof label==='string'&&{label_id:label}),field:'label_id',reason:'LABEL_NOT_IN_PACKET',allowed:packet.map(entry=>entry.id)});
   continue;
  }
  if(byLabel.has(label)){
   byLabel.set(label,{error:{row:index+1,label_id:label,box:item.box,field:'label_id',reason:'DUPLICATE_LABEL'}});
   continue;
  }
  const text=row[1];
  if(!Array.isArray(row)||row.length<2||row.length>3||typeof text!=='string'){
   byLabel.set(label,{error:{row:index+1,label_id:label,box:item.box,field:'row',reason:'ROW_REQUIRED',allowed:['[label_id, text, role?]']}});
   continue;
  }
  const role=row.length===3?row[2]:text.trim()==='?'?'unknown':parseMark(text)?'size':'note';
  byLabel.set(label,readItem(item,{text,role},index));
 }
 return {entries:packet.map(item=>byLabel.get(item.id)),errors};
}

async function readingPacket(store,r,a,base,src,found,explicit){
 const ocr=r.ocr,state=ocr.managed_reading;
 const current=review(r);
 const tile=current.pending[0];
 const candidates=new Set(ocr.candidates.map(c=>c.box.join(',')));
 const list=tile?pages(src,found)[tile-1]??[]:[];
 const pending=list.filter(item=>!candidates.has(item.box.join(',')));
 const retryIds=new Set(state.retry.map(row=>row.label_id));
 const retries=pending.filter(item=>retryIds.has(item.id));
 const packet=(retries.length?retries:pending).slice(0,4);
 const ticket=hash([state.token,r.revision,tile,packet.map(item=>[item.id,item.box])]);
 const offer=process.env.TFLEX_EARLY_ZONES!=='0'&&(!state.receipt||state.retry_zone_review)&&!retries.length
  ?earlyZoneFrame(src,state.coverage,packet):null;
 const reviewTicket=offer&&hash([ticket,r.source.sha256,offer.box,offer.selected.map(z=>z.id),'zone review']);
 const form={...base,tile,pending_tiles:current.pending,ticket,items:packet.map((l,i)=>({row:i+1,label_id:l.id,box:l.box})),
  unresolved:ocr.candidates.filter(c=>c.text==='?').map(c=>({id:c.id,box:c.box})),errors:state.retry};
 if(a.action==='submit'&&typeof a.ticket!=='string')
  return {...form,status:'READING_TICKET_REQUIRED',fragments:[],instruction:'Повтори submit с полем ticket из этого ответа и теми же строками. Запись ещё не выполнена.'};
 if(a.action==='submit'&&a.ticket===state.receipt?.ticket)
  return {...form,status:'READING_ALREADY_SAVED',fragments:[],instruction:'Эта пачка уже записана. Используй текущий ticket. При необходимости запроси frame.'};
 if(a.action==='submit'&&a.ticket!==ticket)
  return {...form,status:'READING_CONTEXT_CHANGED',fragments:[],instruction:'Пачка изменилась. Запроси frame или используй текущие строки. Старая пачка не записана.'};
 if(!tile)return {...form,status:'READING_COMPLETE',next:'catalogue',fragments:[],
  instruction:'Переходи к catalogue. Непрочитанные строки остаются вопросами для допуска.'};
 if(a.action==='frame'){
  const item=a.label_id===undefined?packet[a.row-1]:packet.find(row=>row.id===a.label_id);
  if(!item||a.ticket!==ticket)return {...form,status:'READING_CONTEXT_CHANGED',fragments:[]};
  return {...form,status:'READING_FRAME',fragments:state.coverage?contextual(src,found,state.coverage,item.id):renderBatch(src,[item],true)};
 }
 if(a.action!=='submit'&&packet.length){
  const show=a.action==='next'&&!retries.length;
  return {...form,status:retries.length?'READING_REPAIR_ROW':'READING_ROWS',fragments:show?(offer?.images()??(state.coverage?packetFrames(src,found,state.coverage,packet):renderBatch(src,packet))):[],
   ...(offer&&show&&{zone_review:{ticket:reviewTicket,zones:offer.selected,instructions:'Осмотри зоны на общем кадре. Для осмотренных зон верни zone_review_ticket и reports: zone_id, outcome, observation (кратко, до 600 знаков), visible с рамками внутри зоны. Для пустой зоны укажи empty=true и причину. Размеры записывай отдельно через readings по выданным ID. '+zoneFeatureKindHint}}),
   instruction:explicit?'Контекст восстановлен. Запроси next или frame для нужной строки.':'Сразу отправь submit с ticket и readings: [label_id, текст с вырезки]. Для неразборчивого текста передай "?". Можно сохранить часть пачки. Опоры и объяснения на этом шаге не нужны.'};
 }
 const compact=a.readings!==undefined;
 if(a.action==='submit'&&(compact
  ?a.rows!==undefined||!Array.isArray(a.readings)||a.readings.length>4
  :!Array.isArray(a.rows)||a.rows.length>packet.length))
  return {...form,status:'READING_ROW_COUNT',fragments:[],instruction:'Нужно по одной строке на вырезку. Пропуски можно явно пометить unknown.'};
 const addressed=compact?addressedRows(packet,a.readings):null;
 const entries=addressed?.entries??packet.map((item,index)=>readItem(item,a.rows?.[index],index));
 const rowErrors=entries.flatMap(entry=>entry?.error?[entry.error]:[]);
 const errors=[...rowErrors,...(addressed?.errors??[])];
 const readings=entries.flatMap((entry,index)=>{
  if(!entry)return [];
  if(entry.reading)return [entry.reading];
  const item=packet[index];
  return retries.length?[mapRows([item],[{text:'?',role:'unknown'}])[0]]:[];
 });
 const processed=new Set(readings.map(row=>row.verifiedBox.join(',')));
 const more=pending.some(item=>!processed.has(item.box.join(',')));
 const old=ocr.sweep?.[tile];
 const observation=[...new Set([old?.observation,typeof a.observation==='string'&&a.observation.trim()].filter(Boolean))].join(' / ').slice(-2000);
 const row={...old,observation:observation||'Модель осмотрела выданные рамки.',more};
 const nextRetry=retries.length
  ?compact?state.retry.filter(error=>!entries.some((entry,index)=>entry&&packet[index].id===error.label_id)):[]
  :rowErrors;
 const readingSession={...state,phase:!more&&current.pending.length===1?(state.coverage?'coverage':'cross_review'):'primary',retry:nextRetry,receipt:{ticket}};
 let zoneResult;
 delete readingSession.retry_zone_review;
 if(a.reports!==undefined||a.zone_review_ticket!==undefined){
  if(!offer||reviewTicket!==a.zone_review_ticket){
   zoneResult={accepted:[],errors:[{code:'COVERAGE_STALE',field:'zone_review_ticket'}]};
  }else{
   const coverage=structuredClone(state.coverage);
   zoneResult=applyZoneReports(r,coverage,src,a.reports,offer.selected,{inspect:true,inspectionBox:offer.box,early:true});
   if(zoneResult.accepted.length)readingSession.coverage=coverage;
   if(zoneResult.errors.length&&!state.receipt)readingSession.retry_zone_review=true;
  }
 }
 if(compact&&!readings.length&&!zoneResult?.accepted.length)
  return {...form,status:'READING_ROWS_NOT_SAVED',fragments:[],saved_rows:0,submission_errors:errors,
   ...(zoneResult&&{zone_errors:zoneResult.errors,zone_report_error:zoneResult.errors[0]?.code})};
 const normalized=readings.map(r=>({text:r.text,kind:r.kind,role:r.role,detected:true,box:r.verifiedBox}));
 let saved;
 try{saved=await store.addModelReadings(r.drawing_id,r.revision,normalized,{index:tile,row,readingSession,
  ...(typeof a.datum==='string'&&a.datum.trim()&&a.datum.length<=600&&{datum:a.datum.trim()})});}
 catch(error){
  if(!revisionConflict(error))throw error;
  return {...form,status:'READING_CONTEXT_CHANGED',fragments:[],instruction:'Ревизия изменилась при записи. Запроси next.'};
 }
 const latest=await store.get(r.drawing_id);
 const next=await readingPacket(store,latest,{action:'next'},{...base,revision:saved.revision},src,found,false);
 return {...next,...(zoneResult&&{zone_accepted:zoneResult.accepted,zone_errors:zoneResult.errors,zone_report_error:zoneResult.errors[0]?.code}),saved_rows:readings.length,submission_errors:errors,
  ...(retries.length&&errors.length&&{exhausted_rows:errors})};
}
