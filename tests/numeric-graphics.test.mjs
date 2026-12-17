import test from 'node:test';
import assert from 'node:assert/strict';
import {numericGraphicsContext} from '../mcp/numeric-graphics-source.mjs';
import {effectiveReadings} from '../mcp/reading-source.mjs';
import {numericGraphicsQuestion,classifyNumericGraphics} from '../mcp/vision/numeric-graphics-review.mjs';
import {semantic} from '../mcp/vision/coverage.mjs';

function fixture(){
 const view_box=[0,0,100,100];
 const label={id:'L7',zone:'z',box:[10,20,9,10]};
 const tiny={id:'L5',zone:'z',box:[24,26,5,7]};
 const label8={id:'L8',zone:'z',box:[17,60,12,16]};
 const m={sha256:'sheet',complete:true,labels:[label,tiny,label8],evidence:[],claims:[],
  zones:[{id:'z',view_id:'V1',status:'read',raw_box:view_box,inspection:{source_sha256:'sheet'}}]};
 const r={drawing_id:'drawing',revision:9,source:{sha256:'sheet'},body:{features:[
  {id:'hole',view_ids:['V1'],parameters:{offset:{status:'confirmed',value:14,unit:'mm',candidate_ids:['centre']}}},
 ],passport:{views:[{id:'V1',box:view_box,reviewed:true}],engineering:{construction:[]}}},
 ocr:{managed_reading:{coverage:m},candidates:[
  {id:'tip',box:label.box,text:'17',role:'location',kind:'linear'},
  {id:'centre',box:label8.box,text:'14',role:'location',kind:'linear'},
  {id:'tiny',box:tiny.box,text:'7',role:'size',kind:'linear'},
 ]}};
 const key=numericGraphicsContext(r,m,label,r.ocr.candidates,'centre','V1').key;
 const proof={label_id:'L7',candidate_id:'tip',view_id:'V1',source_ref:'centre',source_label_id:'L8',
  box:label.box,supports_px:[[14,19],[14,81]],extensions:['axis','datum'],evidence_key:key};
 const {question}=numericGraphicsQuestion(m,proof,r);
 const input={drawing_id:r.drawing_id,source_sha256:r.source.sha256,revision:r.revision,question_id:question.id,
  ref:'centre',operator_confirmed:true,choice:'Элемент размерной линии'};
 return {r,m,input,question,proof};
}
test('numeric reading participates until operator and current geometry support the exact classification',()=>{
 const {r,m,input,question,proof}=fixture();
 const original=structuredClone(r.ocr.candidates);
 const choice=patch=>classifyNumericGraphics(m,proof,r,{...input,...patch});
 assert(semantic(r).some(i=>i.code==='NUMERIC_GRAPHICS_CONFLICT'));
 assert.equal(choice({operator_confirmed:undefined}).status,'OPERATOR_CONFIRMATION_REQUIRED');
 assert.equal(choice({ref:'tiny'}).status,'GRAPHICS_QUESTION_STALE');
 assert.equal(choice({revision:1}).status,'GRAPHICS_QUESTION_STALE');
 assert.equal(classifyNumericGraphics(m,null,r,input).status,'GRAPHICS_QUESTION_STALE');
 assert.deepEqual(effectiveReadings(r),original);
 assert.equal(choice({choice:'По чертежу не определить'}).status,'GRAPHICS_DECISION_RECORDED');
 assert.deepEqual(effectiveReadings(r),original);
 assert.equal(choice({}).cached,false);
 assert.equal(question.decision_history[0].choice,'unknown');
 assert.equal(choice({}).cached,true);
 assert.deepEqual(effectiveReadings(r).map(c=>c.id),['centre','tiny']);
 assert.deepEqual(r.ocr.candidates,original);
 assert(!semantic(r).some(i=>i.code==='NUMERIC_GRAPHICS_CONFLICT'));
 r.body.passport.views[0].reviewed=false;
 assert.deepEqual(effectiveReadings(r),original);
 assert(semantic(r).some(i=>i.code==='NUMERIC_GRAPHICS_CONFLICT'));
});

test('operator keeps a real text reading, no raster claim can silently overturn that answer',()=>{
 const {r,m,input,proof}=fixture();
 assert.equal(classifyNumericGraphics(m,proof,r,{...input,choice:'Надпись'}).status,'GRAPHICS_DECISION_RECORDED');
 assert.equal(classifyNumericGraphics(m,proof,r,input).status,'GRAPHICS_ALREADY_ANSWERED');
 assert.deepEqual(effectiveReadings(r),r.ocr.candidates);
});
