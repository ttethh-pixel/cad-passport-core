import {enabled113} from './select113.mjs';
import {anchorBrief} from './anchors111.mjs';

// The identifier belongs to the crop, never to an inferred reading.
export function readingTasks(sheet,readFirst=false){
 const {label_ids}=anchorBrief(sheet);
 return label_ids.map(label_id=>{
  const l=sheet.dimensions.links.find(x=>x.label_id===label_id);
  return {label_id,view_id:l.view_id,axis:l.axis,kind:l.kind,
   prompt:readFirst?'Для надписи из очереди вызови tflex_dimension_page. Передай literal, frame_id, value и kind. Если на кадре нет суффикса и общие единицы не подтверждены, передай unit=unknown. Для сомнения в самом числе передай value=null.':'Прочитай одну размерную надпись на фрагменте. Верни JSON {"value":число или null,"unit":"mm","kind":"linear"}. '+
    'Для диаметра kind=diameter, радиуса radius, глубины depth. Единица mm, cm или in. '+
    'Десятичная запятая означает дробь. Не бери допуск, число повторов или угол вместо номинала. Если не уверен, value=null.'+(enabled113('links')?' Для Ø укажи quantity, pitch_diameter_mm и depth_mm только если явно подписаны. Не читай рамку допуска как размер.':'')};
 });
}
const kinds=new Set(['overall','linear','diameter','radius','depth','step']);
const units=new Set(['mm','cm','in','мм','см','дюйм']);
export function bindReadings(tasks,answers){
 const accepted=[],rejected=[],valid=new Map(tasks.map(x=>[x.label_id,x]));
 const rows=new Map();
 for(const a of answers){
  const id=a?.label_id;
  if(!valid.has(id)){rejected.push({code:'UNKNOWN_LABEL'});continue;}
  rows.set(id,rows.has(id)?null:a);
 }
 for(const [label_id,task] of valid){
  const a=rows.get(label_id);
  const reject=code=>rejected.push({label_id,code});
  if(a===null){reject('DUPLICATE_READING');continue;}
  if(!a||a.value==null){reject('UNREADABLE');continue;}
  const v=typeof a.value==='string'&&/^\d+(?:[.,]\d+)?$/.test(a.value.trim())?
   Number(a.value.trim().replace(',','.')):a.value;
  if(!Number.isFinite(v)||v<=0||v>1e6||!units.has(a.unit)||!kinds.has(a.kind)){reject('INVALID_READING');continue;}
  const extra={};
  if(enabled113('links')&&a.kind==='diameter'){
   if(Number.isInteger(a.quantity)&&a.quantity>=2&&a.quantity<=100)extra.quantity=a.quantity;
   for(const k of ['pitch_diameter_mm','depth_mm'])if(Number.isFinite(a[k])&&a[k]>0&&a[k]<=1e6)extra[k]=a[k];
  }
  accepted.push({label_id,value:v,unit:a.unit,kind:a.kind,...extra});
 }
 const evidence=accepted.map(x=>{
  const t=valid.get(x.label_id);
  return [x.label_id,x.value,x.unit,x.kind,t.view_id,t.axis,t.kind];
 });
 return {accepted,rejected,advice:evidence.length?
  'Независимые чтения [метка,номинал,единица,тип,вид,ось,предполагаемая опора] '+JSON.stringify(evidence)+
  '. Сверь на исходнике. Не считай уступ габаритом. В ответе не дублируй readings.':''};
}

// Repairs are deliberately restricted to an outer Markdown fence and a
// trailing comma. Truncated operations must be regenerated, never completed.
export function recoverResponse(raw,phase='initial'){
 const retry={action:'retry',instruction:phase==='review'?
  'Верни один объект JSON с целым choice из списка и коротким why.':
  'Повтори ответ один раз по исходному чертежу. Только компактный JSON без пояснений. Сохрани обязательные поля, числовые размеры и операции. Не повторяй строки.'};
 if(typeof raw!=='string'||!raw.length||raw.length>65536)return retry;
 let s=raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,'$1');
 // Match entire quoted tokens before commas so literals stay byte-for-byte intact.
 s=s.replace(/"(?:[^"\\]|\\.)*"|,\s*(?=[}\]])/g,t=>t.startsWith(',')?'':t);
 try{
  const value=JSON.parse(s);
  if(!value||Array.isArray(value)||typeof value!=='object')return retry;
  if(phase==='initial'&&(!Array.isArray(value.ops)||!value.ops.length||!value.size_mm||
    !value.datum||typeof value.description!=='string'||!Array.isArray(value.unresolved)))return retry;
  if(phase==='review'&&(!Number.isInteger(value.choice)||value.choice<0))return retry;
  if(phase==='label'&&!Object.hasOwn(value,'value'))return retry;
  return {action:'validate',repaired:s!==raw.trim(),value};
 }catch{return retry;}
}
