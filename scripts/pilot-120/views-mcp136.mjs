// Fresh MCP check. Run as node views-mcp136.mjs <input> <new data directory>.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';

const [input,data]=process.argv.slice(2);
assert(input&&data);
fs.mkdirSync(data);
const env={TFLEX_ASSISTANT_DATA:path.resolve(data),TFLEX_PILOT_CROPS:'1',TFLEX_STUDY_136:'views'};
for(let n=118;n<=135;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
const client=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),
 {args:['--dsh-vision'],env,timeout:120000});
try{
 await client.initialize();
 const p=await client.tool('tflex_prepare_drawing_passport',{image_path:path.resolve(input),passport_mode:'fresh',
  user_request:'Составить паспорт с нуля'});
 assert.equal(p.package_lookup,'SKIPPED_BY_REQUEST');
 assert(!p.cad_package);
 const ref={drawing_id:p.drawing_id,revision:p.revision};
 await client.tool('tflex_start_analysis',ref);
 const first=await client.tool('tflex_interpret_sheet',ref);
 const views=first.local136.views;
 const view=views.find(v=>v.chains.length);
 assert(view);
 assert.equal(first.ready_for_construction,false);
 const call=args=>client.request('tools/call',{name:'tflex_interpret_sheet',arguments:{...ref,...args}});
 const prior=performance.now();
 const sent=[],counts=[];
 let offset=0;
 do{
  const page=await call({local_view136:view.view_id,local_offset136:offset});
  assert(!page.isError,page.content[0].text);
  const output=page.structuredContent;
  assert.deepEqual(output.local136.views.find(v=>v.view_id===view.view_id),view);
  for(const f of output.fragments)assert(page.content[f.image_number]?.type==='image');
  sent.push(...output.fragments.filter(f=>f.purpose==='local_label136').map(f=>f.label_id));
  counts.push(output.fragments.length);
  offset=output.local136.page.next_offset;
 }while(offset!==null);
 assert.deepEqual(sent,view.items.map(i=>i.label_id));
 const wrong=await call({local_view136:view.view_id,local_offset136:1});
 assert(wrong.isError&&wrong.content[0].text.includes('INVALID_LOCAL_OFFSET'));
 const mixed=await call({local_view136:view.view_id,caption_answers:[]});
 assert(mixed.isError);
 const after=await client.tool('tflex_interpret_sheet',ref);
 for(const k of ['dimensions','roles','queue132','observations133'])assert.deepEqual(after[k],first[k]);
 assert.equal(after.ready_for_construction,false);
 console.log(JSON.stringify({view_count:views.length,local_candidates:views.reduce((n,v)=>n+v.items.length,0),
  checked:view.items.filter(i=>i.status==='CONTINUOUS_WITNESSES').length,
  pages:counts,labels:sent,seconds:(performance.now()-prior)/1000}));
}finally{client.close()}
