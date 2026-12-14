// Fresh MCP session. The literal argument is a new observation supplied by the reader.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';

const [input,dir,literal,arm]=process.argv.slice(2);
assert(input&&dir&&literal&&['original','jpeg','reduced'].includes(arm));
fs.mkdirSync(dir);
const env={TFLEX_ASSISTANT_DATA:path.resolve(dir),TFLEX_PILOT_CROPS:'1',TFLEX_STUDY_136:'combined',TFLEX_STUDY_137:'combined'};
for(let n=118;n<=135;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
const c=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),{args:['--dsh-vision'],env,timeout:120000});
try{
 await c.initialize();
 const prepared=await c.tool('tflex_prepare_drawing_passport',{image_path:path.resolve(input),passport_mode:'fresh',user_request:'Составить паспорт с нуля'});
 assert.equal(prepared.package_lookup,'SKIPPED_BY_REQUEST');
 const ref={drawing_id:prepared.drawing_id,revision:prepared.revision};
 await c.tool('tflex_start_analysis',ref);
 const call=a=>c.tool('tflex_interpret_sheet',{...ref,...a});
 const initial=await call({});
 assert(!initial.ready_for_construction);
 const summary={arm,sha256:prepared.source.sha256,drawing_id:ref.drawing_id,initial_links:initial.dimensions.links.length,
  initial_s:initial.timings_ms,checks:[]};
 if(arm==='reduced'){
  assert(!initial.local136?.views.some(v=>v.chains.length));
  assert(initial.caption137.questions.some(q=>q.status==='REQUEST_SOURCE_DETAIL'));
  summary.status='REQUEST_SOURCE_DETAIL';
 }else{
  const [view,...others]=initial.local136.views.filter(v=>v.chains.length);
  assert(view&&!others.length);
  const {view_id,caption_id}=view;
  const focus=await call({caption_view137:view_id,caption_id137:caption_id});
  const frame_id=focus.caption137.context_frame_id;
  assert(frame_id&&focus.fragments.some(f=>f.frame_id===frame_id&&f.purpose==='caption_context137'));
  assert(focus.fragments.some(f=>f.label_id===caption_id&&f.purpose==='caption_literal137'));
  const answer={view_id,caption_id,text:literal},request={...answer,frame_id};
  const links=s=>s.dimensions.links.filter(l=>l.origin==='view_chain137');
  const send=(a,b)=>call({caption_answers:[a],caption_confirm137:[b],review_scope:'partial'});
  assert.equal(links(await call({caption_answers:[answer]})).length,0);
  for(const text of ['BACK','LEFT','UNKNOWN']){
   const s=await send(answer,{...request,text});
   assert.equal(links(s).length,0);
   assert.equal(s.transfer137.checks[0].status,'CHECK_CAPTION');
   summary.checks.push({text,result:'CHECK_CAPTION'});
  }
  await assert.rejects(send(answer,{...request,frame_id:'wrong'}),/UNKNOWN_CAPTION_CONTEXT/);
  const start=performance.now();
  const checked=await send(answer,request);
  summary.confirmation_s=(performance.now()-start)/1000;
  assert(!checked.ready_for_construction);
  assert.deepEqual(checked.queue132,initial.queue132);
  const used=links(checked);
  assert(used.every(l=>l.status==='review'&&l.nominal_mm===null));
  assert.deepEqual(checked.dimensions.links.filter(l=>l.origin!=='view_chain137'),initial.dimensions.links);
  assert.equal(used.length,arm==='original'?2:0);
  const again=await call({});
  assert.deepEqual(again.dimensions,initial.dimensions);
  summary.observation=answer;
  summary.confirmation=checked.transfer137;
  summary.links=used;
  summary.roles=checked.roles.views.filter(v=>used.some(l=>l.view_id===v.id));
  summary.status=checked.transfer137.checks[0].status;
 }
 fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(summary,null,2)+'\n');
 console.log(JSON.stringify({arm,status:summary.status,promoted:summary.links?.length??0}));
}finally{
 c.close();
}
