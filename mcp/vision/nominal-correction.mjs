import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {parseMark} from './batch.mjs';

const worldAxes=['X','Y','Z'];
const mm=unit=>unit==='mm'||unit==='мм';
const nominal=c=>parseMark(c?.text??'')?.value_mm;
const overlaps=([x,y,w,h],[a,b,c,d])=>
 Math.max(0,Math.min(x+w,a+c)-Math.max(x,a))*Math.max(0,Math.min(y+h,b+d)-Math.max(y,b))>=.55*Math.min(w*h,c*d);

export function simpleStock(record){
 const ir=record.body.passport.engineering;
 const [stock]=ir?.construction??[];
 if(!record.ocr?.geometry_review||ir?.construction?.length!==1||stock.type!=='block'||
    !Array.isArray(stock.size)||stock.size.length!==3||new Set(stock.size).size!==3||
    !stock.size.every(key=>typeof key==='string'&&key.startsWith(stock.feature_id+'.'))||
    !Array.isArray(ir.size_mm)||ir.size_mm.length!==3)return;
 const feature=record.body.features.find(row=>row.id===stock.feature_id);
 if(record.body.features.length!==1||!feature||Object.keys(feature.parameters).length!==3)return;
 return {ir,stock,feature};
}

function disputed(record,mark,issues){
 const coverage=record.ocr.managed_reading?.coverage;
 const labels=coverage?.labels??[];
 return issues.some(issue=>issue.code==='UNRESOLVED_CALLOUT'&&labels.some(label=>label.id===issue.id&&overlaps(label.box,mark.box)))||
  record.ocr.candidates.some(raw=>raw.id!==mark.candidate_id&&['size','location'].includes(raw.role)&&
   overlaps(raw.box,mark.box)&&nominal(raw)!==mark.value);
}

// A stock envelope that is visible and dimensioned on two independently
// annotated projections can corroborate a stale draft scalar. The raster is
// used to locate witnesses and align projections, never to supply the value.
export function stockNominalCorrections(record,options,layout,marks,issues=[],sheetUnit){
 const stockData=simpleStock(record);
 if(!stockData||!layout||!record.source.sha256||sheetUnit&&sheetUnit.unit!=='mm')return [];
 const {stock,feature,ir}=stockData;
 const hasUnit=text=>/(?:мм|mm)\s*$/iu.test(text)||
  !!(sheetUnit?.frame_id&&/^\s*\d+(?:[.,]\d+)?\s*$/u.test(text));
 const ortho=record.body.passport.views.filter(view=>view.kind==='view'&&view.reviewed&&feature.view_ids.includes(view.id));
 const markByRef=new Map(marks.map(mark=>[mark.ref,mark]));
 return stock.size.flatMap((name,index)=>{
  const axis=worldAxes[index],key=name.slice(stock.feature_id.length+1),parameter=feature.parameters[key];
  if(parameter?.status!=='confirmed'||!mm(parameter.unit)||!Number.isFinite(parameter.value)||
     parameter.value!==ir.size_mm[index]||parameter.candidate_ids?.length!==1)return [];
  const evidence=options.filter(row=>row.axis===axis&&row.kind==='overall'&&ortho.some(v=>v.id===row.view_id));
  if(evidence.length!==2||new Set(evidence.map(row=>row.view_id)).size!==2||
     new Set(evidence.map(row=>row.ref)).size!==2)return [];
  const rows=evidence.map(row=>({row,mark:markByRef.get(row.ref)}));
  if(rows.some(({row,mark})=>{
   const frame=ir.frames?.filter(f=>f.view_id===row.view_id);
   return row.status!=='candidate'||![layout.front,layout.plan,layout.side].includes(row.projection_view_id)||
    frame?.length!==1||!Array.isArray(frame[0].axes)||
    !isDeepStrictEqual(frame[0].axes.map(value=>value.replace(/^-/,'').toUpperCase()),
     row.projection_view_id===layout.front?['X','Z']:row.projection_view_id===layout.side?['Y','Z']:['X','Y'])||
    !row.anchors_px||row.anchors_px.length!==2||!isDeepStrictEqual(row.supports?.map(s=>s.side),[0,1])||
    row.extension_ids?.length!==2||!row.extension_ids.every(Boolean)||new Set(row.extension_ids).size!==2||
    !mark||mark.kind!=='linear'||mark.unit!=='mm'||mark.field!=='value'||!(mark.value>0)||
    !hasUnit(mark.text)||disputed(record,mark,issues);
  }))return [];
  const original=rows.find(({mark})=>parameter.source_ref===mark.ref&&parameter.candidate_ids[0]===mark.candidate_id&&
   isDeepStrictEqual(parameter.source_box,mark.box));
  if(!original||overlaps(rows[0].mark.box,rows[1].mark.box)||
     rows[0].mark.value!==rows[1].mark.value||parameter.value===original.mark.value)return [];
  return [{drawing_id:record.drawing_id,source_sha256:record.source.sha256,source_revision:record.revision,
   parameter:name,axis,old_value:parameter.value,new_value:original.mark.value,unit:'mm',reason:'TWO_PRINTED_OUTER_DIMENSIONS',
   ...(parameter.note&&{previous_note:parameter.note}),
   ...(sheetUnit&&{sheet_unit:{frame_id:sheetUnit.frame_id,literal:sheetUnit.literal,box:sheetUnit.crop}}),
   sources:rows.map(({row,mark})=>({ref:mark.ref,candidate_id:mark.candidate_id,text:mark.text,box:mark.box,
    view_id:row.view_id,anchors_px:row.anchors_px,extension_ids:row.extension_ids}))}];
 });
}

