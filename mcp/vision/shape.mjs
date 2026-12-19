import {bindThreads} from './scenario-trace.mjs';
import {isDeepStrictEqual} from 'node:util';
import {parseMark} from './batch.mjs';
import {semantics} from './layers.mjs';
import {center,contains} from './regions.mjs';
import {compile} from './compiler.mjs';
import {auditOperations} from './operation-audit.mjs';
import {checkRules} from './repair.mjs';
import {enabled117} from './study117.mjs';
import {supportForParameter,supportLocator} from './support-options.mjs';
const fields={value:'value_mm',depth:'depth_mm',count:'quantity',pcd:'pitch_diameter_mm'};
const text=s=>typeof s==='string'&&!!s.trim()&&s.length<=1200;
const number=s=>typeof s==='number'&&Number.isFinite(s)&&Math.abs(s)<=1e6;
const expect=(ok,msg)=>{if(!ok)throw Error(msg);};
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const axis=s=>typeof s==='string'&&/^[xyz]$/i.test(s);
function coordinates(datum,problem){
 if(text(datum))return {origin:datum,axes:'XYZ'};
 expect(object(datum),'datum must be a nonempty string or {center|origin, axes|axis}');
 expect(Object.hasOwn(datum,'origin')!==Object.hasOwn(datum,'center'),'datum.origin or datum.center required, not both');
 expect(Object.hasOwn(datum,'axes')!==Object.hasOwn(datum,'axis'),'datum.axes or datum.axis required, not both');
 const key=Object.hasOwn(datum,'center')?'center':'origin',point=datum[key];
 const xyz=Array.isArray(point)&&point.length===3&&point.every(number);
 expect(xyz||key==='origin'&&text(point),'datum.'+key+' expects three finite coordinates'+(key==='origin'?' or text':''));
 // The compiler uses local coordinates. Keep offsets and partial axes for review, never translate a stock silently.
 if(xyz&&point.some(n=>n!==0))problem('CHECK_DATUM',0,'datum.'+key+' has a nonzero offset');
 let axes=datum.axes;
 if(Object.hasOwn(datum,'axis')){
  expect(axis(datum.axis),'datum.axis expects X, Y or Z');
  axes=datum.axis;
 }else if(Array.isArray(axes)){
  expect((axes.length===1||axes.length===3)&&axes.every(axis),'datum.axes expects [X,Y,Z] or a single axis');
  axes=axes.join('').toUpperCase();
  expect(axes.length===1||axes==='XYZ','datum.axes order must be X,Y,Z');
 }else if(object(axes)){
  const labels=Object.entries(axes);
  expect(labels.length===3&&labels.every(([k,v])=>axis(k)&&text(v)),'datum.axes expects nonempty descriptions of X,Y,Z');
  const byAxis=new Map(labels.map(([k,v])=>[k.toUpperCase(),v.trim()]));
  expect(byAxis.size===3,'datum.axes contains duplicate axis names');
  axes=['X','Y','Z'].map(k=>k+'='+byAxis.get(k)).join(', ');
 }
 expect(text(axes),'datum.axes expects text, [X,Y,Z] or {x,y,z}');
 axes=axes.trim();
 if(axis(axes))problem('CHECK_DATUM',0,'datum.axes specifies only '+axes.toUpperCase());
 else if(/^[xyz,\s]+$/i.test(axes)){
  expect(axes.replace(/[,\s]/g,'').toUpperCase()==='XYZ','datum.axes order must be X,Y,Z');
  axes='XYZ';
 }else expect(['X','Y','Z'].every(k=>new RegExp('\\b'+k+'\\b','i').test(axes)),
  'datum.axes must describe X, Y and Z');
 return {origin:xyz?JSON.stringify(point):point.trim(),axes};
}

function hasLocator(locator,source){
 if(!text(locator))return false;
 // An OCR rectangle, a candidate ID or the reading itself locates text only.
 const normalize=s=>s.toUpperCase().replace(/\s/g,'').replace(/[⌀ФΦ]/gu,'Ø').replaceAll(',','.').replace(/[×Х]/gu,'X');
 const s=normalize(locator).replace(/(?:MM|ММ)$/u,'');
 return s!==normalize(source.text)&&s!==normalize(source.ref)&&!parseMark(s)&&
  !/^(?:[MLSV]\d+|(?:BOX|BBOX)?\[[\d.]+\])$/u.test(s)&&/\p{L}/u.test(s);
}

