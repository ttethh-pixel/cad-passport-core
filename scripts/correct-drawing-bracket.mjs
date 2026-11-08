import {McpClient} from '../tests/mcp-client.mjs';import {randomUUID} from 'node:crypto';import path from 'node:path';
const c=new McpClient(path.resolve('mcp/engineer-server.mjs'));let ctx,body='Корпус_13',i=0;
const ref=name=>ctx.operations.find(o=>o.name===name).ref;
async function run(id,args){const q={id,args,operation_id:randomUUID(),document_id:ctx.document.document_id,expected_revision:ctx.document.revision};const r=await c.tool('tflex_run',q);ctx=r.context;return r;}
async function bool(tool,type){const name='Исправление_'+(++i);const r=await run('boolean',{name,target_ref:ref(body),tool_ref:ref(tool),type});body=name;return r;}
try{await c.initialize();const conn=await c.tool('tflex_connect',{process_id:2332});ctx=await c.tool('tflex_bind_document',{document_id:'ed23e344-df2f-4159-916a-494e1430dc96'});
for(const sign of [1,-1])await bool('Касательные '+sign,'Subtract');
const ny=16/34,nx=Math.sqrt(1-ny*ny);
for(const sign of [1,-1]){const name='Фланец исправленный '+sign;let pts=[[70-26*nx,sign*26*ny],[70+26*nx,sign*26*ny],[70+10*nx,sign*(34+10*ny)],[70-10*nx,sign*(34+10*ny)]].map(([x,y])=>[-x,y]);if(sign>0)pts.reverse();const p=await run('create_polygon_profile',{name:name+'_профиль',points_mm:pts});await run('extrude',{name,profile_ref:p.created_ref,depth_mm:18,start_mm:62});await bool(name,'Unite');}
for(const tool of ['Сквозное Ø22','Расточка Ø32 глубина23','Крепёжное Ø10 1','Крепёжное Ø10 -1'])await bool(tool,'Subtract');
console.log(JSON.stringify(await c.tool('tflex_measure',{target_ref:ref(body)})));
await run('save_document',{path:path.resolve('models/Кронштейн_по_чертежу.grb')});
}finally{try{await c.tool('tflex_disconnect');}catch{}c.close();}
