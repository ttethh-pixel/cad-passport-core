import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectBoreFamilies,chooseBoreSection,inspectRectangularChannels,chooseChannelSections,inspectSteppedChannels,
  inspectCrossedChannels,chooseCrossedChannelSections,inspectTopRectangularCuts,chooseTopRectangularSection,
  planCounterboreLandProbes,confirmedCounterboreLands} from '../mcp/drawing-model-features.mjs';

test('measured windows and pockets share a useful section only when their reliable outlines overlap',()=>{
  const min=[-35,-25,0],max=[35,25,10];
  const plane=(axis,side,min_mm,max_mm)=>({surface_type:'PlaneSurface',bounds_valid:true,
    planar_void_axis:axis,planar_void_side:side,min_mm,max_mm});
  const walls=([x,y,z],[u,v,t])=>[
    plane(0,1,[x,y,z],[x,v,t]),plane(0,-1,[u,y,z],[u,v,t]),
    plane(1,1,[x,y,z],[u,y,t]),plane(1,-1,[x,v,z],[u,v,t]),
  ];
  const pocket=walls([-22,6,7],[-10,12,10]),window=walls([9,7,0],[20,12,10]);
  const floor=plane(2,1,[-22,6,7],[-10,12,7]);
  const inspect=faces=>inspectTopRectangularCuts(faces,min,max);
  assert.deepEqual(inspect([...pocket,...window]).map(row=>row.kind),['rectangular_window']);
  const result=inspect([...pocket,...window,floor]);
  assert.deepEqual(result.map(row=>row.kind),['rectangular_pocket','rectangular_window']);
  assert.deepEqual(chooseTopRectangularSection({min,max},result),[0,9.5,5]);
  assert.deepEqual(inspect([...pocket,...window,floor,window[0]]).map(row=>row.kind),['rectangular_pocket']);
  assert.deepEqual(inspect([...pocket.slice(1),floor]),[]);
});

function wall(x,y,diameter,low,high,below=true,above=true){
  return {cylinder_axis_origin_mm:[x,y,0],cylinder_diameter_mm:diameter,bore_axial_span_mm:[low,high],
    bore_axis_void_below:below,bore_axis_void_above:above};
}

test('groups coaxial stages and distinguishes equal diameters with different end conditions',()=>{
  const {bores,patterns}=inspectBoreFamilies([
    wall(0,0,6,0,6),wall(0,0,10,6,9),wall(17,9,6,3,9,false),wall(-12,9,6,0,9),
    {cylinder_axis_origin_mm:[40,40,0],cylinder_diameter_mm:6},
  ]);
  assert.deepEqual(bores.map(bore=>[bore.kind,bore.stages.map(s=>s.diameter_mm)]),[
    ['open_at_sampled_ends',[6,10]],['blind_at_sampled_end',[6]],['open_at_sampled_ends',[6]],
  ]);
  assert.deepEqual(patterns,[]);
  const plan={kind:'plate',size:[50,36,9],min:[-25,-18,0],max:[25,18,9]};
  assert.deepEqual(chooseBoreSection(plan,{bores}),[0,9,4.5]);
  assert.equal(chooseBoreSection(plan,inspectBoreFamilies([wall(17,0,6,3,9,false)])),null);
});

test('derives a pitch circle only when all identical holes have equal angular gaps',()=>{
  const positions=[[0,20],[20,0],[0,-20],[-20,0]];
  const faces=positions.map(([x,y])=>wall(x,y,6,0,8));
  assert.deepEqual(inspectBoreFamilies(faces).patterns,[{
    kind:'circular',count:4,pitch_circle_mm:40,step_deg:90,centers_mm:positions,
  }]);
  assert.deepEqual(inspectBoreFamilies(faces.slice(0,3)).patterns,[]);
});

test('requires matching axis, terminal level and diameter for a countersink',()=>{
  const cone={countersink_axis_origin_mm:[1,2,0],countersink_axial_span_mm:[8,10],
    countersink_signed_diameters_mm:[6,10],countersink_angle_deg:90};
  const {bores}=inspectBoreFamilies([wall(1,2,6,0,8),wall(5,2,6,0,8),cone]);
  assert.deepEqual(bores[0].countersinks,[{end:'above',z_mm:[8,10],diameter_mm:10,angle_deg:90}]);
  assert.equal(bores[1].countersinks,undefined);
});

test('identifies an incomplete pitch grid only with four centers and repeated measured steps',()=>{
  const faces=[0,1,2,4,5].map(i=>wall(20*Math.cos(i*Math.PI/3),20*Math.sin(i*Math.PI/3),6,0,8));
  const {patterns}=inspectBoreFamilies(faces);
  assert.equal(patterns[0].kind,'circular_partial');
  assert.equal(patterns[0].count,5);
  assert.equal(patterns[0].vacancies,1);
  assert.ok(Math.abs(patterns[0].pitch_circle_mm-40)<0.001);
  assert.deepEqual(inspectBoreFamilies(faces.slice(0,3)).patterns,[]);
});

