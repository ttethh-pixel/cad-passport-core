const questionStops=new Set(['HUMAN_DIMENSION_REQUIRED','HUMAN_DIMENSION_UNRESOLVED','HUMAN_REVIEW_REQUIRED',
 'SUPPORT_REVIEW_REQUIRED','READBACK_CONFLICT','BINDING_EVIDENCE_REQUIRED','PASSPORT_EVIDENCE_REQUIRED','DRAFT_BINDING_REVIEW_REQUIRED']);

export function passportOutcome(result,action){
 if(result.state&&['technical_error','stopped_resumable','source_insufficient','needs_reading'].includes(result.state))
  return {state:result.state,ready_for_construction:false};
 const stop=result.continuation?.stop??result.status;
 const formatBlocker=result.blockers?.length&&result.blockers.every(b=>['MISSING_LOCATOR','AMBIGUOUS_PARAMETER','MISSING_EVIDENCE','AMBIGUOUS_EVIDENCE'].includes(b.reason));
 if(formatBlocker)return {state:'technical_error',issue:{code:'DRAFT_EVIDENCE_SCHEMA',action},ready_for_construction:false,
  final_answer:'Исправьте форму записи привязок в сохранённом черновике и продолжите с той же ревизии.',
  continuation:{stop:'DRAFT_EVIDENCE_SCHEMA'}};
 const technical=result.error||result.compilation?.scenario?.issues?.length||stop==='SCENARIO_BLOCKED';
 if(technical||result.status==='failed')return {state:'technical_error',issue:result.error??result.compilation?.scenario?.issues?.[0]??
   result.continuation?.issue??{code:'PASSPORT_STEP_FAILED',action},ready_for_construction:false};
 if(questionStops.has(stop)){
  if(result.decision?.scope==='unknown'&&!(result.questions?.length)||result.remaining?.length&&
     result.remaining.every(row=>row?.decision==='unknown'))
   return {state:'source_insufficient',ready_for_construction:false,issue:{code:'UNDETERMINED_ON_SOURCE',action}};
  const questions=result.questions??(typeof result.question==='object'?[result.question]:[]);
  const text=result.user_message??result.question??result.continuation?.question??result.final_answer??result.issues?.find(i=>i.question)?.question;
  if(questions.length||result.remaining?.length||typeof text==='string'&&text.trim())return {state:'needs_clarification',ready_for_construction:false};
  return {state:'technical_error',issue:{code:'CLARIFICATION_CONTEXT_MISSING',action},ready_for_construction:false};
 }
 if(result.ready_for_construction===true)return {state:'verified'};
 if(['READING_ROWS','READING_REPAIR_ROW','READING_FRAME','READING_NOT_COMPLETE','READING_RECHECK_REQUIRED'].includes(result.status))
  return {state:'needs_reading',ready_for_construction:false,
   ...(!result.continuation&&{continuation:{tool:'tflex_passport_reading',arguments:{action:'next'}}})};
 if(/STALE|CONTEXT_CHANGED|CONTEXT_MISMATCH|REFRESH_CURRENT_REVISION|ALREADY_SAVED|ALREADY_APPLIED|CHECK_BUSY/u.test(result.status??''))
  return {state:'stopped_resumable',ready_for_construction:false};
 if(stop==='NO_CHECKABLE_READING')return {state:'source_insufficient',ready_for_construction:false,issue:{code:stop,action}};
 if(stop==='PASSPORT_BLOCKED')return {state:'source_insufficient',ready_for_construction:false,issue:result.continuation?.issue??{code:stop,action}};
 if(/(?:INVALID|MISMATCH|REJECTED|REQUIRED|NOT_FOUND|UNSUPPORTED|FAILED)/u.test(result.status??'')&&!result.continuation?.tool)
  return {state:'technical_error',issue:{code:result.status,action},ready_for_construction:false};
 return {state:'in_progress',ready_for_construction:false};
}

export function unsupportedRequirementFields(requirements){
 const allowed=['id','feature_id','description','expected_value','box'];
 if(!Array.isArray(requirements))return [];
 return requirements.flatMap((record,index)=>{
  const fields=Object.keys(record??{}).filter(key=>!allowed.includes(key));
  return fields.length?[{code:'PASSPORT_REQUIREMENT_SCHEMA',path:`passport.source_requirements[${index}]`,fields,allowed}]:[];
 });
}
