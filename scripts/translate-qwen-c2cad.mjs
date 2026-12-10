/** Translate golden primitives offline; the caller must still pin an empty document and preflight through MCP. */
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileBuildPlan} from '../mcp/workflows.mjs';

const source='https://github.com/c2cad-bench/c2cad-bench/blob/main/data/cases.jsonl';
const positive=value=>Number.isFinite(value)&&value>0;
const vector=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite);
const ref=key=>({$step:key});
const step=(key,id,args)=>({key,id,args:{name:key,...args}});
const boxKeys=['id','type','center','size'];
const cylinderKeys=['id','type','center','axis','radius','height'];
const pipeKeys=['id','type','center','axis','inner_radius','outer_radius','height'];
const allowedFields={box:boxKeys,cylinder:cylinderKeys,pipe:pipeKeys};

class PrimitiveError extends Error {
  constructor(code,message){super(message);this.code=code;}
}

function dimensions(shape){
  const {type,center,axis}=shape;
  if(!Object.hasOwn(allowedFields,type))
    throw new PrimitiveError('unsupported_primitive','No checked native plan for this primitive');
  if(Object.keys(shape).some(key=>!allowedFields[type].includes(key)))
    throw new PrimitiveError('unsupported_fields','The primitive contains fields outside the supported schema');
  if(!vector(center))throw new PrimitiveError('invalid_geometry','Expected a finite world center');
  if(type==='box'){
    if(!vector(shape.size)||!shape.size.every(positive))
      throw new PrimitiveError('invalid_geometry','Expected three positive box sizes');
    return {size:shape.size,volume:shape.size.reduce((total,value)=>total*value,1)};
  }
  const outer=type==='pipe'?shape.outer_radius:shape.radius;
  const inner=type==='pipe'?shape.inner_radius:0;
  if(!positive(outer)||!positive(shape.height)||(type==='pipe'&&(!positive(inner)||inner>=outer)))
    throw new PrimitiveError('invalid_geometry','Expected a positive height and valid radii');
  if(axis===undefined)throw new PrimitiveError('missing_axis','Expected an explicitly supplied world axis');
  const axial=vector(axis)?axis.findIndex(value=>Math.abs(value)===1):-1;
  if(axial<0||axis.some((value,index)=>index!==axial&&value!==0))
    throw new PrimitiveError('unsupported_axis','Only the three world axes are supported for this primitive');
  const size=center.map((_,index)=>index===axial?shape.height:2*outer);
  const volume=Math.PI*(outer-inner)*(outer+inner)*shape.height;
  return {size,volume,axial,outer,inner};
}

function translatePrimitive(shape,source_index){
  if(!shape||typeof shape!=='object'||Array.isArray(shape)||typeof shape.type!=='string'||
      (Object.hasOwn(shape,'id')&&!(typeof shape.id==='string'||Number.isSafeInteger(shape.id))))
    throw new PrimitiveError('invalid_geometry','Expected a primitive with a type and optional source ID');
  const {size,volume,axial,outer,inner}=dimensions(shape);
  const center=shape.center;
  const min_mm=center.map((value,index)=>value-size[index]/2);
  const max_mm=center.map((value,index)=>value+size[index]/2);
  if(!positive(volume)||!vector(min_mm)||!vector(max_mm)||min_mm.some((value,index)=>value>=max_mm[index]))
    throw new PrimitiveError('invalid_geometry','Dimensions cannot be represented as finite bounds and volume');
  const key='shape_'+(source_index+1);
  const expected={source_id:shape.id??null,source_index,type:shape.type,result_step:key,
    center_mm:center,min_mm,max_mm,volume_mm3:volume};
  if(shape.type==='box'){
    const [x_mm,y_mm,z_mm]=size;
    return {expected,steps:[step(key,'create_block',{center_mm:center,x_mm,y_mm,z_mm})]};
  }
  const axis='XYZ'[axial],height_mm=shape.height;
  const cylinder=(key,radius,height)=>step(key,'create_cylinder',
    {axis,center_mm:center,diameter_mm:2*radius,height_mm:height});
  Object.assign(expected,{axis,outer_radius_mm:outer});
  if(shape.type==='cylinder')return {expected,steps:[cylinder(key,outer,height_mm)]};

  // Cutter overlap extends outside both end faces and leaves the modeled length unchanged.
  const toolHeight=height_mm+.02;
  if(toolHeight<=height_mm)throw new PrimitiveError('invalid_geometry','Cutter clearance cannot be represented');
  const blank=key+'_blank', tool=key+'_cutter';
  const wallPoint=[...center];
  wallPoint[(axial+1)%3]+=inner+(outer-inner)/2;
  Object.assign(expected,{inner_radius_mm:inner,samples:[
    {point_mm:center,enclosure:'outside'},{point_mm:wallPoint,enclosure:'inside'},
  ]});
  return {expected,steps:[cylinder(blank,outer,height_mm),cylinder(tool,inner,toolHeight),
    step(key,'boolean',{type:'Subtract',target_ref:ref(blank),tool_ref:ref(tool)})]};
}

