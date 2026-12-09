import assert from 'node:assert/strict';
import test from 'node:test';
import {boreEntryChamfers,boreEntryGeometry,boreEntryEdge,boreEntryFace,boreEntryMaterial} from '../mcp/bore-entry-chamfer.mjs';
const read=value=>({value,status:'confirmed',source_box:[0,0,2,2]});
const entry=(side='max')=>{
  const parameters={shape:read('coaxial_bore_entry_chamfer'),axis:read('Z'),side:read(side),bore_diameter:{...read(42),unit:'mm'},
    width:{...read(1),unit:'mm'},angle:{...read(45),unit:'deg'}};
  return {id:'entry_'+side,parameters,required:Object.keys(parameters)};
};
const stations=[[0,47,42],[20,47,42],[20,54,42],[64,54,42]];
const flange={dimensions:{axial_start_mm:64,axial_end_mm:67,outer_diameter_mm:66,clip_x_mm:26.5,
  center_bore_mm:42,pitch_diameter_mm:70,ear_holes:[{diameter_mm:6.5}]}};
const [upper]=boreEntryChamfers([entry()],stations,flange,false);
const [lower]=boreEntryChamfers([entry('min')],stations,flange,false);
test('sets a coaxial entry at either end or on the accepted flange face',()=>{
  assert.equal(upper.z_mm,67);
  assert.deepEqual(boreEntryGeometry(upper).rings,[[66,21],[67,22]]);
  assert.deepEqual(boreEntryGeometry(lower).rings,[[0,22],[1,21]]);
  assert.equal(boreEntryChamfers([entry(),entry()],stations,flange,false).length,0);
  assert.equal(boreEntryChamfers([entry()],stations,undefined,false)[0].z_mm,64);
  const off=entry();off.parameters.angle.value=30;
  assert.equal(boreEntryChamfers([off],stations,flange,false).length,0);
  const closed=stations.map(([z,d])=>[z,d,0]);
  assert.equal(boreEntryChamfers([entry()],closed,undefined,false).length,0);
  const remnant=boreEntryMaterial(upper,true);
  assert.deepEqual(remnant.map(sample=>sample.enclosure),['inside','outside','inside','outside']);
});
const target={document_id:'body',id:12,kind:'operation',revision:13};
test('requires a unique current closed rim and one conical inside face for proof',()=>{
  const points=Array.from({length:65},(_,i)=>[21*Math.cos(i*Math.PI/32),21*Math.sin(i*Math.PI/32),67]);
  const edge={ref:{...target,kind:'edge',edge_index:9},curve_type:'CircleCurve',
    circle_center_mm:[0,0,67],circle_radius_mm:21,min_mm:[-21,-21,67],max_mm:[21,21,67],curve_samples_mm:points};
  assert.deepEqual(boreEntryEdge(upper,[edge],target),edge.ref);
  assert.equal(boreEntryEdge(upper,[edge,edge],target),null);
  assert.equal(boreEntryEdge(upper,[{...edge,curve_samples_mm:points.slice(1)}],target),null);
  assert.equal(boreEntryEdge(upper,[{...edge,ref:{...edge.ref,revision:12}}],target),null);
  const face={ref:{...target,kind:'face',face_index:21},surface_type:'ConeSurface',cone_axial_center_mm:[0,0],
    cone_end_rings_mm:[[66,21],[67,22]],countersink_signed_diameters_mm:[42,44],countersink_angle_deg:90,
    countersink_axis_void_below:true,countersink_axis_void_above:true};
  assert.deepEqual(boreEntryFace(upper,[face],target),face.ref);
  assert.equal(boreEntryFace(upper,[{...face,countersink_axis_void_below:false}],target),null);
  assert.equal(boreEntryFace(upper,[{...face,cone_end_rings_mm:[[66,22],[67,21]]}],target),null);
});
