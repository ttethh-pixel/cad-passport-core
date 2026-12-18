import test from 'node:test';
import assert from 'node:assert/strict';
import {operatorActor,verifiedOperatorActor,evaluationReader} from '../mcp/vision/operator-provenance.mjs';
import {shapeDraft} from '../mcp/vision/shape.mjs';

test('test operator provenance is process-scoped; real human provenance stays distinct',()=>{
 const original=process.env.TFLEX_TEST_OPERATOR,reader=process.env.TFLEX_TEST_READER;
 try{
  delete process.env.TFLEX_TEST_OPERATOR;delete process.env.TFLEX_TEST_READER;
  assert.equal(operatorActor(),'human');assert.equal(verifiedOperatorActor('test_operator_codex'),false);
  process.env.TFLEX_TEST_OPERATOR='codex';
  assert.equal(operatorActor(),'test_operator_codex');assert.equal(verifiedOperatorActor('human'),true);
  assert.equal(verifiedOperatorActor('test_operator_codex'),true);
  assert.equal(verifiedOperatorActor('model'),false);
  delete process.env.TFLEX_TEST_OPERATOR;process.env.TFLEX_TEST_READER='1';
  assert.equal(evaluationReader(),true);assert.equal(verifiedOperatorActor('test_operator_codex'),true);
 }finally{
  if(original===undefined)delete process.env.TFLEX_TEST_OPERATOR;else process.env.TFLEX_TEST_OPERATOR=original;
  if(reader===undefined)delete process.env.TFLEX_TEST_READER;else process.env.TFLEX_TEST_READER=reader;
 }
});

test('coordinate alias resolves a unique source, preserving exact expression leaves and rejecting another axis',()=>{
 const view={id:'V1',box:[0,0,200,200]};
 const record={drawing_id:'synthetic',revision:2,source:{width:200,height:200},
  body:{ignored_ids:[],features:[],passport:{views:[]}},ocr:{candidates:[
   {id:'m1',text:'48',box:[70,10,12,10],role:'size',kind:'linear'},
   {id:'m2',text:'19',box:[60,160,12,10],role:'size',kind:'linear'},
   {id:'m3',text:'Ø8',box:[140,80,20,10],role:'size',kind:'diameter'}]}};
 const draft={ops:[['block','m1',40,10],['hole','m3',['sub','m2',['half','m1']],0,'Z']],
  size_mm:[48,40,10],description:'Synthetic plate',datum:{origin:'center',axes:'XYZ'},
  views:[{id:'V1',kind:'view',reviewed:true}],evidence:[{op:2,ref:'m2',parameter:'x',view:'V1',locator:'left wall / hole axis',checked:true}]};
 const assess=d=>shapeDraft(record,{views:[view]},d);
 const ok=assess(draft);
 assert.equal(ok.links.find(l=>l.parameter==='f2.cx_0').confirmed,true);
 assert.equal(ok.links.find(l=>l.parameter==='f2.cx_1_0').confirmed,false);
 const wrong=structuredClone(draft);wrong.evidence[0].parameter='y';
 assert.equal(assess(wrong).links.find(l=>l.parameter==='f2.cx_0').confirmed,false);
 const reused=structuredClone(draft);reused.ops[1][3]='m2';
 assert.equal(assess(reused).links.find(l=>l.parameter==='f2.cx_0').confirmed,false);
 const duplicate=structuredClone(draft);duplicate.evidence.push({...duplicate.evidence[0],parameter:'cx_0'});
 assert.equal(assess(duplicate).links.find(l=>l.parameter==='f2.cx_0').confirmed,false);
});
