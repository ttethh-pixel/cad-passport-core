// Capture two distinct, registered caption images in a fresh MCP session.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';

const [file,work,view,mode='capture',observations]=process.argv.slice(2);
assert(file&&work&&view&&['capture','check'].includes(mode));
fs.mkdirSync(work);
const env={TFLEX_ASSISTANT_DATA:path.resolve(work,'data'),TFLEX_PILOT_CROPS:'1'};
for(let n=118;n<=139;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
const c=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),{args:['--dsh-vision'],env,timeout:120000});
try{
 await c.initialize();
 const p=await c.tool('tflex_prepare_drawing_passport',{image_path:path.resolve(file),passport_mode:'fresh',user_request:'Составить паспорт с нуля'});
 assert.equal(p.package_lookup,'SKIPPED_BY_REQUEST');
 const ref={drawing_id:p.drawing_id,revision:p.revision};
 await c.tool('tflex_start_analysis',ref);
 const s=await c.tool('tflex_interpret_sheet',ref);
 const qs=s.caption137.questions.filter(q=>q.view_id===view);
 assert(qs.length===1&&qs[0].candidates.length===1);
 const {caption_id}=qs[0].candidates[0];
 const res=await c.request('tools/call',{name:'tflex_interpret_sheet',arguments:{...ref,caption_view137:view,caption_id137:caption_id}});
 assert(!res.isError,res.content[0]?.text);
 const f=res.structuredContent;
 const images={};
 for(const [key,purpose] of [['crop','caption_literal137'],['context','caption_context137']]){
  const fragment=f.fragments.find(x=>x.purpose===purpose);
  assert(fragment&&res.content[fragment.image_number]?.type==='image');
  const pixels=Buffer.from(res.content[fragment.image_number].data,'base64');
  images[key]=pixels;
  fs.writeFileSync(path.join(work,key+'.png'),pixels);
 }
 if(mode==='capture')console.log(JSON.stringify({view,caption_id,sha256:p.source.sha256}));
 else{
  const {createHash}=await import('node:crypto');
  const read=JSON.parse(fs.readFileSync(observations,'utf8').replace(/^\uFEFF/,''));
  const [crop,context]=read.observations;
  assert(read.literals_agree&&crop.role==='crop'&&context.role==='context');
  for(const a of [crop,context])assert.equal(createHash('sha256').update(images[a.role]).digest('hex'),a.image_sha256);
  const start=performance.now();
  const result=await c.tool('tflex_interpret_sheet',{...ref,review_scope:'partial',
   caption_answers:[{view_id:view,caption_id,text:crop.literal}],
   caption_confirm137:[{view_id:view,caption_id,text:context.literal,frame_id:f.caption137.context_frame_id}]});
  const elapsed=(performance.now()-start)/1000;
  assert(!result.ready_for_construction);
  assert.deepEqual(result.dimensions.links,s.dimensions.links);
  assert.deepEqual(result.roles,s.roles);
  console.log(JSON.stringify({view,caption_id,sha256:p.source.sha256,unassisted:s.chains139??null,
    confirmed:result.chains139??null,confirmation_s:elapsed,literals:read.observations},null,2));
 }
}finally{
 c.close();
}