export function translateC2cadCase(record){
  const result={id:record?.case_id??null,status:'invalid',steps:[],checks:[],expected_geometry:[],unsupported:[]};
  const reject=(code,message,fields={})=>{result.unsupported.push({code,message,...fields});return result;};
  if(typeof result.id!=='string'||!result.id.trim())return reject('invalid_case','Expected a case_id');
  let shapes;
  try {
    shapes=typeof record.golden_shapes_json==='string'?JSON.parse(record.golden_shapes_json):record.golden_shapes_json;
  } catch {
    return reject('invalid_case','golden_shapes_json must contain a JSON primitive array');
  }
  if(!Array.isArray(shapes)||!shapes.length||
      (Object.hasOwn(record,'expected_shape_count')&&record.expected_shape_count!==shapes.length))
    return reject('invalid_case','Expected a nonempty primitive array consistent with expected_shape_count');
  const parts=[];
  for(const [index,shape] of shapes.entries()){
    try {
      parts.push(translatePrimitive(shape,index));
    } catch(error){
      if(!(error instanceof PrimitiveError))throw error;
      reject(error.code,error.message,{source_id:shape?.id??null,source_index:index,type:shape?.type??null});
    }
  }
  if(result.unsupported.length){
    if(!result.unsupported.some(item=>item.code==='invalid_geometry'))result.status='unsupported';
    return result;
  }
  const steps=parts.flatMap(part=>part.steps);
  try {
    compileBuildPlan({steps});
  } catch(error){
    result.status='unsupported';
    return reject('native_plan_rejected',error.message,{step_count:steps.length});
  }
  result.status='ready';
  result.steps=steps;
  result.expected_geometry=parts.map(part=>part.expected);
  result.checks=result.expected_geometry.flatMap(item=>[
    {after:item.result_step,scope:'result_body',expected:{
      size_mm:item.max_mm.map((value,axis)=>value-item.min_mm[axis]),volume_mm3:item.volume_mm3,
    }},
    ...(item.samples?[{after:item.result_step,scope:'material',expected:{samples:item.samples}}]:[]),
  ]);
  return result;
}

async function main(){
  const [input,output,...extra]=process.argv.slice(2);
  if(!input||!output||extra.length)throw Error('Usage: node scripts/translate-qwen-c2cad.mjs <cases.jsonl> <new-output.json>');
  const raw=await readFile(input);
  const cases=raw.toString('utf8').replace(/^\uFEFF/,'').split(/\r?\n/).flatMap((line,index)=>{
    if(!line.trim())return [];
    try {return [translateC2cadCase(JSON.parse(line))];}
    catch(error){throw Error('Input line '+(index+1)+': '+error.message);}
  });
  const report={schema_version:1,source,source_sha256:createHash('sha256').update(raw).digest('hex'),cases};
  await writeFile(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
