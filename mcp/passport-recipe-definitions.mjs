import {createHash} from 'node:crypto';
import {planBracket} from './bracket-plan.mjs';
import {planHexSupport} from './hex-support-plan.mjs';

const param=key=>({$param:key});
const ref=key=>({$step:key});
const step=(key,id,args)=>({key,id,args:{name:key,...args}});
const cyl=(key,d,h,x,y,z)=>step(key,'create_cylinder',{
  diameter_mm:param(d),height_mm:param(h),
  center_mm:[typeof x==='string'?param(x):x,typeof y==='string'?param(y):y,param(z)],axis:'Z'
});
const combine=(key,target,tool,type)=>step(key,'boolean',{target_ref:ref(target),tool_ref:ref(tool),type});
export const definePassportWorkflow=(name,title,keys,steps)=>{
  const inputSchema={type:'object',additionalProperties:false,
    properties:Object.fromEntries(keys.map(k=>[k,{type:'number'}])),required:keys};
  const source_sha256=createHash('sha256').update(JSON.stringify({version:2,steps,inputSchema},null,2)).digest('hex');
  return {name,title,inputSchema,steps,source_sha256};
};

const plate=definePassportWorkflow('passport_plate_two_holes','Плита с двумя сквозными отверстиями',
  ['l','w','t','stock_z','drill_h','a_x','a_y','a_d','b_x','b_y','b_d'],[
    step('stock','create_block',{x_mm:param('l'),y_mm:param('w'),z_mm:param('t'),center_mm:[0,0,param('stock_z')]}),
    cyl('drill_a','a_d','drill_h','a_x','a_y','stock_z'),
    combine('drilled_a','stock','drill_a','Subtract'),
    cyl('drill_b','b_d','drill_h','b_x','b_y','stock_z'),
    combine('finished','drilled_a','drill_b','Subtract')
  ]);
const mounts=[['radius',0],[0,'radius'],['negative_radius',0],[0,'negative_radius']];
const flange=definePassportWorkflow('passport_flange_four_holes','Фланцевая втулка с четырьмя крепёжными отверстиями',
  ['d','t','hd','hub_h','hub_z','stock_z','bore','mount','drill_h','radius','negative_radius'],[
    cyl('flange','d','t',0,0,'stock_z'),cyl('hub','hd','hub_h',0,0,'hub_z'),
    combine('blank','flange','hub','Unite'),
    step('central','hole',{target_ref:ref('blank'),diameter_mm:param('bore'),axis:'Z',mode:'through'}),
    ...mounts.flatMap(([x,y],i)=>[
      cyl('drill_'+i,'mount','drill_h',x,y,'stock_z'),
      combine('drilled_'+i,i===0?'central':'drilled_'+(i-1),'drill_'+i,'Subtract')
    ])
  ]);

// The example fixes the step topology. Its numeric values never enter the published workflow source.
export const bracketExample={
  axis_distance:70,overall_height:80,lower_arm_height:30,left_outer_radius:21,arm_width:42,
  left_bore_diameter:28,left_bore_depth:25,stem_diameter:42,stem_through_bore:22,
  counterbore_diameter:32,counterbore_depth:23,flange_center_diameter:52,flange_thickness:18,
  mounting_hole_distance:68,mounting_hole_diameter:10,flange_ear_radius:10,
  channel_width:16,channel_height:15,channel_floor_height:7,
};

export function projectPassportSteps(plan){
  const args={};
  const parameterize=(value,key)=>{
    if(typeof value==='number'){
      args[key]=value;
      return param(key);
    }
    if(Array.isArray(value))return value.map((item,i)=>parameterize(item,key+'_'+i));
    if(value&&typeof value==='object'&&!Object.hasOwn(value,'$step')){
      return Object.fromEntries(Object.entries(value).map(([k,item])=>[k,parameterize(item,key+'_'+k)]));
    }
    return value;
  };
  const steps=plan.steps.map(step=>({...step,args:parameterize(step.args,step.key)}));
  return {steps,args};
}

export {projectPassportSteps as projectBracketSteps};

const bracketTemplate=projectPassportSteps(planBracket(bracketExample));
const bracket=definePassportWorkflow('passport_two_ear_bracket','Кронштейн с двухушковым фланцем',
  Object.keys(bracketTemplate.args),bracketTemplate.steps);

const hexSupportTemplate=projectPassportSteps(planHexSupport({
  base_length:120,base_width:60,base_thickness:20,base_corner_radius:10,
  boss_diameter:40,boss_height:50,rib_thickness:12,rib_foot_x:50,rib_top_z:60,
  mount_x:50,mount_y:20,mount_diameter:10,hex_across_vertices:30,hex_depth:35,hex_angle_deg:0,
  pilot_diameter:12,relief_radius:10,relief_rise:9,relief_axis:'Y',
}));
const hexSupport=definePassportWorkflow('passport_rounded_hex_support','Опора с шестигранным гнездом',
  Object.keys(hexSupportTemplate.args),hexSupportTemplate.steps);

export const passportRecipes={plate,flange,bracket,hexSupport};
