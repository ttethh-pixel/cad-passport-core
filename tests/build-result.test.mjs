import test from 'node:test';
import assert from 'node:assert/strict';
import {finishPackage,finishFeatures,finishViews} from '../mcp/build-result.mjs';
import {router} from '../mcp/pdm/router.mjs';
import {intent} from '../mcp/pdm/intent.mjs';

const doc={document_id:'part',revision:4,path:''};
const measurement={valid:true,body_count:1,size_mm:[70,30,12],volume_mm3:24511.778586};
const result={status:'succeeded',document:doc,step_count:1,completed:1,measurement,route:'operations',task:101};
test('Only explicit import can select STEP, scratch overrides default routing',()=>{
  for(const user_request of ['построй','Построй модель','по паспорту построй','построй без STEP','построй по чертежу, не импортируй STEP']){
    const r=intent({user_request});
    assert.equal(r.action,'build');
    assert.equal(r.importStep,false);
  }
  assert.equal(intent({user_request:'Импортируй STEP'}).importStep,true);
  assert.equal(intent({user_request:'построй с нуля',build_mode:'operations'}).buildMode,'fresh');
});
test('Failed lookup automatically starts isolated analysis for a build only',async()=>{
  for(const reason of ['NO_MATCH','NO_VISUAL_MATCH','LOCAL_CHANGE','AMBIGUOUS_PACKAGE','PDM_UNAVAILABLE','PACKAGE_REVIEW_REQUIRED','PDM_SOURCE_MISSING']){
    const pdm=router({data:process.cwd()});
    for(const user_request of ['построй','покажи паспорт']){
      const ctx=await pdm.begin({user_request});
      pdm.fallback(ctx,{reason});
      assert.equal(ctx.req.policy,user_request==='построй'?'fresh':'auto');
    }
  }
});
test('Terminal response after package verification only',()=>{
  for(const route of ['step','operations']){
    const r=finishPackage({...result,route,expected:measurement},'part','auto');
    assert.equal(r.terminal,true);
    assert.deepEqual(r.next_tools,[]);
    assert.equal(r.final_answer.includes('STEP'),route==='step');
    assert.match(r.final_answer,/70 × 30 × 12/);
  }
  for(const patch of [{status:'partial'},{status:'outcome_unknown'},{status:'verification_failed'},{completed:0},{measurement:{...measurement,valid:false}}])
    assert.ok(!finishPackage({...result,...patch},'part','auto').terminal);
  assert.equal(finishPackage(result,'other','auto').status,'verification_failed');
  const changed=finishPackage({...result,route:'step',expected:{...measurement,size_mm:[70,30,40]}},'part','auto');
  assert.equal(changed.status,'verification_failed');
  assert.ok(!changed.terminal);
});
test('New passport stops after matching checks on the same drawing and revision',()=>{
  const features={drawing_id:'sheet',status:'succeeded',all_checks_passed:true,geometry_valid:true,body_count:1,features:[{status:'checks_passed'}]};
  assert.ok(finishFeatures(features,'sheet','fresh').terminal);
  assert.ok(!finishFeatures(features,'other','fresh').terminal);
  assert.ok(!finishFeatures({...features,all_checks_passed:false},'sheet','fresh').terminal);
  const model={measurement,context:{document:doc}};
  const views={complete:true,expected_revision:4,document_id:'part',matches:['front','top','right'].map(view=>({view,candidates:[{status:'candidate'}]}))};
  assert.ok(finishViews(views,model,'fresh').terminal);
  assert.ok(!finishViews({...views,expected_revision:5},model,'fresh').terminal);
  views.matches[0].ambiguous=true;
  assert.ok(!finishViews(views,model,'fresh').terminal);
});
