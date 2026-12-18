import test from 'node:test';
import assert from 'node:assert/strict';
import {operatorActor,verifiedOperatorActor,evaluationReader} from '../mcp/vision/operator-provenance.mjs';
import {shapeDraft} from '../mcp/vision/shape.mjs';
import {answeredSourceViews,gappedSourceViews} from '../mcp/vision/source-view-proof.mjs';
import {evidenceKey} from '../mcp/vision/human-review.mjs';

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

test('external source view membership requires the same reviewed observation and two real contacts',()=>{
 const box=[120,40,15,15],anchors=[[115,10],[115,90]],extensions=['e1','e2'];
 const record={drawing_id:'sheet',revision:4,source:{sha256:'source',width:200,height:100},
  body:{features:[],passport:{views:[]},ignored_ids:[]},ocr:{candidates:[{id:'m1',text:'10',role:'size',kind:'linear',box}],managed_reading:{questions:[]}}};
 const q={id:'question',parameter:'draft.support.m1',drawing_id:'sheet',source_sha256:'source',unit:'mm',box:[90,0,60,100],
  options:[{id:'m1',ref:'m1',box}],support_review:{ref:'m1',box,view_id:'V1',anchors_px:anchors,extension_ids:extensions,
   parameters:[{parameter:'f1.z',reason:'OUTSIDE_VIEW'}]},decisions:[{actor:'human',scope:'source_observation',observation:'applies',ref:'m1'}]};
 q.evidence_key=evidenceKey(record,q);record.ocr.managed_reading.questions.push(q);
 const view={id:'V1',kind:'view',reviewed:true,box:[0,0,100,100]};
 const line={anchors,extensions,arrow_evidence:[true,true],local_outer_support:{contacts:[[95,10],[95,90]]}};
 const graph={edges:[{id:'m1',box,view_id:'V1',flags:[],line}]};
 const [proof]=answeredSourceViews(record,[view],graph);
 assert.equal(proof.parameter,'f1.z');assert.equal(proof.scope,'source_view_observation');
 assert.deepEqual(answeredSourceViews(record,[view,{...view,id:'V2'}],graph),[]);
 assert.deepEqual(answeredSourceViews(record,[view],{edges:[{...graph.edges[0],line:{...line,extensions:['e1','other']}}]}),[]);
 assert.deepEqual(answeredSourceViews(record,[view],{edges:[{...graph.edges[0],line:{...line,arrow_evidence:[true,false]}}]}),[]);
 const wrong=structuredClone(record);wrong.ocr.managed_reading.questions[0].decisions[0].ref='other';
 assert.deepEqual(answeredSourceViews(wrong,[view],graph),[]);
 const draft={ops:[['block',30,40,'m1']],size_mm:[30,40,10],datum:{origin:'center',axes:'XYZ'},description:'Stock',
  views:[{id:'V1',kind:'view',reviewed:true}],evidence:[{op:1,ref:'m1',parameter:'z',view:'V1',locator:'two outer walls',checked:true}]};
 assert.equal(shapeDraft(record,{views:[view]},draft,undefined,[],[proof]).links.find(l=>l.parameter==='f1.z').confirmed,true);
 const wrongAxis=structuredClone(draft);wrongAxis.ops[0]=['block','m1',40,10];wrongAxis.evidence[0].parameter='x';
 assert.equal(shapeDraft(record,{views:[view]},wrongAxis,undefined,[],[proof]).links.find(l=>l.parameter==='f1.x').confirmed,false);
});

test('recovered exterior dimensions establish their unique source view without an operator answer',()=>{
 const box=[120,40,15,15],anchors=[[115,10],[115,90]],extensions=['e1','e2'];
 const record={drawing_id:'sheet',revision:4,source:{sha256:'source',width:200,height:100},
  body:{features:[],passport:{views:[]},ignored_ids:[]},ocr:{candidates:[{id:'m1',text:'10',role:'size',kind:'linear',box}],managed_reading:{questions:[]}}};
 const view={id:'V1',kind:'section',reviewed:true,box:[0,0,100,100]};
 const line={anchors,extensions,arrow_evidence:[true,true],local_outer_support:{contacts:[[95,10],[95,90]],extension_gaps:[[5,6],[5,6]]}};
 const edge={id:'m1',kind:'linear',box,view_id:'V1',flags:[],line};
 const [proof]=gappedSourceViews(record,[view],{edges:[edge]});
 assert.equal(proof.scope,'gapped_extension_observation');
 assert.deepEqual(gappedSourceViews(record,[view,{...view,id:'V2'}],{edges:[edge]}),[]);
 assert.deepEqual(gappedSourceViews(record,[view],{edges:[{...edge,flags:['CHECK_ALTERNATE_LINE']}]}),[]);
 const draft={ops:[['block',30,40,'m1']],size_mm:[30,40,10],datum:{origin:'center',axes:'XYZ'},description:'Stock',
  views:[{id:'V1',kind:'section',reviewed:true}],evidence:[{op:1,ref:'m1',parameter:'z',view:'V1',locator:'two outer walls',checked:true}]};
 assert.equal(shapeDraft(record,{views:[view]},draft,undefined,[],[proof]).links.find(l=>l.parameter==='f1.z').confirmed,true);
 const wrong=structuredClone(draft);wrong.evidence[0].view='V2';
 assert.equal(shapeDraft(record,{views:[view]},wrong,undefined,[],[proof]).links.find(l=>l.parameter==='f1.z').confirmed,false);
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
 const stock=structuredClone(draft);
 stock.evidence.push({op:1,ref:'m1',parameter:'x',view:'V1',locator:'left and right outer walls',checked:true});
 const inherited=assess(stock).links.find(l=>l.parameter==='f2.cx_1_0');
 assert.equal(inherited.confirmed,true);assert.equal(inherited.inherited_source,'f1.x');
 const unconfirmed=structuredClone(stock);unconfirmed.evidence[1].checked=false;
 assert.equal(assess(unconfirmed).links.find(l=>l.parameter==='f2.cx_1_0').confirmed,false);
 const unrelated=structuredClone(stock);unrelated.ops[0][1]=48;
 assert.equal(assess(unrelated).links.find(l=>l.parameter==='f2.cx_1_0').confirmed,false);
 const conflict=structuredClone(stock);conflict.evidence.push({op:2,ref:'m1',parameter:'y',view:'V1',locator:'wrong axis',checked:true});
 assert.equal(assess(conflict).links.find(l=>l.parameter==='f2.cx_1_0').confirmed,false);
});
