// Lab-only stdio view of the same MCP, for targeted-first Harness trials.
import {appendFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

const tools=new Set([
  'tflex_prepare_drawing_passport','tflex_interpret_sheet','tflex_detect_labels',
  'tflex_read_sheet_unit143','tflex_dimension_page','tflex_drawing_passport_fragments',
  'tflex_bind_readings','tflex_check_readings','tflex_review_features','tflex_review_bindings',
  'tflex_profile_bands','tflex_reconstruct_profile','tflex_match_projections',
  'tflex_shape_evidence','tflex_assess_shape'
]);
const attachedSource=process.env.TFLEX_PILOT_SOURCE_143;
if(attachedSource&&!path.isAbsolute(attachedSource))throw Error('The attached source must be an absolute local image path');
const instructions=[
  'Работай по одному исходному изображению. Вызови tflex_prepare_drawing_passport с passport_mode fresh.',
  attachedSource?'Передай имя прикреплённого файла в image_path. Подготовка листа сама выдаст engineering_first143.':
    'Сразу вызови tflex_interpret_sheet с drawing_id и revision. Геометрические гипотезы доступны до чтения надписей.',
  'Выбери адресные фрагменты по reading_tasks, высотам выступов и другим проверяемым опорам. Указывай буквальный текст и не выводи номиналы из пикселей.',
  'Если есть общее примечание о единицах, прочитай его через tflex_read_sheet_unit143. Сверь вид, опоры, расположение и неоднозначные параметры.',
  ...(attachedSource?['При отсутствии видимого источника единиц после проверки исходного листа задай один вопрос по единицам. Сохрани буквальные чтения и не повторяй кадры ради той же неизвестной.']:[]),
  'Предварительный паспорт содержит подтверждённые сведения и адресные вопросы к недостающим. Кадр и координаты сохраняют связь с исходником.'
].join('\n');

const server=fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url));
const child=spawn(process.execPath,[server,'--dsh-vision'],{stdio:['pipe','pipe','inherit'],windowsHide:true});
const pending=new Map();
const metricsPath=process.env.TFLEX_PILOT_METRICS_143;
const compactMode=process.env.TFLEX_PILOT_COMPACT_143==='1';
const runEpoch=Number(process.env.TFLEX_PILOT_EPOCH_143)||null;
const elapsed=()=>runEpoch===null?null:(Date.now()-runEpoch)/1000;
const input=createInterface({input:process.stdin,crlfDelay:Infinity});
const output=createInterface({input:child.stdout,crlfDelay:Infinity});
const write=message=>process.stdout.write(JSON.stringify(message)+'\n');
input.on('line',line=>{
  if(!line.trim())return;
  const request=JSON.parse(line);
  if(request.method==='tools/call'&&!tools.has(request.params?.name)){
    write({jsonrpc:'2.0',id:request.id,error:{code:-32602,message:'Tool unavailable in targeted passport trial'}});
    return;
  }
  const observed=['initialize','tools/list'].includes(request.method)||(metricsPath||attachedSource)&&request.method==='tools/call';
  if(request.id!==undefined&&observed){
    pending.set(request.id,{method:request.method,tool:request.params?.name,start:performance.now(),started_s:elapsed(),
      submitted_rows:request.params?.name==='tflex_dimension_page'&&Array.isArray(request.params?.arguments?.answers)?request.params.arguments.answers.length:0});
  }
  if(attachedSource&&request.method==='tools/call'&&request.params?.name==='tflex_prepare_drawing_passport'){
    const args=request.params.arguments??{};
    if(args.image_path!==path.basename(attachedSource)&&args.image_path!==attachedSource){
      pending.delete(request.id);
      write({jsonrpc:'2.0',id:request.id,error:{code:-32602,message:'Use only the attached source image'}});
      return;
    }
    request.params.arguments={...args,image_path:attachedSource,passport_mode:'fresh'};
  }
  child.stdin.write(JSON.stringify(request)+'\n');
});
output.on('line',line=>{
  if(!line.trim())return;
  const response=JSON.parse(line);
  const request=pending.get(response.id);
  pending.delete(response.id);
  const {method,tool,start,started_s,submitted_rows}=request??{};
  if(metricsPath&&method==='tools/call'){
    const content=response.result?.content??[];
    const frames=content.filter(item=>item.type==='image');
    const structured=response.result?.structuredContent;
    const compactFrames=compactMode&&frames.length?(structured?.fragments??[]).filter(fragment=>
      content[fragment.image_number]?.type==='image'&&typeof fragment.label_id==='string'&&Array.isArray(fragment.crop)):[];
    const compactEvidence=compactMode&&!response.result?.isError&&structured?.drawing_id&&Number.isSafeInteger(structured.revision)
      ?[{drawing_id:structured.drawing_id,revision:structured.revision,
        view_ids:(structured.roles?.views??[]).map(view=>view.id),
        label_ids:compactFrames.map(fragment=>fragment.label_id),
        crops:compactFrames.map(({label_id,crop})=>({label_id,crop}))}]
      :null;
    appendFileSync(metricsPath,JSON.stringify({tool,...(compactEvidence?{compact_evidence:compactEvidence}:{}),started_s,finished_s:elapsed(),submitted_rows,
      waiting_rows:structured?.pending_unit143?.length??0,accepted_rows:structured?.accepted?.length??0,seconds:(performance.now()-start)/1000,
      failed:Boolean(response.error||response.result?.isError),image_count:frames.length,
      image_base64_chars:frames.reduce((sum,item)=>sum+(item.data?.length??0),0),
      response_json_bytes:Buffer.byteLength(line)})+'\n');
  }
  if(method==='initialize'&&response.result)response.result.instructions=instructions;
  if(method==='tools/list'&&Array.isArray(response.result?.tools)){
    response.result.tools=response.result.tools.filter(tool=>tools.has(tool.name));
  }
  if(attachedSource&&tool==='tflex_prepare_drawing_passport'&&response.result?.structuredContent?.package_lookup==='SKIPPED_BY_REQUEST'){
    const {drawing_id,revision}=response.result.structuredContent;
    const id=randomUUID();
    pending.set(id,{method:'tools/call',tool:'tflex_interpret_sheet',start:performance.now(),started_s:elapsed(),submitted_rows:0,prepared:response});
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{
      name:'tflex_interpret_sheet',arguments:{drawing_id,revision}
    }})+'\n');
    return;
  }
  if(request?.prepared){
    const prepared=request.prepared;
    const sheet=response.result?.structuredContent;
    const body=prepared.result.structuredContent;
    if(sheet&&!response.result.isError&&sheet.drawing_id===body.drawing_id&&sheet.revision===body.revision){
      body.engineering_first143={units:sheet.units,roles:sheet.roles,reading_tasks:sheet.reading_tasks,
        queue:sheet.queue132?.pages,bores:sheet.bores143,raised:sheet.raised_features143,
        ready_for_construction:false};
    }else body.engineering_first143={status:'CHECK_INTERPRETATION',ready_for_construction:false};
    const first=prepared.result.content?.find(item=>item.type==='text');
    if(first)first.text=JSON.stringify(body);
    write(prepared);
    return;
  }
  write(response);
});
input.on('close',()=>child.stdin.end());
child.on('error',error=>{process.stderr.write(error.message+'\n');process.exitCode=1;input.close()});
child.on('exit',code=>{process.exitCode=code??1;input.close()});
