import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkFlangeSectionTrace} from '../mcp/flange-section-trace.mjs';
const point=(radius,degrees)=>[radius*Math.cos(degrees*Math.PI/180),radius*Math.sin(degrees*Math.PI/180)];
const data={center_mm:[0,0],trace_mm:[point(65,90),[0,0],point(65,225)],outer_centers_mm:Array.from({length:6},(_,i)=>point(50.8,90+i*60)),inner_centers_mm:Array.from({length:4},(_,i)=>point(34.5,225+i*90))};
test('both hole groups and the named rays form only a candidate',()=>{
  const r=checkFlangeSectionTrace(data);
  assert.equal(r.trace_candidate,'candidate_match');
  assert.equal(r.status,'unverified');
  assert.deepEqual(r.groups.map(g=>g.status),['candidate_match','candidate_match']);
  assert.ok(r.unverified.includes('hatch_material_and_empty_holes'));
  assert.ok(r.groups.every(group=>group.angular_pattern.status==='unverified'));
});
test('missing group remains unverified and short trace misses an axis',()=>{
  assert.equal(checkFlangeSectionTrace({...data,inner_centers_mm:undefined}).trace_candidate,'unverified');
  const r=checkFlangeSectionTrace({...data,trace_mm:[point(40,90),[0,0],point(65,225)]});
  assert.ok(r.problems.some(x=>x.code==='TRACE_MISSES_GROUP_AXES'&&x.group==='outer'));
});
test('independent angular positions reject a misplaced hole even when pitch and section hits match',()=>{
  const inner={angles_deg:[45,135,225,315],reference:'fixture independent angular expectations'};
  const match=checkFlangeSectionTrace({...data,expected_patterns:{inner}});
  assert.equal(match.groups[1].angular_pattern.status,'candidate_match');
  const moved=[...data.inner_centers_mm];moved[1]=point(34.5,320);
  const mismatch=checkFlangeSectionTrace({...data,inner_centers_mm:moved,expected_patterns:{inner}});
  assert.equal(mismatch.trace_candidate,'candidate_mismatch');
  assert.ok(mismatch.problems.some(problem=>problem.code==='ANGULAR_PATTERN_MISMATCH'));
});
test('an angle close to zero may wrap independently of the point order',()=>{
  const centers=[point(34.5,135),point(34.5,359.95),point(34.5,225),point(34.5,315)];
  const inner={angles_deg:[0,135,225,315],reference:'independent expected angles'};
  const r=checkFlangeSectionTrace({...data,inner_centers_mm:centers,expected_patterns:{inner}});
  assert.equal(r.groups[1].angular_pattern.status,'candidate_match');
});
test('wrong direction, duplicate and incorrect bolt circle fail',()=>{
  const wrong=checkFlangeSectionTrace({...data,trace_mm:[point(65,90),[0,0],point(65,135)]});
  assert.ok(wrong.problems.some(x=>x.code==='TRACE_DIRECTIONS_MISMATCH'));
  const centers=[...data.inner_centers_mm];centers[1]=centers[0];centers[2]=point(30,45);
  const r=checkFlangeSectionTrace({...data,inner_centers_mm:centers});
  assert.ok(r.problems.some(x=>x.code==='DUPLICATE_CENTERS'));
  assert.ok(r.problems.some(x=>x.code==='PITCH_RADIUS_MISMATCH'));
});
