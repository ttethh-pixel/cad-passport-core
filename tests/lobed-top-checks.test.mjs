import assert from 'node:assert/strict';
import test from 'node:test';
import {lobedTopBossMaterial,lobedTopFaceChecks,lobedTopSlotMaterial} from '../mcp/lobed-top-checks.mjs';

const boss={feature_id:'boss',x:0,y:0,z_min:20,z_max:52,diameter:58};
const slot={feature_id:'slot',axis:'Y',width:20,depth:5};
const upperBore={x:0,y:0,diameter:42,depth:10};
const target={document_id:'document',revision:7,id:12,kind:'operation'};
const face=(face_index,surface_type,min_mm,max_mm,fields)=>({
  ref:{...target,kind:'face',body_index:0,face_index},
  surface_type,min_mm,max_mm,bounds_valid:true,...fields,
});
const cylinder=face(19,'CylinderSurface',[-29,-29,20],[29,29,52],{
  cylinder_axis:[0,0,1],cylinder_axis_origin_mm:[0,0,36],cylinder_diameter_mm:58,
});
const plane=(index,min,max,axis,side,normal)=>face(index,'PlaneSurface',min,max,{
  plane_normal:normal,planar_void_axis:axis,planar_void_side:side,
});
const innerChord=Math.sqrt(21**2-10**2);
const outerChord=Math.sqrt(29**2-10**2);
const faces=[cylinder,
  plane(27,[-10,innerChord,47],[10,29,47],2,1,[0,0,-1]),
  plane(28,[-10,innerChord,47],[-10,outerChord,52],0,1,[-1,0,0]),
  plane(29,[10,innerChord,47],[10,outerChord,52],0,-1,[1,0,0]),
  plane(30,[-10,-outerChord,47],[-10,-innerChord,52],0,1,[-1,0,0]),
  plane(31,[-10,-29,47],[10,-innerChord,47],2,1,[0,0,-1]),
  plane(32,[10,-outerChord,47],[10,-innerChord,52],0,-1,[1,0,0]),
];
const read=(native=faces,spec={boss,slot})=>lobedTopFaceChecks(spec,native,target);
const expectedEnclosure=([x,y,z],cut)=>{
  const radial=Math.hypot(x,y);
  return radial<29&&radial>21&&z>20&&z<52&&!(cut&&Math.abs(x)<10&&z>47)?'inside':'outside';
};

test('reads full boss span and split slot floors and walls from the final operation',()=>{
  const [bossResult,slotResult]=read();
  assert.equal(bossResult.feature_id,'boss');
  assert.equal(bossResult.checks[0].status,'matched');
  assert.equal(bossResult.checks[0].ref.face_index,19);
  assert.equal(slotResult.feature_id,'slot');
  assert.deepEqual(slotResult.checks.map(check=>check.ref.face_index),[30,32,31,28,29,27]);
});

test('rejects a wrong boss axis, center, diameter, span, bore, or target',()=>{
  for(const wrong of [
    {cylinder_axis:[1,0,0]},{cylinder_axis_origin_mm:[0,.2,36]},{cylinder_diameter_mm:60},
    {min_mm:[-29,-29,21]},{max_mm:[29,29,51]},{bore_axial_span_mm:[20,52]},
    {bounds_valid:false},{ref:{...cylinder.ref,id:13}},{ref:{...cylinder.ref,revision:6}},
    {ref:{...cylinder.ref,document_id:'another-document'}},{ref:{...cylinder.ref,body_index:1}},
  ]){
    const [result]=read([{...cylinder,...wrong}],{boss});
    assert.equal(result.checks[0].status,'missing',JSON.stringify(wrong));
  }
  const split={...cylinder,ref:{...cylinder.ref,face_index:24},min_mm:[0,-29,20]};
  assert.equal(read([cylinder,split],{boss})[0].checks[0].status,'matched');
});

test('checks both open ends, exact floor depth and width, and inward void at the side walls',()=>{
  assert.equal(read(faces.filter(f=>f.ref.face_index!==30))[1].checks[0].status,'missing');
  assert.equal(read(faces.map(f=>f.ref.face_index===30?{...f,planar_void_side:-1}:f))[1].checks[0].status,'missing');
  assert.equal(read(faces.map(f=>f.ref.face_index===31?{...f,max_mm:[9,-innerChord,47]}:f))[1].checks[2].status,'missing');
  assert.equal(read(faces.map(f=>f.ref.face_index===31?{...f,min_mm:[-10,-28,47]}:f))[1].checks[2].status,'missing');
  assert.ok(read(faces,{boss,slot:{...slot,depth:4}})[1].checks.every(check=>check.status==='missing'));
  assert.ok(read(faces,{boss,slot:{...slot,width:18}})[1].checks.every(check=>check.status==='missing'));
});

test('samples outside the central bore before and after cutting each open end',()=>{
  const before=lobedTopSlotMaterial(boss,slot,upperBore,{cut:false});
  const after=lobedTopSlotMaterial(boss,slot,upperBore);
  assert.equal(after.length,16);
  assert.deepEqual(before.map(row=>row.point_mm),after.map(row=>row.point_mm));
  for(const [rows,cut] of [[before,false],[after,true]]){
    assert.ok(rows.every(row=>row.enclosure===expectedEnclosure(row.point_mm,cut)));
  }
  assert.equal(after.filter((row,i)=>row.enclosure!==before[i].enclosure).length,8);
  const exterior=lobedTopBossMaterial(boss,slot,upperBore);
  assert.equal(exterior.length,10);
  assert.ok(exterior.every(row=>row.enclosure===expectedEnclosure(row.point_mm,true)));
});

test('transposes sample coordinates and fails when no safe stock witness can be found',()=>{
  const shiftedBoss={...boss,x:5,y:-8};
  const shiftedBore={...upperBore,x:5,y:-8};
  const swapped=lobedTopSlotMaterial(shiftedBoss,{...slot,axis:'X'},shiftedBore);
  const original=lobedTopSlotMaterial(boss,slot,upperBore);
  assert.deepEqual(swapped,original.map(({point_mm:[x,y,z],enclosure})=>({point_mm:[y+5,x-8,z],enclosure})));
  assert.equal(lobedTopSlotMaterial(boss,slot,undefined),null);
  assert.equal(lobedTopSlotMaterial(boss,slot,{...upperBore,depth:5}),null);
  assert.equal(lobedTopSlotMaterial(boss,slot,{...upperBore,diameter:56}),null);
  assert.equal(lobedTopSlotMaterial(boss,{...slot,width:59},upperBore),null);
  assert.equal(lobedTopBossMaterial(boss,slot,undefined),null);
});
