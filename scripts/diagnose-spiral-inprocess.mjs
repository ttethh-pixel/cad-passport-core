import {McpClient} from '../tests/mcp-client.mjs';import {randomUUID} from 'node:crypto';import {writeFile} from 'node:fs/promises';import path from 'node:path';
const c=new McpClient(path.resolve('mcp/engineer-server.mjs'));let context;const calls=[];
async function call(name,args={}){const r=await c.tool(name,args);calls.push({name,args,result:r});return r;}
async function run(id,args){const q={id,args,operation_id:randomUUID()};if(context?.document&&id!=='create_document'){q.document_id=context.document.document_id;q.expected_revision=context.document.revision;}const r=await call('tflex_run',q);context=r.context;return r;}
try{await c.initialize();await call('tflex_connect',{process_id:Number(process.env.TFLEX_PROCESS_ID)});await run('create_document',{});const p=await run('create_polygon_profile',{name:'Диагностика_сечение',points_mm:[[-0.3,-0.3],[0.3,0],[-0.3,0.3]]});
const r=await run('create_spiral',{name:'Диагностика_спираль',profile_ref:p.created_ref,axis_start_mm:[0,0,0],axis_end_mm:[0,0,5],anchor_start_mm:[0,0,0],anchor_end_mm:[1,0,0],radius_mm:4,pitch_mm:1,turns:5,handedness:'right'});console.log(JSON.stringify(r));
}catch(e){console.log('DIAGNOSTIC_RESULT '+e.message);}
finally{await writeFile('docs/SPIRAL-INPROCESS-DIAGNOSTIC.json',JSON.stringify({time:new Date().toISOString(),calls},null,2));try{await call('tflex_disconnect');}catch{}c.close();}
