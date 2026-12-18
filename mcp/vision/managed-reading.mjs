import {dimensionGraph} from './graph.mjs';
import {operatorSourceViews} from './source-view-proof.mjs';
import {reviewThreadGeometry} from './thread-geometry-review.mjs';
import {verifyDimensionBindings,dimensionBindingEvidence} from './dimension-bindings.mjs';
import {repairInventoryCircle} from './inventory-repair.mjs';
import {reviewRasterInventory,currentRasterInventory} from './inventory-raster-review.mjs';
import {gapCards,answerGapReview} from './gap-review.mjs';
import {repairReadClaim} from './claim-repair.mjs';
import {zones,mapSheet,contextual,packetFrames,earlyZoneFrame,applyZoneReports,ledger,zoneFeatureKindHint,semantic} from './coverage.mjs';
import {humanReview,answerDimensionBatch,unresolved,cachedQuestion,operatorReadingQuestion,operatorBindingReviews,selectReading,
 openSupportQuestions,showSupportQuestions,unboundSources} from './human-review.mjs';
import {checkRevision,sameSupportEvidence} from './passport-core/v1.mjs';
import {passportScope} from './passport-context.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {mapRows,pages,compactReading,renderBatch,rotatedReadingFrame} from './batch.mjs';
import {review} from '../vision-sweep.mjs';
import {catalogue} from './shape.mjs';
import {correctedStockBody} from './nominal-correction.mjs';
import {draftTicket,readingRequest} from './passport-next.mjs';
import {humanEvidence,resumePassportAttempt,runPassportAttempt} from './passport-attempts.mjs';
import {supportForParameter,supportLocator} from './support-options.mjs';
import {readbackPacket,remainingReadingReviews,scopedReadback,suspiciousReadings} from './reading-recheck.mjs';
import {isDeepStrictEqual} from 'node:util';
import {passportCheckpoint,readWithSingleRetry} from './passport-recovery.mjs';
import {operatorActor,verifiedOperatorActor,evaluationReader} from './operator-provenance.mjs';
import {plateDatumCard,answerPlateDatum} from './plate-datum-review.mjs';

const scopes=new WeakMap();
const roles=['size','location','reference','note','unknown','count'];
const kinds=['linear','diameter','radius','angle','chamfer','thread','hole'];
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,20);
const stateCode=(status,instruction,detail={})=>({status,ready_for_construction:false,instruction,...detail});
const revisionConflict=error=>error.code==='PASSPORT_REVISION_MISMATCH'||/^Passport revision changed/i.test(error.message);

export function reviewReadingSupports(observation,evidence,coverage){
 const zone=coverage.zones.find(row=>row.id===observation.zone_id);
 const options=(evidence.support_options??[]).filter(option=>option.ref===observation.ref&&
  (!zone?.view_id||zone.view_id===option.view_id));
 const review={...observation,view_id:zone?.view_id??(options.length===1?options[0].view_id:undefined),options};
 if(options.length===1&&options[0].status==='candidate')return {...review,status:'SUPPORT_CANDIDATE',
  instruction:'Проверь вид, ось и обе опоры при выборе support_id для конкретного параметра. Привязка и допуск ещё не подтверждены.'};
 const reason=options.length?'SUPPORT_AMBIGUOUS':'SUPPORT_NOT_ESTABLISHED';
 return {...review,status:'SUPPORT_REVIEW_REQUIRED',reason,
  question:'К каким двум геометрическим опорам этого вида относится указанная надпись? Укажи обе опоры либо «По чертежу не определить».'};
}

function savedBlockers(record){
 const issues=[...semantic(record),...review(record).issues,...(record.audit?.issues??[])];
 const actionable=issues.filter(issue=>issue.code!=='GAP');
 const gaps=issues.filter(issue=>issue.code==='GAP');
 const coverage=record.ocr?.managed_reading?.coverage;
 const references=new Map([...(coverage?.labels??[]),...(coverage?.evidence??[])].map(row=>[row.id,row.box]));
 const options=[...actionable,...gaps].map(({code,id,zone,feature_id,parameter,view_id,box,question})=>
  ({code,id,zone,feature_id,parameter,view_id,box:box??references.get(id),...(question&&{question:question.slice(0,160)})}));
 const unique=[...new Map(options.map(item=>[JSON.stringify(item),item])).values()];
 const firstByCode=new Map();
 for(const row of unique)if(!firstByCode.has(row.code))firstByCode.set(row.code,row);
 const first=new Set(firstByCode.values());
 const items=[...first,...unique.filter(row=>!first.has(row))].slice(0,8);
 return {scope:'saved_snapshot',total:unique.length,items};
}

export function selectReadingSource(store,id){
 const current=scopes.get(store);
 if(!current)scopes.set(store,{id});
 else if(current.id!==id)scopes.set(store,{ambiguous:true});
}

export async function readingContext(store,a){
 const active=scopes.get(store)?.id;
 const token=a.resume_token?.split('/');
 const id=a.drawing_id??(token?.length===2?token[0]:active);
 if(!id)return null;
 try{
  const record=await readWithSingleRetry(()=>store.get(id));
  if(a.source_sha256!==undefined&&a.source_sha256!==record.source.sha256||
     a.resume_token!==undefined&&a.resume_token!==record.ocr?.managed_reading?.token||
     id!==active&&a.source_sha256===undefined&&a.resume_token===undefined)return null;
  return record;
 }catch{return null;}
}

export function assessQuestionTargets(record,result){
 const marks=catalogue(record),allowed=new Set(['OUTSIDE_VIEW','AMBIGUOUS_VIEW','CHECK_VIEW','CHECK_REGION']);
 return (result.problems??[]).flatMap(problem=>{
  const d=problem.detail;
  if(problem.code!=='CHECK_ANCHOR'||!allowed.has(d?.reason)||!marks.some(mark=>mark.ref===d.value&&mark.field==='value'&&mark.unit==='mm'))return [];
  return [{ref:d.value,parameter:d.parameter,reason:d.reason,views:d.views??[]}];
 });
}
const technicalAnchorReasons=new Set(['MISSING_EVIDENCE','AMBIGUOUS_EVIDENCE','MISSING_LOCATOR','AMBIGUOUS_PARAMETER']);
function assessFormatProblems(result){
 return (result.problems??[]).filter(problem=>problem.code==='CHECK_ANCHOR'&&technicalAnchorReasons.has(problem.detail?.reason))
  .map(({detail})=>({parameter:detail.parameter,ref:detail.value,reason:detail.reason,
   known_source:(result.links??[]).find(link=>link.ref===detail.value&&link.confirmed)?.parameter,
   action:'Сформируй точную отдельную строку evidence для параметра по уже имеющимся исходным опорам.'}));
}
async function showDraftQuestions(store,record,src,base,images){
 const packet=await showSupportQuestions(store,record,src,base,images);
 const checkpoint=await resumePassportAttempt(store,record);
 if(!checkpoint)return packet;
 const technical_issues=checkpoint.blockers.filter(row=>technicalAnchorReasons.has(row.reason));
 return {...packet,draft_checkpoint:true,draft_ticket:draftTicket(record),technical_issues};
}

