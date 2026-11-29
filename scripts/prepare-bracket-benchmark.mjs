import {readFile, readdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {previewWorkflowCandidate,saveWorkflowCandidate} from '../mcp/workflows.mjs';

async function prepare(directory, bridge) {
  const {dimensions:d}=JSON.parse(await readFile(new URL('../docs/DRAWING-BRACKET-PLAN.json',import.meta.url)));
  const version=2, inputSchema={type:'object',additionalProperties:false,properties:{}};
  const steps=[];
  const add=(key,id,args)=>{
    steps.push({key,id,args:{name:key,...args}});
    return key;
  };
  const ref=key=>({$step:key});
  const cylinder=(key,diameter,height,center)=>add(key,'create_cylinder',{diameter_mm:diameter,height_mm:height,center_mm:center,axis:'Z'});
  const block=(key,size,center)=>add(key,'create_block',{x_mm:size[0],y_mm:size[1],z_mm:size[2],center_mm:center});
  const x=d.axis_distance, flangeBottom=d.overall_height-d.flange_thickness;
  const flangeMiddle=d.overall_height-d.flange_thickness/2;
  const r=d.flange_center_diameter/2, ear=d.flange_ear_radius, pitch=d.mounting_hole_distance/2;
  let body=cylinder('left_boss',2*d.left_outer_radius,d.lower_arm_height,[0,0,d.lower_arm_height/2]);
  const combine=(key,tool,type='Unite',expected)=>{body=add(key,'boolean',{
    target_ref:ref(body),tool_ref:ref(tool),type,...(expected?{expected}:{})
  });};
  combine('lower_arm',block('arm_blank',[x,d.arm_width,d.lower_arm_height],[x/2,0,d.lower_arm_height/2]));
  combine('with_stem',cylinder('stem',d.stem_diameter,flangeBottom,[x,0,flangeBottom/2]));
  combine('with_flange',cylinder('flange',2*r,d.flange_thickness,[x,0,flangeMiddle]));
  const ny=(r-ear)/pitch, nx=Math.sqrt(1-ny**2);
  for(const [side,sign] of [['plus',1],['minus',-1]]) {
    combine('with_ear_'+side,cylinder('ear_'+side,ear*2,d.flange_thickness,[x,sign*pitch,flangeMiddle]));
    const points=[[x-r*nx,sign*r*ny],[x+r*nx,sign*r*ny],[x+ear*nx,sign*(pitch+ear*ny)],[x-ear*nx,sign*(pitch+ear*ny)]]
      .map(([u,v])=>[-u,-v]);
    if(sign>0)points.reverse();
    const profile=add('flange_profile_'+side,'create_polygon_profile',{points_mm:points});
    combine('with_tangent_'+side,add('flange_tangent_'+side,'extrude',{
      profile_ref:ref(profile),depth_mm:d.flange_thickness,start_mm:flangeBottom
    }));
  }
  combine('with_left_bore',cylinder('left_bore',d.left_bore_diameter,d.left_bore_depth,[0,0,d.lower_arm_height-d.left_bore_depth/2]),'Subtract');
  combine('with_through_bore',cylinder('through_bore',d.stem_through_bore,d.overall_height+2,[x,0,d.overall_height/2]),'Subtract');
  combine('with_counterbore',cylinder('counterbore',d.counterbore_diameter,d.counterbore_depth,[x,0,d.overall_height-d.counterbore_depth/2]),'Subtract');
  combine('with_channel',block('channel',[x,d.channel_width,d.channel_height],[x/2,0,d.channel_floor_height+d.channel_height/2]),'Subtract');
  for(const [side,sign] of [['plus',1],['minus',-1]]) {
    const last=sign===-1;
    combine(last?'bracket':'with_mount_plus',cylinder('mount_'+side,d.mounting_hole_diameter,d.flange_thickness+2,[x,sign*pitch,flangeMiddle]),
      'Subtract',last?{body_count:1,size_mm:[117,88,80],tolerance_mm:0.01}:undefined);
  }
  const name='reference_bracket',title='Кронштейн по чертежу 117 × 88 × 80 мм';
  const root=path.join(directory,'profile','TflexAssistant','recipes');
  const deps=[bridge,...(await readdir('mcp')).filter(n=>/\.(?:mjs|js)$/.test(n)).sort().map(n=>path.resolve('mcp',n))];
  const candidate=await saveWorkflowCandidate({name,title,version,inputSchema,steps},root,deps);
  const preview=await previewWorkflowCandidate(name,{},root);
  if(JSON.stringify(preview.steps)!==JSON.stringify(steps))throw Error('Unexpected workflow preview');
  await writeFile(path.join(directory,'workflow.json'),JSON.stringify({name,title,steps,source_sha256:candidate.source_sha256,
    dependency_digest:candidate.dependency_digest},null,2),{flag:'wx'});
  console.log(JSON.stringify({name,steps:steps.length,source_sha256:candidate.source_sha256}));
}

const [directory,bridge]=process.argv.slice(2);
try {
  if(!directory||!bridge)throw Error('Expected run directory and absolute installed bridge DLL');
  await prepare(path.resolve(directory),path.resolve(bridge));
} catch(error) {
  console.error(JSON.stringify({status:'failed',message:error.message}));
  process.exitCode=1;
}
