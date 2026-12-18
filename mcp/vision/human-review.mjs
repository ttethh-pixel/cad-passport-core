import {choices,decode,annotate} from './choice-labels.mjs';
import {review} from '../vision-sweep.mjs';
import path from 'node:path';
import {writeFile,readFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {isDeepStrictEqual} from 'node:util';
import {readingSelection} from '../reading-source.mjs';
import {clip,valid,center,contains} from './regions.mjs';
import {catalogue} from './shape.mjs';
import {checkClarification,checkRevision} from './passport-core/v1.mjs';
import {passportScope} from './passport-context.mjs';
import {parseMark} from './passport-core/observations.mjs';
import {operatorActor} from './operator-provenance.mjs';

export const targets={
 thickness:'полная толщина между верхней и нижней плоскостями',
 inner:'диаметр центрального отверстия между противоположными кромками',
 outer:'наружный диаметр между противоположными кромками детали',
 diameter:'диаметр одного отверстия между противоположными кромками',
 pcd:'диаметр окружности центров отверстий',
 count:'число отверстий в группе',
 x:'габарит по X между крайними поверхностями',
 y:'габарит по Y между крайними поверхностями',
 cx:'расстояние по X от базовой поверхности до оси отверстия',
 cy:'расстояние по Y от базовой поверхности до оси отверстия',
 length:'полная длина между крайними торцами'
};
function target(r,key){
 for(const op of r.body.passport.engineering?.construction??[]){
  if(op.type==='block'&&op.size?.includes(key))return ['x','y','thickness'][op.size.indexOf(key)];
  if(op.type==='ring'&&op.height===key)return 'thickness';
  if(op.type==='ring'&&op.diameter===key)return 'outer';
  for(const k of ['inner','diameter','pcd','count'])if(op[k]===key)return k;
  if(op.center?.includes(key))return ['cx','cy'][op.center.indexOf(key)];
  if(op.type==='revolved'&&op.stations?.at(-1)?.[0]===key)return 'length';
 }
}
const getParam=(r,key)=>{
 const [id,k]=key.split('.');
 return r.body.features.find(f=>f.id===id)?.parameters?.[k];
};
function active(r){
 const s=r.ocr?.managed_reading;
 return (s?.questions??(s?.human?[s.human]:[])).filter(item=>!item.resolved||item.reading_selection&&
  !readingSelection(r,s.reading_selections?.find(choice=>choice.question_id===item.id)));
}
export function unresolved(r){
 return active(r)[0]??null;
}
// Do not invalidate a question for a new revision, a note or an unrelated feature.
export function evidenceKey(r,q){
 const feature=r.body.features.find(f=>f.id===q.parameter.split('.')[0]);
 const p=getParam(r,q.parameter);
 const ids=new Set([...(q.operator_review?.scale_sources??[]),...q.options.map(o=>o.id),...(p?.candidate_ids??[])]);
 const views=r.body.passport.views.filter(v=>v.reviewed&&(!feature||feature.view_ids.includes(v.id)));
 const candidates=r.ocr.candidates.filter(c=>ids.has(c.id)||(['size','location'].includes(c.role)&&
   (views.some(v=>contains(v.box,center(c.box)))||contains(q.box,center(c.box)))))
  .map(c=>[c.id,c.text,c.kind,c.role,c.box,r.body.ignored_ids?.includes(c.id)]).sort();
 // Track use sites, not unrelated values of the same feature.
 const ir=r.body.passport.engineering;
 const roles=[];
 function collect(value,path,op){
  if(Array.isArray(value)){
   for(const [i,v] of value.entries())collect(v,[...path,i,typeof value[0]==='string'&&['sum','sub','axis+','axis-','half','neg','min','max'].includes(value[0])?value[0]:null],op);
  }else if(value===q.parameter)roles.push([op.feature_id,op.type,op.axis??'Z',op.entry,op.through,path]);
 }
 for(const op of ir?.construction??[])for(const key of Object.keys(op).sort())collect(op[key],[key],op);
 const frames=(ir?.frames??[]).filter(f=>views.some(v=>v.id===f.view_id)).map(f=>[f.view_id,f.axes,f.px_per_mm,f.origin_px]);
 const zone=r.ocr.managed_reading?.coverage?.zones?.find(z=>z.view_id===q.view_id);
 const operatorView=q.operator_review&&[zone?.id,zone?.status,zone?.box,zone?.raw_box];
 const evidence=[...(operatorView?[operatorView]:[]),roles,frames,r.source.sha256,q.parameter,q.box,q.unit,views.map(v=>[v.id,v.kind,v.box]).sort(),
   candidates,p?.status,p?.value,p?.unit,p?.source_ref,p?.source_box,p?.candidate_ids];
 return createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
}
export function cachedQuestion(r){
 const q=unresolved(r);
 return q&&active(r).every(item=>item.evidence_key===evidenceKey(r,item))?q:null;
}
export function operatorBindingReviews(r,conflicts,items){
 return active(r).flatMap(q=>{
  const decision=q.decisions.at(-1),original=q.operator_review;
  if(!original||!decision)return [];
  const base={question_id:q.id,parameter:q.parameter,ref:original.ref,view_id:q.view_id,
   revision:r.revision,review_only:true};
  const conflict=conflicts.find(c=>c.ref===original.ref);
  const supportKeys=['view_id','axis','source_box','datum_endpoint_px','centre_endpoint_px','extensions','scale_sources'];
  if(q.evidence_key!==evidenceKey(r,q)||!conflict||supportKeys.some(key=>!isDeepStrictEqual(conflict[key],original[key])))
   return [{...base,status:'SUPPORT_REVIEW_REQUIRED'}];
  if(decision.scope==='unknown')return [{...base,status:'OPERATOR_UNDETERMINED'}];
  if(decision.value===undefined)return [{...base,status:'OPERATOR_VALUE_REQUIRED'}];
  const mark=items.find(m=>m.ref===conflict.ref&&m.kind==='linear'&&m.field==='value'&&m.unit===decision.unit);
  if(decision.ref!==conflict.ref||!mark||!Number.isFinite(conflict.px_per_mm)||conflict.px_per_mm<=0)
   return [{...base,status:'SUPPORT_REVIEW_REQUIRED'}];
  const reading={catalogue_value:mark.value,observed_value:decision.value,unit:mark.unit};
  const axis=conflict.axis==='x'?0:1;
  const length=Math.abs(conflict.datum_endpoint_px[axis]-conflict.centre_endpoint_px[axis]);
  if(Math.abs(length-decision.value*conflict.px_per_mm)>Math.max(5,.08*length))
   return [{...base,...reading,status:'OBSERVATION_SUPPORT_MISMATCH'}];
  const coverage=r.ocr.managed_reading?.coverage;
  const labels=coverage?.labels?.filter(label=>isDeepStrictEqual(label.box,mark.box))??[];
  return [{...base,...reading,status:'SOURCE_READING_CONFLICT',proposed_source:{
   ref:mark.ref,field:mark.field,source_box:mark.box,view_id:conflict.view_id,axis:conflict.axis,
   ...(labels.length===1&&{label_id:labels[0].id}),
   datum_endpoint_px:conflict.datum_endpoint_px,centre_endpoint_px:conflict.centre_endpoint_px,
   extensions:conflict.extensions,scale_sources:conflict.scale_sources,px_per_mm:conflict.px_per_mm,
  }}];
 });
}
export async function selectReading(store,r,a,base,recheck,checkSource){
 const session=r.ocr.managed_reading;
 const fail=(status)=>({...base,status,fragments:[]});
 if(a.drawing_id!==r.drawing_id||a.source_sha256!==r.source.sha256||a.revision!==r.revision)
  return fail('READING_SELECTION_STALE');
 const q=session.questions?.find(q=>q.id===a.question_id&&q.drawing_id===r.drawing_id&&q.source_sha256===r.source.sha256);
 const proof=q?.operator_review;
 if(!proof||a.ref!==proof.ref)return fail('ANSWER_SUPPORT_MISMATCH');
 const prior=session.reading_selections?.find(x=>x.question_id===q.id);
 if(prior){
  if(a.label_id!==prior.label_id)return fail('ANSWER_SUPPORT_MISMATCH');
  const valid=readingSelection(r,prior);
  if(!valid)return fail('SUPPORT_REVIEW_REQUIRED');
  await checkSource?.();
  return {...fail('READING_SELECTED'),candidate_id:valid.candidate.id,cached:true};
 }
 const decision=q.decisions.at(-1);
 if(!decision||decision.scope!=='source_observation'||decision.confirmation!=='operator_reported'||
    decision.ref!==proof.ref||!Number.isFinite(decision.value)||decision.unit!=='mm')
  return fail('OPERATOR_READING_REQUIRED');
 const coverage=session.coverage;
 if(!coverage?.complete)return fail('SUPPORT_REVIEW_REQUIRED');
 const detail=coverage.responses?.[a.label_id];
 if(!detail?.review_only||detail.question_id!==q.id||detail.source_ref!==proof.ref||
    detail.source_sha256!==r.source.sha256||detail.view_id!==proof.view_id||
    !isDeepStrictEqual(detail.box,proof.source_box))
  return fail('INDEPENDENT_READING_REQUIRED');
 const rawAtBox=r.ocr.candidates.filter(c=>isDeepStrictEqual(c.box,detail.box));
 const original=rawAtBox[0];
 if(rawAtBox.length!==1||original.id!==proof.ref||original.kind!==detail.kind||
    original.role!==detail.role||!['size','location'].includes(detail.role)||detail.kind!=='linear')
  return fail('READING_SOURCES_CONFLICT');
 const plain=/^[0-9]+(?:[.,][0-9]+)?(?:[ ]*(?:mm|мм))?$/iu;
 if(!plain.test(detail.text)||Number.parseFloat(detail.text.replace(',','.'))!==decision.value)
  return fail('READING_SOURCES_CONFLICT');
 const {reading_conflicts=[],items}=await recheck();
 const reviews=operatorBindingReviews(r,reading_conflicts,items);
 const check=reviews.find(review=>review.question_id===q.id);
 if(check?.status!=='SOURCE_READING_CONFLICT'||check.proposed_source.label_id!==a.label_id)
  return fail('SUPPORT_REVIEW_REQUIRED');
 const zone=coverage.zones.find(z=>z.view_id===proof.view_id&&z.status==='read');
 const candidate={id:'reading-'+q.id,text:detail.text,kind:detail.kind,role:detail.role,
  box:detail.box,source:'reconciled_observation',supersedes:original.id};
 const selection={question_id:q.id,label_id:a.label_id,source_sha256:r.source.sha256,view_id:proof.view_id,
  view_box:zone?.raw_box,original,candidate,checked_revision:r.revision,selected_revision:r.revision+1,
  support:check.proposed_source,scale_readings:proof.scale_sources.map(id=>r.ocr.candidates.find(c=>c.id===id)),
  sources:{operator:decision,addressed_readback:detail}};
 const body={...r.body,candidate_ids:[...r.body.candidate_ids,candidate.id]};
 const readingSession={...session,reading_selections:[...(session.reading_selections??[]),selection],
  questions:session.questions.map(x=>x===q?{...x,resolved:true,reading_selection:candidate.id}:x)};
 if(!readingSelection({...r,body,ocr:{...r.ocr,managed_reading:readingSession}},selection))
  return fail('SUPPORT_REVIEW_REQUIRED');
 try{
  const saved=await store.save({...body,drawing_id:r.drawing_id,expected_revision:r.revision},undefined,{readingSession});
  return {...fail('READING_SELECTED'),revision:saved.revision,candidate_id:candidate.id,source_ref:original.id,cached:false,
   instruction:'Чтение выбрано для справочника. Перезапроси catalogue, проверь привязку в черновике и выполни verify.'};
 }catch(error){
  if(error.code==='PASSPORT_REVISION_MISMATCH'||/^Passport revision changed/i.test(error.message))return fail('READING_SELECTION_STALE');
  throw error;
 }
}

export function hold(q){
 return {status:'HUMAN_DIMENSION_UNRESOLVED',ready_for_construction:false,fragments:[],cached:true,
   issues:[{code:'HUMAN_DIMENSION_UNRESOLVED',question_id:q.id,parameter:q.parameter,question:q.text,area:q.fallback}],
   decision:q.decisions.at(-1),attempts:q.attempts};
}
function makeQuestion(r,issue,a,src){
 const early=!issue;
 const kind=early?a.target:target(r,issue.parameter);
 const parameter=early?'draft.'+kind:issue.parameter;
 const p=getParam(r,parameter);
 const label=Object.hasOwn(targets,kind)?targets[kind]:p?.locator;
 if(!label||early&&r.body.passport.engineering)return;
 const ids=early?(a.candidate_ids??[]):issue.candidates.map(c=>c.id);
 if(!Array.isArray(ids)||ids.length>8||new Set(ids).size!==ids.length)return;
 const marks=catalogue(r);
 const boxes=[],options=[];
 for(const id of ids){
  const c=r.ocr.candidates.find(x=>x.id===id);
  if(!c||r.body.ignored_ids?.includes(id))return;
  boxes.push(valid(c.box,src));
  const field=kind==='pcd'?'pcd':kind==='count'?'count':'value';
  const mark=marks.find(m=>m.candidate_id===id&&m.field===field);
  const anchors_px=issue?.candidates.find(candidate=>candidate.id===id)?.anchors_px;
  options.push({id,box:c.box,text:c.text,ref:mark?.ref,value:mark?.value,unit:mark?.unit,...(anchors_px?.length===2&&{anchors_px})});
 }
 const views=r.body.passport.views.filter(v=>v.reviewed&&issue?.views.includes(v.id));
 const idsInView=new Set(issue?.candidates.map(c=>c.view_id).filter(Boolean));
 const view=views.find(v=>idsInView.has(v.id)&&boxes.every(b=>contains(v.box,center(b))))??
  (views.length===1?views[0]:undefined);
 if(view)boxes.push(valid(view.box,src));
 else if(a.view_box)boxes.push(valid(a.view_box,src));
 else if(!boxes.length&&views.length)boxes.push(...views.map(v=>valid(v.box,src)));
 if(!boxes.length)return;
 for(const c of issue?.candidates??[])for(const [x,y] of c.anchors_px??[])
  if(x>=0&&y>=0&&x<src.width&&y<src.height)boxes.push([x,y,1,1]);
 const left=Math.min(...boxes.map(b=>b[0])),top=Math.min(...boxes.map(b=>b[1]));
 const right=Math.max(...boxes.map(b=>b[0]+b[2])),bottom=Math.max(...boxes.map(b=>b[1]+b[3]));
 const dx=src.width*(view?.035:.10),dy=src.height*(view?.045:.105);
 const box=clip(left-dx,top-dy,right+dx,bottom+dy,src);
 const [x,y]=center(box);
 const area=(y<src.height*.4?'вверху':y>src.height*.6?'внизу':'в середине')+' '+(x<src.width*.33?'слева':x>src.width*.67?'справа':'по центру');
 const title=({'TOP VIEW':'вид сверху','FRONT VIEW':'вид спереди','END VIEW':'вид с торца','AXIAL SECTION':'осевой разрез'})[view?.label];
 const viewText=view?(title??'вид')+' '+view.id:'предполагаемый вид '+area;
 const unit=kind==='count'?'pcs':p?.unit==='мм'?'mm':p?.unit??'mm';
 const vals=[...new Set(options.filter(o=>o.value!==undefined&&o.unit===unit).map(o=>o.value))];
 const suffix=unit==='mm'?'мм':unit==='pcs'?'шт.':unit;
 const choices=vals.length>1?' — '+vals.join(' или ')+' '+suffix:', '+suffix;
 const subject=kind==='thickness'?'Какова полная толщина между верхней и нижней плоскостями':
  kind==='inner'?'Какой диаметр у центрального отверстия между противоположными кромками':
  'Какая надпись задаёт параметр «'+label+'»';
 const text=viewText[0].toUpperCase()+viewText.slice(1)+'. '+subject+choices+'?';
 const fallback='Лист '+src.width+'×'+src.height+' px, от левого верхнего угла, область x='+box[0]+', y='+box[1]+', ширина '+box[2]+', высота '+box[3]+'. '+
  options.map(o=>o.id+' «'+o.text+'» ('+o.box.slice(0,2).join(', ')+')').join(', ');
 return {id:randomUUID(),drawing_id:r.drawing_id,source_sha256:r.source.sha256,source_revision:r.revision,
  issued_revision:r.revision+1,parameter,kind,unit,view_id:view?.id??null,view_ids:issue?.views??[],view_description:viewText,
  view_box:view?.box??a.view_box,box,options,text,fallback,reason:issue?.reason??'DRAFT_UNBOUND',decisions:[]};
}
async function display(store,q,src,base,images=true){
 const original=q,options=choices(q);
 const legend=options.map(o=>o.letter+' — «'+o.text+'» ['+o.id+', x='+o.box[0]+', y='+o.box[1]+']').join(' · ');
 const multi=!q.operator_review&&options.some((o,i)=>options.slice(i+1).some(p=>p.value===o.value));
 q={...q,choices:options,answer_revision:base.revision,
    fallback:(legend?legend+'. '+(q.support_review?'':('Ответьте буквой. '+(multi?'Одинаковые наблюдения можно отметить несколькими буквами. ':''))):'')+q.fallback};
 let image_path;
 const fragments=[];
 if(images){
  const [x,y,width,height]=valid(q.box,src);
  if(width*height<=4000000){
   const img=new PNG({width,height});
   PNG.bitblt(src,img,x,y,width,height,0,0);
   if(options.length&&!annotate(img,q))return display(store,original,src,base,false);
   const bytes=PNG.sync.write(img);
   fragments.push({question_id:q.id,box:q.box,png:bytes.toString('base64')});
   if(/^[a-f0-9-]{36}$/.test(q.id)){
    const file=path.join(store.directory(base.drawing_id),'question-'+q.id+'-labels.png');
    try{await writeFile(file,bytes,{flag:'wx'});image_path=file}
    catch(e){
     if(e.code==='EEXIST'&&await readFile(file).then(b=>b.equals(bytes),()=>false))image_path=file;
    }
   }
  }
 }
 const binding=q.support_review?.binding, reading=q.support_review?.type==='reading';
 const answer_choices=q.support_review?(reading?['По чертежу не определить']:[binding?'А':'Да','Нет','По чертежу не определить']):undefined;
 return {...base,status:'HUMAN_DIMENSION_REQUIRED',ready_for_construction:false,question:{...q,...(answer_choices&&{answer_choices}),
  ...(reading&&{answer_format:'literal_or_unknown'})},image_path,
  user_message:q.text+(reading?' Перепишите надпись целиком или ответьте «По чертежу не определить». ':
   answer_choices?' Ответьте «'+answer_choices[0]+'», «Нет» или «По чертежу не определить». ':
   q.operator_review?' Ответьте буквой, при возможности сообщите прочитанное число. Допустимо «По чертежу не определить». ':' Можно указать другую надпись или ответить «По чертежу не определить». ')+q.fallback,
  instruction:'Покажи человеку вырезку, если интерфейс позволяет, и задай один вопрос. При отсутствии изображения передай координаты. Дождись ответа. Не отвечай за человека.',fragments};
}
async function packet(store,r,src,base,images,cached){
 const pending=active(r),open=pending.filter(q=>!q.decisions.length);
 if(!open.length)return {...base,...hold(pending[0]),remaining:pending.map(q=>q.parameter)};
 const parts=[];
 for(const q of open)parts.push(await display(store,q,src,base,images));
 const groups={};
 for(const q of open){
  const reason=q.cross_view?.reason==='NO_SECOND_REVIEWED_VIEW'?q.cross_view.reason:q.reason;
  (groups[reason]??=[]).push(q.id);
 }
 return {...parts[0],phase:'human_review',cached,groups,
  questions:parts.map(p=>({...p.question,image_path:p.image_path})),
  answer_scope:{drawing_id:r.drawing_id,source_sha256:r.source.sha256,revision:r.revision},
  fragments:parts.flatMap(p=>p.fragments),user_message:parts.map(p=>p.user_message).join('\n'),
  instruction:open.length===1&&open[0].operator_review
   ?'Покажи оператору одну вырезку и вопрос. После его ответа вызови answer_dimension с question_id, текущей revision, choice и operator_confirmed=true только после явного ответа человека. В observed_value передавай число только со слов оператора.'
   :'Покажи весь пакет один раз. По каждому пункту приложи свою вырезку либо координаты. Полученные ответы передай в answer_dimensions с answer_scope, operator_confirmed=true и answers по ID. Для answer_format=literal_or_unknown в choice передай дословную надпись со слов человека или «По чертежу не определить».'};
}

export function unboundSources(r,issues){
 const marks=catalogue(r);
 return [...new Set(issues.filter(issue=>issue.code==='UNBOUND').flatMap(issue=>issue.items??[]))]
  .filter(id=>marks.some(mark=>mark.ref===id&&mark.unit==='mm'&&mark.field==='value'));
}

export async function openSupportQuestions(store,r,refs,evidence,src,base,images,bindings=[],readingRows=[],targets=[]){
 const fail=status=>({...base,status,ready_for_construction:false,fragments:[]});
 if(!Array.isArray(refs)||!refs.length&&!readingRows.length||refs.length>64||new Set(refs).size!==refs.length)return fail('QUESTION_CONTEXT_REQUIRED');
 const catalog=catalogue(r);
 const marks=refs.map(ref=>catalog.find(m=>m.ref===ref&&m.candidate_id===ref&&m.field==='value'&&m.unit==='mm'));
 if(marks.some(m=>!m))return fail('QUESTION_SOURCE_NOT_FOUND');
 try{for(const mark of marks)valid(mark.box,src);}
 catch{return fail('QUESTION_SOURCE_BOX_INVALID');}
 const session=r.ocr.managed_reading??{token:r.drawing_id+'/'+randomUUID(),phase:'human_review',queue:[],retry:[],binding_attempts:[],source_questions_only:true};
 const before=session.questions??[];
 const next=marks.flatMap(mark=>{
  const parameter='draft.support.'+mark.ref;
  const binding=bindings.find(row=>row.support.ref===mark.ref);
  const parameters=targets.filter(row=>row.ref===mark.ref).map(({parameter,reason,views})=>({parameter,reason,views})).sort((a,b)=>a.parameter.localeCompare(b.parameter));
  const current=before.find(q=>q.parameter===parameter&&q.evidence_key===evidenceKey(r,q)&&
   (!q.resolved||isDeepStrictEqual(q.support_review.binding,binding)));
  if(current&&isDeepStrictEqual(current.support_review.binding,binding)&&
     (!parameters.length||isDeepStrictEqual(current.support_review.parameters,parameters)))return [];
  const options=(evidence.support_options??[]).filter(o=>o.ref===mark.ref);
  const views=[...new Set(options.map(o=>o.view_id).filter(Boolean))];
  const readback=Object.values(session.coverage?.addressed_readbacks??{}).flatMap(rows=>rows.slice(-1))
   .find(row=>row.ref===mark.ref&&row.source_sha256===r.source.sha256&&row.original===mark.text);
  const known=session.coverage?.labels??[];
  const exact=known.filter(row=>isDeepStrictEqual(row.box,mark.box));
  const label=(readback&&known.find(row=>row.id===readback.label_id))??(exact.length===1?exact[0]:undefined);
  const [x,y,w,h]=mark.box,pad=Math.max(80,Math.min(260,Math.max(w,h)*3));
  const points=binding?[...binding.support.anchors_px,...binding.support.outer_support.contacts]:
   [...(label?.anchors??[]),...options.flatMap(option=>[...(option.anchors_px??[]),...(option.outer_support?.contacts??[])])];
  const [cx,cy]=center(mark.box);
  const nearby=(evidence.views??[]).map(view=>{
   const [u,v,width,height]=view.box;
   return {view,gap:Math.hypot(Math.max(u-cx,0,cx-u-width),Math.max(v-cy,0,cy-v-height))};
  }).filter(row=>row.gap<=pad).sort((a,b)=>a.gap-b.gap);
  const region=nearby.length&&(nearby.length===1||nearby[1].gap-nearby[0].gap>pad/4)&&
   nearby[0].view.box[2]*nearby[0].view.box[3]<=4000000?nearby[0].view:undefined;
  let context=label?.context??clip(x-pad,y-pad,x+w+pad,y+h+pad,src);
  if(region&&!points.length){
   const [u,v,width,height]=region.box;
   context=clip(Math.min(context[0],u)-20,Math.min(context[1],v)-20,
    Math.max(context[0]+context[2],u+width)+20,Math.max(context[1]+context[3],v+height)+20,src);
  }
  const box=points.length?clip(Math.min(context[0],...points.map(p=>p[0]-40)),Math.min(context[1],...points.map(p=>p[1]-40)),
   Math.max(context[0]+context[2],...points.map(p=>p[0]+40)),Math.max(context[1]+context[3],...points.map(p=>p[1]+40)),src):context;
  const quantity=catalog.find(m=>m.ref===mark.ref+'.count')?.value;
  const view_id=binding?.support.view_id??(views.length===1?views[0]:readback?.view_id??null);
  const location=view_id?'Вид '+view_id+'. ':region?'Область '+region.id+' (кандидат вида). ':'Вид выноски не установлен однозначно. ';
  const targetText=parameters.length?'Параметры: '+parameters.map(p=>p.parameter+' ('+p.reason+')').join(', ')+'. ':'';
  const text=targetText+(binding?`А — вид ${binding.support.view_id}, полный размер по ${binding.support.axis} между двумя отмеченными наружными кромками. Выноска «${mark.text}» относится к этой паре?`:
   location+
   (mark.kind==='diameter'&&quantity>1?`Видна ли на вырезке связь выноски «${mark.text}» с группой из ${quantity} отверстий?`:
    `Видна ли связь надписи «${mark.text}» с обеими кромками, поверхностями или осями? Нужна проверка этих двух опор.`));
  const source={ref:mark.ref,raw:mark.text,quantity,box:mark.box,view_id,label_id:label?.id,
   geometry:binding?'catalogue_pair':'unverified',candidates:options,...(parameters.length&&{parameters}),
   ...(label&&{anchors_px:label.anchors,extension_ids:label.extensions}),...(binding&&{binding})};
  const q={id:randomUUID(),drawing_id:r.drawing_id,source_sha256:r.source.sha256,source_revision:r.revision,
   issued_revision:r.revision+1,parameter,kind:mark.kind,unit:mark.unit,view_id,view_ids:views,
   box,options:[{id:mark.candidate_id,ref:mark.ref,text:mark.text,box:mark.box,value:mark.value,unit:mark.unit,
    ...(points.length&&{anchors_px:points})}],
   text,fallback:`Выноска ${mark.ref}, рамка [${mark.box.join(', ')}], вырезка [${box.join(', ')}].`+
    (binding?` Пара ${binding.support.extension_ids.join(' / ')}, точки кромок ${JSON.stringify(binding.support.outer_support.contacts)}.`:
     points.length?` Кандидаты опор на исходнике: ${JSON.stringify(points)}. Принадлежность геометрии пока не подтверждена.`:' Опоры пока не установлены.'),
   reason:'SUPPORT_NOT_ESTABLISHED',support_review:source,decisions:[]};
  q.evidence_key=evidenceKey(r,q);
  return [q];
 });
 for(const row of readingRows){
  const parameter='draft.reading.'+row.label_id;
  if(before.some(q=>q.parameter===parameter&&q.support_review?.reading_key===row.key&&q.evidence_key===evidenceKey(r,q)))continue;
  const box=valid(row.context,src);
  const original=row.original;
  const q={id:randomUUID(),drawing_id:r.drawing_id,source_sha256:r.source.sha256,source_revision:r.revision,
   issued_revision:r.revision+1,parameter,kind:'reading',unit:'mm',box,view_id:null,view_ids:[],
   options:original?[{id:original.id,ref:original.id,text:original.text,box:original.box}]:[],
   text:`Надпись ${row.label_id}: первичное чтение «${original?.text??'нет'}», досверка «${row.literal}». Что буквально написано на исходнике?`,
   fallback:`Рамка [${row.box.join(', ')}], вырезка [${box.join(', ')}].`,reason:row.reason,
   support_review:{type:'reading',reading_key:row.key,ref:original?.id,raw:original?.text??null,observed:row.literal,
    normalization:row.normalization,geometry:'unverified',label_id:row.label_id,box:row.box},decisions:[]};
  q.evidence_key=evidenceKey(r,q);next.push(q);
 }
 if(!next.length){
  if(!active(r).some(q=>q.support_review))return fail('SUPPORT_ALREADY_APPLIED');
  return showSupportQuestions(store,r,src,base,images);
 }
 const changed=new Set(next.map(q=>q.parameter));
 const readingSession={...session,questions:[...before.filter(q=>!changed.has(q.parameter)||q.resolved),...next],
  history:[...(session.history??[]),...before.filter(q=>changed.has(q.parameter)&&!q.resolved)]};
 try{
  const saved=await store.addModelReadings(r.drawing_id,r.revision,[],{readingSession});
  const latest=await store.get(r.drawing_id);
  if(latest.revision!==saved.revision)return fail('QUESTION_STALE');
  return showSupportQuestions(store,latest,src,{...base,revision:saved.revision,resume_token:session.token},images,false);
 }catch(error){
  if(error.code==='PASSPORT_REVISION_MISMATCH'||/^Passport revision changed/.test(error.message))return fail('QUESTION_STALE');
  throw error;
 }
}

export async function showSupportQuestions(store,r,src,base,images,cached=true){
 const session=r.ocr.managed_reading;
 const pending=active(r).filter(q=>q.support_review);
 if(!pending.length)return {...base,status:'QUESTION_CONTEXT_REQUIRED',fragments:[]};
 const stale=pending.filter(q=>q.evidence_key!==evidenceKey(r,q));
 if(stale.length)return {...base,status:'QUESTION_STALE',fragments:[],ready_for_construction:false,
  continuation:stale.some(q=>q.support_review.type==='reading')?{action:'verify',...passportScope(r),resume_token:session.token}:
   {action:'ask_support',...passportScope(r),candidate_ids:stale.map(q=>q.support_review.ref)}};
 return packet(store,r,src,{...base,resume_token:session.token},images,cached);
}

export async function answerDimensionBatch(store,r,a,base,{answer,verify}){
 const fail=(status,details={})=>({...base,status,fragments:[],ready_for_construction:false,...details});
 const scope=passportScope(r);
 if(!checkRevision(scope,a).ok)return fail('QUESTION_BATCH_STALE');
 if(a.operator_confirmed!==true)return fail('OPERATOR_CONFIRMATION_REQUIRED');
 const rows=a.answers;
 const fields=['question_id','choice','decision','ref','value','unit','observed_value'];
 if(!Array.isArray(rows)||!rows.length||rows.length>16||rows.some(row=>!row||typeof row.question_id!=='string'||
    Object.keys(row).some(field=>!fields.includes(field)))||new Set(rows.map(row=>row.question_id)).size!==rows.length)
  return fail('QUESTION_BATCH_INVALID');
 const questions=new Map([...active(r),...(r.ocr.managed_reading.questions??[]).filter(q=>q.resolved&&q.support_review)]
  .map(q=>[q.id,q]));
 if(rows.some(row=>{
  const q=questions.get(row.question_id);
  return !checkClarification(scope,{...a,question_id:row.question_id},q,q&&evidenceKey(r,q)).ok;
 }))return fail('QUESTION_BATCH_STALE');
 let revision=r.revision;
 const accepted=[],errors=[];
 for(const item of rows){
  const current=await store.get(r.drawing_id);
  if(current.revision!==revision||current.source.sha256!==r.source.sha256)
   return fail('QUESTION_BATCH_STALE',{revision:current.revision,accepted,errors});
  const {question_id,choice,decision,ref,value,unit,observed_value}=item;
  const result=await answer({question_id,choice,decision,ref,value,unit,observed_value,
   revision,drawing_id:r.drawing_id,source_sha256:r.source.sha256,operator_confirmed:true});
  if(['HUMAN_DECISION_RECORDED','BINDING_VALIDATED','HUMAN_DIMENSION_UNRESOLVED'].includes(result.status)){
   revision=result.revision;
   accepted.push({question_id,parameter:questions.get(question_id).parameter,status:result.status,
    ...(result.decision&&{decision:result.decision.scope})});
  }else errors.push({question_id,reason:result.status});
 }
 const current=await store.get(r.drawing_id);
 if(current.revision!==revision)return fail('QUESTION_BATCH_STALE',{revision:current.revision,accepted,errors});
 const remaining=active(current).map(q=>({question_id:q.id,parameter:q.parameter,decision:q.decisions.at(-1)?.scope}));
 if(!remaining.length&&accepted.some(row=>row.status==='BINDING_VALIDATED')){
  const checked=await verify(revision);
  return {...base,...checked,status:checked.ready_for_construction?'ANSWERS_VERIFIED':'ANSWERS_RECHECKED',
   revision,accepted,errors,remaining,fragments:[]};
 }
 return fail(accepted.length?'ANSWERS_SAVED':'QUESTION_BATCH_REJECTED',{revision,accepted,errors,remaining,
  continuation:{stop:'HUMAN_DIMENSION_UNRESOLVED'}});
}
// An operator may identify the reading on the marked supports. This is an
// observation on the draft, not a new nominal or a verified CAD binding.
export async function operatorReadingQuestion(store,r,conflict,src,base,includeImage){
 const session=r.ocr.managed_reading;
 const existing=active(r);
 const current=existing.find(q=>q.operator_review?.ref===conflict.ref&&q.evidence_key===evidenceKey(r,q));
 if(current)return packet(store,{...r,ocr:{...r.ocr,managed_reading:{...session,questions:[current]}}},src,base,includeImage,true);
 const ids=[conflict.ref,...conflict.near_tip_refs].slice(0,8);
 const items=catalogue(r);
 const options=ids.flatMap((id,i)=>{
  const reading=r.ocr.candidates.find(c=>c.id===id);
  const mark=items.find(e=>e.ref===id&&e.unit==='mm');
  if(!reading||!mark||!contains(conflict.crop,center(reading.box)))return [];
  return [{id,box:reading.box,text:i===0?'Рамка надписи':'Рамка у конца размерной линии',
   ref:mark.ref,value:mark.value,unit:mark.unit}];
 });
 if(options[0]?.id!==conflict.ref)return null;
 const axis=conflict.axis==='y'?'вертикальное':'горизонтальное';
 const supports=[conflict.datum_endpoint_px,conflict.centre_endpoint_px];
 const q={id:randomUUID(),drawing_id:r.drawing_id,source_sha256:r.source.sha256,source_revision:r.revision,
  issued_revision:r.revision+1,parameter:'draft.offset.'+conflict.ref,kind:conflict.axis==='y'?'cy':'cx',unit:'mm',
  view_id:conflict.view_id,box:valid(conflict.crop,src),options,operator_review:conflict,
  text:'Вид '+conflict.view_id+'. Какая рамка задаёт '+axis+' расстояние от внешней кромки до оси отверстия и какое число в ней напечатано?',
  fallback:'Исходный лист, координаты от левого верхнего угла, опора у кромки ('+supports[0].join(', ')+
   '), опора у оси ('+supports[1].join(', ')+'). Вырезка ['+conflict.crop.join(', ')+'].',
  reason:conflict.code,decisions:[]};
 q.evidence_key=evidenceKey(r,q);
 const old=existing.filter(item=>item.operator_review?.ref===conflict.ref);
 const readingSession={...session,phase:'human_review',questions:[...existing.filter(item=>!old.includes(item)),q],
  history:[...(session.history??[]),...old]};
 try{
  const saved=await store.addModelReadings(r.drawing_id,r.revision,[],{readingSession});
  const latest=await store.get(r.drawing_id);
  if(latest.revision!==saved.revision)return {...base,revision:latest.revision,status:'QUESTION_STALE',ready_for_construction:false,fragments:[]};
  return packet(store,{...latest,ocr:{...latest.ocr,managed_reading:{...readingSession,questions:[q]}}},src,
   {...base,revision:saved.revision},includeImage,false);
 }catch(e){
  if(e.code==='PASSPORT_REVISION_MISMATCH'||/^Passport revision changed/.test(e.message))
   return {...base,status:'QUESTION_STALE',ready_for_construction:false,fragments:[]};
  throw e;
 }
}
function draftSpec(a){
 if(!Object.hasOwn(targets,a.target))return;
 return {target:a.target,candidate_ids:[...new Set(a.candidate_ids??[])].sort(),view_box:a.view_box};
}
function groupIssues(issues){
 const map=new Map();
 for(const issue of issues.filter(i=>i.code==='DIMENSION_BINDING')){
  const prev=map.get(issue.parameter);
  if(!prev){map.set(issue.parameter,structuredClone(issue));continue}
  for(const c of issue.candidates)if(!prev.candidates.some(x=>x.id===c.id))prev.candidates.push(c);
  prev.expected_refs=[...new Set([...prev.expected_refs,...issue.expected_refs])];
  prev.views=[...new Set([...prev.views,...issue.views])];
 }
 return [...map.values()];
}
export async function humanReview(store,r,a,base,{source,run,repair,local,bindSupport},checked){
 const session=r.ocr.managed_reading;
 const fail=status=>({...base,status,ready_for_construction:false,fragments:[]});
 const verify=revision=>run('tflex_verify_passport',{drawing_id:r.drawing_id,revision});
 const save=async(q,revision=r.revision,extra={},readings=[])=>{
  const current=await store.get(r.drawing_id);
  if(current.revision!==revision)throw Object.assign(Error('stale'),{code:'PASSPORT_REVISION_MISMATCH'});
  const s=current.ocr.managed_reading;
  const questions=s.questions.map(item=>item.id===q.id?q:item);
  const phase=questions.some(item=>!item.resolved)?'human_review':'verified_links';
  return store.addModelReadings(r.drawing_id,revision,readings,{readingSession:{...s,...extra,phase,questions}});
 };
 try{
  const asked=a.action==='answer_dimension'&&session.questions?.find(item=>item.id===a.question_id&&item.support_review);
  if(asked){
   const scope=passportScope(r);
   const request=asked.support_review.binding||asked.support_review.type==='reading'?a:{...a,source_sha256:a.source_sha256??scope.source_sha256};
   if(!checkClarification(scope,request,asked,evidenceKey(r,asked)).ok)return fail('QUESTION_STALE');
   if(a.operator_confirmed!==true)return fail('OPERATOR_CONFIRMATION_REQUIRED');
   if(['decision','value','unit','ref','observed_value','support_id'].some(key=>a[key]!==undefined))return fail('ANSWER_INVALID');
   const choice=typeof a.choice==='string'?a.choice.trim().toLowerCase():'';
   if(asked.support_review.type==='reading'){
    const row=session.reading_rechecks?.find(item=>item.key===asked.support_review.reading_key);
    if(!row||row.source_sha256!==r.source.sha256)return fail('QUESTION_STALE');
    const unknown=choice==='по чертежу не определить'||choice==='?';
    const literal=a.choice?.trim(),normalization=typeof literal==='string'&&parseMark(literal);
    if(!unknown&&(!normalization||!Number.isFinite(normalization.value_mm)||normalization.value_mm<=0))return fail('CHOICE_INVALID');
    if(!unknown&&row.reason==='AMBIGUOUS_COMPOUND_SYMBOL'&&
       (normalization.kind!=='diameter'||normalization.quantity<2||normalization.through!==true))
     return fail('INCOMPLETE_COMPOUND_READING');
    const previous=asked.decisions.at(-1);
    if(previous&&previous.literal===literal)return {...base,...hold(asked)};
    if(previous&&previous.scope!=='unknown')return fail('QUESTION_ALREADY_ANSWERED');
    const decision={revision:r.revision+1,actor:operatorActor(),question_id:asked.id,parameter:asked.parameter,
     scope:unknown?'unknown':'source_observation',literal,normalization:unknown?null:normalization,
     approval_verified:false,check:unknown?'UNDETERMINED':'SUPPORT_NOT_PROVED'};
    const updated={...asked,decisions:[...asked.decisions,decision],resolved:!unknown};
    const confirmation={...row,literal,normalization,operator_confirmed:true,actor:operatorActor(),revision:r.revision+1};
    const extra=unknown?{}:{reading_confirmations:[...(session.reading_confirmations??[]),confirmation]};
    const add=!unknown&&!row.original?[{box:row.box,text:literal,role:'size',kind:normalization.kind,detected:true}]:[];
    const {revision}=await save(updated,r.revision,extra,add);
    return {...base,status:'HUMAN_DECISION_RECORDED',revision,decision,ready_for_construction:false,fragments:[]};
   }
   if(asked.support_review.binding&&['а','a'].includes(choice)){
    if(asked.resolved&&asked.decisions.at(-1)?.approval_verified===true)
     return {...base,...await verify(r.revision),status:'BINDING_VALIDATED',cached:true};
    if(asked.decisions.length)return fail('QUESTION_ALREADY_ANSWERED');
    return await bindSupport(asked);
   }
   if(asked.support_review.binding&&choice==='да')return fail('CHOICE_INVALID');
   const observation=({'да':'applies','нет':'does_not_apply','по чертежу не определить':'unknown'})[choice];
   if(typeof observation!=='string')return fail('CHOICE_INVALID');
   const previous=asked.decisions.at(-1);
   if(previous)return previous.observation===observation?{...base,...hold(asked)}:fail('QUESTION_ALREADY_ANSWERED');
   const decision={revision:r.revision+1,question_id:asked.id,parameter:asked.parameter,actor:operatorActor(),
    scope:observation==='unknown'?'unknown':'source_observation',observation,ref:asked.support_review.ref,
    confirmation:'operator_reported',approval_verified:false,check:'SUPPORT_NOT_PROVED'};
   const updated={...asked,decisions:[decision]};
   const {revision}=await save(updated);
   return {...base,...hold(updated),revision,cached:false,status:'HUMAN_DECISION_RECORDED',
    instruction:'Решение сохранено для этой выноски. Геометрические опоры остаются непроверенными.'};
  }
  if(a.action==='ask_dimension'&&(a.revision!==r.revision||a.resume_token!==session.token))return fail('QUESTION_STALE');
  const pending=review(r).pending;
  if(pending.length||session.coverage&&!session.coverage.complete){
   const spec=draftSpec(a);
   const queue=session.queue??[];
   let revision=r.revision;
   if(a.action==='ask_dimension'&&spec&&!queue.some(t=>JSON.stringify(t)===JSON.stringify(spec))){
    if(!spec.candidate_ids.length&&!spec.view_box)return fail('QUESTION_CONTEXT_REQUIRED');
    if(spec.view_box)valid(spec.view_box,r.source);
    if(!spec.candidate_ids.every(id=>r.ocr.candidates.some(c=>c.id===id)))return fail('QUESTION_CONTEXT_REQUIRED');
    const entry=queue.find(t=>t.target===spec.target);
    const merged=entry?{...spec,candidate_ids:[...new Set([...entry.candidate_ids,...spec.candidate_ids])].sort(),view_box:spec.view_box??entry.view_box}:spec;
    if(JSON.stringify(entry)!==JSON.stringify(merged)){
     const readingSession={...session,phase:'primary',queue:[...queue.filter(t=>t!==entry),merged]};
     ({revision}=await store.addModelReadings(r.drawing_id,r.revision,[],{readingSession}));
    }
   }
   return {...fail('READING_NOT_COMPLETE'),revision,pending_tiles:pending,instruction:'Продолжи next. Уточнения будут после обхода.'};
  }
  const q=a.action==='answer_dimension'?active(r).find(item=>item.id===a.question_id):unresolved(r);
  if(a.action==='answer_dimension'){
   const scope=passportScope(r);
   const request={...scope,drawing_id:a.drawing_id===undefined?scope.drawing_id:a.drawing_id,revision:a.revision,question_id:a.question_id};
   // Older single-answer questions did not persist drawing_id. The current
   // store provides their namespace and still verifies the saved source hash.
   const question=q&&!q.drawing_id?{...q,drawing_id:scope.drawing_id}:q;
   if(!checkClarification(scope,request,question,q&&evidenceKey(r,q)).ok)return fail('QUESTION_STALE');
   let selected;
   if(a.choice!==undefined){
    if(['decision','ref','value','unit'].some(k=>a[k]!==undefined))return fail('ANSWER_INVALID');
    selected=decode(q,a.choice);
    if(!selected)return fail('CHOICE_INVALID');
    a={...a,...selected};
   }
   if(q.operator_review){
    if(a.operator_confirmed!==true)return fail('OPERATOR_CONFIRMATION_REQUIRED');
    const unknown=a.decision==='unknown'&&a.value===undefined&&a.ref===undefined&&a.unit===undefined&&a.observed_value===undefined;
    if(!unknown&&(!selected||selected.decision!=='binding'||selected.ref!==q.operator_review.ref))return fail('ANSWER_SUPPORT_MISMATCH');
    const value=a.observed_value;
    if(value!==undefined&&(!Number.isFinite(value)||value<=0||value>1e6))return fail('ANSWER_VALUE_OR_UNIT');
    const decision={revision:r.revision+1,question_id:q.id,parameter:q.parameter,actor:operatorActor(),
     scope:unknown?'unknown':'source_observation',confirmation:'operator_reported',approval_verified:false,check:unknown?'UNDETERMINED':'OBSERVATION_ONLY',
     ...(!unknown&&{ref:selected.ref,letters:selected.letters}),
     ...(value!==undefined&&{value,unit:q.unit})};
    const previous=q.decisions.at(-1);
    if(previous){
     if(previous.scope===decision.scope&&previous.ref===decision.ref&&previous.value===decision.value)return {...base,...hold(q)};
     return fail('QUESTION_ALREADY_ANSWERED');
    }
    const updated={...q,decisions:[decision]};
    const {revision}=await save(updated);
    return {...base,...hold(updated),revision,cached:false,status:'HUMAN_DECISION_RECORDED',
     instruction:'Сохранено наблюдение оператора для этой опоры. Запроси catalogue для проверки надписи, вида и опор. Допуск требует отдельной проверки паспорта.'};
   }
   if(a.observed_value!==undefined)return fail('ANSWER_INVALID');
   if(!a.decision)return fail('ANSWER_REQUIRED');
   const decision={revision:r.revision+1,question_id:q.id,parameter:q.parameter,actor:operatorActor(),scope:a.decision,letters:selected?.letters,observations:selected?.observations};
   if(a.decision==='unknown'){
    if(a.value!==undefined||a.ref!==undefined||a.unit!==undefined)return fail('ANSWER_INVALID');
   }else{
    if(!['value','binding'].includes(a.decision)||a.unit!==q.unit||!Number.isFinite(a.value)||
      (['cx','cy'].includes(q.kind)?false:a.value<=0)||q.unit==='pcs'&&!Number.isSafeInteger(a.value))return fail('ANSWER_VALUE_OR_UNIT');
    Object.assign(decision,{value:a.value,unit:a.unit});
    if(a.decision==='binding'){
     const match=q.options.find(o=>o.ref&&o.ref===a.ref&&o.value===a.value&&o.unit===a.unit);
     if(!match)return fail('ANSWER_REF_MISMATCH');
     decision.ref=match.ref;
    }else if(a.ref!==undefined)return fail('ANSWER_INVALID');
   }
   const previous=q.decisions.at(-1);
   if(previous&&JSON.stringify(previous.observations)===JSON.stringify(decision.observations)&&['scope','ref','value','unit'].every(k=>previous[k]===decision[k]))return {...base,...hold(q)};
   const expected=q.expected_refs??[];
   const exact=decision.ref&&expected.length===1&&decision.ref===expected[0]&&
     catalogue(r).some(m=>m.ref===decision.ref&&m.unit===decision.unit&&m.value===decision.value);
   decision.check=exact?'REVALIDATE_BINDING':decision.ref?'SUPPORT_NOT_PROVED':a.decision==='unknown'?'UNDETERMINED':'VALUE_ONLY';
   const updated={...q,decisions:[...q.decisions,decision]};
   let {revision}=await save(updated);
   if(!exact)return {...base,...hold(updated),cached:false,revision,status:'HUMAN_DECISION_RECORDED',
    remaining:active(r).filter(i=>i.id!==q.id&&!i.decisions.length).map(i=>i.id),instruction:'Связь не доказана. Обработай другие уже полученные ответы отдельно.'};
   let check=await local(revision,q.parameter);
   const problem=check.issues.find(i=>i.code==='DIMENSION_BINDING'&&i.parameter===q.parameter);
   if(decision.ref&&problem?.expected_refs.length===1&&problem.expected_refs[0]===decision.ref){
    const latest=await store.get(r.drawing_id);
    if(latest.revision!==revision)return fail('QUESTION_STALE');
    const fixed=await repair(latest,q.parameter,decision.ref,check);
    if(fixed.status==='BINDING_RECHECKED'){
     revision=fixed.revision;
     check=fixed;
     const now=await store.get(r.drawing_id);
     const param=getParam(now,q.parameter);
     if(now.revision===revision&&param?.source_ref===decision.ref&&param.status==='confirmed'&&
      !check.issues.some(i=>i.code==='DIMENSION_BINDING'&&i.parameter.split(', ').includes(q.parameter))){
      const done={...updated,resolved:true,validated_revision:revision};
      ({revision}=await save(done,revision));
      check={...check,ready_for_construction:false,scope:q.parameter};
      return {...base,...check,revision,status:'BINDING_VALIDATED',decision,fragments:[]};
     }
    }
   }
   return {...base,...check,revision,status:'HUMAN_DECISION_RECORDED',decision,ready_for_construction:false,
    instruction:'Ответ сохранён отдельно. Геометрическая привязка не подтверждена. Не повторяй вопрос, остановись.',fragments:[]};
  }
  const {src}=await source(store,r);
  if(cachedQuestion(r))return packet(store,r,src,base,a.include_image!==false,true);
  const result=checked??await verify(r.revision);
  const issues=groupIssues(result.issues);
  const drafts=[...(session.queue??[])];
  if(!r.body.passport.engineering){
   if(a.target&&draftSpec(a))drafts.push(draftSpec(a));
   for(const old of active(r))if(!old.operator_review&&old.parameter.startsWith('draft.'))drafts.push({target:old.kind,candidate_ids:old.options.map(o=>o.id),view_box:old.view_box});
  }
  const jobs=issues.map(issue=>({issue,spec:{}}));
  for(const spec of drafts)if(!jobs.some(j=>j.spec.target===spec.target))jobs.push({spec});
  if(!jobs.length)return {...base,...result,fragments:[]};
  const questions=[],history=[...(session.history??[])];
  for(const {issue,spec} of jobs){
   const parameter=issue?.parameter??'draft.'+spec.target;
   const previous=active(r).find(item=>item.parameter===parameter);
   if(previous&&previous.evidence_key===evidenceKey(r,previous)){questions.push(previous);continue}
   const cross=issue&&result.cross_view?.parameter===issue.parameter?result.cross_view:
    {verified:false,reason:r.body.passport.views.filter(v=>v.kind==='view'&&v.reviewed).length<2?'NO_SECOND_REVIEWED_VIEW':'NO_SUPPORTED_PAIR_FOR_PARAMETER'};
   const field=issue&&getParam(r,issue.parameter);
   if(cross.verified&&field&&field.status!=='confirmed'&&issue.expected_refs.length===1&&issue.expected_refs[0]===cross.ref&&
      !session.binding_attempts.includes(issue.parameter)){
   const fixed=await repair(r,issue.parameter,cross.ref,result);
   if(fixed.status==='BINDING_RECHECKED'){
    const current=await store.get(r.drawing_id);
    if(current.revision!==fixed.revision)return fail('QUESTION_STALE');
    const recheck=fixed;
    if(recheck.cross_view?.verified&&getParam(current,issue.parameter)?.source_ref===cross.ref&&
      !recheck.issues.some(i=>i.code==='DIMENSION_BINDING'&&i.parameter===issue.parameter)){
     const saved=await store.addModelReadings(r.drawing_id,current.revision,[],{readingSession:{...current.ocr.managed_reading,
      questions:(session.questions??[]).map(item=>item.parameter===issue.parameter?{...item,resolved:true}:item),
      cross_view:{...cross,attempts:{source:1,second_view:1,stop:'TWO_VIEW_SUPPORTS'}}}});
     const final=await verify(saved.revision);
     if(final.issues.some(i=>i.code==='DIMENSION_BINDING')){
      const latest=await store.get(r.drawing_id);
      return humanReview(store,latest,{action:'verify'},{...base,revision:saved.revision},{source,run,repair,local},final);
     }
     return {...base,...final,revision:saved.revision,status:'CROSS_VIEW_VALIDATED',fragments:[]};
    }
    return {...base,...recheck,revision:current.revision,ready_for_construction:false,fragments:[]};
   }
  }
   const next=makeQuestion(r,issue,spec,src);
   if(!next)continue;
   next.cross_view=cross;
   next.expected_refs=issue?.expected_refs??[];
   next.evidence_key=evidenceKey(r,next);
   next.attempts={source:1,second_view:cross.view_ids?.length===2?1:0,stop:cross.verified?next.reason:cross.reason,
    parameter:next.parameter,evidence_key:next.evidence_key};
   if(previous)history.push(previous);
   questions.push(next);
  }
  for(const old of active(r))if(!questions.some(item=>item.parameter===old.parameter))questions.push(old);
  if(!questions.length)return {...base,...result,status:'QUESTION_CONTEXT_REQUIRED',ready_for_construction:false,fragments:[]};
  const readingSession={...session,phase:'human_review',queue:[],questions,history};
  const saved=await store.addModelReadings(r.drawing_id,r.revision,[],{readingSession});
  const updated=await store.get(r.drawing_id);
  if(updated.revision!==saved.revision)return fail('QUESTION_STALE');
  return {...await packet(store,updated,src,{...base,revision:saved.revision},a.include_image!==false,false),issues:result.issues};
 }catch(e){
  if(e.code==='PASSPORT_REVISION_MISMATCH'||/^Passport revision changed/.test(e.message))return fail('QUESTION_STALE');
  throw e;
 }
}
