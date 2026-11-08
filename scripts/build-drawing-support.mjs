import {McpClient} from '../tests/mcp-client.mjs';import {randomUUID} from 'node:crypto';import {mkdir,writeFile} from 'node:fs/promises';import path from 'node:path';
const c=new McpClient(path.resolve('mcp/engineer-server.mjs'));const log=[];let ctx,body,n=0;
async function call(name,args={}){const r=await c.tool(name,args);log.push({name,args,result:r});return r;}
async function run(id,args){const q={id,args,operation_id:randomUUID()};if(ctx?.document&&id!=='create_document'){q.document_id=ctx.document.document_id;q.expected_revision=ctx.document.revision;}const r=await call('tflex_run',q);ctx=r.context;return r;}
const ref=name=>{const o=ctx.operations.find(o=>o.name===name);if(!o)throw Error('Missing '+name);return o.ref;};
async function box(name,x,y,z,center){return run('create_block',{name,x_mm:x,y_mm:y,z_mm:z,center_mm:center});}
async function cyl(name,d,h,z){return run('create_cylinder',{name,diameter_mm:d,height_mm:h,center_mm:[0,0,z],axis:'Z'});}
async function combine(tool,type='Unite',expected){const name='Деталь_'+(++n);const r=await run('boolean',{name,target_ref:ref(body),tool_ref:ref(tool),type,...(expected?{expected}:{})});body=name;return r;}
try{
 await c.initialize();const conn=await call('tflex_connect',{process_id:Number(process.env.TFLEX_PROCESS_ID)});const active=conn.documents.filter(d=>d.active);
 if(active.length===1){ctx=await call('tflex_bind_document',{document_id:active[0].document_id});if(ctx.operations.length||ctx.profiles.length)throw Error('Document not empty; no changes started');}else if(!conn.documents.length)await run('create_document',{});else throw Error('Ambiguous document');
 await box('Основание 120×70×30',120,70,30,[0,0,15]);body='Основание 120×70×30';
 for(const sign of [1,-1]){const name='Боковой вырез '+sign;await box(name,16,30,32,[sign*53,0,15]);await combine(name,'Subtract');}
 await cyl('Стойка Ø60',60,70,65);await combine('Стойка Ø60');
 for(const sign of [1,-1]){
 const name='Ребро '+sign;const pts=[[0,-30],[-sign*45,-30],[-sign*30,-80]];
 const p=await run('create_polygon_profile',{name:name+'_профиль',points_mm:sign>0?pts:pts.reverse()});await run('extrude',{name,profile_ref:p.created_ref,depth_mm:10});
 const m=(await call('tflex_measure',{target_ref:ref(name)})).measurement;
 if(m.min_mm[1]<0&&m.max_mm[1]<=0.01){await run('transform_operation',{target_ref:ref(name),translation_mm:[0,-5,0],rotation_deg:[-90,0,0]});}
 else if(m.min_mm[1]>=-0.01){await run('transform_operation',{target_ref:ref(name),translation_mm:[0,5,0],rotation_deg:[90,0,0]});}
 else throw Error('Unexpected profile orientation');
 const physical=(await call('tflex_measure',{target_ref:ref(name)})).measurement;
 if(Math.abs(physical.min_mm[2]-30)>0.01||Math.abs(physical.max_mm[2]-80)>0.01||Math.abs(physical.size_mm[1]-10)>0.01)throw Error('Rib position failed '+JSON.stringify(physical));
 await combine(name);
 }
 await cyl('Сквозное Ø15',15,102,50);await combine('Сквозное Ø15','Subtract');
 await cyl('Расточка Ø30 глубина50',30,51,75.5);await combine('Расточка Ø30 глубина50','Subtract');
 await box('Паз 20 глубина30',20,62,31,[0,0,85.5]);
 // Independent volume from drawing: exact circular strips and numerical integral of the rib/cylinder intersection.
 const strip=(R,a)=>2*(a*Math.sqrt(R*R-a*a)+R*R*Math.asin(a/R));
 const samples=1000,step=10/samples;let integral=0;for(let i=0;i<=samples;i++){const y=-5+i*step;const f=(45-Math.sqrt(900-y*y))**2;integral+=f*(i===0||i===samples?1:i%2?4:2);}integral*=step/3;
 let correction=0;for(let i=0;i<=samples;i++){const y=-5+i*step;correction+=(30-Math.sqrt(900-y*y))**2*(i===0||i===samples?1:i%2?4:2);}correction*=5*step/3;
 const volume=225000+63000*Math.PI+(100/30)*integral-correction-(56.25*50+225*50)*Math.PI-30*(strip(30,10)-strip(15,10));
 await combine('Паз 20 глубина30','Subtract',{body_count:1,size_mm:[120,70,100],volume_mm3:volume,tolerance_mm3:0.2,tolerance_mm:0.01});
 const m=(await call('tflex_measure',{target_ref:ref(body)})).measurement;console.log(JSON.stringify({measurement:m,expected_volume_mm3:volume}));
 await mkdir('models',{recursive:true});const file=path.resolve('models/Опора_120x70x100.grb');await run('save_document',{path:file});console.log('Saved '+file);
}catch(e){console.error(e.message);process.exitCode=1;}
finally{await mkdir('construction-logs',{recursive:true});await writeFile('construction-logs/support-'+Date.now()+'.json',JSON.stringify(log,null,2));try{await call('tflex_disconnect');}catch{}c.close();}
