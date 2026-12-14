// Isolated protocol probe. All readings are intentionally null.
import {McpClient} from '../../tests/mcp-client.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const [dir,a,b]=process.argv.slice(2);
fs.mkdirSync(dir);
const client=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),
 {args:['--dsh-vision'],env:{TFLEX_ASSISTANT_DATA:path.resolve(dir,'data')},timeout:120000});
const results=[];
try{
 await client.initialize();
 const tool='tflex_dimension_page';
 const list=await client.request('tools/list',{});
 assert(list.tools.some(t=>t.name===tool));
 const prepare=async file=>{
  const p=await client.tool('tflex_prepare_drawing_passport',{image_path:path.resolve(file),passport_mode:'fresh',user_request:'Составь паспорт с нуля'});
  assert.equal(p.package_lookup,'SKIPPED_BY_REQUEST');
  const ref={drawing_id:p.drawing_id,revision:p.revision};
  await client.tool('tflex_start_analysis',ref);
  const {queue132}=await client.tool('tflex_interpret_sheet',ref);
  return {ref,queue132};
 };
 const {ref,queue132}=await prepare(a);
 const page=queue132.pages.find(p=>p.mode==='next'&&p.label_ids.length>=2).page;
 const held=queue132.pages.find(p=>p.mode==='held').page;
 const issued=await client.tool(tool,{...ref,page});
 const rows=p=>p.items.map(({label_id,frame_id})=>({label_id,frame_id,value:null,unit:'mm',kind:'linear'}));
 const args={...ref,page,page_id:issued.page_id,answers:rows(issued)};
 async function reject(patch,code){
   await assert.rejects(client.tool(tool,{...args,...patch}),new RegExp(code,'i'));
   results.push(code);
 }
 await reject({revision:ref.revision+1},'revision');
 await reject({page_id:'unknown'},'STALE_PAGE');
 await reject({answers:args.answers.map(()=>args.answers[0])},'INCOMPLETE_OR_DUPLICATE');
 const bad=structuredClone(args.answers);
 bad[0].frame_id=bad[1].frame_id;
 await reject({answers:bad},'WRONG_FRAME');
 const h=await client.tool(tool,{...ref,page:held});
 await reject({page:held,page_id:h.page_id,answers:rows(h)},'CHECK_BINDING');
 const result=await client.tool(tool,args);
 assert(!result.ready_for_construction&&result.review_only&&!result.accepted.length&&
   result.rejected.length===args.answers.length&&result.rejected.every(r=>r.code==='UNREADABLE'));
 await reject({},'ALREADY_SUBMITTED');
 const other=await prepare(b);
 assert.notEqual(ref.drawing_id,other.ref.drawing_id);
 await client.tool(tool,{...other.ref,page});
 await reject(other.ref,'STALE_PAGE');
 fs.writeFileSync(new URL('../../docs/results/receipts132.json',import.meta.url),JSON.stringify({
  cases:results,unreadable:result.rejected.length,accepted:0,model:false},null,2)+'\n');
 console.log(results);
}finally{client.close()}
