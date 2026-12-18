export const observationVersion='1.0.0';

const mm=value=>Number(value.replace(',','.'));
const number=String.raw`\d+(?:[.,]\d+)?`;
const metric=new RegExp(String.raw`^[MМ]\s*(${number})(?:\s*[xX×хХ]\s*(${number}))?(?:\s*[-−–‑]\s*(\d+[A-Za-z]))?(?:\s+((?:ISO|DIN|ГОСТ)\s*[\d.:-]+))?$`,'u');
const chamfer=new RegExp(String.raw`^(${number})\s*[xX×хХ]\s*(${number})\s*°$`,'u');

export function parseMark(raw){
  const normalized=raw.toUpperCase().replace(/\s+/gu,'').replaceAll(',','.').replace(/[⌀ФΦ]/gu,'Ø').replace(/[XХ×]/gu,'x');
  // A through modifier belongs to the diameter before any pitch-circle clause.
  const opening=/^((?:\d+x)?Ø\d+(?:\.\d+)?(?:±\d+(?:\.\d+)?)?)THR(?:OUGH|U)(?=$|ON|EQUALLYSPACEDON|PCD)/u.exec(normalized);
  const s=opening?opening[1]+normalized.slice(opening[0].length):normalized;
  const through=opening?{through:true}:{};
  // Keep the pattern circle independent of the hole count and diameter.
  const pattern=/^(\d+)xØ(\d+(?:\.\d+)?)(?:±(\d+(?:\.\d+)?))?(?:EQUALLYSPACEDON|ON|ПО|РАВНОМЕРНОПО)?(?:Ø(\d+(?:\.\d+)?)(?:PCD|БЦД)|(?:PCD|БЦД)Ø?(\d+(?:\.\d+)?))$/u.exec(s);
  if(pattern&&Number.isSafeInteger(+pattern[1])&&+pattern[1]>0)return {kind:'diameter',quantity:+pattern[1],
    value_mm:+pattern[2],...(pattern[3]&&{tolerance_mm:+pattern[3]}),pitch_diameter_mm:Number(pattern[4]??pattern[5]),...through};
  const m=/^(?:(\d+)x(?=[ØRCС]))?([ØRCС]?)(\d+(?:\.\d+)?)(?:±(\d+(?:\.\d+)?))?(?:[↧↓](\d+(?:\.\d+)?))?$/u.exec(s);
  if(!m||(m[1]!==undefined&&(!Number.isSafeInteger(+m[1])||+m[1]<1)))return null;
  return {kind:({'Ø':'diameter',R:'radius',C:'chamfer','С':'chamfer'})[m[2]]??'linear',
    value_mm:Number(m[3]),quantity:Number(m[1]??1),...(m[4]&&{tolerance_mm:Number(m[4])}),...(m[5]&&{depth_mm:Number(m[5])}),...through};
}

export function readTypedObservation(raw){
 const text=raw.trim();
 // A trailing through modifier is part of the thread callout, not a second
 // nominal or a standard. Keep fit case (internal/external) unchanged.
 const through=/\s+(?:THRU|THROUGH|СКВОЗНОЕ|СКВОЗНАЯ|СКВОЗЬ)\s*$/iu.exec(text);
 const thread=metric.exec(through?text.slice(0,through.index).trimEnd():text);
 if(thread)return {kind:'thread',type:'metric',nominal_diameter_mm:mm(thread[1]),
  ...(thread[2]&&{pitch_mm:mm(thread[2])}),...(thread[3]&&{fit:thread[3]}),...(thread[4]&&{standard:thread[4]}),...(through&&{through:true})};
 const angle=chamfer.exec(text);
 if(angle)return {kind:'chamfer',value_mm:mm(angle[1]),angle_deg:mm(angle[2])};
 const count=/^(\d+)\s*(?:отв\.?|holes?)?$/iu.exec(text);
 if(count&&Number.isSafeInteger(+count[1])&&+count[1]>0)return {kind:'count',quantity:+count[1]};
 return parseMark(text);
}

export function observationFor(row){
 if(!['size','location','count'].includes(row.role))return null;
 const mark=readTypedObservation(row.text);
 if(mark?.kind==='count'&&row.role!=='count')return ['size','location'].includes(row.role)&&row.kind==='linear'&&!/\D/u.test(row.text.trim())
  ?{kind:'linear',value_mm:mark.quantity}:null;
 return mark;
}

export function normalizeReading(row){
 if(!row||typeof row.text!=='string')return row;
 const observation=readTypedObservation(row.text);
 if(row.kind==='count'&&(row.role==='count'||row.role==='size')&&observation){
  if(observation.kind==='count'){
   const {kind,...rest}=row;
   return {...rest,role:'count'};
  }
  if(observation.quantity>1&&['diameter','chamfer'].includes(observation.kind))return {...row,kind:observation.kind,role:'size'};
 }
 if(row.role==='count'&&['chamfer','diameter'].includes(observation?.kind)&&observation.quantity>1&&
    (row.kind===undefined||row.kind===observation.kind))return {...row,kind:observation.kind,role:'size'};
 return row;
}