function evidenceLocator(locator,source){
 if(!Array.isArray(locator))return locator;
 if(locator.length!==2||!locator.every(part=>hasLocator(part,source)))return;
 const ends=locator.map(part=>part.trim());
 if(ends[0].toLowerCase()===ends[1].toLowerCase())return;
 return ends.join(' / ');
}

function anchorReason(source,owners,entries,unit,name,reused,type){
 if(source.through&&type==='blind'&&/^diameter(_|$)/.test(name))return 'THROUGH_CALL_OUT_CONFLICT';
 if(entries.length!==1)return entries.length?'AMBIGUOUS_EVIDENCE':'MISSING_EVIDENCE';
 const [e]=entries;
 if(reused&&!e.parameter)return 'AMBIGUOUS_PARAMETER';
 if(e.checked!==true||!hasLocator(evidenceLocator(e.locator,source),source))return 'MISSING_LOCATOR';
 if(source.hint==='possible_grid'||source.hint==='metadata')return 'CHECK_REGION';
 if(owners.length!==1)return owners.length?'AMBIGUOUS_VIEW':'OUTSIDE_VIEW';
 const [v]=owners;
 if(e.view!==v.id||!v.reviewed||!['section','view','detail'].includes(v.kind))return 'CHECK_VIEW';
 if(source.unit!==unit||e.unit!==undefined&&e.unit!==unit)return 'UNIT_MISMATCH';
 if(e.value!==undefined&&e.value!==source.value||e.value_mm!==undefined&&
  (unit!=='mm'||e.value_mm!==source.value))return 'VALUE_MISMATCH';
 if(/^(diameter|outer|inner)(_|$)/.test(name)&&source.kind==='radius')return 'RADIUS_IN_DIAMETER';
 if(source.field==='depth'&&!/^depth(_|$)/.test(name)||source.field==='pcd'&&!/^pcd(_|$)/.test(name))return 'FIELD_MISMATCH';
}
export function catalogue(record){
 const result=[];
 for(const t of semantics(record)){
  if(!['size','location'].includes(t.role)||record.body.ignored_ids?.includes(t.id))continue;
  const mark=parseMark(t.text);
  if(!mark)continue;
  for(const [key,name] of Object.entries(fields)){
   if(!Number.isFinite(mark[name])||key==='count'&&mark.quantity===1&&!/^\s*1\s*[xх×]/iu.test(t.text))continue;
   result.push({ref:t.id+(key==='value'?'':'.'+key),value:mark[name],unit:key==='count'?'pcs':'mm',field:key,
    text:t.text,box:t.box,kind:mark.kind,candidate_id:t.id,hint:t.hint,
    ...(key==='value'&&mark.through?{through:true}:{})});
  }
 }
 return result;
}
const arities={block:[3],cylinder:[2],ring:[3],turn:[1],profile:[2,3],hole:[3,4],thread_hole:[3,4],blind:[5,6],
 pattern:[5,6],pocket:[3],boss:[3],pad:[5]};
const roles={block:['x','y','z'],cylinder:['diameter','height'],ring:['outer','inner','height']};
function command(raw){
 expect(Array.isArray(raw)&&typeof raw[0]==='string'&&Object.hasOwn(arities,raw[0]),'UNKNOWN_COMMAND');
 const [type,...p]=raw;
 expect(type!=='pad'||enabled117('pad'),'UNKNOWN_COMMAND');
 expect(arities[type].includes(p.length),'ARITY '+type);
 return {type,p};
}
export function namedDimensions(size){
 if(!object(size))return size;
 const keys=Object.keys(size);
 expect(keys.length===3&&keys.every(k=>/^[xyz]$/i.test(k))&&new Set(keys.map(k=>k.toUpperCase())).size===3,
   'size_mm: expected exactly x, y and z');
 return ['x','y','z'].map(k=>size[keys.find(name=>name.toLowerCase()===k)]);
}