export async function managedReading(store,a,{source,labels,drawing,run,compactPrimary=false}){
 if(['checkpoint','stop'].includes(a.action)){
  const record=await readingContext(store,a);
  return record?passportCheckpoint(store,record,a.action):stateCode('READING_CONTEXT_REQUIRED','Укажи текущий ID и SHA-256 либо resume_token.');
 }
 if(a.action==='ask_support'){
  let record;
  try{record=await store.get(a.drawing_id);}catch{return stateCode('QUESTION_STALE','Укажи действующий лист и ревизию.');}
  const scope=passportScope(record);
  if(!checkRevision(scope,a).ok)return stateCode('QUESTION_STALE','Запроси актуальную область паспорта.',scope);
  if(!['hybrid','model_vision'].includes(record.ocr?.reading_mode))
   return stateCode('QUESTION_CONTEXT_REQUIRED','Для вопроса нужна сохранённая надпись с исходника.',scope);
  const evidence=await run('tflex_shape_catalogue',{...scope,support_only:true});
  const context=await source(store,record),{src}=context;
  if(record.ocr.reading_mode==='model_vision'&&!record.ocr.managed_reading){
   const readingSession={phase:'primary',queue:[],token:record.drawing_id+'/'+randomUUID(),retry:[],binding_attempts:[]};
   if(!Object.keys(record.ocr.sweep??{}).length)
    readingSession.coverage=mapSheet(record,src,await labels(context),await drawing(context));
   record={...record,ocr:{...record.ocr,managed_reading:readingSession}};
  }
  const bindings=questionBindings(record,evidence.support_options??[],a.parameter);
  const issued=await openSupportQuestions(store,record,a.candidate_ids,evidence,src,scope,a.include_image!==false,bindings);
  if(issued.resume_token)scopes.set(store,{id:record.drawing_id});
  return issued;
 }
 if(!['open','resume','next','submit','submit_readback','frame','catalogue','assess','commit','verify','repair_binding','apply_support','ask_dimension','answer_dimension','answer_dimensions','select_reading','coverage','zone_batch','zone_submit','zone_detail','zone_resolve','inventory','review_graphics','answer_graphics','repair_inventory','repair_claim','confirm_metadata','bind_inventory','review_datum','answer_datum','review_inventory','review_gap','answer_gap','review_thread_geometry'].includes(a.action))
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
  if(!matches||saved.ocr?.reading_mode!=='model_vision'&&!saved.ocr?.managed_reading?.source_questions_only)
   return stateCode('READING_CONTEXT_MISMATCH','Токен или SHA-256 не соответствует исходнику. Запись не выполнена.');
  state={id};
  scopes.set(store,state);
 }
 if(!state?.id)return stateCode('READING_CONTEXT_REQUIRED','Выбери паспорт через open с его ID и SHA-256 или восстанови через resume.');
 let record=await readWithSingleRetry(()=>store.get(state.id));
 if(a.drawing_id!==undefined&&a.drawing_id!==record.drawing_id||
    a.source_sha256!==undefined&&a.source_sha256!==record.source.sha256||
    a.resume_token!==undefined&&record.ocr?.managed_reading?.token&&a.resume_token!==record.ocr.managed_reading.token)
  return stateCode(({answer_dimension:'QUESTION_STALE',answer_dimensions:'QUESTION_BATCH_STALE',apply_support:'SUPPORT_CONTEXT_STALE',
   submit_readback:'READBACK_CONTEXT_STALE',select_reading:'READING_SELECTION_STALE'})[a.action]??'READING_CONTEXT_MISMATCH',
   'Указанный лист, SHA-256 или сеанс не совпадает с открытым паспортом.',{drawing_id:record.drawing_id,revision:record.revision});
 const sourceQuestionsOnly=record.ocr?.managed_reading?.source_questions_only;
 if(record.ocr?.reading_mode!=='model_vision'&&!sourceQuestionsOnly)return stateCode('READING_CONTEXT_MISMATCH','Этот паспорт не использует чтение моделью.');
 if(['ask_dimension','answer_dimension','answer_dimensions','apply_support'].includes(a.action)&&!record.ocr.managed_reading)return stateCode('READING_CONTEXT_REQUIRED','Сначала next.');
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
 if(evaluationReader()&&(['answer_dimension','answer_dimensions','answer_graphics','answer_datum','answer_gap'].includes(a.action)||a.operator_confirmed===true))
  return {...base,status:'EVALUATION_OPERATOR_REQUIRED',state:'stopped_resumable',fragments:[],
   instruction:'В этом испытании ответ оператора вводится отдельным процессом после просмотра вырезки.'};
 if(['review_datum','answer_datum'].includes(a.action)){
  if(!checkRevision(passportScope(record),a).ok)return {...base,status:'DATUM_QUESTION_STALE',fragments:[]};
  const context=await source(store,record),g=await drawing(context),graph=dimensionGraph(record,context.src,g);
  const {proofs}=dimensionBindingEvidence(record,graph,g,catalogue(record),context.src);
  if(!proofs.plate_datum_candidate)return {...base,status:proofs.plate_basis_verified?'DATUM_ALREADY_VERIFIED':'DATUM_PROOF_NOT_ESTABLISHED',fragments:[]};
  if(a.action==='review_datum')return {...base,...plateDatumCard(record,proofs.plate_datum_candidate,context.src,a.include_image!==false)};
  return answerPlateDatum(store,record,a,base,proofs.plate_datum_candidate);
 }
 if(a.action==='review_inventory'){
  const context=await source(store,record),g=await drawing(context),marks=catalogue(record);
  const graph=dimensionGraph(record,context.src,g,{includeLocations:true});
  const check=()=>dimensionBindingEvidence(record,dimensionGraph(record,context.src,g),g,marks,context.src);
  return reviewRasterInventory(store,record,a,base,context.src,check,g,graph);
 }
 if(a.action==='review_thread_geometry'){
  const context=await source(store,record),g=await drawing(context);
  return reviewThreadGeometry(store,record,a,base,context.src,g);
 }
 if(['review_gap','answer_gap'].includes(a.action)){
  if(!checkRevision(passportScope(record),a).ok)return {...base,status:'GAP_QUESTION_STALE',fragments:[]};
  const context=await source(store,record),verified=await run('tflex_verify_passport',ref);
  if(a.action==='review_gap')return {...base,...gapCards(record,verified,context.src,a.include_image!==false)};
  return answerGapReview(store,record,a,base,verified,context.src);
 }
 if(a.action==='submit_readback'){
  if(!checkRevision(passportScope(record),a).ok)return {...base,status:'READBACK_CONTEXT_STALE',fragments:[]};
  const {src}=await source(store,record);
  const packet=readbackPacket(record,src,[],base,false);
  const result=scopedReadback(record,packet,a);
  if(!result.rows?.length)return {...base,status:result.status??'READBACK_ROWS_INVALID',errors:result.errors,fragments:[]};
  try{
   const saved=await store.addModelReadings(record.drawing_id,record.revision,[],{readingSession:{...session,
    reading_rechecks:[...(session.reading_rechecks??[]),...result.rows]}});
   const response=await managedReading(store,{action:'verify',revision:saved.revision,resume_token:session.token,include_image:a.include_image},
    {source,labels,drawing,run,compactPrimary});
   return {...response,reading_rechecks_saved:result.rows.map(row=>({label_id:row.label_id,literal:row.literal,normalization:row.normalization})),
    reading_recheck_errors:result.errors};
  }catch(error){if(!revisionConflict(error))throw error;return {...base,status:'READBACK_CONTEXT_STALE',fragments:[]};}
 }
 if(sourceQuestionsOnly&&!['answer_dimension','answer_dimensions'].includes(a.action)){
  if(!['open','resume','next','verify'].includes(a.action))return {...base,status:'READING_CONTEXT_MISMATCH',fragments:[]};
  const {src}=await source(store,record);
  return showSupportQuestions(store,record,src,base,a.include_image!==false);
 }
 if(['resume','next','verify'].includes(a.action)&&unresolved(record)?.support_review){
  const {src}=await source(store,record);
  const checkpoint=await resumePassportAttempt(store,record);
  const pending=session.questions?.filter(q=>q.support_review&&!q.resolved)??[];
  if(checkpoint?.draft&&pending.length){
   const context=await source(store,record),g=await drawing(context);
   const proofs=operatorSourceViews(record,src,g,checkpoint.draft);
   if(pending.every(q=>proofs.some(p=>p.scope==='gapped_extension_observation'&&p.question_id===q.id)))
    return managedReading(store,{action:'assess',revision:record.revision,resume_token:session.token,
     draft_ticket:draftTicket(record),draft:checkpoint.draft,include_image:a.include_image},{source,labels,drawing,run,compactPrimary});
  }
  return showDraftQuestions(store,record,src,base,a.include_image!==false);
 }
 if(a.action==='assess'&&unresolved(record)?.support_review){
  const checkpoint=await resumePassportAttempt(store,record);
  const unanswered=session.questions?.some(q=>q.support_review&&!q.resolved&&!q.decisions.length);
  if(unanswered&&checkpoint?.draft&&isDeepStrictEqual(checkpoint.draft,a.draft)){
   const context=await source(store,record),g=await drawing(context);
   const proofs=operatorSourceViews(record,context.src,g,a.draft);
   if(!session.questions.filter(q=>q.support_review&&!q.resolved&&!q.decisions.length).every(q=>
    proofs.some(p=>p.scope==='gapped_extension_observation'&&p.question_id===q.id)))
    return showDraftQuestions(store,record,context.src,base,a.include_image!==false);
  }
 }
 const scanning=review(record).pending.length>0;
 const needsZones=session.coverage&&!session.coverage.complete;
 const savedFrame=a.action==='frame'&&!scanning&&(a.label_id||a.view_box)&&session.coverage;
 if(['resume','next'].includes(a.action)&&!scanning&&!needsZones&&suspiciousReadings(record).length){
  const context=await source(store,record);
  const found=a.include_image===false?[]:await labels(context);
  const pending=readbackPacket(record,context.src,found,base,a.include_image!==false);
  if(pending)return pending;
  if(remainingReadingReviews(record).length)return managedReading(store,{action:'verify',revision:record.revision,
   resume_token:session.token,include_image:a.include_image},{source,labels,drawing,run,compactPrimary});
 }
 if(a.action==='resume'&&!scanning&&!needsZones&&!record.body.passport.engineering){
  const checkpoint=await resumePassportAttempt(store,record);
  if(checkpoint)return {...base,status:'DRAFT_CHECKPOINT_RESUMED',...checkpoint,draft_ticket:draftTicket(record),fragments:[],
   continuation:{stop:'PASSPORT_EVIDENCE_REQUIRED',question:checkpoint.blockers[0]?.question},
   instruction:'Черновик восстановлен. Продолжи с указанного поля после получения новых доказательств.'};
 }
 if(a.action==='resume'&&!scanning&&record.body.passport.engineering&&!unresolved(record)&&!session.queue?.length){
  return {...base,status:'DRAFT_RESUMED',blockers:savedBlockers(record),next:'verify',fragments:[],
   continuation:readingRequest({action:'verify',revision:record.revision,resume_token:session.token}),
   instruction:'Продолжи по списку спорных полей. Для полной проверки используй verify после адресного уточнения. Подтверждённые чтения уже сохранены.'};
 }
 if(savedFrame||['coverage','zone_batch','zone_submit','zone_detail','zone_resolve','inventory','review_graphics','answer_graphics','confirm_metadata'].includes(a.action)||
    needsZones&&!scanning&&!['submit','ask_dimension','answer_dimension','answer_dimensions','apply_support','select_reading','repair_inventory','repair_claim','bind_inventory'].includes(a.action)){
  if(scanning)return {...base,status:'READING_NOT_COMPLETE',fragments:[],instruction:'Заверши надписи через next.'};
  const context=await source(store,record);
  const found=await labels(context);
  let supportReview;
  if(a.action==='zone_detail'&&a.ref!==undefined){
   try{supportReview=await run('tflex_shape_catalogue',{...ref,support_only:true});}
   catch(error){if(!revisionConflict(error))throw error;return stateCode('REFRESH_CURRENT_REVISION','Запроси coverage для текущей ревизии.');}
  }
  const response=await zones(store,record,a,base,context.src,found,
   ['review_graphics','answer_graphics'].includes(a.action)||!session.coverage?await drawing(context):null,supportReview);
  if(response.status==='SUPPORT_REVIEW_REQUIRED'&&response.readback?.ref){
   const latest=await store.get(ref.drawing_id);
   if(latest.revision!==response.revision)return {...response,status:'REFRESH_CURRENT_REVISION'};
   const evidence=await run('tflex_shape_catalogue',{drawing_id:ref.drawing_id,revision:latest.revision,support_only:true});
   const review=await openSupportQuestions(store,latest,[response.readback.ref],evidence,context.src,
    {...base,revision:latest.revision},a.include_image!==false,questionBindings(latest,evidence.support_options??[]));
   if(['HUMAN_DIMENSION_REQUIRED','HUMAN_DIMENSION_UNRESOLVED'].includes(review.status))return {...review,readback:response.readback};
  }
  const observation=response.reading_observation;
  if(!observation)return response;
  let evidence;
  try{evidence=await run('tflex_shape_catalogue',{drawing_id:ref.drawing_id,revision:response.revision,support_only:true});}
  catch(error){
   if(!revisionConflict(error))throw error;
   return {...response,binding_review:{status:'REFRESH_CURRENT_REVISION'}};
  }
  const latest=await store.get(ref.drawing_id);
  if(latest.revision!==response.revision)return {...response,binding_review:{status:'REFRESH_CURRENT_REVISION'}};
  const binding_review=reviewReadingSupports(observation,evidence,session.coverage);
  return {...response,binding_review,...(binding_review.question&&a.include_image!==false&&{
   fragments:[...response.fragments,...contextual(context.src,found,session.coverage,observation.label_id).filter(f=>f.purpose==='supports')]})};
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
 if(a.action==='answer_dimensions'){
  const addressed=Array.isArray(a.answers)&&a.answers.length>0&&a.answers.every(row=>
   session.questions?.some(q=>q.support_review&&q.id===row?.question_id));
  if(!sourceQuestionsOnly&&!addressed&&(scanning||needsZones))return {...base,status:'READING_NOT_COMPLETE',fragments:[]};
  const result=await answerDimensionBatch(store,record,a,base,{
   answer:async args=>managedReading(store,{...args,action:'answer_dimension'},{source,labels,drawing,run,compactPrimary}),
   verify:async revision=>run('tflex_verify_passport',{drawing_id:record.drawing_id,revision}),
  });
  if(result.status==='ANSWERS_SAVED'){
   const latest=await store.get(record.drawing_id);
   const confirmations=latest.ocr.managed_reading.reading_confirmations??[];
   const recent=confirmations.slice(session.reading_confirmations?.length??0);
   if(recent.length){
    const marks=catalogue(latest);
    const refs=[...new Set(recent.flatMap(row=>marks.filter(mark=>mark.field==='value'&&mark.unit==='mm'&&
     JSON.stringify(mark.box)===JSON.stringify(row.box)).map(mark=>mark.ref)))];
    if(refs.length){
     const evidence=await run('tflex_shape_catalogue',{drawing_id:latest.drawing_id,revision:latest.revision,support_only:true});
     const {src}=await source(store,latest);
     const packet=await openSupportQuestions(store,latest,refs,evidence,src,{...base,revision:latest.revision},a.include_image!==false,
      questionBindings(latest,evidence.support_options??[]));
     if(packet.status==='HUMAN_DIMENSION_REQUIRED')return {...result,...packet,status:'ANSWERS_SAVED',ready_for_construction:false,
      remaining:[...result.remaining.filter(row=>row.decision),...packet.questions.map(q=>({question_id:q.id,parameter:q.parameter}))]};
    }
   }
  }
  if(result.status==='ANSWERS_SAVED'&&result.remaining.some(row=>!row.decision)){
   const next=await managedReading(store,{action:'resume',resume_token:session.token,include_image:a.include_image},
    {source,labels,drawing,run,compactPrimary});
   if(next.questions?.length)return {...result,revision:next.revision,questions:next.questions,answer_scope:next.answer_scope,
    fragments:next.fragments,user_message:next.user_message,instruction:next.instruction,continuation:next.continuation,
    ...(next.draft_checkpoint&&{draft_checkpoint:true,technical_issues:next.technical_issues,draft_ticket:next.draft_ticket})};
  }
  if(result.status==='ANSWERS_SAVED'&&result.accepted.some(row=>row.decision==='source_observation')&&
     result.remaining.every(row=>row.decision)&&!sourceQuestionsOnly&&!scanning&&!needsZones){
   const latest=await store.get(record.drawing_id);
   const checkpoint=await resumePassportAttempt(store,latest);
   if(checkpoint?.draft&&!latest.body.features.length){
    const recheck=await managedReading(store,{action:'assess',revision:latest.revision,resume_token:session.token,
     draft:checkpoint.draft,draft_ticket:draftTicket(latest),include_image:a.include_image},{source,labels,drawing,run,compactPrimary});
    return {...result,revision:recheck.revision??result.revision,recheck,
     ...(recheck.questions?.length&&{questions:recheck.questions,answer_scope:recheck.answer_scope,fragments:recheck.fragments}),
     ...(recheck.continuation&&{continuation:recheck.continuation})};
   }
  }
  return result;
 }
 const local=async(revision,parameter)=>{
  const current=await store.get(record.drawing_id);
  if(current.revision!==revision)throw Object.assign(Error('stale'),{code:'PASSPORT_REVISION_MISMATCH'});
  const ctx=await source(store,current),g=await drawing(ctx),proofs={};
  const issues=verifyDimensionBindings(current,dimensionGraph(current,ctx.src,g),g,catalogue(current),ctx.src,proofs,parameter);
  if(!proofs.evaluated)issues.push({code:'DIMENSION_BINDING',parameter,expected_refs:[],candidates:[],reason:'SUPPORT_NOT_ESTABLISHED'});
  return {revision,issues,scope:parameter,ready_for_construction:false};
 };
 if(a.action==='apply_support'){
  if(scanning||needsZones)return {...base,status:'READING_NOT_COMPLETE',fragments:[]};
  return applyCatalogueSupport(store,record,a,base,run,local);
 }
 const human=async checked=>{
  const response=await humanReview(store,record,a,base,{source,run,local,
   bindSupport:question=>scanning||needsZones?{...base,status:'READING_NOT_COMPLETE',fragments:[]}:
    applyCatalogueSupport(store,record,{...passportScope(record),parameter:question.support_review.binding.parameter},base,run,local,question),
   repair:async(latest,parameter,ref,checked)=>{
   const ctx={...base,revision:latest.revision};
   const ticket=await repairBinding(store,latest,{parameter},ctx,run,source,checked,a.action==='answer_dimension'?local:undefined);
   if(!ticket.binding_ticket)return ticket;
   return repairBinding(store,latest,{parameter,ref,binding_ticket:ticket.binding_ticket},ctx,run,source,checked,a.action==='answer_dimension'?local:undefined);
  }},checked);
  return response.status==='HUMAN_DIMENSION_REQUIRED'?{...response,continuation:{stop:response.status,
   question_id:response.question?.id,question:response.user_message??response.question?.text}}:response;
 };
 if(['ask_dimension','answer_dimension'].includes(a.action)||a.action==='verify'&&
  (cachedQuestion(record)||review(record).pending.length||record.ocr.managed_reading.queue?.length))return human();
 if(['resume','next'].includes(a.action)&&!review(record).pending.length&&
    (unresolved(record)||record.ocr.managed_reading.queue?.length))return human();
 const actions={catalogue:'tflex_shape_catalogue',assess:'tflex_assess_shape',commit:'tflex_commit_shape',verify:'tflex_verify_passport'};
 if(actions[a.action]){
  const pending=review(record).pending;
  if(a.action!=='verify'&&pending.length)return {...base,status:'READING_NOT_COMPLETE',pending_tiles:pending};
  const draft_ticket=draftTicket(record);
  const preview={tool:'tflex_shape_evidence',arguments:ref};
  if(['assess','commit'].includes(a.action)){
   if(a.draft_ticket!==draft_ticket)return {...base,status:'DRAFT_CONTEXT_CHANGED',continuation:readingRequest({action:'catalogue'}),
    instruction:'Запроси catalogue и проверь черновик по текущему листу. Запись не выполнена.'};
   if(!a.draft?.ops?.length)return {...base,status:'SHAPE_DRAFT_REQUIRED',continuation:preview,
    instruction:'Для проверки черновика нужны операции draft.ops. Сначала получи подсказки по видам и опорам.'};
   if(a.action==='commit'&&record.body.features.length)return {...base,status:'PASSPORT_REPAIR_REQUIRED',terminal:true,
    final_answer:'Инженерный черновик уже сохранён. Уточни конкретное поле и продолжи на текущей ревизии.',
    continuation:{stop:'PASSPORT_REPAIR_REQUIRED'},fragments:[]};
  }
  const reviewNominals=a.action==='verify'&&a.revision===record.revision&&a.resume_token===session.token&&
   (a.drawing_id===undefined||a.drawing_id===record.drawing_id);
  const execute=async()=>{
   try{return await run(actions[a.action],{...ref,...(a.draft!==undefined&&{draft:a.draft})},reviewNominals);}
   catch(error){
    if(a.action!=='assess'&&a.action!=='commit'||revisionConflict(error)||!/^UNKNOWN_COMMAND|^ARITY |^evidence\[|^SUPPORT_(?:SELECTION|PARAMETER)/u.test(error.message))throw error;
    return {...base,status:'DRAFT_INPUT_ERROR',error:{code:'DRAFT_INPUT_ERROR',message:error.message},fragments:[],
     continuation:readingRequest({action:a.action,draft_ticket},['draft'])};
   }
  };
  const finish=async result=>{
  if(result.status==='DRAFT_INPUT_ERROR')return result;
  if(a.action==='catalogue'){
   const conflicts=result.reading_conflicts??[];
   const operator_reviews=operatorBindingReviews(record,conflicts,result.items);
   const pending=conflicts.find(c=>!operator_reviews.some(review=>review.ref===c.ref&&review.status!=='SUPPORT_REVIEW_REQUIRED'));
   if(pending){
    const {src}=await source(store,record);
    const question=await operatorReadingQuestion(store,record,pending,src,base,a.include_image!==false);
    if(question)return question;
   }
   if(operator_reviews.length)return {...base,...result,draft_ticket,operator_reviews,
    instruction:'Для досверки используй coverage, затем zone_detail с текущим ticket и label_id из proposed_source. Ответ на вырезку сохрани через zone_resolve с новым ticket. Это наблюдение, оно не меняет каталог, черновик и допуск.'};
   const writes=applicableCatalogueSupports(record,result.support_options??[]);
   if(writes.length)return {...base,...result,draft_ticket,support_writes:writes,continuation:readingRequest(writes[0])};
  }
  if(a.action==='assess'&&!scanning&&!needsZones){
   const targets=assessQuestionTargets(record,result);
   const technical=assessFormatProblems(result);
   if(!targets.length&&result.source_view_proofs?.length){
    const proved=new Map(result.source_view_proofs.map(proof=>[proof.question_id,proof]));
    const questions=session.questions?.map(q=>{
     const proof=proved.get(q.id);
     return proof&&!q.resolved?{...q,resolved:true,resolution:'SOURCE_VIEW_ESTABLISHED',source_view_proof:proof}:q;
    });
    if(questions?.some((q,i)=>q!==session.questions[i])){
     const saved=await store.addModelReadings(record.drawing_id,record.revision,[],{readingSession:{...session,questions}});
     const updated=await store.get(record.drawing_id,saved.revision),ticket=draftTicket(updated);
     return {...base,...result,revision:saved.revision,ready_for_construction:false,draft_ticket:ticket,
      ...(technical.length?{status:'DRAFT_EVIDENCE_SCHEMA',state:'technical_error',technical_issues:technical,
       continuation:readingRequest({action:'assess',draft_ticket:ticket},['draft'])}:
       {continuation:readingRequest({action:'commit',draft_ticket:ticket},['draft'])}),
      instruction:'Источник и вид установлены по опорам. Сохрани инженерный черновик и выполни отдельную проверку привязок перед допуском.'};
    }
   }
   if(targets.length){
    const refs=[...new Set(targets.map(t=>t.ref))];
    const evidence=await run('tflex_shape_catalogue',{...ref,support_only:true});
    const {src}=await source(store,record);
    const packet=await openSupportQuestions(store,record,refs.slice(0,64),evidence,src,base,a.include_image!==false,
     questionBindings(record,evidence.support_options??[]),[],targets);
    if(['HUMAN_DIMENSION_REQUIRED','HUMAN_DIMENSION_UNRESOLVED'].includes(packet.status))
     return {...packet,assess_problems:result.problems,technical_issues:technical,draft_checkpoint:true,
      remaining_source_count:Math.max(0,refs.length-64)};
   }
   if(technical.length)return {...base,status:'DRAFT_EVIDENCE_SCHEMA',state:'technical_error',technical_issues:technical,
    issue:{code:'DRAFT_EVIDENCE_SCHEMA',action:'assess'},draft_checkpoint:true,fragments:[],
    continuation:readingRequest({action:'assess',draft_ticket},['draft']),
    instruction:'Исправь только указанные строки evidence и передай изменённый черновик. Опоры и номиналы не подставляй.'};
  }
  if(a.action==='verify'){
   // The primary MCP owns deterministic classification. Do it once after the
   // geometric proof, before presenting the remaining questions to the operator.
   const residualCodes=new Set(['GAP','GAPS','INCOMPLETE_PASSPORT','ASSUMPTIONS','UNACCOUNTED_FEATURE']);
   const eligible=!scanning&&!needsZones&&result.cross_view?.verified===true&&result.issues?.every(i=>residualCodes.has(i.code));
   if(eligible&&result.issues.some(i=>i.code==='UNACCOUNTED_FEATURE')&&!currentRasterInventory(record)){
    const context=await source(store,record),g=await drawing(context),marks=catalogue(record);
    const graph=dimensionGraph(record,context.src,g,{includeLocations:true});
    const check=()=>dimensionBindingEvidence(record,dimensionGraph(record,context.src,g),g,marks,context.src);
    const review=await reviewRasterInventory(store,record,{...passportScope(record),include_image:a.include_image},base,context.src,check,g,graph);
    if(review.revision>record.revision){
     const latest=await store.get(record.drawing_id,review.revision);
     const checked=await run('tflex_verify_passport',{...ref,revision:review.revision});
     if(checked.issues?.length&&checked.issues.every(i=>['GAP','GAPS','INCOMPLETE_PASSPORT','ASSUMPTIONS'].includes(i.code))&&latest.body.passport.gaps?.length)
      return {...base,...checked,...gapCards(latest,checked,context.src,a.include_image!==false),verification_issues:checked.issues,inventory_review:review.review};
     return {...base,...checked,inventory_review:review.review,question:review.question,fragments:review.fragments,
      continuation:checked.ready_for_construction?{stop:'PASSPORT_VERIFIED'}:{stop:'PASSPORT_BLOCKED',issue:checked.issues?.[0]}};
    }
   }
   if(eligible&&record.body.passport.gaps?.length&&result.issues.every(i=>i.code!=='UNACCOUNTED_FEATURE')&&currentRasterInventory(record)){
    const context=await source(store,record);
    return {...base,...result,...gapCards(record,result,context.src,a.include_image!==false),verification_issues:result.issues};
   }
   const corrections=result.nominal_corrections??[];
   const corrected=reviewNominals&&correctedStockBody(record,corrections);
   if(corrected){
    try{
     await source(store,record);
     const readingSession={...session,nominal_correction_history:[...(session.nominal_correction_history??[]),...corrections]};
     const saved=await store.save({...corrected,drawing_id:record.drawing_id,expected_revision:record.revision},undefined,{readingSession});
     const checked=await run('tflex_verify_passport',{...ref,revision:saved.revision});
     return {...base,...checked,applied_nominal_corrections:corrections,fragments:[],continuation:checked.ready_for_construction?
      {stop:'PASSPORT_VERIFIED'}:{stop:'PASSPORT_BLOCKED',issue:checked.issues?.[0]}};
    }catch(error){
     if(!revisionConflict(error))throw error;
     const current=await store.get(record.drawing_id);
     return {...base,revision:current.revision,status:'DRAFT_CONTEXT_CHANGED',fragments:[]};
    }
   }
   if(result.compilation?.scenario?.issues?.length)return {...base,...result,status:'SCENARIO_BLOCKED',ready_for_construction:false,fragments:[],
    continuation:{stop:'SCENARIO_BLOCKED',issue:result.compilation.scenario.issues[0]},
    instruction:'Остановись. Ошибка выпуска сценария. Сохрани паспорт без повторного чтения и опроса.'};
   if(!scanning&&!needsZones&&!result.ready_for_construction&&!unresolved(record)){
    if(suspiciousReadings(record).length){
     const context=await source(store,record);
     const recheck=readbackPacket(record,context.src,await labels(context),base,a.include_image!==false);
     if(recheck)return {...recheck,verification_issues:result.issues};
    }
    const readingRows=remainingReadingReviews(record);
    const refs=unboundSources(record,result.issues);
    if(refs.length||readingRows.length){
     const evidence=await run('tflex_shape_catalogue',{...ref,support_only:true});
     const context=await source(store,record);
     const packet=await openSupportQuestions(store,record,refs.slice(0,64),evidence,context.src,base,a.include_image!==false,
      questionBindings(record,evidence.support_options??[]),readingRows);
     if(['HUMAN_DIMENSION_REQUIRED','HUMAN_DIMENSION_UNRESOLVED'].includes(packet.status))
      return {...packet,verification_issues:result.issues,remaining_source_count:Math.max(0,refs.length-64)};
    }
   }
   if(result.nominal_recheck){
    const {box,source_ref}=result.nominal_recheck;
    const addressed=Object.values(session.coverage?.addressed_readbacks??{}).flatMap(history=>history.slice(-1))
     .find(row=>row.ref===source_ref&&row.source_sha256===record.source.sha256&&
      record.ocr.candidates.some(candidate=>candidate.id===row.ref&&candidate.text===row.original));
    const tool=compactPrimary?'tflex_passport_reading':'tflex_vision_sweep';
    const request=compactPrimary?{...ref,action:'frame',view_box:box}:{...ref,action:'detail',box};
    const continuation=addressed?{stop:addressed.status,label_id:addressed.label_id,ref:source_ref,
     question:'Уточни текст и две опоры указанной выноски по сохранённой вырезке.'}:{tool,arguments:request};
    return {...base,...result,...(!addressed&&{reread:{total:1,items:[result.nominal_recheck],tool,request}}),
     continuation,ready_for_construction:false,fragments:[],
     instruction:'Досверь один указанный размер по надписи и её опорам. Совпадение пропорций не подтверждает номинал.'};
   }
   if(unresolved(record)||result.issues.some(i=>i.code==='DIMENSION_BINDING'))return human(result);
   const conflict=result.issues.find(i=>i.code==='READBACK_CONFLICT');
   const continuation=conflict?{stop:conflict.code,label_id:conflict.id,ref:conflict.ref,
    question:'Уточни надпись и обе опоры на сохранённой вырезке.'}:result.ready_for_construction?{stop:'PASSPORT_VERIFIED'}:
    record.body.passport.engineering?{stop:'PASSPORT_BLOCKED',issue:result.issues[0]}:preview;
   return {...base,...result,continuation,fragments:[]};
  }
  if(a.action!=='commit')return {...base,...result,draft_ticket,continuation:a.action==='catalogue'?preview:
   result.status==='succeeded'?readingRequest({action:'commit',draft_ticket},['draft']):{stop:'DRAFT_BLOCKED',issue:result.error}};
  if(result.status==='succeeded'&&result.revision>record.revision){
   const saved=await store.get(record.drawing_id,result.revision);
   return {...base,status:result.status,revision:saved.revision,blockers:savedBlockers(saved),
    projection_review:result.projection_review,next:'verify',continuation:readingRequest({action:'verify',revision:saved.revision,resume_token:session.token}),
    instruction:'Черновик сохранён. Исправь только указанные блокировки и выполни verify. Этим ответом допуск не выдан.'};
  }
  return {...base,...result};
  };
  if(a.action==='assess'||a.action==='verify'){
   const lookup=()=>run('tflex_shape_catalogue',{...ref,support_only:true});
   const sourceViewLookup=a.action==='assess'?async()=>{
    const context=await source(store,record),g=await drawing(context);
    return operatorSourceViews(record,context.src,g,a.draft);
   }:undefined;
   return runPassportAttempt(store,record,a.action,a,execute,lookup,finish,sourceViewLookup);
  }
  return finish(await execute());
 }
 if(a.action==='repair_binding')return repairBinding(store,record,a,base,run,source);
 const context=await source(store,record);
 const found=await labels(context);
 const response=await readingPacket(store,record,a,base,context.src,found,explicit,compactPrimary);
 if(response.status==='READING_COMPLETE'&&(needsZones||a.action==='submit'&&session.coverage?.complete)){
  const result=await managedReading(store,{action:'coverage'},{source,labels,drawing,run});
  let early;
  if(a.action==='submit'&&result.drawing_id&&result.revision===response.revision){
   try{
    early=await run('tflex_shape_catalogue',{drawing_id:result.drawing_id,revision:result.revision,support_only:true});
   }catch(error){
    if(!revisionConflict(error))throw error;
    early={support_status:'REFRESH_CURRENT_REVISION'};
   }
  }
  const {support_options,support_missing,view_candidates,support_status}=early??{};
  return {...result,...(early&&{support_options,support_missing,view_candidates,support_status}),
   saved_rows:response.saved_rows,submission_errors:response.submission_errors,zone_report_error:response.zone_report_error,zone_accepted:response.zone_accepted,zone_errors:response.zone_errors};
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
  cylinder:()=>[op.diameter,op.height],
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

function revisedBinding(record,key,mark,locator){
 const [id,name]=key.split('.');
 const body=structuredClone(record.body);
 const p=body.features.find(f=>f.id===id)?.parameters[name];
 if(!p||!replaceStepSource(body,id,key,mark.ref))return null;
 Object.assign(p,{candidate_ids:[mark.candidate_id],source_ref:mark.ref,source_box:mark.box,
  note:mark.text,value:mark.value,unit:mark.unit,status:'confirmed',...(locator&&{locator})});
 for(const row of body.passport.source_requirements.filter(row=>p.requirement_ids?.includes(row.id)))row.box=mark.box;
 return body;
}

function stockParameter(r,parameter){
 const [id,name,...rest]=typeof parameter==='string'?parameter.split('.'):[];
 const stock=r.body.passport.engineering?.construction?.[0];
 const index=['x','y','z'].indexOf(name);
 const axis=!rest.length&&stock?.feature_id===id?(stock.type==='block'&&stock.size?.[index]===parameter?'XYZ'[index]:
  ['ring','cylinder'].includes(stock.type)&&stock.height===parameter?'Z':undefined):undefined;
 const feature=r.body.features.find(f=>f.id===id),p=feature?.parameters[name];
 return axis&&p?{axis,feature,p}:null;
}

function supportTarget(r,parameter,support_id,options){
 const target=stockParameter(r,parameter);
 const option=options.find(row=>row.id===support_id);
 if(!target||!option)return;
 const {axis,feature,p}=target;
 const support=supportForParameter(options,{support_id,ref:option.ref,view:option.view_id,axis});
 const mark=support&&catalogue(r).find(row=>row.ref===support.ref&&row.field==='value'&&row.kind==='linear');
 if(!mark||mark.unit!==(p.unit==='мм'?'mm':p.unit)||mark.value!==p.value||!feature.view_ids?.includes(support.view_id))return;
 const view=r.body.passport.views.find(v=>v.id===support.view_id&&['view','section','detail'].includes(v.kind));
 const inspected=view&&r.ocr.managed_reading.coverage?.zones.some(zone=>zone.status==='read'&&zone.view_id===view.id&&
  zone.inspection?.source_sha256===r.source.sha256&&JSON.stringify(zone.raw_box)===JSON.stringify(view.box));
 return {p,support,mark,view,inspected};
}

function applicableCatalogueSupports(r,options){
 const stock=r.body.passport.engineering?.construction?.[0];
 if(!stock)return [];
 const pending=r.ocr.managed_reading.questions??[];
 const fields=stock.type==='block'?stock.size:['ring','cylinder'].includes(stock.type)?[stock.height]:[];
 return (fields??[]).filter(parameter=>!pending.some(q=>!q.resolved&&q.parameter===parameter)).flatMap(parameter=>{
  const p=stockParameter(r,parameter)?.p;
  const source=p?.source_ref??(p?.candidate_ids?.length===1?p.candidate_ids[0]:undefined);
  if(!source||p.status==='confirmed')return [];
  const matches=options.filter(row=>row.ref===source).filter(row=>{
   const target=supportTarget(r,parameter,row.id,options);
   return target?.view?.reviewed||target?.inspected;
  });
  return matches.length===1?[{action:'apply_support',parameter,support_id:matches[0].id,
   drawing_id:r.drawing_id,revision:r.revision,source_sha256:r.source.sha256}]:[];
 });
}

function questionBindings(r,options,parameter){
 const stock=r.body.passport.engineering?.construction?.[0];
 if(!stock||!r.ocr.managed_reading||review(r).pending.length||
    r.ocr.managed_reading.coverage&&!r.ocr.managed_reading.coverage.complete)return [];
 const fields=stock.type==='block'?stock.size:[stock.height];
 return (fields??[]).filter(field=>field&&(!parameter||parameter===field)).flatMap(field=>{
  const p=stockParameter(r,field)?.p;
  const ref=p?.source_ref??(p?.candidate_ids?.length===1?p.candidate_ids[0]:undefined);
  if(!ref)return [];
  const pairs=options.filter(o=>o.ref===ref).map(o=>supportTarget(r,field,o.id,options))
   .filter(t=>t?.support.outer_support?.contacts?.length===2&&(t.view?.reviewed||t.inspected));
  if(pairs.length!==1)return [];
  const {id,...proof}=pairs[0].support;
  return [{parameter:field,support:proof}];
 }).filter((candidate,_,all)=>all.filter(other=>other.support.ref===candidate.support.ref).length===1);
}

function answeredDraftQuestion(q,record,mark,support){
 const target={X:'x',Y:'y',Z:'thickness'}[support.axis];
 const decision=q.decisions?.at(-1);
 if(q.resolved||q.parameter!=='draft.'+target||q.drawing_id!==record.drawing_id||q.source_sha256!==record.source.sha256||
    q.view_id&&q.view_id!==support.view_id||!verifiedOperatorActor(decision?.actor)||decision.scope!=='binding'||
    decision.ref!==mark.ref||decision.value!==mark.value||decision.unit!==mark.unit)return false;
 const box=q.view_box??q.box;
 const contacts=support.outer_support?.contacts;
 const inside=([x,y])=>x>=box[0]&&y>=box[1]&&x<=box[0]+box[2]&&y<=box[1]+box[3];
 return !!box&&contacts?.length===2&&[...contacts,...support.anchors_px].every(inside)&&
  q.options.some(o=>o.ref===mark.ref&&JSON.stringify(o.box)===JSON.stringify(mark.box));
}

async function applyCatalogueSupport(store,r,a,base,run,local,question){
 const fail=status=>({...base,status,fragments:[]});
 if(!checkRevision(passportScope(r),a).ok)
  return fail('SUPPORT_CONTEXT_STALE');
 if(!stockParameter(r,a.parameter))return fail('SUPPORT_PARAMETER_MISMATCH');
 const ref={drawing_id:r.drawing_id,revision:r.revision};
 try{
  const data=await run('tflex_shape_catalogue',{...ref,support_only:true});
  const options=data.support_options??[];
  const pair=question?.support_review.binding;
  const verified=pair&&questionBindings(r,options,a.parameter).find(candidate=>sameSupportEvidence(pair.support,candidate.support));
  if(pair&&!verified)return fail('SUPPORT_NOT_PROVED');
  const option=verified&&options.find(o=>sameSupportEvidence(verified.support,o));
  const picked=supportTarget(r,a.parameter,option?.id??a.support_id,options);
  if(!picked)return fail('SUPPORT_SELECTION_MISMATCH');
  const {p,support,mark,view,inspected}=picked;
  if(!view?.reviewed&&!inspected)return fail('SUPPORT_VIEW_UNREVIEWED');
  const state=r.ocr.managed_reading;
  const prior=(state.questions??[]).filter(q=>answeredDraftQuestion(q,r,mark,support));
  const validated=(state.questions??[]).map(item=>{
   const operatorChoice=item.id===question?.id;
   if(!operatorChoice&&!(prior.length===1&&prior[0]===item))return item;
   const decisions=operatorChoice?[...item.decisions,{revision:r.revision+1,question_id:item.id,parameter:a.parameter,
    actor:operatorActor(),scope:'binding',ref:mark.ref,value:mark.value,unit:mark.unit,confirmation:'selected_support_pair',
    approval_verified:true}]:item.decisions;
   return {...item,decisions,resolved:true,validated_revision:r.revision,validated_parameter:a.parameter,validated_support:support.id};
  });
  if(p.status==='confirmed'){
   if(p.source_ref!==mark.ref)return {...fail('SUPPORT_ALREADY_CONFIRMED'),parameter:a.parameter};
   if(!question&&prior.length!==1)return {...fail('SUPPORT_ALREADY_APPLIED'),parameter:a.parameter};
   const savedProof=(state.support_applications??[]).find(proof=>proof.parameter===a.parameter&&proof.source_sha256===r.source.sha256&&
    ['ref','view_id','projection_view_id','axis','kind','anchors_px','extension_ids','outer_support'].every(key=>
     JSON.stringify(proof[key])===JSON.stringify(support[key])));
   const engineering=r.body.passport.engineering;
   const plainStock=engineering?.construction?.length===1&&engineering.construction[0].type==='block';
   // The specialized local binding checker does not evaluate a bare block.
   // Require its saved structured proof to be independently reproduced by the current catalogue.
   const check=plainStock&&savedProof?{issues:[]}:await local(r.revision,a.parameter);
   if(check.issues.length)return {...fail('SUPPORT_NOT_PROVED'),issues:check.issues,parameter:a.parameter};
   const saved=await store.addModelReadings(r.drawing_id,r.revision,[],{readingSession:{...state,questions:validated}});
   const checked=await run('tflex_verify_passport',{...ref,revision:saved.revision});
   return {...base,...checked,status:question?'BINDING_VALIDATED':'DRAFT_SUPPORT_VALIDATED',question_id:(question??prior[0]).id,
    parameter:a.parameter,source_ref:mark.ref,fragments:[]};
  }
  const body=revisedBinding(r,a.parameter,mark,supportLocator(support));
  if(!body)return fail('SUPPORT_PARAMETER_MISMATCH');
  if(inspected)body.passport.views.find(v=>v.id===view.id).reviewed=true;
  const readingSession={...state,...(question&&{questions:validated}),support_applications:[...(state.support_applications??[]),
   {...support,parameter:a.parameter,revision:r.revision,source_sha256:r.source.sha256}]};
  const saved=await store.save({...body,drawing_id:r.drawing_id,expected_revision:r.revision},undefined,{readingSession});
  const checked=await run('tflex_verify_passport',{...ref,revision:saved.revision});
  return {...base,...checked,status:question?'BINDING_VALIDATED':'SUPPORT_APPLIED',parameter:a.parameter,source_ref:mark.ref,fragments:[],
   continuation:checked.ready_for_construction?{stop:'PASSPORT_VERIFIED'}:
    readingRequest({action:'verify',revision:saved.revision,resume_token:state.token})};
 }catch(error){
  if(revisionConflict(error))return fail('SUPPORT_CONTEXT_STALE');
  throw error;
 }
}

async function repairBinding(store,record,a,base,run,source,checkedBefore,local){
 const state=record.ocr.managed_reading;
 const operatorEvidence=humanEvidence(record,{parameter:a.parameter});
 const previous=state.binding_attempt_evidence?.[a.parameter]??[];
 if(state.binding_attempts.includes(a.parameter)&&!operatorEvidence.some(answer=>!previous.includes(answer)))
  return {...base,status:'BINDING_REVIEW_EXHAUSTED',fragments:[],
  continuation:{stop:'BINDING_REVIEW_EXHAUSTED',parameter:a.parameter}};
 const ref={drawing_id:record.drawing_id,revision:record.revision};
 const result=checkedBefore??await run('tflex_verify_passport',ref);
 const problem=result.issues.find(i=>i.code==='DIMENSION_BINDING'&&i.parameter===a.parameter);
 if(!problem)return {...base,status:'BINDING_NOT_PENDING',ready_for_construction:result.ready_for_construction};
 const ticket=hash([state.token,record.revision,problem.parameter,problem.expected_refs,problem.candidates]);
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
 if(!canReplace)return {...base,status:'BINDING_EVIDENCE_REQUIRED',fragments:[],issue:problem,
  continuation:{stop:'BINDING_EVIDENCE_REQUIRED',parameter:a.parameter,question:problem.question}};
 const readingSession={...state,binding_attempts:[...new Set([...state.binding_attempts,a.parameter])],
  binding_attempt_evidence:{...state.binding_attempt_evidence,[a.parameter]:operatorEvidence}};
 let saved;
 try{
  const body=revisedBinding(record,a.parameter,mark);
  if(body)saved=await store.save({...body,drawing_id:ref.drawing_id,expected_revision:ref.revision},undefined,{readingSession});
  if(!saved)return {...base,status:'BINDING_EVIDENCE_REQUIRED',fragments:[],issue:problem,
   continuation:{stop:'BINDING_EVIDENCE_REQUIRED',parameter:a.parameter,question:problem.question}};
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

  byLabel.set(label,readItem(item,compactReading(text,row[2]),index));
 }
 return {entries:packet.map(item=>byLabel.get(item.id)),errors};
}

async function readingPacket(store,r,a,base,src,found,explicit,compactPrimary){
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
 const offer=!compactPrimary&&process.env.TFLEX_EARLY_ZONES!=='0'&&(!state.receipt||state.retry_zone_review)&&!retries.length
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
 if(!tile)return {...form,status:'READING_COMPLETE',next:'catalogue',fragments:[],continuation:readingRequest({action:'catalogue'}),
  instruction:'Переходи к catalogue. Непрочитанные строки остаются вопросами для допуска.'};
 if(a.action==='frame'){
  const item=a.label_id===undefined?packet[a.row-1]:packet.find(row=>row.id===a.label_id);
  const sameSession=a.ticket===undefined&&a.resume_token===state.token&&a.revision===r.revision;
  if(!item||a.ticket!==ticket&&!sameSession)return {...form,status:'READING_CONTEXT_CHANGED',fragments:[],
   instruction:'Используй текущий ticket и ID из items. Повторно читать лист не требуется.'};
  return {...form,status:'READING_FRAME',fragments:state.coverage?contextual(src,found,state.coverage,item.id):renderBatch(src,[item],true)};
 }
 if(a.action!=='submit'&&packet.length){
  const show=a.action==='next'&&!retries.length;
  const fragments=show?(compactPrimary?renderBatch(src,packet).flatMap((tight,i)=>
   [tight,...rotatedReadingFrame(src,state.coverage,packet[i],tight)]):
   offer?.images()??(state.coverage?packetFrames(src,found,state.coverage,packet):renderBatch(src,packet))):[];
  return {...form,status:retries.length?'READING_REPAIR_ROW':'READING_ROWS',fragments,
   continuation:retries.length?readingRequest({action:'frame',ticket,label_id:packet[0].id}):readingRequest({action:'submit',ticket},['readings']),
   ...(offer&&show&&{zone_review:{ticket:reviewTicket,zones:offer.selected,instructions:'Осмотри зоны на общем кадре. Для осмотренных зон верни zone_review_ticket и reports: zone_id, outcome, observation (кратко, до 600 знаков), visible с рамками внутри зоны. Для пустой зоны укажи empty=true и причину. Размеры записывай отдельно через readings по выданным ID. '+zoneFeatureKindHint}}),
   instruction:explicit?'Контекст восстановлен. Запроси next или frame для нужной строки.':
    'Сразу отправь submit с ticket и readings: [label_id, текст с вырезки]. Для неразборчивого текста передай "?". Можно сохранить часть пачки. Опоры и объяснения на этом шаге не нужны.'+
    (fragments.some(f=>f.purpose==='rotated_reading')?' rotated_reading — та же надпись после поворота, отдельную строку для неё не записывай.':'')};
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
 const next=await readingPacket(store,latest,{action:'next'},{...base,revision:saved.revision},src,found,false,compactPrimary);
 return {...next,...(zoneResult&&{zone_accepted:zoneResult.accepted,zone_errors:zoneResult.errors,zone_report_error:zoneResult.errors[0]?.code}),saved_rows:readings.length,submission_errors:errors,
  ...(retries.length&&errors.length&&{exhausted_rows:errors})};
}
