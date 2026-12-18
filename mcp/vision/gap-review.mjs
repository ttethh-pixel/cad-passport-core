import {createHash} from 'node:crypto';
import {checkRevision} from './passport-core/v1.mjs';
import {passportScope} from './passport-context.mjs';
import {operatorActor,verifiedOperatorActor} from './operator-provenance.mjs';
import {completeRasterInventory} from './inventory-raster-review.mjs';
import {coverageWindow} from './coverage.mjs';

const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const allowed=new Set(['frame','title block','tolerance','tolerances','surface finish','material','drawing frame']);
const russianFields=new Map([['рамка','frame'],['основная надпись','title block'],['допуск','tolerance'],['допуски','tolerances'],
 ['шероховатость','surface finish'],['материал','material']]);
const scale=/^(?:the )?(?:second|side|edge|front|additional) view (?:is drawn at|has) (?:a )?different (?:scale|px\/mm) (?:than|from) (?:the )?(?:main|first) view(?:\s*\(~?\d+(?:[.,]\d+)?\s*(?:px\/mm|px for \d+(?:[.,]\d+)? mm)\s+vs\s+~?\d+(?:[.,]\d+)?\s*px\/mm\))?(?:[.;]\s*nominal \d+(?:[.,]\d+)? mm is taken from (?:the )?reading,? not from pixels)?\.?$/iu;
const russianScale=/^(?:второй|боковой|дополнительный) вид (?:имеет другой масштаб|выполнен в другом масштабе) (?:относительно|по сравнению с) (?:главного|основного|первого|главным|основным|первым) вид(?:а|ом)\.?$/iu;

// Unstructured old gaps can be cleared only if their complete text denotes a
// supported issue. Unknown or mixed statements are left for engineering review.
export function gapKind(text){
 if(typeof text!=='string')return;
 if(scale.test(text.trim())||russianScale.test(text.trim()))return {kind:'projection_scale'};
 const absent=/^no (.+) (?:is|are) (?:stated|specified|given) on (?:the )?(?:sheet|drawing)\.?$/iu.exec(text.trim());
 const russianAbsent=/^на (?:чертеже|листе) не (?:указаны|указан|указана|заданы) (.+?)\.?$/iu.exec(text.trim());
 if(!absent&&!russianAbsent)return;
 const fields=(absent??russianAbsent)[1].toLowerCase().split(/\s*,\s*|\s+(?:or|and|и|или)\s+/u)
  .map(s=>russianAbsent?russianFields.get(s.trim()):s.trim());
 if(fields.length&&fields.every(s=>allowed.has(s)))return {kind:'nominal_geometry',fields:[...new Set(fields)]};
}

function evidenceKey(record,verification){
 const inventory=completeRasterInventory(record),cross=verification?.cross_view;
 if(!inventory||cross?.verified!==true||cross.reason!=='TWO_VIEW_SUPPORTS'||
    !verification.issues?.every(i=>['GAP','GAPS','ASSUMPTIONS','INCOMPLETE_PASSPORT'].includes(i.code)))return;
 const [first,second]=[cross.match?.first,cross.match?.second];
 if(!first||!second||!Number.isFinite(first.px_per_mm)||!Number.isFinite(second.px_per_mm)||
    Math.abs(first.px_per_mm-second.px_per_mm)>.06*Math.max(first.px_per_mm,second.px_per_mm))return;
 return {key:digest([record.drawing_id,record.source.sha256,inventory]),scale:[first,second]};
}

export function gapReviewIssues(record){
 const reviews=(record.ocr?.managed_reading?.gap_reviews??[]).filter(r=>r.decision==='confirmed');
 if(!reviews.length)return [];
 const inventory=completeRasterInventory(record);
 const current=inventory&&digest([record.drawing_id,record.source.sha256,inventory]);
 return reviews.filter(r=>r.source_sha256!==record.source?.sha256||r.proof_key!==current||!verifiedOperatorActor(r.actor))
  .map(r=>({code:'GAP_REVIEW_STALE',question:r.original.question,kind:r.kind}));
}

export function gapReviewScope(record){
 if(gapReviewIssues(record).length)return;
 const confirmed=(record.ocr?.managed_reading?.gap_reviews??[]).filter(r=>r.kind==='nominal_geometry'&&r.decision==='confirmed');
 if(confirmed.length)return {kind:'nominal_geometry_only',unknown_fields:[...new Set(confirmed.flatMap(r=>r.unknown_fields??[]))]};
}