export function shapeDraft(record,graphics,draft,sleeveProjection,supportOptions=[],sourceViewProofs=[],threadProof){
 if(object(draft?.size_mm))draft={...draft,size_mm:namedDimensions(draft.size_mm)};
 const {ops,size_mm,datum,description}=draft??{};
 expect(Array.isArray(ops)&&ops.length&&ops.length<=32,'ops: 1–32 operations required');
 expect(Array.isArray(size_mm)&&size_mm.length===3&&size_mm.every(n=>number(n)&&n>0),'size_mm: positive XYZ required');
 expect(text(description),'description must be nonempty text');
 const labels=catalogue(record),byId=new Map(labels.map(t=>[t.ref,t]));
 expect(byId.size===labels.length,'Duplicate catalogue ref');
 const features=[],requirements=[],profiles=[],construction=[],steps=[],problems=[],constraints=[],links=[];
 const problem=(code,index,detail)=>problems.push({code,index,detail});
 const coordinate_system=coordinates(datum,problem);
 const declared=new Map(),evidence=draft.evidence??[];
 expect(Array.isArray(draft.views??[]),'views must be an array');
 for(const [i,v] of (draft.views??[]).entries()){
  expect(object(v)&&text(v.id)&&!declared.has(v.id),'views['+i+'].id must be unique nonempty text');
  declared.set(v.id,v);
 }
 expect(Array.isArray(evidence)&&evidence.length<=500,'evidence expects up to 500 entries');
 for(const [i,e] of evidence.entries()){
  expect(object(e)&&text(e.ref),'evidence['+i+'].ref required');
  expect(Number.isSafeInteger(e.op)&&e.op>=1,'evidence['+i+'].op expects an operation number starting at 1');
  const threadEvidence=threadProof?.kind==='thread_geometry_proved'&&threadProof.source_sha256===record.source.sha256&&
   e.ref===threadProof.thread.source_ref&&ops[e.op-1]?.[0]==='thread_hole';
  if(e.op>ops.length||!byId.has(e.ref)&&!threadEvidence)problem('UNKNOWN_EVIDENCE',e.op,{ref:e.ref,row:i+1});
 }
 const views=graphics.views.map(v=>{
  const selected=declared.get(v.id);
  const known=['view','detail','section','isometry','title','notes'].includes(selected?.kind);
  return {id:v.id,kind:known?selected.kind:'view',
   box:v.box,reviewed:known&&selected.reviewed===true,label:text(selected?.label)?selected.label:v.id};
 });
 const usedSupports=new Map(),usedSourceViews=[];
 if(!views.length)problem('VIEW_MISSING',0);
 for(const s of draft.views??[])if(!views.some(v=>v.id===s.id))problem('UNKNOWN_VIEW',0,s.id);
 let span;
 for(const [index,raw] of ops.entries()){
  const {type,p}=command(raw),id='f'+(index+1);
  const f={id,label:type,view_ids:[],required:[],parameters:{}};
  features.push(f);
  const key=name=>id+'.'+name;
  const refs=new Map();
  for(const v of p.flat(10))if(byId.has(v))refs.set(v,(refs.get(v)??0)+1);
  function scalar(value,name,unit='mm',level=0){
   expect(level<=6,'EXPRESSION_DEPTH');
   if(Array.isArray(value)){
    const [op,...xs]=value;
    expect(['sum','sub','neg','half','min','max','axis+','axis-'].includes(op)&&xs.length<=8,'EXPRESSION_OPERATOR');
    return [op,...xs.map((x,i)=>scalar(x,name+'_'+i,unit,level+1))];
   }
   if(typeof value==='string'&&/^-?\d+(?:[.,]\d+)?$/.test(value))value=Number(value.replace(',','.'));
   if(value===0)return 0;
   const source=byId.get(value),n=source?.value??value;
   expect(number(n),'UNKNOWN_DIMENSION '+String(value));
   const req='r_'+id+'_'+name;
   let owners=source?views.filter(v=>contains(v.box,center(source.box))):[];
   // A coordinate expression is expanded into scalar leaves (cx_0, cx_1_0).
   // The model may name the coordinate itself. Only resolve that alias when
   // its exact source occurs once in this operation; never match by a nominal.
   const coordinate=/^c([xy])(?:_\d+)*$/.exec(name);
   const coordinateAlias=coordinate&&['hole','thread_hole','blind','pattern','pad'].includes(type)&&refs.get(value)===1?
    [coordinate[1],'c'+coordinate[1],key(coordinate[1]),key('c'+coordinate[1])]:[];
   const entries=evidence.filter(e=>e.ref===value&&e.op===index+1&&
    (e.parameter===undefined||e.parameter===name||e.parameter===key(name)||coordinateAlias.includes(e.parameter)));
   const sourceProof=!owners.length&&entries.length===1&&sourceViewProofs.find(proof=>(proof.parameter===key(name)||
    proof.scope==='gapped_extension_observation'&&proof.parameter===undefined&&refs.get(value)===1)&&
    proof.ref===value&&proof.view_id===entries[0].view&&proof.source_sha256===record.source.sha256);
   if(sourceProof)owners=views.filter(v=>v.id===sourceProof.view_id&&v.reviewed);
   let inheritedSource;
   // The full centered stock dimension is an existing source inside an
   // explicit offset-from-edge expression. Reuse its checked reading only;
   // the independent coordinate/base and final engineering checks still run.
   if(!entries.length&&index===1&&ops[0][0]==='block'&&['hole','thread_hole'].includes(type)&&(p[3]??'Z')==='Z'&&coordinate&&refs.get(value)===1&&
      !evidence.some(e=>e.op===index+1&&e.ref===value)){
    const field=coordinate[1],expression=p[field==='x'?1:2];
    const half=Array.isArray(expression)&&expression[0]==='sub'&&expression.length===3?
      [1,2].filter(i=>Array.isArray(expression[i])&&expression[i].length===2&&expression[i][0]==='half'&&expression[i][1]===value):[];
    const stock=features[0].parameters[field];
    if(half.length===1&&name==='c'+field+'_'+(half[0]-1)+'_0'&&stock?.source_ref===value){
     const from=evidence.filter(e=>e.op===1&&e.ref===value&&(e.parameter===undefined||e.parameter===field||e.parameter==='f1.'+field));
     const stockProof=usedSourceViews.find(proof=>proof.parameter==='f1.'+field&&proof.ref===value);
     if(!owners.length&&stockProof)owners=views.filter(v=>v.id===stockProof.view_id&&v.reviewed);
     if(stock.status==='confirmed'&&from.length===1&&from[0].checked!==false&&owners.some(v=>v.id===from[0].view)){
      entries.push({op:index+1,ref:value,parameter:key(name),view:from[0].view,locator:stock.locator,checked:true});
      inheritedSource='f1.'+field;
     }
    }
   }
   const row=entries.length===1?entries[0]:undefined;
   if(row&&Object.hasOwn(row,'support_id')){
    const axis=index===0&&type==='block'&&['x','y','z'].includes(name)?name.toUpperCase():
     index===0&&['ring','cylinder'].includes(type)&&name==='height'?'Z':undefined;
    const support=axis&&source?.field==='value'&&supportForParameter(supportOptions,{...row,axis});
    expect(support&&owners.length===1&&owners[0].id===support.view_id&&owners[0].reviewed,'SUPPORT_PARAMETER_OR_VIEW_MISMATCH');
    usedSupports.set(row,{parameter:key(name),...support});
    entries[0]={...row,checked:true,locator:supportLocator(support)};
   }
   const reason=source&&anchorReason(source,owners,entries,unit,name,refs.get(value)>1,type);
   const confirmed=!!source&&!reason;
   if(confirmed&&sourceProof)usedSourceViews.push({...sourceProof,parameter:key(name)});
   const locator=confirmed?evidenceLocator(entries[0].locator,source):type+' '+name;
   if(!confirmed)problem(source?'CHECK_ANCHOR':'CHECK_LITERAL',index+1,{parameter:key(name),value,reason,
    views:owners.map(v=>v.id),options:labels.filter(t=>t.value===n&&t.unit===unit).map(t=>t.ref)});
   if(owners.length===1)f.view_ids.push(owners[0].id);
   if(source&&source.unit!==unit)problem('UNIT_MISMATCH',index+1,value);
   if(source&&source.field==='value'&&/diameter|outer|inner/.test(name)&&source.kind==='radius')problem('RADIUS_IN_DIAMETER',index+1,value);
   const origin=source?{candidate_ids:[source.candidate_id],source_ref:source.ref,source_box:source.box}:{};
   f.required.push(name);
   f.parameters[name]={value:n,unit,quantity:unit==='pcs'?'count':'length',status:confirmed?'confirmed':'ambiguous',
    ...origin,...(confirmed&&{provenance:{kind:'read',...(inheritedSource&&{from:[inheritedSource],formula:'identity'})}}),locator,note:source?.text??'Не подтверждено по листу',requirement_ids:[req]};
   requirements.push({id:req,feature_id:id,description:locator,...(source&&{box:source.box})});
   links.push({parameter:key(name),ref:source?.ref,confirmed:!!confirmed,...(inheritedSource&&{inherited_source:inheritedSource})});
   return key(name);
  }
  function points(rows,n){
   const field='ops['+index+']['+(type==='turn'?1:2)+']',min=type==='turn'?2:3;
   expect(Array.isArray(rows)&&rows.length>=min&&rows.length<=200,
    'POINTS '+field+' ('+type+') expects '+min+'–200 '+(type==='turn'?'stations [z,D,d]':'vertices [x,y]'));
   return rows.map((a,i)=>{
    expect(Array.isArray(a)&&a.length===n,'POINT_ARITY '+field+'['+i+'] expects '+n+' coordinates');
    return a.map((x,j)=>scalar(x,'point_'+i+'_'+j));
   });
  }
  let op={feature_id:id,type};
  if(type==='block'){
   op.size=p.map((x,i)=>scalar(x,roles[type][i]));span=op.size;
  }else if(type==='cylinder'||type==='ring'){
   op.diameter=scalar(p[0],'outer');op.height=scalar(p.at(-1),'height');
   if(type==='ring')op.inner=scalar(p[1],'inner');
   span=[op.diameter,op.diameter,op.height];
  }else if(type==='turn'){
   op.type='revolved';op.stations=points(p[0],3);
  }else if(type==='pad'){
   op.diameter=scalar(p[0],'diameter');
   op.center=[scalar(p[1],'cx'),scalar(p[2],'cy')];
   op.height=scalar(p[3],'height');op.entry=p[4];
   span=null;
  }else if(['profile','boss','pocket'].includes(type)){
   op.profile='P'+id;
   const spec={id:op.profile,points:points(p[1],2)};
   if(type==='profile'){
    op.height=scalar(p[0],'height');span=[null,null,op.height];
    if(p[2]!==undefined){
     const field='ops['+index+'][3]';
     expect(Array.isArray(p[2]),field+' expects a corner array');
     spec.corners=p[2].map((corner,i)=>{
      expect(Array.isArray(corner)&&corner.length===3&&Number.isSafeInteger(corner[0])&&
       corner[0]>=0&&corner[0]<spec.points.length&&['fillet','chamfer'].includes(corner[1]),
       field+'['+i+'] expects [vertex index, fillet or chamfer, size]');
      return {index:corner[0],type:corner[1],mm:scalar(corner[2],'corner_'+i)};
     });
    }
   }else{
    op.type=type==='boss'?'protrusion':'pocket';op.depth=scalar(p[0],'depth');op.entry=p[2];
    if(type==='boss')span=null;
   }
   profiles.push(spec);
  }else if(type==='thread_hole'){
   const proof=threadProof,thread=proof?.thread;
   expect(proof?.kind==='thread_geometry_proved'&&proof.source_sha256===record.source.sha256&&proof.feature_id===id&&
    thread.source_ref===p[0]&&(p[3]??'Z')==='Z'&&proof.coordinates.every((c,i)=>isDeepStrictEqual(c.expression,p[i+1]))&&
    isDeepStrictEqual(ops[0].slice(1),proof.stock_refs),'THREAD_GEOMETRY_PROOF_REQUIRED');
   const rows=evidence.filter(e=>e.op===index+1&&e.ref===p[0]);
   expect(rows.length===1&&rows[0].checked===true&&rows[0].view===proof.view_id,'THREAD_SOURCE_EVIDENCE_REQUIRED');
   const t={feature_id:id,source_ref:thread.source_ref,type:thread.type,nominal_diameter_mm:thread.nominal_diameter_mm,pitch_mm:thread.pitch_mm,
    fit:thread.fit,side:thread.side,through:true,...(thread.standard&&{standard:thread.standard})};
   const req='r_'+id+'_designation',locator='Резьбовая выноска на окружности отверстия и сквозной проход на разрезе';
   f.thread=t;f.required.push('designation');f.parameters.designation={value:thread.raw,unit:'designation',status:'confirmed',
    candidate_ids:[thread.source_ref],source_ref:thread.source_ref,source_box:thread.box,locator,note:thread.raw,requirement_ids:[req]};
   requirements.push({id:req,feature_id:id,description:locator,box:thread.box,expected_value:thread.raw});
   links.push({parameter:key('designation'),ref:thread.source_ref,confirmed:true});
   op.type='thread_hole';op.thread=t;op.axis='Z';op.through=true;op.center=[scalar(p[1],'cx'),scalar(p[2],'cy')];
   f.view_ids.push(proof.view_id,proof.section.view_id);
  }else{
   op.type=type==='pattern'?'pattern':'hole';
   op.diameter=scalar(p[0],'diameter');
   op.center=[scalar(p[1],'cx'),scalar(p[2],'cy')];
   op.through=type!=='blind';
   if(type==='pattern'){
    op.count=scalar(p[3],'count','pcs');op.pcd=scalar(p[4],'pcd');op.axis=p[5]??'Z';
   }else if(type==='blind'){
    op.depth=scalar(p[3],'depth');op.entry=p[4];op.axis=p[5]??'Z';
    const length=span?.['XYZ'.indexOf(op.axis)];
    if(typeof length==='string'&&typeof op.depth==='string')constraints.push({kind:'blind_depth',refs:[op.depth,length]});
   }else op.axis=p[3]??'Z';
  }
  if(sleeveProjection&&index===0&&type==='turn')f.view_ids.push(sleeveProjection.second.view_id);
  f.view_ids=[...new Set(f.view_ids)];
  if(!f.view_ids.length){problem('OPERATION_VIEW',index+1);f.view_ids=views.filter(v=>v.kind==='view').slice(0,1).map(v=>v.id);}
  steps.push({id:'step_'+id,feature_ids:[id],operation:JSON.stringify(raw),check:'Сверить '+id+' с опорами на видах и проверить материал'});
  construction.push(op);
 }
 expect(evidence.every(row=>!Object.hasOwn(row,'support_id')||usedSupports.has(row)),'SUPPORT_PARAMETER_MISMATCH');
 bindThreads(record,features,construction,draft.threads??[]);
 expect(requirements.length<=500,'REQUIREMENT_LIMIT');
 const unresolved=draft.unresolved??[];
 expect(Array.isArray(unresolved)&&unresolved.every(text),'UNRESOLVED_ARRAY');
 const all=checkRules({...record,body:{...record.body,features}},[...constraints,...(draft.constraints??[])]);
 const engineering={coordinate_system,body_count:1,size_mm,profiles,construction,constraints:all.valid,
  rejected_rules:all.rejected,unresolved:[...unresolved,...problems],frames:draft.frames??[],sections:draft.sections??[],pairs:draft.pairs??[]};
 const body={features,candidate_ids:record.ocr.candidates.map(t=>t.id),ignored_ids:record.body.ignored_ids??[],
  passport:{views,steps,source_requirements:requirements,engineering,description,
   gaps:unresolved.map(question=>({question,box:[0,0,record.source.width,record.source.height]}))}};
 const plan=compile({...record,body},engineering);
 return {body,links,problems,plan,selected_supports:[...usedSupports.values()],source_view_proofs:usedSourceViews,operation_audit:auditOperations(plan,size_mm)};
}
