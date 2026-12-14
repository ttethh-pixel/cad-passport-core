// Offline transport check with literal human transcriptions, no nominal values.
import {McpClient} from '../../tests/mcp-client.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
const [source,out,...texts]=process.argv.slice(2);
fs.mkdirSync(out);
const client=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),
 {args:['--dsh-vision'],env:{TFLEX_ASSISTANT_DATA:path.resolve(out,'data')},timeout:120000});
try{
 await client.initialize();
 const p=await client.tool('tflex_prepare_drawing_passport',{image_path:path.resolve(source),passport_mode:'fresh',user_request:'Составить паспорт с нуля'});
 assert.equal(p.package_lookup,'SKIPPED_BY_REQUEST');assert(!p.cad_package);
 const ref={drawing_id:p.drawing_id,revision:p.revision};
 await client.tool('tflex_start_analysis',ref);
 const s=await client.tool('tflex_interpret_sheet',ref);
 const requests=s.caption_review123.requests;
 assert.equal(requests.length,texts.length);
 const caption_answers=requests.map(({caption_id,view_id},i)=>({caption_id,view_id,text:texts[i]}));
 const res=await client.tool('tflex_interpret_sheet',{...ref,caption_answers});
 assert.deepEqual(res.roles,s.roles);assert.deepEqual(res.dimensions,s.dimensions);
 assert(!res.ready_for_construction&&res.caption_evidence124.review_only);
 assert.equal(res.caption_evidence124.accepted.length,texts.length);
 await assert.rejects(client.tool('tflex_interpret_sheet',{...ref,caption_answers:[{...caption_answers[0],view_id:'missing'}]}),/caption/i);
 const tasks=res.local_tasks125;
 if(['local','combined'].includes(process.env.TFLEX_STUDY_125)){
   assert(tasks.review_only);
   const delivered=new Set();
   for(const batch of tasks.batches){
     assert(batch.label_ids.length<=8&&batch.label_ids.length>0);
     const page=await client.request('tools/call',{name:'tflex_detect_labels',arguments:{...ref,...batch}});
     assert(!page.isError);
     assert.deepEqual(page.structuredContent.fragments.map(f=>f.label_id),batch.label_ids);
     assert.equal(page.content.filter(c=>c.type==='image').length,batch.label_ids.length);
     for(const id of batch.label_ids){assert(!delivered.has(id));delivered.add(id)}
   }
   assert.equal(delivered.size,tasks.items.length);
   assert(tasks.held.every(q=>q.label_ids.every(id=>!delivered.has(id))));
   console.log('Local reader tasks',delivered.size,'held views',tasks.held.length);
 }
 const manual=process.env.TFLEX_OFFLINE_MANUAL_126==='1'?
   await (await import('./manual126.mjs')).manual126(client,ref,caption_answers,tasks):undefined;
 const result={manual,tasks,sha:p.source.sha256,requests,caption_answers,review:res.caption_evidence124,wrong_view_rejected:true};
 fs.writeFileSync(path.join(out,'review.json'),JSON.stringify(result,null,2)+'\n');
 console.log(result.review.accepted.map(a=>[a.role,a.axes]));
}finally{client.close()}
