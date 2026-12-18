import {createHash} from 'node:crypto';
import {checkRevision} from './passport-core/v1.mjs';
import {passportScope} from './passport-context.mjs';
import {operatorActor} from './operator-provenance.mjs';
import {coverageWindow} from './coverage.mjs';
import {clip} from './regions.mjs';

function datumId(record,proposal){
 return createHash('sha256').update(JSON.stringify([record.drawing_id,record.source.sha256,proposal])).digest('hex').slice(0,32);
}

export function plateDatumCard(record,proposal,src,includeImage=true){
 const id=datumId(record,proposal),scope=passportScope(record);
 const prior=record.ocr.managed_reading?.datum_review;
 const answered=prior?.id===id&&prior.decision;
 const views=[proposal.view_id,proposal.second_view_id].map(id=>record.body.passport.views.find(v=>v.id===id));
 const sources=record.ocr.candidates.filter(c=>proposal.sources.includes(c.id));
 const fragments=includeImage?views.flatMap((v,i)=>{
  if(!v)return [];
  const ids=i?[proposal.sources[2]]:proposal.sources.filter((_,j)=>j!==2);
  const boxes=[v.box,...sources.filter(c=>ids.includes(c.id)).map(c=>c.box)];
  const box=clip(Math.min(...boxes.map(b=>b[0]))-12,Math.min(...boxes.map(b=>b[1]))-12,
   Math.max(...boxes.map(b=>b[0]+b[2]))+12,Math.max(...boxes.map(b=>b[1]+b[3]))+12,src);
  return [{purpose:'datum_review',question_id:id,view_id:v.id,...coverageWindow(src,box)}];
 }):[];
 const question={id,parameter:'coordinate_system',views:views.map(v=>v?.id),previous:proposal.previous,
  proposed:proposal.coordinate_system,coordinates:proposal.coordinates.map(p=>({axis:p.axis,from:p.from,expression:p.expression,value_mm:p.value_mm})),
  source_refs:proposal.sources,answer_choices:['Да','Нет','По чертежу не определить'],
  text:'По выносным и согласованным проекциям подтверждена расчётная база. Использовать центр прямоугольной заготовки, X вправо, Y вверх на основном виде и Z вдоль оси сквозного отверстия? Это выбор системы координат построения.'};
 return {status:answered?'DATUM_UNRESOLVED':'HUMAN_DIMENSION_REQUIRED',...(answered&&{state:'source_insufficient'}),ready_for_construction:false,question,answer_scope:scope,
  ...(answered&&{decision:prior.decision}),user_message:question.text,fragments,
  continuation:{tool:'tflex_passport_reading',arguments:{action:'answer_datum',...scope,question_id:id},required:['choice','operator_confirmed']}};
}

export async function answerPlateDatum(store,record,a,base,proposal){
 const fail=status=>({...base,status,ready_for_construction:false,fragments:[]});
 if(!checkRevision(passportScope(record),a).ok)return fail('DATUM_QUESTION_STALE');
 if(!proposal||datumId(record,proposal)!==a.question_id)return fail('DATUM_QUESTION_STALE');
 if(a.operator_confirmed!==true)return fail('OPERATOR_CONFIRMATION_REQUIRED');
 if(['value','unit','ref','datum','decision','observed_value'].some(k=>a[k]!==undefined))return fail('ANSWER_INVALID');
 const choice=({'да':'confirmed','нет':'declined','по чертежу не определить':'unknown'})[a.choice?.trim().toLowerCase()];
 if(!choice)return fail('CHOICE_INVALID');
 const session=record.ocr.managed_reading;
 if(session.datum_review?.id===a.question_id&&session.datum_review.decision?.choice===choice)
  return {...fail('DATUM_UNRESOLVED'),cached:true,decision:session.datum_review.decision};
 const decision={actor:operatorActor(),choice,question_id:a.question_id,revision:record.revision+1,source_sha256:record.source.sha256,
  ...(session.datum_review?.decision&&{previous_decision:session.datum_review.decision})};
 const readingSession={...session,datum_review:{id:a.question_id,proposal,decision}};
 if(choice!=='confirmed'){
  const saved=await store.addModelReadings(record.drawing_id,record.revision,[],{readingSession});
  return {...fail('DATUM_UNRESOLVED'),state:'source_insufficient',revision:saved.revision,decision};
 }
 const passport={...record.body.passport,engineering:{...record.body.passport.engineering,coordinate_system:proposal.coordinate_system}};
 const saved=await store.save({...record.body,passport,drawing_id:record.drawing_id,expected_revision:record.revision},undefined,{readingSession});
 return {...base,status:'DATUM_OPERATOR_CONFIRMED',revision:saved.revision,decision,ready_for_construction:false,fragments:[],
  continuation:{tool:'tflex_passport_reading',arguments:{action:'verify',revision:saved.revision,resume_token:session.token}}};
}
