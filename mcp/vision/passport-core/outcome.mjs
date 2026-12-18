const questionStops=new Set(['HUMAN_DIMENSION_REQUIRED','HUMAN_DIMENSION_UNRESOLVED','HUMAN_REVIEW_REQUIRED',
 'SUPPORT_REVIEW_REQUIRED','READBACK_CONFLICT','BINDING_EVIDENCE_REQUIRED','PASSPORT_EVIDENCE_REQUIRED','DRAFT_BINDING_REVIEW_REQUIRED']);

export function passportOutcome(result,action){
 const stop=result.continuation?.stop??result.status;
 const formatBlocker=result.blockers?.length&&result.blockers.every(b=>['MISSING_LOCATOR','AMBIGUOUS_PARAMETER'].includes(b.reason));
 if(formatBlocker)return {state:'technical_error',issue:{code:'DRAFT_EVIDENCE_SCHEMA',action},ready_for_construction:false,
  final_answer:'Исправьте форму записи привязок в сохранённом черновике и продолжите с той же ревизии.',
  continuation:{stop:'DRAFT_EVIDENCE_SCHEMA'}};
 const technical=result.error||result.compilation?.scenario?.issues?.length||stop==='SCENARIO_BLOCKED';
 if(technical||result.status==='failed')return {state:'technical_error',issue:result.error??result.compilation?.scenario?.issues?.[0]??
   result.continuation?.issue??{code:'PASSPORT_STEP_FAILED',action},ready_for_construction:false};
 if(questionStops.has(stop)){
  const questions=result.questions??(typeof result.question==='object'?[result.question]:[]);
  const text=result.user_message??result.question??result.continuation?.question??result.final_answer??result.issues?.find(i=>i.question)?.question;
  if(questions.length||result.remaining?.length||typeof text==='string'&&text.trim())return {state:'needs_clarification',ready_for_construction:false};
  return {state:'technical_error',issue:{code:'CLARIFICATION_CONTEXT_MISSING',action},ready_for_construction:false};
 }
 if(result.ready_for_construction===true)return {state:'verified'};
 return {};
}

export function unsupportedRequirementFields(requirements){
 const allowed=['id','feature_id','description','expected_value','box'];
 if(!Array.isArray(requirements))return [];
 return requirements.flatMap((record,index)=>{
  const fields=Object.keys(record??{}).filter(key=>!allowed.includes(key));
  return fields.length?[{code:'PASSPORT_REQUIREMENT_SCHEMA',path:`passport.source_requirements[${index}]`,fields,allowed}]:[];
 });
}
