import assert from 'node:assert/strict';
import test from 'node:test';
import {tangentLobedOutline,tangentLobedBasePassport,lobedBaseFaces,lobedBaseSteps} from '../mcp/tangent-lobed-base.mjs';
const values={left_reach:100,left_width:75,corner_radius:15,ear_offset:45,ear_radius:18,right_radius:45,
  left_transition_radius:10,right_transition_radius:10,thickness:20};
test('computes nine exact tangent arcs and the independent stock volume',()=>{
  const outline=tangentLobedOutline(values);
  assert.deepEqual(outline.size_mm,[145,126,20]);
  assert.equal(outline.arcs.length,9);
  assert.equal(outline.segments.length,12);
  assert.ok(Math.abs(outline.volume_mm3-239363.0961654061)<1e-6);
  const second=tangentLobedOutline(Object.fromEntries(Object.entries(values).map(([key,value])=>[key,value*2])));
  assert.ok(Math.abs(second.volume_mm3/outline.volume_mm3-8)<1e-8);
  const faces=lobedBaseFaces(outline);
  assert.equal(faces.filter(({expected})=>expected.cylinder_diameter_mm===20).length,4);
  assert.equal(faces.filter(({expected})=>expected.cylinder_diameter_mm===36).length,2);
  assert.deepEqual(faces.find(({expected})=>expected.cylinder_diameter_mm===90).expected.max_mm[0],45);
  assert.deepEqual(lobedBaseSteps(outline,false)[1].args.expected,{body_count:1,size_mm:[145,126,20]});
});
test('requires authorization for an assumed right transition and rejects incompatible dimensions',()=>{
  const confirmed=value=>({status:'confirmed',value,source_box:[0,0,5,5]});
  const parameters={shape:confirmed('tangent_lobed_base'),basis:confirmed('centered_boss_bottom_z'),
    ...Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{...confirmed(value),unit:'mm'}])),
  };
  parameters.right_transition_radius={value:10,unit:'mm',status:'assumed',note:'Mirror the marked left raccord.'};
  const feature={id:'base',required:Object.keys(parameters),parameters};
  assert.equal(tangentLobedBasePassport([feature],false),null);
  assert.equal(tangentLobedBasePassport([feature],true).feature_id,'base');
  assert.throws(()=>tangentLobedOutline({...values,ear_offset:18}),/DIMENSIONS_INVALID/);
  assert.throws(()=>tangentLobedOutline({...values,left_transition_radius:300}),/BLEND_CENTERS_UNAVAILABLE/);
});
