import test from 'node:test';
import assert from 'node:assert/strict';
import {planHexSupport, hexSupportDimensionKeys} from '../mcp/hex-support-plan.mjs';
import {validateOperation} from '../mcp/catalog.mjs';

const archive = Object.freeze({
  base_length:120,base_width:60,base_thickness:20,base_corner_radius:10,
  boss_diameter:40,boss_height:50,rib_thickness:12,rib_foot_x:50,rib_top_z:60,
  mount_x:50,mount_y:20,mount_diameter:10,hex_across_vertices:30,hex_depth:35,hex_angle_deg:0,
  pilot_diameter:12,relief_radius:10,relief_rise:9,relief_axis:'Y',
});
const almost = (a,b)=>assert.ok(Math.abs(a-b)<1e-10, [a,b].join(' ≠ '));
const byKey = plan=>Object.fromEntries(plan.steps.map(step=>[step.key,step.args]));

test('hex support reproduces the native benchmark operation order and tool geometry',()=>{
  assert.deepEqual(Object.keys(archive).sort(),[...hexSupportDimensionKeys].sort());
  const plan = planHexSupport(archive);
  assert.equal(plan.steps.length,32);
  assert.deepEqual(plan.min_mm,[-60,-30,0]);
  assert.deepEqual(plan.max_mm,[60,30,70]);
  assert.deepEqual(plan.size_mm,[120,60,70]);
  const args = byKey(plan);
  const corners = [[50,20,10],[-50,20,10],[-50,-20,10],[50,-20,10]];
  assert.deepEqual([0,1,2,3].map(i=>args['corner_'+i].center_mm),corners);
  assert.deepEqual([0,1,2,3].map(i=>args['mount_'+i].center_mm),corners);
  assert.deepEqual(args.boss,{name:'boss',diameter_mm:40,height_mm:51,center_mm:[0,0,44.5],axis:'Z'});
  assert.deepEqual(args.web_profile.points_mm,[[50.75,-19],[20,-60],[-20,-60],[-50.75,-19]]);
  assert.deepEqual(args.web_position.translation_mm,[0,6,0]);
  assert.deepEqual(args.web_position.rotation_deg,[90,0,0]);
  assert.equal(args.hex_tool.depth_mm,36);
  assert.equal(args.hex_tool.start_mm,35);
  assert.deepEqual(args.center_bore.center_mm,[0,0,35]);
  assert.equal(args.center_bore.height_mm,72);
  assert.deepEqual(args.slot,{name:'slot',diameter_mm:20,height_mm:62,center_mm:[0,0,-1],axis:'Y'});
  assert.deepEqual(args.finished.expected,{body_count:1,size_mm:[120,60,70],tolerance_mm:.01});

  const refs = new Map();
  for (const {key,id,args:arguments_} of plan.steps) {
    assert(!refs.has(key),key);
    const resolved = Object.fromEntries(Object.entries(arguments_).map(([name,value])=>{
      if (value?.$step===undefined) return [name,value];
      assert(refs.has(value.$step),value.$step+' must precede '+key);
      return [name,refs.get(value.$step)];
    }));
    assert.deepEqual(validateOperation(id,resolved),resolved);
    refs.set(key,{document_id:'fixture',revision:refs.size,kind:id==='create_polygon_profile'?'profile':'operation',id:refs.size+1});
  }
});

test('resized stock and explicit hex orientation drive dimensions and all matching cuts',()=>{
  const scaled = Object.fromEntries(Object.entries(archive).map(([key,value])=>
    [key,typeof value==='number'?value*.8:value]));
  const plan = planHexSupport({...scaled,hex_angle_deg:30});
  const args = byKey(plan);
  assert.deepEqual(plan.size_mm,[96,48,56]);
  assert.deepEqual(args.mount_0.center_mm,[40,16,8]);
  assert.equal(args.mount_0.diameter_mm,8);
  assert.equal(args.hex_tool.start_mm,28);
  const [first] = args.hex_profile.points_mm;
  almost(first[0],12*Math.cos(Math.PI/6));
  almost(first[1],6);
  assert.equal(args.hex_profile.points_mm.length,6);
  for (const point of args.hex_profile.points_mm) almost(Math.hypot(...point),12);
  for (const [i,point] of args.hex_profile.points_mm.entries()) {
    const next = args.hex_profile.points_mm[(i+1)%6];
    almost(Math.hypot(point[0]-next[0],point[1]-next[1]),12);
  }
  almost(args.slot.center_mm[2],-.8);
  assert.equal(args.slot.axis,'Y');
});

test('rejects dimensions or missing datums outside the proven topology',()=>{
  for (const [key,value,message] of [
    ['base_corner_radius',30,/straight runs/],
    ['rib_foot_x',60,/web/],
    ['rib_top_z',70,/web/],
    ['mount_x',49,/concentric/],
    ['mount_diameter',20,/mounting holes/],
    ['hex_across_vertices',40,/regular hex/],
    ['hex_depth',50,/regular hex/],
    ['hex_angle_deg',undefined,/hex_angle_deg/],
    ['pilot_diameter',27,/regular hex/],
    ['relief_rise',undefined,/relief_rise/],
    ['relief_rise',10,/underside relief/],
    ['relief_rise',1,/underside relief/],
    ['relief_radius',1000,/underside relief/],
    ['relief_axis','X',/relief_axis/],
  ]) {
    assert.throws(()=>planHexSupport({...archive,[key]:value}),message,key);
  }
});
