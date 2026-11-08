import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {scenarioGuidance} from '../mcp/scenario-guidance.mjs';
import {operations} from '../mcp/catalog.mjs';

const base=new URL('../',import.meta.url);
const files=fs.readdirSync(new URL('examples/',base)).filter(f=>/^coverage-.*\.json$/.test(f)).sort();
const scenes=files.flatMap(file=>JSON.parse(fs.readFileSync(new URL('examples/'+file,base))).scenes.map(scene=>({file,scene})));
const resolve=(v,p)=>Array.isArray(v)?v.map(x=>resolve(x,p)):v&&typeof v==='object'?Object.hasOwn(v,'$param')?p[v.$param]:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,resolve(x,p)])):v;
const area=points=>Math.abs(points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p[0]*q[1]-q[0]*p[1];},0))/2;
const near=(actual,want,label)=>assert.ok(Math.abs(actual-want)<=Math.max(1e-8,Math.abs(want)*1e-10),`${label}: ${actual} vs planned fixture ${want}`);

test('all77source IDs and suites match exactly; each step, input and selector is documented',()=>{
 assert.equal(files.length,9);assert.equal(scenes.length,77);
 assert.deepEqual(Object.keys(scenarioGuidance).sort(),scenes.map(x=>x.scene.id).sort());
 const catalogIds=new Set(operations.map(x=>x.id));
 for(const {file,scene:s} of scenes){
  const d=scenarioGuidance[s.id];assert.equal(d.source_scene_id,s.id);assert.equal(d.source_file,'examples/'+file);assert.equal(d.source_suite,file.replace(/\.json$/,''));
  assert.deepEqual(d.oracle_inputs.parameters,s.parameters||{});
  assert.equal(d.why_steps_ru.length,s.steps.length);assert.equal(d.oracle_inputs.entities_and_steps.length,s.steps.length);
  s.steps.forEach((step,i)=>{
   const input=d.oracle_inputs.entities_and_steps[i];assert.equal(input.step_key,step.key);assert.equal(input.operation,step.id||step.tool);assert.deepEqual(input.args,resolve(step.args||{},s.parameters||{}));assert.deepEqual(input.selector,step.selector);
   assert.ok(d.why_steps_ru[i].includes(step.key)&&d.why_steps_ru[i].length>45);
   if(step.id)assert.ok(catalogIds.has(step.id),step.id);
  });
  assert.ok(/[А-Яа-я]/.test(d.purpose_ru)&&d.purpose_ru.includes(s.id));assert.ok(d.oracle_formula_ru.length>60);assert.ok(d.limitations_ru.length>=2);assert.ok(d.measurement_scope_ru.startsWith('target:'));
  assert.ok(['derived','pending'].includes(d.oracle_status));
  if(d.oracle_status==='pending')assert.ok(d.oracle_pending_reason_ru?.length>50);
  assert.equal(d.acceptance_status,'not_approved');assert.equal(d.fixture_expected_status,'planned_targets_not_observed');assert.deepEqual(d.fixture_expected,s.expected||{});
 }
});