test('selects two offset cuts only for a measured internal rectangular void',()=>{
  const min=[-38,-29,0],max=[38,29,28];
  const lo=[12,-18,9],hi=[32,-8,15];
  const faces=[0,1,2].flatMap(axis=>[0,1].map(side=>{
    const lower=lo.slice(),upper=hi.slice();
    lower[axis]=upper[axis]=(side===0?lo:hi)[axis];
    return {bounds_valid:true,planar_void_axis:axis,planar_void_side:side===0?1:-1,min_mm:lower,max_mm:upper};
  }));
  const channels=inspectRectangularChannels(faces,min,max);
  assert.deepEqual(channels,[{kind:'rectangular_channel',min_mm:lo,max_mm:hi,open_sides:[]}]);
  assert.deepEqual(chooseChannelSections({min,max},channels),{primary:[22,0,14],additional:[0,-13,14]});
  assert.deepEqual(chooseChannelSections({min,max},channels,[0,10,14]),{primary:[22,0,14]});
  assert.deepEqual(inspectRectangularChannels(faces.slice(1),min,max),[]);
  assert.deepEqual(chooseChannelSections({min,max},[...channels,...channels]),{});
});

test('recognizes a stepped through-channel only with a continuous floor and a measured riser',()=>{
  const face=(planar_void_axis,planar_void_side,min_mm,max_mm)=>
    ({bounds_valid:true,planar_void_axis,planar_void_side,min_mm,max_mm});
  const faces=[
    face(2,1,[-38,8,8],[38,16,8]),
    face(2,-1,[-38,8,14],[5,16,14]),
    face(2,-1,[5,8,19],[38,16,19]),
    face(0,1,[5,8,14],[5,16,19]),
  ];
  const min=[-38,-29,0],max=[38,29,28];
  assert.deepEqual(inspectSteppedChannels(faces,min,max),[
    {axis:0,across_mm:[8,16],floor_mm:8,ends_mm:[-38,38],station_mm:5,roofs_mm:[14,19]},
  ]);
  assert.deepEqual(inspectSteppedChannels(faces.slice(0,-1),min,max),[]);
});

test('chooses sections outside the shared opening of two crossed channel profiles',()=>{
  const faces=[];
  for(const [axis,spans,width] of [[0,[[-38,-5],[5,38]],[-4,4]],[1,[[-29,-4],[4,29]],[-5,5]]]){
    for(const span of spans)for(const i of [0,1]){
      const min_mm=[0,0,8],max_mm=[0,0,14];
      min_mm[axis]=span[0];max_mm[axis]=span[1];
      min_mm[1-axis]=max_mm[1-axis]=width[i];
      faces.push({bounds_valid:true,planar_void_axis:1-axis,planar_void_side:i===0?1:-1,min_mm,max_mm});
    }
  }
  const min=[-38,-29,0],max=[38,29,28];
  const [profile]=inspectCrossedChannels(faces,min,max);
  assert.deepEqual(profile.x_interval_mm,[-5,5]);
  assert.deepEqual(profile.y_interval_mm,[-4,4]);
  assert.deepEqual(chooseCrossedChannelSections({min,max},profile),{primary:[-21.5,0,14],additional:[0,-16.5,14]});
  const offset={...profile,y_interval_mm:[8,16],y_spans_mm:[[-29,8],[16,29]]};
  assert.deepEqual(chooseCrossedChannelSections({min,max},offset,null,{reserveJunction:true}).additional,[0,-10.5,14]);
  assert.equal(chooseCrossedChannelSections({min,max},offset,[0,0,14],{reserveJunction:true}).additional,null);
  assert.deepEqual(inspectCrossedChannels(faces.slice(1),min,max),[]);
});

test('horizontal cylinder evidence is not interpreted as a Z bore',()=>{
  const side={...wall(1,2,6,0,8),bore_axial_axis:'X'};
  assert.deepEqual(inspectBoreFamilies([side]).bores,[]);
});

test('requires native material either side of the shoulder before dimensioning a residual land',()=>{
  const cylinder=(diameter,minZ,maxZ)=>({surface_type:'CylinderSurface',bounds_valid:true,
    cylinder_diameter_mm:diameter,cylinder_axis:[0,0,1],cylinder_axis_origin_mm:[4,3,0],
    min_mm:[4-diameter/2,3-diameter/2,minZ],max_mm:[4+diameter/2,3+diameter/2,maxZ]});
  const plan={useContourExtents:true,min:[-30,-30,10],max:[34,36,55],
    creation:{primary_section_point_mm:[-8,3,30]},faces:[
      cylinder(54,10,16),{...cylinder(64,16,24),bore_axial_span_mm:[16,24]},
      {surface_type:'PlaneSurface',bounds_valid:true,plane_normal:[0,0,-1],
        min_mm:[-23,21,16],max_mm:[30,35,16]},
    ]};
  const probes=planCounterboreLandProbes(plan);
  assert.equal(probes.length,1);
  const {points,side,step,bottom}=probes[0];
  assert.deepEqual([side,bottom,step],[1,10,16]);
  assert.ok(points.every(([x,y])=>x===-8&&y>27&&y<33));
  const expected=['outside','inside','inside','inside','outside'];
  const material=points.map((point_mm,i)=>({point_mm,enclosure:expected[i]}));
  assert.deepEqual(confirmedCounterboreLands(probes,material),probes);
  assert.deepEqual(confirmedCounterboreLands(probes,material.slice().reverse()),[]);
  assert.deepEqual(confirmedCounterboreLands(probes,material.map((row,i)=>
    i===4?{...row,enclosure:'on'}:row)),[]);
  assert.deepEqual(planCounterboreLandProbes({...plan,faces:plan.faces.slice(0,2)}),[]);
  assert.deepEqual(planCounterboreLandProbes({...plan,creation:{primary_section_point_mm:[37,3,30]}}),[]);
});
