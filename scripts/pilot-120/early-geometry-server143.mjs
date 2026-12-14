// Lab-only stdio view of the same MCP, for targeted-first Harness trials.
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
const instructions=[
  'Работай по одному исходному изображению. Вызови tflex_prepare_drawing_passport с passport_mode fresh.',
  'Сразу вызови tflex_interpret_sheet с drawing_id и revision. Геометрические гипотезы доступны до чтения надписей.',
  'Выбери адресные фрагменты по reading_tasks, высотам выступов и другим проверяемым опорам. Указывай буквальный текст и не выводи номиналы из пикселей.',
  'Если есть общее примечание о единицах, прочитай его через tflex_read_sheet_unit143. Сверь вид, опоры, расположение и неоднозначные параметры.',
  'Предварительный паспорт содержит подтверждённые сведения и адресные вопросы к недостающим. Кадр и координаты сохраняют связь с исходником.'
].join('\n');

const server=fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url));
const child=spawn(process.execPath,[server,'--dsh-vision'],{stdio:['pipe','pipe','inherit'],windowsHide:true});
const pending=new Map();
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
  if(request.id!==undefined&&['initialize','tools/list'].includes(request.method)){
    pending.set(request.id,request.method);
  }
  child.stdin.write(line+'\n');
});
output.on('line',line=>{
  if(!line.trim())return;
  const response=JSON.parse(line);
  const method=pending.get(response.id);
  pending.delete(response.id);
  if(method==='initialize'&&response.result)response.result.instructions=instructions;
  if(method==='tools/list'&&Array.isArray(response.result?.tools)){
    response.result.tools=response.result.tools.filter(tool=>tools.has(tool.name));
  }
  write(response);
});
input.on('close',()=>child.stdin.end());
child.on('error',error=>{process.stderr.write(error.message+'\n');process.exitCode=1;input.close()});
child.on('exit',code=>{process.exitCode=code??1;input.close()});
