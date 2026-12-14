import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';

const [input,dir,observationsPath]=process.argv.slice(2);
assert(input&&dir&&observationsPath);
const observed=JSON.parse(fs.readFileSync(observationsPath,'utf8').replace(/^\uFEFF/,''));
const [crop,context]=observed.observations;
assert(observed.literals_agree&&crop.role==='crop'&&context.role==='context'&&crop.literal===context.literal);
fs.mkdirSync(dir);
const env={TFLEX_ASSISTANT_DATA:path.resolve(dir),TFLEX_PILOT_CROPS:'1',TFLEX_STUDY_137:'combined'};
for(let n=118;n<=136;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
const client=new McpClient(fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url)),{args:['--dsh-vision'],env,timeout:120000});
try{
 await client.initialize();
 const p=await client.tool('tflex_prepare_drawing_passport',{
  image_path:path.resolve(input),passport_mode:'fresh',user_request:'Составить паспорт с нуля'
 });
 assert.equal(p.package_lookup,'SKIPPED_BY_REQUEST');
 assert(!p.cad_package);
 const ref={drawing_id:p.drawing_id,revision:p.revision};
 await client.tool('tflex_start_analysis',ref);
 const initial=await client.tool('tflex_interpret_sheet',ref);
 const views=initial.local136.views.filter(v=>v.chains.length);
 assert.equal(views.length,1);
 const [{view_id,caption_id}]=views;
 const result=await client.request('tools/call',{
  name:'tflex_interpret_sheet',arguments:{...ref,caption_view137:view_id,caption_id137:caption_id}
 });
 assert(!result.isError,result.content[0].text);
 const focus=result.structuredContent;
 for(const reading of [crop,context]){
  const purpose=reading.role==='crop'?'caption_literal137':'caption_context137';
  const fragment=focus.fragments.find(f=>f.purpose===purpose);
  const image=result.content[fragment.image_number];
  assert.equal(image.type,'image');
  assert.equal(createHash('sha256').update(Buffer.from(image.data,'base64')).digest('hex'),reading.image_sha256);
 }
 const after=await client.tool('tflex_interpret_sheet',{
  ...ref,review_scope:'partial',caption_answers:[{view_id,caption_id,text:crop.literal}],
  caption_confirm137:[{view_id,caption_id,frame_id:focus.caption137.context_frame_id,text:context.literal}]
 });
 const promoted=after.dimensions.links.filter(l=>l.origin==='view_chain137');
 assert.equal(promoted.length,2);
 assert(promoted.every(l=>l.status==='review'&&l.nominal_mm===null&&l.view_id===view_id));
 assert(!after.ready_for_construction);
 assert.deepEqual(after.queue132,initial.queue132);
 console.log(JSON.stringify({
  ...observed,input_sha256:p.source.sha256,selected_view:view_id,caption_id,
  promoted:promoted.map(l=>({label_id:l.label_id,kind:l.kind,axis:l.axis,status:l.status})),
  transferred:'literal_only',cad_ready:after.ready_for_construction
 },null,2));
}finally{client.close()}
