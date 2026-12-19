import {normalizeReading,observationFor} from './observations.mjs';

const identity=value=>typeof value==='string'&&value.trim().length>0;
const units={mm:['mm',1],cm:['mm',10],m:['mm',1000],deg:['deg',1],count:['pcs',1],pcs:['pcs',1],boolean:['boolean',1],text:['text',1]};

function canonicalFields(fields){
  if(!Array.isArray(fields))return null;
  const result=[];
  for(const field of fields){
    const unit=Object.hasOwn(units,field?.unit)?units[field.unit]:null;
    if(!identity(field?.role)||!unit||result.some(f=>f.role===field.role))return null;
    const value=field.value;
    if(unit[0]==='text'?typeof value!=='string':unit[0]==='boolean'?typeof value!=='boolean':!Number.isFinite(value))return null;
    result.push({role:field.role,value:typeof value==='number'?value*unit[1]:value,unit:unit[0]});
  }
  return result;
}

function fieldsFromMark(mark,raw){
  const fields=[];
  const add=(role,value,unit)=>{if(value!==undefined)fields.push({role,value,unit});};
  add('nominal',mark.value_mm??mark.nominal_diameter_mm,'mm');
  if(mark.kind==='count'||/^\s*\d+\s*[xX×хХ]/u.test(raw))add('count',mark.quantity,'pcs');
  add('depth',mark.depth_mm,'mm');
  add('angle',mark.angle_deg,'deg');
  add('pitch',mark.pitch_mm,'mm');
  add('pitch_diameter',mark.pitch_diameter_mm,'mm');
  add('tolerance',mark.tolerance_mm,'mm');
  add('fit',mark.fit,'text');
  add('standard',mark.standard,'text');
  add('through',mark.through,'boolean');
  return fields;
}

const unitText={mm:'mm',мм:'mm',cm:'cm',см:'cm',m:'m',м:'m',deg:'deg','°':'deg'};

// The adapter conveys the original reading and its observed semantic role.
// No normalized value is confirmed as a feature parameter by this function.
export function normalizeSourceObservation(row){
  const original=structuredClone(row);
  const trace={id:row?.id,view_id:row?.view_id,box:row?.box,raw:row?.raw,original};
  if(!identity(row?.id)||typeof row.raw!=='string')return {...trace,status:'invalid',fields:[]};
  if(row.status==='excluded')return {...trace,status:identity(row.exclusion_proof)?'excluded':'unreadable',fields:[]};
  if(row.status==='unreadable'||!row.raw.trim()||row.raw.trim()==='?')return {...trace,status:'unreadable',fields:[]};
  if(row.status==='conflict')return {...trace,status:'conflict',fields:[]};
  // A Latin D is accepted only when the input reader explicitly classified
  // this same source as a diameter (for example a Kompas transcription).
  const notation=row.kind==='diameter'?row.raw.replace(/(^|[xX×хХ]\s*)D(?=\d)/gu,'$1Ø'):row.raw;
  const reading=normalizeReading({text:notation,role:row.role,kind:row.kind});
  let mark=observationFor(reading);
  let parsed=mark?fieldsFromMark(mark,notation):null;
  const withUnit=/^\s*(\d+(?:[.,]\d+)?)\s*(mm|мм|cm|см|m|м|deg|°)\s*$/iu.exec(notation);
  if(!parsed&&withUnit&&['size','location'].includes(row.role)){
    const unit=unitText[withUnit[2].toLowerCase()];
    parsed=canonicalFields([{role:'nominal',value:Number(withUnit[1].replace(',','.')),unit}]);
    mark={kind:unit==='deg'?'angle':'linear'};
  }
  const declared=row.fields===undefined?undefined:canonicalFields(row.fields);
  if(!parsed?.length)return {...trace,status:'unsupported',fields:[]};
  if(declared===null||declared?.some(field=>!parsed.some(p=>p.role===field.role&&p.value===field.value&&p.unit===field.unit)))
    return {...trace,kind:mark.kind,status:'conflict',fields:[],parsed_fields:parsed};
  return {...trace,kind:mark.kind,status:'read',fields:parsed};
}
