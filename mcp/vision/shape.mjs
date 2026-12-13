import {parseMark} from './batch.mjs';
import {semantics} from './layers.mjs';
import {center,contains} from './regions.mjs';
import {compile} from './compiler.mjs';
import {checkRules} from './repair.mjs';
const fields={value:'value_mm',depth:'depth_mm',count:'quantity',pcd:'pitch_diameter_mm'};
const text=s=>typeof s==='string'&&!!s.trim()&&s.length<=1200;
const number=s=>typeof s==='number'&&Number.isFinite(s)&&Math.abs(s)<=1e6;
const expect=(ok,msg)=>{if(!ok)throw Error(msg);};
export function catalogue(record){
 const result=[];
 for(const t of semantics(record)){
  if(!['size','location'].includes(t.role)||record.body.ignored_ids?.includes(t.id))continue;
  const mark=parseMark(t.text);
  if(!mark)continue;
  for(const [key,name] of Object.entries(fields)){
   if(!Number.isFinite(mark[name])||key==='count'&&mark.quantity===1&&!/^\s*1\s*[xх×]/iu.test(t.text))continue;
   result.push({ref:t.id+(key==='value'?'':'.'+key),value:mark[name],unit:key==='count'?'pcs':'mm',field:key,
    text:t.text,box:t.box,kind:mark.kind,candidate_id:t.id,hint:t.hint});
  }
 }
 return result;
}
const arities={block:[3],cylinder:[2],ring:[3],turn:[1],profile:[2,3],hole:[3,4],blind:[5,6],
 pattern:[5,6],pocket:[3],boss:[3]};
const roles={block:['x','y','z'],cylinder:['diameter','height'],ring:['outer','inner','height']};
function command(raw){
 expect(Array.isArray(raw)&&Object.hasOwn(arities,raw[0]),'UNKNOWN_COMMAND');
 const [type,...p]=raw;expect(arities[type].includes(p.length),'ARITY '+type);
 return {type,p};
}
export function shapeDraft(record,graphics,draft){
 const {ops,size_mm,datum,description}=draft??{};
 expect(Array.isArray(ops)&&ops.length&&ops.length<=32,'1–32 operations required');
 expect(Array.isArray(size_mm)&&size_mm.length===3&&size_mm.every(n=>number(n)&&n>0),'positive XYZ required');
 expect(text(datum)&&text(description),'datum and description required');
 const labels=catalogue(record),byId=new Map(labels.map(t=>[t.ref,t]));
 const features=[],requirements=[],profiles=[],construction=[],steps=[],problems=[],constraints=[],links=[];
 const views=graphics.views.map(v=>{
  const selected=draft.views?.find(s=>s.id===v.id);
  return {id:v.id,kind:['view','detail','section','isometry','title','notes'].includes(selected?.kind)?selected.kind:'view',
   box:v.box,reviewed:selected?.reviewed===true,label:text(selected?.label)?selected.label:v.id};
 });
 const problem=(code,index,detail)=>problems.push({code,index,detail});
 if(!views.length)problem('VIEW_MISSING',0);
 for(const s of draft.views??[])if(!views.some(v=>v.id===s.id))problem('UNKNOWN_VIEW',0,s.id);
 let span;
 for(const [index,raw] of ops.entries()){
  const {type,p}=command(raw),id='f'+(index+1);
  const f={id,label:type,view_ids:[],required:[],parameters:{}};
  features.push(f);
  const key=name=>id+'.'+name;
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
   const attachment=draft.evidence?.find(e=>e.ref===value&&e.op===index+1);
   const confirmed=source&&source.unit===unit&&text(attachment?.locator)&&attachment?.checked===true&&
    views.some(v=>v.id===attachment.view&&v.reviewed&&['section','view','detail'].includes(v.kind));
   const locator=confirmed?attachment.locator:type+' '+name;
   if(!confirmed)problem(source?'CHECK_ANCHOR':'CHECK_LITERAL',index+1,{parameter:key(name),value,options:labels.filter(t=>t.value===n&&t.unit===unit).map(t=>t.ref)});
   if(attachment&&views.some(v=>v.id===attachment.view))f.view_ids.push(attachment.view);
   else if(source)for(const v of views)if(contains(v.box,center(source.box)))f.view_ids.push(v.id);
   if(source&&source.unit!==unit)problem('UNIT_MISMATCH',index+1,value);
   if(source&&source.field==='value'&&/diameter|outer|inner/.test(name)&&source.kind==='radius')problem('RADIUS_IN_DIAMETER',index+1,value);
   const evidence=source?{candidate_ids:[source.candidate_id],source_box:source.box}:{};
   f.required.push(name);
   f.parameters[name]={value:n,unit,quantity:unit==='pcs'?'count':'length',status:confirmed?'confirmed':'ambiguous',
    ...evidence,locator,note:source?.text??'Не подтверждено по листу',requirement_ids:[req]};
   requirements.push({id:req,feature_id:id,description:locator,...(source&&{box:source.box})});
   links.push({parameter:key(name),ref:source?.ref,confirmed:!!confirmed});
   return key(name);
  }
  function points(rows,n){
   expect(Array.isArray(rows)&&rows.length>1&&rows.length<=200,'POINTS');
   return rows.map((a,i)=>{
    expect(Array.isArray(a)&&a.length===n,'POINT_ARITY');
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
  }else if(['profile','boss','pocket'].includes(type)){
   op.profile='P'+id;
   const spec={id:op.profile,points:points(p[1],2)};
   if(type==='profile'){
    op.height=scalar(p[0],'height');span=[null,null,op.height];
    if(p[2])spec.corners=p[2].map(([index,kind,mm],i)=>({index,type:kind,mm:scalar(mm,'corner_'+i)}));
   }else{
    op.type=type==='boss'?'protrusion':'pocket';op.depth=scalar(p[0],'depth');op.entry=p[2];
    if(type==='boss')span=null;
   }
   profiles.push(spec);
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
  f.view_ids=[...new Set(f.view_ids)];
  if(!f.view_ids.length){problem('OPERATION_VIEW',index+1);f.view_ids=views.filter(v=>v.kind==='view').slice(0,1).map(v=>v.id);}
  steps.push({id:'step_'+id,feature_ids:[id],operation:JSON.stringify(raw),check:'Сверить '+id+' с опорами на видах и проверить материал'});
  construction.push(op);
 }
 expect(requirements.length<=500,'REQUIREMENT_LIMIT');
 const unresolved=draft.unresolved??[];
 expect(Array.isArray(unresolved)&&unresolved.every(text),'UNRESOLVED_ARRAY');
 const all=checkRules({...record,body:{...record.body,features}},[...constraints,...(draft.constraints??[])]);
 const engineering={coordinate_system:{origin:datum,axes:'XYZ'},body_count:1,size_mm,profiles,construction,constraints:all.valid,
  rejected_rules:all.rejected,unresolved:[...unresolved,...problems],frames:draft.frames??[],sections:draft.sections??[],pairs:draft.pairs??[]};
 const body={features,candidate_ids:record.ocr.candidates.map(t=>t.id),ignored_ids:record.body.ignored_ids??[],
  passport:{views,steps,source_requirements:requirements,engineering,description,
   gaps:unresolved.map(question=>({question,box:[0,0,record.source.width,record.source.height]}))}};
 const plan=compile({...record,body},engineering);
 return {body,links,problems,plan};
}
