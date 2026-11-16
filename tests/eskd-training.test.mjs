import test from 'node:test';
import assert from 'node:assert/strict';
import {call,tools} from '../mcp/engineer-server.mjs';

test('flange fixture preserves the two hole groups, cut direction and reference dimension',async()=>{
  const fixture=await call('tflex_get_eskd_training');
  const byId=new Map(fixture.requirements.map(item=>[item.id,item]));
  assert.equal(byId.size,fixture.requirements.length);
  const ids=new Set(fixture.views.map(view=>view.id));
  for(const item of fixture.requirements){
    assert.ok(ids.has(item.view));
    const [x,y,w,h]=item.box;
    assert.ok(x>=0&&y>=0&&w>0&&h>0&&x+w<=fixture.source.width_px&&y+h<=fixture.source.height_px);
    assert.ok(fixture.profile.standards[item.kind]);
  }
  assert.equal(fixture.views.find(view=>view.id==='section').kind,'aligned_section');
  assert.equal(byId.get('overall-reference').qualifier,'reference');
  assert.match(byId.get('outer-pattern').value,/6.*M10–7H/);
  assert.match(byId.get('inner-pattern').value,/4.*Ø9.*Ø15/);
  const filtered=await call('tflex_get_eskd_training',{topic:'tolerance'});
  assert.ok(filtered.requirements.length&&filtered.requirements.every(item=>item.kind==='tolerance'));
  assert.equal(tools.find(tool=>tool.name==='tflex_check_eskd_flange').inputSchema.properties.reviews.maxItems,byId.size);
});

test('review cannot turn geometry gaps or missing checks into release approval',async()=>{
  const result=await call('tflex_check_eskd_flange',{reviews:[
    {id:'overall-reference',state:'checked',evidence:'41* and associated technical note.'},
    {id:'outer-pattern',state:'checked',evidence:'The source calls for six threaded holes.'},
    {id:'datums',state:'unresolved',evidence:'Needs visual verification.'}
  ]});
  assert.equal(result.disposition,'training_draft');
  assert.ok(!result.issues.some(item=>item.id==='overall-reference'));
  assert.equal(result.issues.find(item=>item.id==='outer-pattern').reason,'fixture_model_gap');
  assert.equal(result.issues.find(item=>item.id==='datums').reason,'unresolved');
  assert.ok(result.issues.some(item=>item.reason==='not_reviewed'));
  const entry={id:'material',state:'checked',evidence:'Read title block.'};
  await assert.rejects(call('tflex_check_eskd_flange',{reviews:[entry,entry]}),/unique/);
});

test('unverified diameter markup is unavailable in a regular MCP session',async()=>{
  const previous=process.env.TFLEX_RESEARCH_MODE;
  delete process.env.TFLEX_RESEARCH_MODE;
  try {
    await assert.rejects(call('tflex_run',{
      id:'create_flange_drawing',
      operation_id:'876e08bb-dbc2-4f8d-a150-d05d314cbec8',
      args:{section_kind:'simple',end_diameter:{
        diameter_mm:40,center_x_mm:0,center_y_mm:0,angle_deg:45,offset_mm:10
      }}
    }),/RESEARCH_MODE_REQUIRED/);
  } finally {
    if(previous!==undefined)process.env.TFLEX_RESEARCH_MODE=previous;
  }
});