export function correctedStockBody(record,corrections){
 if(!corrections.length||!simpleStock(record))return;
 if(corrections.some(c=>c.drawing_id!==record.drawing_id||c.source_revision!==record.revision||
  c.source_sha256!==record.source.sha256))return;
 const body=structuredClone(record.body);
 const {ir,stock,feature}=simpleStock({...record,body});
 for(const c of corrections){
  const i=worldAxes.indexOf(c.axis);
  if(i<0||stock.size[i]!==c.parameter)return;
  const key=c.parameter.slice(stock.feature_id.length+1),parameter=feature.parameters[key];
  if(parameter.value!==c.old_value||!(c.new_value>0)||!Number.isFinite(c.new_value))return;
  const primary=c.sources.find(source=>source.ref===parameter.source_ref&&
   source.candidate_id===parameter.candidate_ids?.[0]&&isDeepStrictEqual(source.box,parameter.source_box));
  if(!primary)return;
  parameter.value=c.new_value;
  parameter.note=primary.text;
  ir.size_mm[i]=c.new_value;
  for(const requirement of body.passport.source_requirements??[]){
   if(requirement.feature_id===feature.id&&parameter.requirement_ids?.includes(requirement.id)&&
      requirement.expected_value===c.old_value)requirement.expected_value=c.new_value;
  }
 }
 return body;
}

export function stockNominalRecheck(record,layout,options=[],marks=[]){
 const data=simpleStock(record);
 if(!data)return;
 const {ir,stock,feature}=data;
 const markByRef=new Map(marks.map(mark=>[mark.ref,mark]));
 const conflicts=worldAxes.flatMap((axis,i)=>{
  const linked=options.filter(row=>row.axis===axis&&row.kind==='overall');
  const values=new Set(linked.map(row=>markByRef.get(row.ref)?.value).filter(Number.isFinite));
  return values.size>1?[i]:[];
 });
 if(conflicts.length>1)return;
 const lengths=layout?.extent_px;
 let suspect=conflicts;
 let reason='CONFLICTING_NOMINAL_SOURCES';
 if(!suspect.length){
  if(!Array.isArray(lengths)||lengths.length!==3||!lengths.every(n=>Number.isFinite(n)&&n>0)||
     !ir.size_mm.every(n=>Number.isFinite(n)&&n>0))return;
  const scales=lengths.map((v,i)=>v/ir.size_mm[i]);
  suspect=scales.flatMap((scale,i)=>{
   const [a,b]=scales.filter((_,j)=>i!==j);
   return Math.abs(a-b)<=.05*Math.max(a,b)&&Math.abs(scale-(a+b)/2)>.16*Math.max(a,b)?[i]:[];
  });
  reason='CHECK_PROPORTIONS';
 }
 if(suspect.length!==1)return;
 const [i]=suspect,parameter=stock.size[i],axis=worldAxes[i];
 const current=feature.parameters[parameter.slice(stock.feature_id.length+1)];
 if(!current?.source_ref||!current.source_box)return;
 const matching=options.filter(row=>row.ref===current.source_ref&&row.axis===axis);
 const support=matching.length===1?matching[0]:undefined;
 const [x,y,w,h]=current.source_box;
 const u=x+w/2,v=y+h/2;
 const containing=record.body.passport.views.filter(view=>{
  if(!view.reviewed||!view.box)return false;
  const [a,b,c,d]=view.box;
  return u>=a&&u<=a+c&&v>=b&&v<=b+d;
 });
 const view_id=support?.view_id??(containing.length===1?containing[0].id:undefined);
 const points=[[x,y],[x+w,y+h],...(support?.anchors_px??[])];
 const padding=Math.max(12,Math.min(w,h));
 const left=Math.max(0,Math.floor(Math.min(...points.map(p=>p[0]))-padding));
 const top=Math.max(0,Math.floor(Math.min(...points.map(p=>p[1]))-padding));
 const right=Math.min(record.source.width,Math.ceil(Math.max(...points.map(p=>p[0]))+padding));
 const bottom=Math.min(record.source.height,Math.ceil(Math.max(...points.map(p=>p[1]))+padding));
 const question_id=createHash('sha256').update(JSON.stringify([record.drawing_id,record.source.sha256,
  parameter,current.source_ref,current.source_box,reason,support?.anchors_px])).digest('hex').slice(0,20);
 return {question_id,parameter,axis,source_ref:current.source_ref,view_id,
  source_box:current.source_box,anchors_px:support?.anchors_px,
  box:right>left&&bottom>top?[left,top,right-left,bottom-top]:current.source_box,reason,
  question:(view_id?'Вид '+view_id+'. ':'')+'Перечитай только эту надпись и проверь обе её опоры на исходном виде.'};
}