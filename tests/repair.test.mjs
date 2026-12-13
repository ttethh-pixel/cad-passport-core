import test from 'node:test';
import assert from 'node:assert/strict';
import {auditMaterial} from '../mcp/vision/material-audit.mjs';
import {draftBindings,examine,checkRules} from '../mcp/vision/repair.mjs';
import {compareEdges,edges,compareNative} from '../mcp/vision/compare.mjs';
import {createRequire} from 'node:module';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');
const cyl=(key,d,h,z,x=0)=>({key,id:'create_cylinder',args:{diameter_mm:d,height_mm:h,axis:'Z',center_mm:[x,0,z]}});
const op=(key,a,b,type='Subtract')=>({key,id:'boolean',args:{type,target_ref:{$step:a},tool_ref:{$step:b}}});
const r={ocr:{candidates:[{id:'c',text:'Ø36',role:'size',box:[1,2,3,4]}]},body:{features:[]}};
test('material sampling detects hollow tools and full transverse cuts',()=>{
 const stock=cyl('a',36,28,14),body=[stock,cyl('b',20,27,13.5),op('d','a','b')];
 const q=auditMaterial([...body,cyl('h',3,23,12,5),op('cut','d','h')],[36,36,28]);
 assert.ok(q.issues.some(i=>i.code==='NO_MATERIAL_SAMPLED'));
 const trim=auditMaterial([...body,cyl('t',36,2,27),op('last','d','t')],[36,36,28]);
 assert.deepEqual(trim.size_mm,[36,36,26]);
 assert.ok(trim.issues.some(i=>i.code==='PLAN_EXTENT_MISMATCH'));
});
test('repair is proposed on a copy and cannot drop a required depth',()=>{
 const steps=[cyl('a',18,12,6),cyl('b',4,2,13),op('join','a','b','Unite')];
 const result=examine(r,{steps,size_mm:[18,18,12],propose:true});
 assert.equal(result.accepted,false);
 assert.equal(result.alternatives[0].requires_confirmation,true);
 assert.equal(result.alternatives[0].steps.length,1);
 assert.equal(steps.length,3);
 assert.equal(examine(r,{steps,size_mm:[18,18,16],propose:true}).alternatives.length,0);
});
test('a mismatching pitch circle remains blocked',()=>{
 const p=[cyl('a',52,14,7),cyl('b',5,16,7,12),op('c','a','b'),cyl('d',5,16,7,-12),op('e','c','d')];
 const a=diam=>auditMaterial(p,[52,52,14],{marks:[{kind:'diameter',value_mm:diam,pitch_diameter_mm:24,quantity:2}]});
 assert.equal(a(5).accepted,true);assert.equal(a(7).accepted,false);
});
test('valid evidence survives one bad value and bad rules are returned by row',()=>{
 const row={candidate_id:'c',feature:'base',parameter:'D',value:36,view:'V',locator:'across axis',checked:true};
 const draft=draftBindings(r,[row,{...row,value:'2 x 3'}]);
 assert.equal(draft.features[0].parameters.D.value,36);
 assert.equal(draft.rejected[0].index,2);assert.equal(draft.complete,false);
 assert.equal(checkRules(r,[{kind:'sum',refs:['a','a']}]).rejected.length,1);
});
function rectangle(w,h){
 const p=new PNG({width:160,height:150});p.data.fill(255);
 for(let j=0;j<h;j++)for(let i=0;i<w;i++)p.data.fill(25,4*((j+5)*160+i+5),4*((j+5)*160+i+5)+3);
 return p;
}
test('orthographic score is translation/scale invariant and flags aspect errors',async()=>{
 const box=[0,0,160,150],img=rectangle(100,60),e=p=>edges(p,box);
 assert.ok(compareEdges(e(img),e(rectangle(50,30))).score>.95);
 assert.equal(compareEdges(e(img),e(rectangle(33,115))).status,'review');
 const args={document_id:'d',expected_revision:2,matches:[{view:'front',box}]};
 await assert.rejects(()=>compareNative(img,[],[],args,async()=>({document_id:'d',revision:1})),/REVISION/);
 const q=await compareNative(img,[],[],args,async()=>({document_id:'d',revision:2,png:PNG.sync.write(img).toString('base64')}));
 assert.equal(q.matches[0].candidates[0].score,1);
});

import {stage} from '../mcp/vision/stage.mjs';
test('stage keeps good rows, preserves invalid rules and explicit view review',()=>{
 const draft={description:'shaft',datum:'left',size_mm:[36,36,12],gaps:[],
  views:[{id:'main',kind:'view'}],operations:[{feature:'body',operation:'turn',check:'bounds'}],
  rows:[{feature:'body',parameter:'diameter',value:36,checked:true,locator:'axis',view:'main',candidate_id:'c'},{value:'two sizes'}],
  rules:[{kind:'sum',refs:['body.diameter']}]};
 const saved=stage({...r,source:{width:50,height:50}},{views:[{id:'main',box:[0,0,50,50]}]},draft);
 assert.equal(saved.body.features.length,1);assert.equal(saved.body.passport.views[0].reviewed,false);
 assert.equal(saved.body.passport.gaps.length,2);
});
