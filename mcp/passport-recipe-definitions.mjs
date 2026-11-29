import {createHash} from 'node:crypto';

const param=key=>({$param:key});
const ref=key=>({$step:key});
const step=(key,id,args)=>({key,id,args:{name:key,...args}});
const cyl=(key,d,h,x,y,z)=>step(key,'create_cylinder',{
  diameter_mm:param(d),height_mm:param(h),
  center_mm:[typeof x==='string'?param(x):x,typeof y==='string'?param(y):y,param(z)],axis:'Z'
});
const combine=(key,target,tool,type)=>step(key,'boolean',{target_ref:ref(target),tool_ref:ref(tool),type});
const definition=(name,title,keys,steps)=>{
  const inputSchema={type:'object',additionalProperties:false,
    properties:Object.fromEntries(keys.map(k=>[k,{type:'number'}])),required:keys};
  const source_sha256=createHash('sha256').update(JSON.stringify({version:2,steps,inputSchema},null,2)).digest('hex');
  return {name,title,inputSchema,steps,source_sha256};
};

const plate=definition('passport_plate_two_holes','Плита с двумя сквозными отверстиями',
  ['l','w','t','stock_z','drill_h','a_x','a_y','a_d','b_x','b_y','b_d'],[
    step('stock','create_block',{x_mm:param('l'),y_mm:param('w'),z_mm:param('t'),center_mm:[0,0,param('stock_z')]}),
    cyl('drill_a','a_d','drill_h','a_x','a_y','stock_z'),
    combine('drilled_a','stock','drill_a','Subtract'),
    cyl('drill_b','b_d','drill_h','b_x','b_y','stock_z'),
    combine('finished','drilled_a','drill_b','Subtract')
  ]);
const mounts=[['radius',0],[0,'radius'],['negative_radius',0],[0,'negative_radius']];
const flange=definition('passport_flange_four_holes','Фланцевая втулка с четырьмя крепёжными отверстиями',
  ['d','t','hd','hub_h','hub_z','stock_z','bore','mount','drill_h','radius','negative_radius'],[
    cyl('flange','d','t',0,0,'stock_z'),cyl('hub','hd','hub_h',0,0,'hub_z'),
    combine('blank','flange','hub','Unite'),
    step('central','hole',{target_ref:ref('blank'),diameter_mm:param('bore'),axis:'Z',mode:'through'}),
    ...mounts.flatMap(([x,y],i)=>[
      cyl('drill_'+i,'mount','drill_h',x,y,'stock_z'),
      combine('drilled_'+i,i===0?'central':'drilled_'+(i-1),'drill_'+i,'Subtract')
    ])
  ]);

export const passportRecipes={plate,flange};
