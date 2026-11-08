import {McpClient} from '../tests/mcp-client.mjs';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const c=new McpClient(path.resolve('mcp/engineer-server.mjs'));let ctx,body,n=0;const log=[];
async function call(name,args={}){const r=await c.tool(name,args);log.push({name,args,result:r});return r;}
async function run(id,args){const q={id,args,operation_id:randomUUID()};if(ctx?.document&&id!=='create_document'){q.document_id=ctx.document.document_id;q.expected_revision=ctx.document.revision;}const r=await call('tflex_run',q);if(r.status!=='succeeded')throw Error(JSON.stringify(r));ctx=r.context;return r;}
function ref(name){const o=ctx.operations.find(o=>o.name===name);if(!o)throw Error('Missing '+name);return o.ref;}
async function cyl(name,d,h,x,y,z){return run('create_cylinder',{name,diameter_mm:d,height_mm:h,center_mm:[x,y,z],axis:'Z'});}
async function box(name,x,y,z,center){return run('create_block',{name,x_mm:x,y_mm:y,z_mm:z,center_mm:center});}
async function combine(tool,type='Unite',expected){const name='Корпус_'+(++n);await run('boolean',{name,target_ref:ref(body),tool_ref:ref(tool),type,...(expected?{expected}:{})});body=name;}
try{
 await c.initialize();const conn=await call('tflex_connect',{process_id:Number(process.env.TFLEX_PROCESS_ID)});const active=conn.documents.filter(d=>d.active);
 if(active.length===1){ctx=await call('tflex_bind_document',{document_id:active[0].document_id});if(ctx.operations.length||ctx.profiles.length)throw Error('Target not empty; no changes started');}else if(!conn.documents.length)await run('create_document',{});else throw Error('Ambiguous target');
 await cyl('Левая бобышка R21',42,30,0,0,15);body='Левая бобышка R21';
 await box('Перемычка',70,42,30,[35,0,15]);await combine('Перемычка');
 await cyl('Стойка Ø42',42,62,70,0,31);await combine('Стойка Ø42');
 await cyl('Центр фланца Ø52',52,18,70,0,71);await combine('Центр фланца Ø52');
 const ny=16/34,nx=Math.sqrt(1-ny*ny);
 for(const sign of [1,-1]){
 const ear='Ухо '+sign;await cyl(ear,20,18,70,sign*34,71);await combine(ear);
 const name='Касательные '+sign;let pts=[[70-26*nx,sign*26*ny],[70+26*nx,sign*26*ny],[70+10*nx,sign*(34+10*ny)],[70-10*nx,sign*(34+10*ny)]];pts=pts.map(([x,y])=>[-x,y]);if(sign>0)pts.reverse();
 const p=await run('create_polygon_profile',{name:name+'_профиль',points_mm:pts});await run('extrude',{name,profile_ref:p.created_ref,depth_mm:18,start_mm:62});await combine(name);
 }
 await cyl('Левое отверстие Ø28 глубина25',28,25,0,0,17.5);await combine('Левое отверстие Ø28 глубина25','Subtract');
 await cyl('Сквозное Ø22',22,82,70,0,40);await combine('Сквозное Ø22','Subtract');
 await cyl('Расточка Ø32 глубина23',32,23,70,0,68.5);await combine('Расточка Ø32 глубина23','Subtract');
 await box('Канал 16×15',70,16,15,[35,0,14.5]);await combine('Канал 16×15','Subtract');
 for(const sign of [1,-1]){const hole='Крепёжное Ø10 '+sign;await cyl(hole,10,20,70,sign*34,71);await combine(hole,'Subtract',sign===-1?{body_count:1,size_mm:[117,88,80],tolerance_mm:0.01}:undefined);}
 console.log(JSON.stringify(await call('tflex_measure',{target_ref:ref(body)})));
 await mkdir('models',{recursive:true});const file=path.resolve('models/Кронштейн_по_чертежу.grb');await run('save_document',{path:file});console.log('Saved '+file);
}catch(e){console.error(e.message);process.exitCode=1;}
finally{await mkdir('construction-logs',{recursive:true});await writeFile('construction-logs/bracket-'+Date.now()+'.json',JSON.stringify(log,null,2));try{await call('tflex_disconnect');}catch{}c.close();}