export function gapCards(record,verification,src,includeImage=true){
 const proof=evidenceKey(record,verification),scope=passportScope(record);
 const unresolved=record.body.passport.engineering?.unresolved??[];
 const cards=(record.body.passport.gaps??[]).map(gap=>{
  const type=gapKind(gap.question),unique=unresolved.filter(s=>s===gap.question).length===1&&
   record.body.passport.gaps.filter(g=>g.question===gap.question).length===1;
  const id=digest([record.drawing_id,record.source.sha256,gap]).slice(0,32);
  const result={id,original:gap,...type,answer_scope:scope,can_confirm:!!proof&&!!type&&unique,
   choices:['Да','Нет','По чертежу не определить'],question:type?.kind==='projection_scale'?
    'Снять только предположение о различии масштабов: физические опоры двух видов и независимый размер толщины согласованы?':
    type?.kind==='nominal_geometry'?'Подтвердить подготовку только номинальной 3D-геометрии, сохранив отсутствующие производственные сведения как неизвестные?':
    'Что именно отсутствует для подтверждения этого требования? Уточните исходник или признак; автоматическое закрытие недоступно.',
   continuation:{tool:'tflex_passport_reading',arguments:{action:'answer_gap',...scope,question_id:id},required:['choice','operator_confirmed']}};
  return result;
 });
 const fragments=includeImage?cards.map(c=>({question_id:c.id,purpose:'gap_review',...coverageWindow(src,c.original.box)})):[];
 return {status:cards.length?'PASSPORT_GAP_REVIEW_REQUIRED':'NO_GAP_REVIEW_REQUIRED',ready_for_construction:false,questions:cards,
  ...(proof&&{projection_scales:proof.scale}),fragments,answer_scope:scope};
}

export async function answerGapReview(store,record,a,base,verification,src){
 const fail=status=>({...base,status,ready_for_construction:false,fragments:[]});
 if(!checkRevision(passportScope(record),a).ok)return fail('GAP_QUESTION_STALE');
 if(a.operator_confirmed!==true)return fail('OPERATOR_CONFIRMATION_REQUIRED');
 const card=gapCards(record,verification,src,false).questions.find(c=>c.id===a.question_id);
 if(!card)return fail('GAP_QUESTION_STALE');
 const decision=({'да':'confirmed','нет':'declined','по чертежу не определить':'unknown'})[a.choice?.trim().toLowerCase()];
 if(!decision)return fail('CHOICE_INVALID');
 if(decision==='confirmed'&&!card.can_confirm)return fail('GAP_PROOF_REQUIRED');
 const session=record.ocr.managed_reading,prior=session.gap_reviews??[];
 if(prior.findLast(r=>r.question_id===card.id)?.decision===decision)return {...fail('GAP_REVIEW_RECORDED'),cached:true};
 const proof=evidenceKey(record,verification);
 const review={question_id:card.id,original:card.original,kind:card.kind,decision,actor:operatorActor(),source_sha256:record.source.sha256,
  ...(proof&&{proof_key:proof.key,projection_scales:proof.scale}),...(card.fields&&{unknown_fields:card.fields}),checked_revision:record.revision};
 const readingSession={...session,gap_reviews:[...prior,review]};
 if(decision!=='confirmed'){
  const saved=await store.addModelReadings(record.drawing_id,record.revision,[],{readingSession});
  return {...fail('GAP_REVIEW_RECORDED'),revision:saved.revision,decision};
 }
 const passport=record.body.passport;
 const updated={...passport,gaps:passport.gaps.filter(g=>g!==card.original),engineering:{...passport.engineering,
  unresolved:passport.engineering.unresolved.filter(t=>t!==card.original.question)}};
 const saved=await store.save({...record.body,passport:updated,drawing_id:record.drawing_id,expected_revision:record.revision},undefined,{readingSession});
 return {...fail('GAP_REVIEW_RECORDED'),revision:saved.revision,decision,review,
  continuation:{tool:'tflex_passport_reading',arguments:{action:'verify',revision:saved.revision,resume_token:session.token}}};
}
