import {McpClient} from '../tests/mcp-client.mjs';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const pid=Number(process.env.TFLEX_PROCESS_ID);
if(!process.argv.includes('--run')||!pid){console.log('Explicit --run and TFLEX_PROCESS_ID required');process.exit(0);}
const folder=path.resolve('acceptance',new Date().toISOString().replaceAll(':','-')+'-extended');await mkdir(folder,{recursive:true});
const report={status:'running',pid,checks:[],calls:[]};const client=new McpClient(path.resolve('mcp/engineer-server.mjs'));let context;
const call=async(name,args={})=>{const result=await client.tool(name,args);report.calls.push({name,args,result});return result;};
async function fresh(){return context=await call('tflex_get_context');}
async function run(id,args={}){const q={id,args,operation_id:randomUUID()};if(!['create_document','open_document'].includes(id)){q.document_id=context.document.document_id;q.expected_revision=context.document.revision;}const result=await call('tflex_run',q);context=result.context;return result;}
function near(a,b,name){assert.ok(Math.abs(a-b)<0.002,`${name}: ${a} expected ${b}`);report.checks.push({name,actual:a,expected:b,passed:true});}
async function create(){await run('create_document');await fresh();}
try{
 await client.initialize();await call('tflex_connect',{process_id:pid});
 for(const axis of ['X','Y','Z']){await create();const r=await run('create_cylinder',{diameter_mm:2,height_mm:5,center_mm:[10,20,30],axis});near(r.measurement.volume_mm3,5*Math.PI,`cylinder ${axis} volume`);const dim='XYZ'.indexOf(axis);r.measurement.size_mm.forEach((v,i)=>near(v,i===dim?5:2,`cylinder ${axis} size${i}`));r.measurement.min_mm.forEach((v,i)=>near((v+r.measurement.max_mm[i])/2,[10,20,30][i],`cylinder ${axis} center${i}`));}
 for(const shape of ['rectangle','circle']){await create();const p=await run(shape==='rectangle'?'create_rectangle_profile':'create_circle_profile',shape==='rectangle'?{x_mm:2,y_mm:3}:{diameter_mm:2});const r=await run('extrude',{profile_ref:p.created_ref,depth_mm:4});near(r.measurement.volume_mm3,shape==='rectangle'?24:4*Math.PI,shape+' extrude volume');}
 for(const axis of ['X','Y']){await create();const b=await run('create_block',{x_mm:5,y_mm:5,z_mm:5});const r=await run('hole',{target_ref:b.created_ref,diameter_mm:2,axis,mode:'through'});near(r.measurement.volume_mm3,125-5*Math.PI,axis+' hole volume');}
 for(const type of ['Unite','Intersect','Subtract']){await create();const first=await run('create_block',{x_mm:5,y_mm:5,z_mm:5,name:'first'});await run('create_block',{x_mm:5,y_mm:5,z_mm:5,center_mm:[2,0,0],name:'second'});await fresh();const a=context.operations.find(o=>o.name==='first').ref,b=context.operations.find(o=>o.name==='second').ref;const r=await run('boolean',{target_ref:a,tool_ref:b,type});near(r.measurement.volume_mm3,{Unite:175,Intersect:75,Subtract:50}[type],type+' volume');}
 await create();await run('create_block',{x_mm:5,y_mm:5,z_mm:5,name:'pinned_a'});const aDoc=context.document.document_id;
 await create();await run('create_block',{x_mm:5,y_mm:5,z_mm:5,name:'active_b'});const bDoc=context.document.document_id;
 context=await call('tflex_bind_document',{document_id:aDoc});assert.equal(context.document.active,false);
 await run('hole',{target_ref:context.operations.find(o=>o.name==='pinned_a').ref,diameter_mm:2,mode:'through'});
 context=await call('tflex_bind_document',{document_id:bDoc});const bMeasure=await call('tflex_measure');near(bMeasure.measurement.volume_mm3,125,'active unpinned document unchanged');
 report.status='passed';
}catch(e){report.status='failed';report.error=e.message;process.exitCode=1;}
finally{try{await call('tflex_disconnect');}catch{}client.close();await writeFile(path.join(folder,'report.json'),JSON.stringify(report,null,2));console.log(report.status+': '+folder);}
