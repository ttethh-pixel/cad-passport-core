import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {McpClient} from './mcp-client.mjs';
import {tiles,project} from '../mcp/vision-sweep.mjs';
const require=createRequire(new URL('../mcp/package.json',import.meta.url));
const {PNG}=require('pngjs');

test('overlapping original-scale tiles cover edges and preserve coordinates',()=>{
  for(const width of [1,1152,1153,3072,4100]){
    const boxes=tiles({width,height:2118});
    for(const y of [0,959,1151,2117]){
      let end=0;
      for(const [x,t,w,h] of boxes.filter(b=>b[1]<=y&&b[1]+b[3]>y)){
        assert.ok(x<=end&&w*h<=4000000);
        end=Math.max(end,x+w);
        assert.deepEqual(project([x,t,w,h],[0,0,1000,1000]),[x,t,w,h]);
      }
      assert.equal(end,width);
    }
  }
  assert.throws(()=>project([0,0,99,99],[10,10,8,9]));
});

test('Harness stdio returns actual images, records revisions, keeps conflicts and never starts CAD',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'проверка DSH '));
  const client=new McpClient(fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url)),
    {env:{TFLEX_ASSISTANT_DATA:dir},args:['--dsh-vision']});
  t.after(async()=>{client.close();await rm(dir,{recursive:true,force:true});});
  const init=await client.initialize();
  assert.equal(init.serverInfo.version,require('../mcp/package.json').version);
  assert.match(init.instructions,/tflex_vision_sweep/);
  const names=(await client.request('tools/list')).tools.map(t=>t.name);
  assert.ok(names.includes('tflex_recheck_view'));
  assert.ok(names.includes('tflex_tesseract_check')&&!names.includes('tflex_analyze_drawing'));
  for(const suffix of ['read_batch','prepare_parameters','detect_labels','detect_views','detect_dimension_lines','bind_dimensions','analyze_section','match_projections','validate_geometry','verify_passport'])
    assert.ok(names.includes('tflex_'+suffix));
  const image=new PNG({width:1600,height:160}); image.data.fill(255);
  const file=path.join(dir,'пример.png');
  await writeFile(file,PNG.sync.write(image));
  const a=await client.tool('tflex_prepare_drawing_passport',{image_path:file,detailed:true});
  assert.equal(a.engine,'model');
  assert.equal(a.fragments.length,1);
  const check={drawing_id:a.drawing_id,revision:a.revision};
  assert.ok(names.includes('tflex_interpret_sheet'));
  const interpretation=await client.tool('tflex_interpret_sheet',check);
  assert.equal(interpretation.ready_for_construction,false);
  assert.equal(interpretation.units,'source_px');
  assert.ok(Array.isArray(interpretation.hypotheses));
  assert.equal(typeof interpretation.brief,'string');
  assert.ok(Array.isArray(interpretation.axial.hypotheses));
  assert.ok(interpretation.anchors.label_ids.length<=4);
  assert.ok(Array.isArray(interpretation.reading_tasks));
  const readings112=await client.tool('tflex_bind_readings',{...check,answers:[]});
  assert.deepEqual(readings112.accepted,[]);
  const response112=await client.tool('tflex_recover_response',{...check,phase:'review',raw:'{"choice":0,}'});
  assert.equal(response112.value.choice,0);
  const badTurn={ops:[['turn',[[0,10,10],[4,10,10]]]],size_mm:[10,10,4]};
  const audit112=await client.tool('tflex_review_features',{...check,draft:badTurn});
  assert.ok(audit112.blocked);
  assert.equal(audit112.ready_for_construction,false);
  const reviewed=await client.tool('tflex_check_readings',{...check,draft:{ops:[['block',4,5,6]],size_mm:[4,5,6]},
    readings:[{label_id:'L99999999',unit:'mm',kind:'overall',value:4}]});
  assert.equal(reviewed.ready_for_construction,false);
  assert.equal(reviewed.summary.review,1);
  assert.equal(reviewed.revision,check.revision);
  const start=await client.request('tools/call',{name:'tflex_start_analysis',arguments:check});
  assert.equal(start.content.filter(v=>v.type==='image').length,1);
  assert.equal(start.structuredContent.fragments[0].role,'raw');
  const diagnostic=await client.request('tools/call',{name:'tflex_start_analysis',arguments:{...check,include_layers:true}});
  assert.deepEqual(diagnostic.structuredContent.fragments.map(f=>f.role),['raw','clean','overlay']);
  assert.equal(start.structuredContent.next,'tflex_read_and_continue');
  assert.equal(start.structuredContent.drawing_id,check.drawing_id);
  assert.equal(start.structuredContent.revision,check.revision);
  const hypotheses=await client.tool('tflex_projection_hypotheses',{...check,size_mm:[17,23,4]});
  assert.equal(hypotheses.ready_for_construction,false);
  assert.equal(hypotheses.status,'succeeded');
  assert.equal(hypotheses.revision,check.revision);
  assert.ok(Array.isArray(hypotheses.layout_candidates));
  assert.equal(hypotheses.units,'source_px');
  assert.equal((await client.tool('tflex_shape_catalogue',check)).projection_review,undefined);
  const named={description:'заготовка',datum:'центр',size_mm:{z:4,X:17,y:23},ops:[['block',17,23,4]]};
  const assessed=await client.tool('tflex_assess_shape',{...check,draft:named});
  assert.deepEqual(assessed.normalized_size_mm,[17,23,4]);
  assert.equal(assessed.ready_for_construction,false);
  const recon=await client.tool('tflex_reconstruct_geometry',{...check,draft:named,include_timings:true});
  assert.ok(recon.timings_ms.tool_total>=0);
  const focus=await client.tool('tflex_recheck_view',{...check,draft:{...named,ops:[['pocket',2,[[0,0]],'max']]},axis:'Z'});
  assert.equal(focus.point_issues[0].op,1);
  assert.equal(focus.ready_for_construction,false);
  assert.equal(focus.revision,check.revision);
  assert.equal(recon.ready_for_construction,false);
  assert.equal(recon.revision,check.revision);
  assert.ok(['insufficient','review'].includes(recon.summary.status));
  assert.ok(Array.isArray(recon.candidates));
  const checked=await client.tool('tflex_shape_evidence',{...check,draft:named,reading:{size_mm:[17,23,4]}});
  assert.deepEqual(checked.normalized_size_mm,[17,23,4]);
  for(const size_mm of [{x:17,y:23},{x:17,y:23,z:4,X:17},{x:17,X:17,y:23},{x:17,y:23,z:'4'}])
    await assert.rejects(client.tool('tflex_assess_shape',{...check,draft:{...named,size_mm}}),/size_mm/);
  const evidence=await client.tool('tflex_shape_evidence',{...check,
   draft:{description:'прямоугольная заготовка',datum:'центр',size_mm:[17,23,4],ops:[['block',17,23,4]]},
   reading:{size_mm:[17,23,6],through_bore:true},limit:1});
  assert.equal(evidence.revision,check.revision);
  assert.equal(evidence.ready_for_construction,false);
  assert.equal(evidence.total,3);
  assert.equal(evidence.next_offset,1);
  assert.deepEqual(evidence.issues.map(x=>x.code),['CHECK_OVERALL_DIMENSIONS','CHECK_THROUGH_BORE']);
  const next=await client.tool('tflex_next_analysis_step',check);
  assert.equal(next.tile,1);
  assert.equal(next.next,'tflex_read_batch');
  const empty=await client.tool('tflex_read_batch',{...check,tile:1});
  assert.equal(empty.fragments.length,0);
  await assert.rejects(client.tool('tflex_read_batch',{...check,tile:1,batch_id:empty.batch_id,
    rows:[{text:'123',role:'size'}],observation:'empty'}),/BATCH_COUNT/);
  const verdict=await client.tool('tflex_verify_passport',check);
  assert.equal(verdict.ready_for_construction,false);
  assert.ok(verdict.issues.some(i=>i.code==='INCOMPLETE_PASSPORT'));
  const name='tflex_vision_sweep';
  const ref={drawing_id:a.drawing_id,revision:1};
  const result=await client.request('tools/call',{name,arguments:{...ref,action:'next'}});
  assert.equal(result.content[1].type,'image');
  assert.equal(result.structuredContent.tile,1);
  const detail=await client.request('tools/call',{name,arguments:{...ref,action:'detail',box:[1,3,50,20],rotation:90}});
  const frame=PNG.sync.read(Buffer.from(detail.content[1].data,'base64'));
  assert.deepEqual([frame.width,frame.height],[80,200]);
  const reading={text:'Ø60',bbox_1000:[100,50,200,100],kind:'diameter',role:'size'};
  const submit={...ref,action:'record',tile:1,datum:'Z=0',observation:'вид А',readings:[reading],question:'диаметр?'};
  const b=await client.tool(name,submit);
  assert.equal(b.remaining,1);
  await assert.rejects(client.tool('tflex_analysis_status',check),/revision changed/);
  const state=await client.tool('tflex_analysis_status',{...check,revision:2});
  assert.deepEqual(state.pending,[2]);
  await assert.rejects(client.tool(name,submit),/revision changed/);
  const c=await client.tool(name,{...ref,revision:2,action:'review'});
  assert.equal(c.datum,'Z=0');
  assert.deepEqual(c.pending,[2]);
  assert.equal(c.questions.length,1);
  assert.deepEqual(c.readings[0].box,[115,8,116,8]);
  await client.tool(name,{...submit,revision:2,question:'',readings:[{...reading,text:'Ø80'}]});
  await client.tool(name,{...ref,action:'record',revision:3,tile:2,observation:'рамка',readings:[]});
  const end=await client.tool(name,{...ref,revision:4,action:'review'});
  assert.deepEqual(end.pending,[]);
  assert.equal(end.questions.length,0);
  assert.equal(end.issues[0].code,'READING_CONFLICT');
  assert.equal(end.ready_for_construction,false);
  const afterSweep={...ref,revision:4};
  const legacy=await client.tool('tflex_next_analysis_step',afterSweep);
  const compact=await client.tool('tflex_read_and_continue',afterSweep);
  assert.equal(legacy.next,'tflex_prepare_parameters');
  assert.equal(compact.next,'tflex_shape_catalogue');
  assert.ok(legacy.anchors.length);
  for(const key of ['drawing_id','revision','anchors','scales','supports','provisional_views','issues'])
    assert.deepEqual(compact[key],legacy[key],key);
  assert.equal(compact.ready_for_construction,false);
  assert.match(compact.instruction,/drawing_id/);
  const partial=await client.tool(name,{...submit,revision:4,more:true,question:'',
    readings:[{...reading,text:'#30'},{...reading,text:'Ø15',bbox_1000:[300,50,400,100]}]});
  assert.equal(partial.remaining,1);
  assert.equal(partial.added.length,1);
  assert.equal(partial.rejected[0].text,'#30');
  const continued=await client.tool(name,{...submit,revision:5,more:false,question:'',readings:[{...reading,text:'DETAIL E',kind:'note',role:'reference'}]});
  assert.equal(continued.added.length,1);
  assert.equal(continued.remaining,0);
  for(const [tool,args] of [['tflex_check_build_plan',{}],['tflex_run_auto_sequence',{}],['tflex_run',{id:'recipe:example'}]])
    await assert.rejects(client.tool(tool,args),/PASSPORT_REVIEW_REQUIRED/);
  const fork=await client.tool('tflex_fork_passport',{...ref,revision:6});
  assert.notEqual(fork.drawing_id,ref.drawing_id);
  assert.ok(fork.readings>0);
  const audit=await client.tool(name,{...ref,revision:6,action:'review'});
  assert.equal(audit.questions[0].tile,1);
  assert.ok(!audit.readings.some(c=>c.text==='#30'));
  const draft={size_mm:[24,24,10],datum:'origin',description:'cylinder',ops:[['cylinder',24,10]]};
  const staged=await client.tool('tflex_commit_shape',{...ref,revision:6,draft});
  assert.equal(staged.revision,7);
  assert.equal(staged.plan.accepted,false);
  const verdict2=await client.tool('tflex_verify_passport',{...ref,revision:7});
  assert.equal(verdict2.ready_for_construction,false);
  await assert.rejects(client.tool('tflex_run_auto_sequence',{}),/PASSPORT_REVIEW_REQUIRED/);
  const batchRef=await client.tool('tflex_prepare_drawing_passport',{image_path:file,passport_mode:'fresh'});
  const first=await client.tool('tflex_read_and_continue',{drawing_id:batchRef.drawing_id,revision:1});
  const nextBatch=await client.tool('tflex_read_and_continue',{drawing_id:batchRef.drawing_id,revision:1,tile:1,offset:0,limit:first.limit,batch_id:first.batch_id,rows:[],observation:'empty'});
  assert.equal(nextBatch.tile,2);
  assert.equal(nextBatch.revision,2);
  assert.equal(nextBatch.drawing_id,batchRef.drawing_id);
  assert.match(nextBatch.instruction,/drawing_id/);
  const last=await client.tool('tflex_read_and_continue',{drawing_id:nextBatch.drawing_id,revision:nextBatch.revision,
    tile:nextBatch.tile,offset:nextBatch.offset,limit:nextBatch.limit,batch_id:nextBatch.batch_id,rows:[],observation:'empty'});
  assert.equal(last.drawing_id,batchRef.drawing_id);
  assert.equal(last.revision,3);
  assert.equal(last.next,'tflex_shape_catalogue');
  assert.deepEqual(last.anchors,[]);
  assert.deepEqual(last.supports.pairs,[]);
});
