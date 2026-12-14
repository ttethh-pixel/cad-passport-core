import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';

const [input, output, variant, pageNumber, noteBox, observationsPath] = process.argv.slice(2);
assert(input && output && ['base','reading'].includes(variant) && (Number(pageNumber)>=1 || pageNumber==='0'&&variant==='reading'&&noteBox&&noteBox!=='-'));
const folder = path.resolve(output);
fs.mkdirSync(folder);
const env={TFLEX_ASSISTANT_DATA:path.join(folder,'data'),TFLEX_PILOT_CROPS:'1'};
for(let n=118;n<=140;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
env.TFLEX_STUDY_143=variant==='reading'?'reading':'';
const client=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),
  {args:['--dsh-vision'],env,timeout:120000});
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const observations=observationsPath?read(observationsPath).observations:[];
const summary={variant,seconds:{},frames:[]};
async function timed(key,action){
  const t=performance.now();
  try{return await action()}finally{summary.seconds[key]=(performance.now()-t)/1000}
}
function frame(reply,name) {
  const result=reply.structuredContent;
  const fragment=result.fragments.find(f=>f.label_id===name || name==='unit-note'&&f.purpose==='sheet_unit143');
  const item=reply.content[fragment.image_number];
  assert.equal(item.type,'image');
  const bytes=Buffer.from(item.data,'base64');
  const sha256=createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(path.join(folder,name+'.png'),bytes);
  summary.frames.push({label_id:name,sha256,box:fragment.crop});
  if(!observationsPath)return;
  const matches=observations.filter(row=>row.image_sha256===sha256 && row.role===name);
  assert.equal(matches.length,1,'Model reading must match the registered image');
  return matches[0].literal;
}
try{
  await client.initialize();
  const prep=await timed('prepare',()=>client.tool('tflex_prepare_drawing_passport',{
    image_path:path.resolve(input),passport_mode:'fresh',user_request:'Составить паспорт с нуля'
  }));
  assert.equal(prep.package_lookup,'SKIPPED_BY_REQUEST');
  summary.source=prep.source.sha256;
  const ref={drawing_id:prep.drawing_id,revision:prep.revision};
  const raw=(name,args)=>client.request('tools/call',{name:'tflex_'+name,arguments:{...ref,...args}});
  const call=async(name,args={})=>{
    const result=await raw(name,args);
    assert(!result.isError,result.content[0]?.text);
    assert.equal(result.structuredContent.ready_for_construction,false);
    return result;
  };
  await timed('analysis',()=>call('start_analysis'));
  const interpreted=(await call('interpret_sheet')).structuredContent;
  assert.deepEqual(interpreted.observations133.items,[]);
  const pageArgs={page:Number(pageNumber)};
  const page=pageArgs.page?await timed('page',()=>call('dimension_page',pageArgs)):null;
  const items=page?.structuredContent.items??[];
  if(page)assert(items.length&&page.structuredContent.mode!=='held');
  const answers=items.map(item=>{
    const literal=frame(page,item.label_id);
    const match=typeof literal==='string'?/^(\d+(?:[.,]\d+)?)(?:\s*(mm|cm|in))?$/i.exec(literal.trim()):null;
    return {label_id:item.label_id,frame_id:item.frame_id,value:match?Number(match[1].replace(',','.')):null,
      unit:match?.[2]?.toLowerCase()??'mm',kind:'linear',...(variant==='reading'&&literal!==undefined?{literal}:{})};
  });
  if(variant==='reading'&&noteBox!=='-'){
    const note=await timed('note',()=>call('read_sheet_unit143',{box:noteBox.split(',').map(Number)}));
    const literal=frame(note,'unit-note');
    if(observationsPath){
      const args={frame_id:note.structuredContent.frame_id,literal};
      if(/\bMILLIMITERS\b/i.test(literal))args.unit_confirmed='mm';
      summary.unit=(await call('read_sheet_unit143',args)).structuredContent;
    }
  }
  if(observationsPath&&page){
    const page_id=page.structuredContent.page_id;
    if(answers.length>1){
      const wrong=answers.map((row,k)=>k?row:{...row,frame_id:answers[1].frame_id});
      const rejected=await raw('dimension_page',{...pageArgs,page_id,answers:wrong});
      assert(rejected.isError && rejected.content[0]?.text.includes('WRONG_FRAME'));
    }
    summary.readings=answers;
    summary.answer=(await timed('submit',()=>call('dimension_page',{...pageArgs,page_id,answers}))).structuredContent;
    const issues=summary.answer.reading_questions143??[];
    const waiting=summary.answer.observations133?.unit_question143;
    if(waiting){
      const rejected=await raw('dimension_page',{...pageArgs,retry_label:waiting.label_ids[0]});
      assert(rejected.isError&&rejected.content[0]?.text.includes('RETRY_NOT_ALLOWED'));
      summary.retry={count:0,waiting_labels:waiting.label_ids};
    }else if(issues.length){
      const retry=await call('dimension_page',{...pageArgs,retry_label:issues[0].label_id});
      summary.retry={count:retry.structuredContent.items.length,label_id:issues[0].label_id};
    }
  }
}finally{
  fs.writeFileSync(path.join(folder,'report.json'),JSON.stringify(summary,null,2)+'\n');
  client.close();
}
