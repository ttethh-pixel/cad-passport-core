import test from 'node:test';
import assert from 'node:assert/strict';
import {undersideReliefPassport,undersideReliefFits,undersideReliefSteps,undersideReliefMaterial} from '../mcp/underside-relief.mjs';

function feature(axis='X'){
  const values={shape:'open_underside_relief',axis,start:-100,end:45,side_min:-15,side_max:15,bottom_z:0,depth:5};
  const parameters=Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{
    value,status:'confirmed',source_box:[0,0,10,10],...(typeof value==='number'&&{unit:'mm'}),
  }]));
  return {id:'bottom_strip',required:Object.keys(values),parameters};
}

test('an underside relief extends only between measured stock ends, on either horizontal axis',()=>{
  const bounds={valid:true,body_count:1,min_mm:[-100,-32,0],max_mm:[45,32,52]};
  const spec=undersideReliefPassport([feature()],false);
  assert.ok(undersideReliefFits(spec,bounds));
  assert.ok(!undersideReliefFits(spec,{...bounds,min_mm:[-101,-32,0]}));
  assert.ok(!undersideReliefFits(spec,{...bounds,max_mm:[45,15,52]}));
  assert.ok(!undersideReliefFits(spec,{...bounds,body_count:2}));
  const target={kind:'operation',id:'stock'};
  assert.deepEqual(undersideReliefSteps(spec,target).map(x=>x.args),[
    {x_mm:147,y_mm:30,z_mm:6,center_mm:[-27.5,0,2]},
    {type:'Subtract',target_ref:target,tool_ref:{$step:'relief_tool'}},
  ]);
  const other=undersideReliefPassport([feature('Y')],false);
  assert.ok(undersideReliefFits(other,{...bounds,min_mm:[-32,-100,0],max_mm:[32,45,52]}));
  assert.deepEqual(undersideReliefSteps(other,target)[0].args,{x_mm:30,y_mm:147,z_mm:6,center_mm:[0,-27.5,2]});
  const before=undersideReliefMaterial(other,false), after=undersideReliefMaterial(other,true);
  assert.equal(before.length,18);
  assert.deepEqual(after.map(row=>row.point_mm),before.map(row=>row.point_mm));
  assert.equal(before.filter((row,i)=>row.enclosure!==after[i].enclosure).length,8);
  assert.ok(after.some(row=>row.point_mm[0]>15&&row.enclosure==='inside'));
});

test('unknown extent and depth are gated by the current assumption policy',()=>{
  const row=feature();
  row.parameters.start={value:-100,unit:'mm',status:'assumed',note:'Открытый край принят по виду спереди.'};
  assert.equal(undersideReliefPassport([row],false),null);
  assert.equal(undersideReliefPassport([row],true)?.start,-100);
  assert.equal(undersideReliefPassport([row,feature()],true),null);
  delete row.parameters.depth;
  assert.equal(undersideReliefPassport([row],true),null);
});
