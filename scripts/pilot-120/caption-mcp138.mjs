// Collect actual MCP frames. The annotation is consumed only by the separate auditor.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';

const [input,dir,mode]=process.argv.slice(2);
assert(input&&dir&&['baseline','combined'].includes(mode));
fs.mkdirSync(dir);
const env={TFLEX_ASSISTANT_DATA:path.resolve(dir),TFLEX_PILOT_CROPS:'1',TFLEX_STUDY_138:mode==='combined'?'combined':''};
for(let n=118;n<=137;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
const client=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),{args:['--dsh-vision'],env,timeout:120000});
try{
 await client.initialize();
 const p=await client.tool('tflex_prepare_drawing_passport',{image_path:path.resolve(input),passport_mode:'fresh',user_request:'Составить паспорт с нуля'});
 assert.equal(p.package_lookup,'SKIPPED_BY_REQUEST');
 const ref={drawing_id:p.drawing_id,revision:p.revision};
 await client.tool('tflex_start_analysis',ref);
 const start=performance.now();
 const content=await client.request('tools/call',{name:'tflex_interpret_sheet',arguments:ref});
 const interpret_s=(performance.now()-start)/1000;
 assert(!content.isError,content.content[0]?.text);
 const s=content.structuredContent;
 assert(!s.ready_for_construction);
 const frames=[];
 for(const q of s.caption_review123?.requests??[]){
  const f=s.fragments.find(f=>f.view_id===q.view_id&&f.label_id===q.caption_id&&f.purpose==='view_caption');
  assert(f&&content.content[f.image_number]?.type==='image');
  const view=[...s.material.views,...s.caption138?.views??[]].find(v=>v.id===q.view_id);
  const recovered=s.caption138?.candidates.some(c=>c.caption_id===q.caption_id&&c.view_id===q.view_id)??false;
  assert(view);
  frames.push({caption_id:q.caption_id,view_id:q.view_id,crop:f.crop,view_box:view.box,recovered});
  fs.writeFileSync(path.join(dir,'frame-'+frames.length+'.png'),Buffer.from(content.content[f.image_number].data,'base64'));
  if(recovered){
   const focus=await client.tool('tflex_interpret_sheet',{...ref,caption_view137:q.view_id,caption_id137:q.caption_id});
   assert(focus.caption137.context_frame_id&&focus.fragments.some(f=>f.label_id===q.caption_id&&f.purpose==='caption_literal137'));
   const direct=await client.tool('tflex_interpret_sheet',{...ref,review_scope:'partial',
    caption_answers:[{view_id:q.view_id,caption_id:q.caption_id,text:'FRONT'}]});
   assert(direct.caption_evidence124.pending.some(x=>x.caption_id===q.caption_id&&x.reason==='CHECK_RECOVERED_CAPTION'));
   assert.deepEqual(direct.dimensions.links,s.dimensions.links);
   assert.deepEqual(direct.roles.views,s.roles.views);
  }
 }
 const result={mode,sha256:p.source.sha256,drawing_id:p.drawing_id,interpret_s,caption_ms:s.timings_ms.caption138??null,
  frames,roles:s.roles.views.map(({id,role,axes})=>({id,role,axes})),links:s.dimensions.links.length,
  crop_requests:s.caption137?.questions.map(q=>q.status)??[]};
 fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(result,null,2)+'\n');
 console.log(JSON.stringify({mode,frames:frames.length,recovered:frames.filter(f=>f.recovered).length}));
}finally{
 client.close();
}
