import {readFile} from 'node:fs/promises';
import {findOperations, operations} from '../mcp/catalog.mjs';

const endpoint = 'http://127.0.0.1:8080/v1';
const model = 'qwen3.8-flash-next-iq2_xs';
const catalog = new Map(operations.map(operation => [operation.id, operation]));
const fast = process.argv.includes('--fast');
const fixturePaths = process.argv.slice(2).filter(argument=>argument!=='--fast');
if (!fixturePaths.length) throw new Error('Pass one or more JSON fixture files.');
const suites = await Promise.all(fixturePaths.map(async file => {
  const rows = JSON.parse(await readFile(file, 'utf8'));
  if (!Array.isArray(rows) || !rows.length) throw new Error('Expected a nonempty fixture array in '+file);
  return rows;
}));
const fixtures = suites.flat();
for (const row of fixtures) {
  if (!row?.request?.trim() || !Array.isArray(row.expected) || row.expected.some(id => !catalog.has(id))) {
    throw new Error('Each fixture needs a request and an expected array of catalog IDs. Use [] to expect clarification or no CAD action.');
  }
}

const system = 'Определи тип следующей операции T-FLEX. Этот аудитор не запускает CAD и не заполняет аргументы. '+
  'Вызывай choose_operation. Недостающий численный параметр можно уточнить после выбора типа операции. '+
  'Верни clarify, если тип действия не определён, действие не относится к CAD или команда сама себе противоречит. '+
  'Учитывай описанные ограничения кандидатов и контекст документа. Фаска задаётся шириной и углом, скругление — радиусом.';
let passed = 0, retrieved = 0, first = 0, wrong = 0;
for (const row of fixtures) {
  const shortlist = findOperations({query:row.request,limit:5}).operations.map(({id,title,purpose,status,when_to_use})=>({
    id,title,purpose,status,when_to_use,avoid_when:catalog.get(id).guidance?.avoid_when,
    required:catalog.get(id).inputSchema.required,
  }));
  const allowed = [...shortlist.map(operation=>operation.id),'clarify'];
  if (row.expected.some(id=>allowed.includes(id))) retrieved++;
  if (row.expected.includes(allowed[0])) first++;
  const start = performance.now();
  let status, usage, selected;
  let error;
  try {
    const response = await fetch(endpoint+'/chat/completions',{
      method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(90000),
      body:JSON.stringify({
        model,temperature:0,max_tokens:fast?512:1536,
        ...(fast?{chat_template_kwargs:{enable_thinking:false}}:{}),messages:[
          {role:'system',content:system},
          {role:'user',content:JSON.stringify({request:row.request,context:row.context,shortlist})},
        ],
        tools:[{type:'function',function:{
          name:'choose_operation',description:'Назови одну подходящую операцию или clarify.',
          parameters:{type:'object',additionalProperties:false,properties:{
            id:{type:'string',enum:allowed},
          },required:['id']},
        }}],
        tool_choice:{type:'function',function:{name:'choose_operation'}},
      }),
    });
    if (!response.ok) throw new Error('Provider HTTP '+response.status);
    const payload = await response.json();
    const choice = payload.choices?.[0];
    status = choice?.finish_reason;
    usage = payload.usage;
    const calls = choice?.message?.tool_calls;
    if(status==='length'||!Array.isArray(calls)||calls.length!==1||calls[0].function?.name!=='choose_operation'){
      throw new Error('Provider returned no complete choose_operation call');
    }
    selected = JSON.parse(calls[0].function.arguments).id;
    if(!allowed.includes(selected))throw new Error('Provider selected an ID outside the shortlist');
  } catch (failure) {
    error = failure.message;
  }
  const expected = row.expected.length ? row.expected : ['clarify'];
  const ok = !error&&expected.includes(selected);
  if(ok)passed++;
  if(!ok&&!error&&selected!=='clarify')wrong++;
  console.log(JSON.stringify({
    request:row.request,expected,shortlist:allowed.slice(0,-1),selected,ok,error,status,usage,
    elapsed_ms:Math.round(performance.now()-start),
  }));
}
console.log(JSON.stringify({model,total:fixtures.length,passed,eligible:fixtures.filter(row=>row.expected.length).length,
  retrieved_in_top_five:retrieved,first,wrong_selections:wrong,cad_writes:0}));
if(passed!==fixtures.length)process.exitCode=1;
