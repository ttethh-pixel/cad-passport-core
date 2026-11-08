import {McpClient} from '../tests/mcp-client.mjs';import {randomUUID} from 'node:crypto';import {mkdir,writeFile} from 'node:fs/promises';import path from 'node:path';
const c=new McpClient(path.resolve('mcp/engineer-server.mjs'));let ctx,body,n=0;const log=[];
async function call(name,args={}){const r=await c.tool(name,args);log.push({name,args,result:r});return r;}
async function run(id,args){const q={id,args,operation_id:randomUUID()};if(ctx?.document&&id!=='create_document'){q.document_id=ctx.document.document_id;q.expected_revision=ctx.document.revision;}const r=await call('tflex_run',q);ctx=r.context;return r;}
function ref(name){const o=ctx.operations.find(o=>o.name===name);if(!o)throw Error('Missing '+name);return o.ref;}
async function cyl(name,d,h,center,axis='Z'){return run('create_cylinder',{name,diameter_mm:d,height_mm:h,center_mm:center,axis});}
async function combine(tool,type='Unite'){const name='Корпус_заготовка_'+(++n);await run('boolean',{name,target_ref:ref(body),tool_ref:ref(tool),type});body=name;}
async function poly(name,points,h,z=0){const p=await run('create_polygon_profile',{name:name+'_профиль',points_mm:points.map(([x,y])=>[-x,-y])});return run('extrude',{name,profile_ref:p.created_ref,depth_mm:h,start_mm:z});}
async function radial(name,d,length,r,z,theta){await cyl(name,d,length,[0,0,0]);const a=theta*Math.PI/180;await run('transform_operation',{target_ref:ref(name),translation_mm:[r*Math.cos(a),r*Math.sin(a),z],rotation_deg:[0,90,theta]});await combine(name,'Subtract');}
try{await c.initialize();await call('tflex_connect',{process_id:Number(process.env.TFLEX_PROCESS_ID)});await run('create_document',{});
 await cyl('Основание Ø50',50,10,[0,0,5]);body='Основание Ø50';const nx=16/37,ny=Math.sqrt(1-nx*nx);
 for(const sign of [1,-1]){const ear='Ухо R9 '+sign;await cyl(ear,18,10,[sign*37,0,5]);await combine(ear);let pts=[[sign*25*nx,-25*ny],[sign*(37+9*nx),-9*ny],[sign*(37+9*nx),9*ny],[sign*25*nx,25*ny]];if(sign<0)pts.reverse();const link='Касательные уха '+sign;await poly(link,pts,10);await combine(link);}
 await cyl('Стойка Ø50',50,52,[0,0,36]);await combine('Стойка Ø50');await cyl('Шейка под M45',45,10,[0,0,67]);await combine('Шейка под M45');
 await cyl('Бобышки Ø24',24,56,[18.7,0,12.5],'Y');await combine('Бобышки Ø24');
 await cyl('Нижняя полость Ø32',32,19,[0,0,8.5]);await combine('Нижняя полость Ø32','Subtract');await cyl('Выступ крыши Ø22',22,1,[0,0,17.5]);await combine('Выступ крыши Ø22');
 await cyl('Нижняя расточка Ø45',45,3,[0,0,0.5]);await combine('Нижняя расточка Ø45','Subtract');await cyl('Верхняя полость Ø38',38,11,[0,0,67.5]);await combine('Верхняя полость Ø38','Subtract');await cyl('Канал Ø15',15,48,[0,0,40]);await combine('Канал Ø15','Subtract');
 await cyl('Поперечный Ø14',14,58,[18.7,0,12.5],'Y');await combine('Поперечный Ø14','Subtract');
 for(const sign of [1,-1]){await cyl('Крепёж Ø7 '+sign,7,12,[sign*37,0,5]);await combine('Крепёж Ø7 '+sign,'Subtract');await cyl('Цековка Ø11 '+sign,11,5.5,[sign*37,0,8.25]);await combine('Цековка Ø11 '+sign,'Subtract');}
 for(let i=0;i<6;i++){const a=i*Math.PI/3,name='Осевое Ø5 '+i;await cyl(name,5,18.5,[13*Math.cos(a),13*Math.sin(a),52.75]);await combine(name,'Subtract');await radial('Радиальный Ø3 '+i,3,18.5,16.25,45,i*60);}
 for(const z of [53,37])for(let i=0;i<6;i++){await radial('Заготовка M10 '+z+' '+i,10-1.082532,10,21,z,30+i*60);await radial('Канал Ø2 '+z+' '+i,2,9.2,11.6,z,30+i*60);}
 await radial('Заготовка M12',12-1.082532*1.25,13,19.5,30,180);await radial('Канал Ø3 M12',3,6.5,10.25,30,180);
 for(let i=0;i<3;i++){const a=(90+i*120)*Math.PI/180,name='Заготовка M3 '+i;await cyl(name,3-1.082532*.5,8,[19*Math.cos(a),19*Math.sin(a),6]);await combine(name,'Subtract');}
 for(const sign of [1,-1]){const name='Заготовка M4 '+sign;await cyl(name,4-1.082532*.7,7,[27.7,sign*20,12.5],'X');await combine(name,'Subtract');}
 const result=await call('tflex_measure',{target_ref:ref(body)});await mkdir('models',{recursive:true});const file=path.resolve('models/Корпус_ТМ0004_НЕЗАВЕРШЕН_без_витков.grb');await run('save_document',{path:file});console.log(JSON.stringify({file,document:ctx.document,measurement:result.measurement,status:'partial',missing:['physical helical threads','drill point cones','neck relief Б','final fillets/chamfers']}));
}catch(e){console.error(e.message);process.exitCode=1;}
finally{await mkdir('construction-logs',{recursive:true});await writeFile('construction-logs/housing-core-'+Date.now()+'.json',JSON.stringify(log,null,2));try{await call('tflex_disconnect');}catch{}c.close();}
