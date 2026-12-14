import test from 'node:test';
import assert from 'node:assert/strict';
import {chains139} from '../mcp/vision/chains139.mjs';

function setup(){
 const source={width:170,height:150},ref={drawing_id:'id',revision:2};
 const view_id='main',caption_id='title',frame_id='frame';
 const context={captionFrames137:new Map([[frame_id,{...ref,view_id,caption_id}]])};
 const caption={caption_id,view_id,text:'FRONT',role:'front',axes:['X','Z']};
 const sheet={caption_review123:{requests:[{caption_id,view_id}]},
  caption_evidence124:{accepted:[caption],pending:[]},dimensions:{links:[]},roles:{views:[]}};
 const row=(label_id,a,b,y)=>({label_id,anchors_px:[[a,y],[b,y]]});
 const chain={view_id,direction:'horizontal',total_id:'whole',part_ids:['p','q'],
  extent_px:[22,96],stations_px:[22,55,96],
  traces:[22,55,96].map(x=>({from_px:[x,110],to_px:[x,71]})),
  rows:[row('whole',22,96,111),row('p',22,55,100),row('q',55,96,100)]};
 const registration={peer_view_id:'other',orientation:'unresolved',certainty:'projection_review',view_extent_px:[23,95],peer_extent_px:[23,95],stations:[{},{}]};
 const pipeline={monochrome:()=>[chain],colour:()=>[],registration:()=>registration};
 const answer={caption_id,view_id,frame_id,text:'FRONT'};
 return {sheet,chain,registration,pipeline,answer,
  run:(a=[],r=ref)=>chains139(source,sheet,context,r,a,pipeline)};
}

test('local evidence, frame-specific reading and projection remain distinct',()=>{
 const {sheet,run,answer,pipeline}=setup();
 const s=structuredClone(sheet);
 const [check]=run().checks;
 assert.equal(check.status,'READ_CAPTION');
 assert.equal(run([answer]).checks[0].status,'CHAIN_FOR_REVIEW');
 assert.deepEqual(sheet,s);
 assert.throws(()=>run([{...answer,frame_id:'unrelated'}]),/UNKNOWN_CAPTION_CONTEXT/);
 assert.equal(run([{...answer,text:'BACK'}]).checks[0].status,'CHECK_CAPTION');
 pipeline.registration=()=>null;
 assert.equal(run([answer]).checks[0].status,'CHECK_PROJECTION');
});

test('partial overlap, broken witness and competing literal keep review blocked',()=>{
 const {run,chain,registration,answer}=setup();
 registration.view_extent_px=[42,94];
 assert.equal(run([answer]).checks[0].status,'CHECK_PROJECTION');
 chain.traces[1].to_px=[71,104];
 assert.equal(run([answer]),undefined);
});

test('an incompatible reading of the corroborating projection prevents review confirmation',()=>{
 const {run,sheet,answer}=setup();
 sheet.caption_evidence124.accepted.push({view_id:'other',role:'left',axes:['Y','Z']});
 assert.equal(run([answer]).checks[0].status,'CHECK_PROJECTION_CAPTIONS');
});
