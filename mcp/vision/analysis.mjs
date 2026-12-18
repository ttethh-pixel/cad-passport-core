import {checkRules} from './repair.mjs';
import {dimensionGraph} from './graph.mjs';
import {pages,batch} from './batch.mjs';
import {review} from '../vision-sweep.mjs';
import {semantics,layers,render} from './layers.mjs';
import {profile,revolved,origins} from './profiles.mjs';
import {compile} from './compiler.mjs';
import {supports} from './supports.mjs';
import {section} from './section.mjs';
import {contours} from './contours.mjs';
import {projection} from './checks.mjs';
import {certifiedInventoryPairs} from './inventory-repair.mjs';
import {isDeepStrictEqual} from 'node:util';
const object={type:'object'},array={type:'array'},num={type:'number'},str={type:'string'};
const region={box:{type:'array',items:{type:'integer'},minItems:4,maxItems:4}};
export const analysisTools={
 tflex_start_analysis:['После fresh. По умолчанию чистый исходник. Для диагностики добавь include_layers=true. Передай drawing_id и revision без изменений в tflex_read_and_continue.',{include_layers:{type:'boolean'}}],
 tflex_next_analysis_step:['Следующий фрагмент для tflex_read_batch либо граф, запрос привязки, проверки или допуска.',{}],
 tflex_analysis_status:['Возобновить обход по ревизии. Показывает очередь и нерешённые вопросы.',{}],
 tflex_resolve_analysis_issue:['Записать полную замену engineering для сохранённого паспорта. coordinate_system, frames, profiles, construction, size_mm, body_count=1, constraints, sections, pairs, unresolved. Размеры задавай ссылками feature.key по skill.',{engineering:object},['engineering']],
 tflex_classify_geometry:['Гипотезы о линиях, осях, надписях и границах. Пагинация по сегментам.',{offset:{type:'integer',minimum:0}}],
 tflex_reconstruct_profile:['По box верни контуры растра. По spec.points либо spec.segments в мм вычисли замкнутый профиль.',{...region,spec:object}],
 tflex_check_profile_bounds:['Проверить профиль spec и ожидаемые [[xmin,xmax],[ymin,ymax]] в мм.',{spec:object,bounds:array},['spec','bounds']],
 tflex_reconstruct_revolved:['Осевые станции [z,D,d] в мм, интервалы материала и команды.',{stations:array},['stations']],
 tflex_resolve_dimension_origin:['Различить отсчёт от края, оси и зеркальный вариант. extent — полный размер элемента.',{distance:num,span:num,extent:num,reference:str},['distance','span']],
 tflex_check_material_regions:['Проверить сечение по box, axis, entry, expected. Сохранить альтернативы при неопределённости.',{...region,axis:str,entry:str,expected:str},['box','axis']],
 tflex_check_feature_coverage:['Проверить охват признаков и использование параметров в компиляции.',{engineering:object}],
 tflex_compile_passport:['Собрать команды только из параметров паспорта. Без допуска результат диагностический.',{engineering:object}],
 tflex_validate_construction_plan:['Сравнить предложенные steps с компиляцией паспорта, проверить размеры, знаки и охват.',{steps:array,engineering:object}]
};
export function material(src,a){
 const r=section(src,a),i=a.axis==='x'?0:1,start=a.box[i],end=start+a.box[i+2];
 const split=[start,...r.floors_px.filter(x=>x>start&&x<end),end];
 const intervals=split.slice(1).map((to,k)=>{
  const from=split[k],entry=r.entry==='min'?k===0:k===split.length-2;
  const state=r.hypothesis==='blind_bore'?(entry?'void':split.length===3?'material':'unknown'):
   r.hypothesis==='open_channel'?'void':r.hypothesis==='solid_projection'?'material':'unknown';
  return {from,to,state};
 });
 return {...r,intervals,alternatives:r.hypothesis==='ambiguous'?['local_section','groove','bore','solid']: [r.hypothesis]};
}
export function automatic(record,graph,g,src,request={}){
 const ir=record.body.passport.engineering??{},auto=supports(record,graph,g,ir,src);
 const unique=arr=>[...new Map(arr.map(x=>[JSON.stringify(x),x])).values()];
 return {rules:unique([...(ir.constraints??[]),...auto.rules,...(request.rules??[])]),
  pairs:unique([...(ir.pairs??[]),...auto.pairs,...certifiedInventoryPairs(record),...(request.pairs??[])]),
  sections:unique([...(ir.sections??[]),...auto.sections,...(request.sections??[])]),review:auto.review};
}
export function documentIR(r,ir,validation,checks){
 const p=r.body.passport,dimensions=review(r).passport.rows;
 const machine={schema:'tflex-1.8',drawing_id:r.drawing_id,revision:r.revision,coordinate_system:ir.coordinate_system,
  views:p.views,frames:ir.frames,dimensions,constraints:checks.rules,pairs:checks.pairs,sections:checks.sections,
  material_regions:validation.material_regions,profiles:ir.profiles??[],features:r.body.features,construction:ir.construction,
  validation,unresolved:[...(ir.unresolved??[]),...p.gaps,...validation.issues]};
 const text=['Паспорт '+machine.drawing_id+' · '+machine.revision,...Object.entries(machine).slice(3).map(([k,v])=>k+' — '+JSON.stringify(v))].join('\n');
 return {machine,text};
}
export async function analyze({name,a,base,r,c,g,found,graph,store,run,approved}){
 const src=c.src,ir=a.engineering??r.body.passport.engineering;
 const result=data=>({...base,fragments:[],...data});
 switch(name){
 case 'tflex_reconstruct_profile':return result(a.spec?profile(a.spec):await contours(src,{box:a.box,trace:true}));
 case 'tflex_reconstruct_revolved':return result(revolved(a.stations));
 case 'tflex_check_profile_bounds':{
  const p=profile(a.spec);
  return result({...p,matches:p.bounds.every((v,i)=>v.every((n,j)=>Number.isFinite(a.bounds?.[i]?.[j])&&Math.abs(n-a.bounds[i][j])<1e-6))});
 }
 case 'tflex_resolve_dimension_origin':return result(origins(a));
 case 'tflex_check_material_regions':return result(material(src,a));
 case 'tflex_classify_geometry':
 case 'tflex_start_analysis':{
  const t0=performance.now();
  const l=c.layers??=layers(c.chroma?.src??src,g,found),offset=a.offset??0;
  if(!Number.isSafeInteger(offset)||offset<0)throw Error('Invalid offset');
  const t1=performance.now();
  if(name==='tflex_start_analysis'&&!c.closed){
   c.closed=[];
   let budget=8000000;
   for(const {box,id} of l.views.slice(0,12)){
    const area=box[2]*box[3];
    if(area>budget||area>4e6||Math.min(...box.slice(2))<12)continue;
    budget-=area;
    try{
     const {regions}=await contours(src,{box});
     c.closed.push({view_id:id,regions:regions.filter(x=>x.closed).slice(0,8)});
    }catch(e){c.closed.push({view_id:id,review:e.message});}
   }
  }
  const t2=performance.now();
  const fragments=name==='tflex_start_analysis'?render(src,l,a.include_layers===true):null;
  if(c.profile126&&fragments)Object.assign(c.profile126,{layers:t1-t0,contours:t2-t1,render:performance.now()-t2});
  return result({closed:c.closed,views:l.views,colors:l.colors,total:l.segments.length,labels:semantics(r),detected:found.length,
    ...(name==='tflex_start_analysis'?{fragments,next:'tflex_read_and_continue',
     instruction:'Вызови tflex_read_and_continue только с drawing_id и revision из этого ответа. Начало анализа не меняет ревизию.'}:
    {segments:l.segments.slice(offset,offset+100),next_offset:l.segments.length>offset+100?offset+100:null,circles:l.circles,arcs:l.arcs,dimension_lines:l.links})});
 }
 case 'tflex_resolve_analysis_issue':{
  if(!a.engineering||!Array.isArray(ir.construction)||!ir.construction.length||!r.body.features.length)throw Error('Save features and provide construction first');
  const draft=r.body.passport.interpretation;
  if(draft&&(!Array.isArray(ir.size_mm)||draft.size_mm.some((v,i)=>Math.abs(v-ir.size_mm[i])>1e-6)))
   throw Error('Interpretation size_mm changed. Review orientation and dimensions first.');
  const checked=checkRules(r,ir.constraints??ir.rules??[]);
  ir.constraints=[...(draft?.rules??[]),...checked.valid];
  ir.rejected_rules=checked.rejected;
  for(const p of ir.pairs??[])projection(r,p);
  if((ir.sections??[]).length>24)throw Error('Too many probes');
  for(const s of ir.sections??[])material(src,s);
  const known=semantics(r),ignored=new Set(r.body.ignored_ids??[]);
  for(const id of r.body.passport.engineering?.service_ids??[])ignored.delete(id);
  for(const id of ir.service_ids??[]){
   const t=known.find(t=>t.id===id);
   if(!t||t.role!=='note'||!t.confirmed_service&&!['grid','scale','view'].includes(t.kind))throw Error('SERVICE_CONFIRMATION_REQUIRED '+id);
   ignored.add(id);
  }
  const saved=await store.save({...r.body,ignored_ids:[...ignored],drawing_id:r.drawing_id,expected_revision:r.revision,passport:{...r.body.passport,engineering:ir}});
  return result({revision:saved.revision,issues:compile(saved,ir).issues,next:'tflex_next_analysis_step'});
 }
 case 'tflex_next_analysis_step':
 case 'tflex_analysis_status':{
  const state=review(r),tile=state.pending[0],info={pending:state.pending,questions:state.questions,unbound:state.unbound};
  if(tile){
   const list=pages(src,found)[tile-1],seen=new Set(r.ocr.candidates.map(t=>t.box.join(',')));
   const offset=Math.max(0,list.findIndex(l=>!seen.has(l.box.join(','))));
   const window={tile,offset,limit:8};
   return result({...info,next:'tflex_read_batch',...window,...(name==='tflex_next_analysis_step'&&await batch(store,r,src,found,window))});
  }
  if(!ir||!r.body.features.length){
   const inferred=r.body.passport.views.length?r:{...r,body:{...r.body,passport:{...r.body.passport,views:g.views.map(v=>({...v,kind:'view',reviewed:true}))}}};
   const data=inferred===r?await graph():dimensionGraph(inferred,src,g);
   return result({...info,next:r.body.features.length?'tflex_resolve_analysis_issue':'tflex_prepare_parameters',
    views:g.views,provisional_views:inferred!==r,labels:semantics(r),anchors:data.edges.map(e=>({id:e.id,view_id:e.view_id,line:e.line,flags:e.flags})),scales:data.scales,relations:data.relations,issues:state.issues,
    supports:automatic(r,data,g,src),instruction:'Проверь опоры и виды. Сохрани через tflex_save_drawing_passport, затем передай engineering через tflex_resolve_analysis_issue.'});
  }
  if(name==='tflex_analysis_status')return result({...info,issues:compile(r,ir).issues,ready_for_construction:approved,next:approved?'tflex_prepare_passport_build_plan':'tflex_next_analysis_step'});
  const v=await run(store,'tflex_verify_passport',a);
  return result({...v,next:v.ready_for_construction?'tflex_prepare_passport_build_plan':'tflex_resolve_analysis_issue'});
 }
 default:{
  if(!ir)throw Error('Missing engineering');
  const plan=compile(r,ir);
  if(a.steps&&!isDeepStrictEqual(plan.steps,a.steps)){plan.accepted=false;plan.issues.push({code:'DIFFERENT_PLAN'});}
  const checks=automatic(r,await graph(),g,src);
  return result({...plan,ready_for_construction:!a.engineering&&approved&&plan.accepted,...documentIR(r,ir,plan,checks)});
 }
 }
}