// Independently calculate ideal volumes from input geometry. This validates the
// mathematical guidance and planned fixture consistency, not CAD acceptance.
function idealVolume(s){
 const steps=s.steps.filter(x=>x.id),last=steps.at(-1),a=resolve(last.args,s.parameters||{}),b=resolve(steps[0].args,s.parameters||{}),op=last.id;
 const pi=Math.PI;
 switch(op){
 case 'create_block':return a.x_mm*a.y_mm*a.z_mm;
 case 'create_cylinder':return pi*a.diameter_mm**2*a.height_mm/4;
 case 'create_cone':return pi*a.height_mm*(a.diameter1_mm**2+a.diameter1_mm*a.diameter2_mm+a.diameter2_mm**2)/12;
 case 'create_sphere':return pi*a.diameter_mm**3/6;
 case 'create_torus':return 2*pi*pi*(a.major_diameter_mm/2)*(a.minor_diameter_mm/2)**2;
 case 'boolean':{
  const c=steps[1].args,va=b.x_mm*b.y_mm*b.z_mm,vb=c.x_mm*c.y_mm*c.z_mm;
  const overlap=['x_mm','y_mm','z_mm'].reduce((v,k,i)=>v*Math.max(0,Math.min(b.center_mm[i]+b[k]/2,c.center_mm[i]+c[k]/2)-Math.max(b.center_mm[i]-b[k]/2,c.center_mm[i]-c[k]/2)),1);
  return a.type==='Unite'?va+vb-overlap:a.type==='Subtract'?va-overlap:overlap;
 }
 case 'transform_operation':return b.x_mm*b.y_mm*b.z_mm;
 case 'hole':return b.x_mm*b.y_mm*b.z_mm-pi*a.diameter_mm**2/4*(a.mode==='through'?b.z_mm:a.depth_mm);
 case 'extrude':return a.depth_mm*(steps[0].id==='create_rectangle_profile'?b.x_mm*b.y_mm:steps[0].id==='create_circle_profile'?pi*b.diameter_mm**2/4:area(b.points_mm));
 case 'fillet_edges':case 'chamfer_edges':{
  const fillet=op==='fillet_edges',cylinder=steps[0].id==='create_cylinder',single=s.id.includes('single');
  if(!cylinder&&!single&&fillet)return null;
  const w=fillet?a.radius_mm:a.width_mm;
  if(cylinder){const r=b.diameter_mm/2;return pi*r*r*b.height_mm-(fillet?pi*((2-pi/2)*r*w*w+(pi/2-5/3)*w**3):pi*(r*w*w-w**3/3));}
  const removed=single?b.y_mm*w*w*(fillet?1-pi/4:0.5):(b.x_mm+b.y_mm)*w*w-4*w**3/3;
  return b.x_mm*b.y_mm*b.z_mm-removed;
 }
 case 'revolve_profile':return pi*b.x_mm**2*b.y_mm;
 case 'sweep_profile':return pi*b.diameter_mm**2/4*Math.hypot(...a.path_points_mm[1].map((x,i)=>x-a.path_points_mm[0][i]));
 case 'loft_profiles':{const u=steps[1].args,r=b.diameter_mm/2,q=u.diameter_mm/2;return pi*Math.abs(u.profile_translation_mm[2]-b.profile_translation_mm[2])*(r*r+r*q+q*q)/3;}
 case 'shell_body':{const l=b.x_mm,t=a.thickness_mm,open=!!a.remove_face_refs;return a.side==='inward'?l**3-(l-2*t)**2*(open?l-t:l-2*t):(l+2*t)**2*(open?l+t:l+2*t)-l**3;}
 case 'cut_by_plane':{const frame=steps.find(x=>x.id==='create_points_lcs').args,plane=steps.find(x=>x.id==='create_lcs_plane').args,z=frame.origin_mm[2]+plane.offset_mm,l=b.z_mm,c=b.center_mm[2];return b.x_mm*b.y_mm*(a.keep_side==='positive_normal'?c+l/2-z:z-(c-l/2));}
 case 'taper_face':return b.x_mm**3*(1+(a.reverse_angle?1:-1)*Math.tan(a.angle_deg*pi/180)/2);
 case 'create_helical_sweep':{
  const p=a.points_mm.map(([r,z])=>[r+a.radius_mm,z]);let cross=0,moment=0;
  p.forEach((v,i)=>{const q=p[(i+1)%p.length],c=v[0]*q[1]-q[0]*v[1];cross+=c;moment+=(v[0]+q[0])*c;});
  return Math.abs(cross)/2*moment/(3*cross)*2*pi*a.turns;
 }
 default:return null;
 }
}
test('independent input-derived ideal volumes agree with planned fixtures without claiming observed success',()=>{
 let count=0;
 for(const {scene:s}of scenes){const v=idealVolume(s);if(v===null)continue;assert.equal(scenarioGuidance[s.id].oracle_status,'derived');near(v,s.expected.volume_mm3,s.id);count++;}
 assert.ok(count>50,`Only${count}volumes checked`);
 assert.equal(scenarioGuidance['block-top-rim-fillet'].oracle_status,'pending');
});

test('path lengths and sheet areas derive from actual world inputs; docs list77exact headings',()=>{
 for(const {scene:s}of scenes){const last=s.steps.filter(x=>x.id).at(-1),a=last.args;
  if(last.id==='create_polyline_path')near(a.points_mm.slice(1).reduce((sum,p,i)=>sum+Math.hypot(...p.map((v,j)=>v-a.points_mm[i][j])),0),s.expected.length_mm,s.id);
  if(last.id==='extrude_curve_surface'){
   const p=s.steps[0].args.points_mm,v=p[1].map((x,i)=>x-p[0][i]),n=a.axis_end_mm.map((x,i)=>x-a.axis_start_mm[i]),len=Math.hypot(...n),d=n.map(x=>x/len);
   near(Math.hypot(v[1]*d[2]-v[2]*d[1],v[2]*d[0]-v[0]*d[2],v[0]*d[1]-v[1]*d[0])*a.depth_mm,s.expected.area_mm2,s.id);
  }
 }
 const doc=fs.readFileSync(new URL('docs/SCENARIOS.md',base),'utf8').replaceAll('\r\n','\n');
 assert.equal((doc.match(/^## /gm)||[]).length,77);
 for(const {file,scene:s}of scenes){assert.ok(doc.includes('\n## '+s.id+'\n'));assert.ok(doc.includes('(../examples/'+file+')'));}
 assert.ok(doc.includes('412/462'));assert.ok(doc.includes('НЕ наблюдения'));
});
