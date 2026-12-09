import test from 'node:test';
import assert from 'node:assert/strict';
import {validateOperation} from '../mcp/catalog.mjs';
import {cylindricalTopBossShape,openBossSlotShape,lobedTopPassport,qualifiedLobedTop,
  lobedTopBossSteps,lobedTopSlotSteps} from '../mcp/lobed-stock-top.mjs';

function feature(id,values){
  const parameters=Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{
    value,status:'confirmed',source_box:[0,0,10,10],...(typeof value==='number'&&{unit:'mm'}),
  }]));
  return {id,required:Object.keys(parameters),parameters};
}

const boss=(values={},id='boss')=>feature(id,{
  shape:cylindricalTopBossShape,center_x:0,center_y:0,z_min:20,z_max:52,diameter:58,...values,
});
const slot=(values={},id='slot')=>feature(id,{shape:openBossSlotShape,axis:'Y',width:20,depth:5,...values});
const stock=(values={})=>feature('stock',{shape:'tangent_lobed_base',basis:'centered_boss_bottom_z',
  left_reach:100,left_width:75,corner_radius:15,ear_offset:45,ear_radius:18,right_radius:45,
  left_transition_radius:10,right_transition_radius:10,thickness:20,...values,
});
const bore=(values={},id='bore')=>feature(id,{shape:'double_counterbore',axis:'Z',x:0,y:0,
  lower_z:0,upper_z:52,diameter:30,low_diameter:66,high_diameter:42,low_depth:10,high_depth:10,...values,
});

test('boss and slot make catalogued steps with the translated passport geometry on either slot axis',()=>{
  const target_ref={document_id:'fixture',revision:9,kind:'operation',id:4};
  const predecessor={$step:'preceding_bore'};
  for(const [axis,x_mm,y_mm] of [['X',42,12],['Y',12,42]]){
    const spec=lobedTopPassport([
      boss({center_x:-9,center_y:13,z_min:-4,z_max:24,diameter:40}),
      slot({axis,width:12,depth:7}),
    ],false);
    assert.deepEqual(spec,{boss:{feature_id:'boss',x:-9,y:13,z_min:-4,z_max:24,diameter:40},
      slot:{feature_id:'slot',axis,width:12,depth:7}});
    const [cylinder,unite]=lobedTopBossSteps(spec.boss,target_ref);
    assert.deepEqual(cylinder,{key:'top_boss_tool',id:'create_cylinder',args:{
      axis:'Z',diameter_mm:40,height_mm:28,center_mm:[-9,13,10],
    }});
    assert.deepEqual(unite,{key:'top_boss',id:'boolean',args:{
      type:'Unite',target_ref,tool_ref:{$step:cylinder.key},
    }});
    const [block,subtract]=lobedTopSlotSteps(spec.slot,spec.boss,predecessor);
    assert.deepEqual(block,{key:'top_slot_tool',id:'create_block',args:{x_mm,y_mm,z_mm:8,center_mm:[-9,13,21]}});
    assert.deepEqual(subtract,{key:'top_slot',id:'boolean',args:{
      type:'Subtract',target_ref:predecessor,tool_ref:{$step:block.key},
    }});
    for(const step of [cylinder,block])assert.deepEqual(validateOperation(step.id,step.args),step.args);
    for(const step of [unite,subtract]){
      const args={...step.args,target_ref,tool_ref:{...target_ref,id:5}};
      assert.deepEqual(validateOperation(step.id,args),args);
    }
  }
});

test('passport measures honor source and assumption policy while shapes and axes require observation',()=>{
  const top=boss(),cut=slot();
  assert.equal(lobedTopPassport([top],false).slot,null);
  top.parameters.center_x={status:'derived',note:'Offset from the datum.',unit:'mm',value:0};
  cut.parameters.depth={status:'assumed',note:'Depth estimated on the section.',unit:'mm',value:5};
  assert.equal(lobedTopPassport([top,cut],false),null);
  assert.equal(lobedTopPassport([top,cut],true).slot.depth,5);
  cut.parameters.depth={status:'confirmed',unit:'mm',value:5};
  assert.equal(lobedTopPassport([top,cut],true),null);
  cut.parameters.depth.candidate_ids=['section-depth'];
  assert.equal(lobedTopPassport([top,cut],false).slot.depth,5);
  cut.parameters.axis={status:'assumed',note:'Axis estimated on the plan.',value:'Y'};
  assert.equal(lobedTopPassport([top,cut],true),null);
  top.parameters.shape={status:'derived',note:'Shape inferred.',value:cylindricalTopBossShape};
  assert.equal(lobedTopPassport([top],true),null);
});

test('unsupported, contradictory and unstable geometry cannot produce a composite plan',()=>{
  for(const rows of [
    [],[slot()],[boss(),boss({},'duplicate')],[boss(),slot(),slot({},'duplicate')],
    [boss(),slot({},'boss')],[boss({z_min:52})],[boss({diameter:0})],
    [boss({z_min:-Number.MAX_VALUE,z_max:Number.MAX_VALUE})],
    [boss(),slot({axis:'Z'})],[boss(),slot({width:58})],[boss(),slot({depth:32})],
    [boss(),slot({depth:0})],[boss(),slot({width:0})],[boss(),slot({offset:4})],
  ])assert.equal(lobedTopPassport(rows,false),null);
  const cut=slot();
  cut.required=cut.required.filter(key=>key!=='axis');
  assert.equal(lobedTopPassport([boss(),cut],false),null);
});

test('qualifies the boss against the source stock and the slot against an unambiguous upper seat',()=>{
  const base=stock(),top=boss(),cut=slot(),center=bore();
  const qualified=qualifiedLobedTop([base,top,cut,center],false);
  assert.equal(qualified.base.feature_id,'stock');
  assert.deepEqual(qualified.boss,lobedTopPassport([top,cut],false).boss);
  assert.deepEqual(qualified.slot,lobedTopPassport([top,cut],false).slot);
  assert.deepEqual(qualified.upperBore,{x:0,y:0,diameter:42,depth:10});
  for(const rows of [
    [top,cut,center],[base,boss({center_x:1}),cut,center],[base,boss({z_min:19}),cut,center],
    [base,boss({diameter:75}),cut,center],[base,stock(),top,cut,center],
  ])assert.equal(qualifiedLobedTop(rows,false),null);

  for(const others of [
    [],[cut],[center],[cut,bore({y:1})],[cut,bore({upper_z:51})],[cut,bore({high_diameter:58})],
    [cut,bore({high_depth:5})],[cut,bore({high_depth:4})],
    [cut,center,bore({},'second_bore')],[cut,center,bore({axis:'Y'},'unresolved_bore')],
    [cut,center,slot({},'second_slot')],[slot({width:80}),center],
  ]){
    const result=qualifiedLobedTop([base,top,...others],false);
    assert.equal(result.boss.feature_id,'boss');
    assert.equal(result.slot,null);
    assert.equal(result.upperBore,null);
  }
});
