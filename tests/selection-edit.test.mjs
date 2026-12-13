import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from './mcp-client.mjs';

async function lab(t,version=1){
 const data=await mkdtemp(join(tmpdir(),'tflex-selection-'));
 const pid=process.pid,instance_id=pid+'-12345';
 const calls=[];
 const server=createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  const {args:a}=JSON.parse(body);calls.push(a);
  const result={status:'succeeded'};
  if(a.action==='connect')Object.assign(result,{pid,instance_id,selection_edit_version:version});
  if(a.action==='preview_selected_bore')Object.assign(result,{preview_id:randomUUID(),radius_delta_mm:a.radius_delta_mm});
  if(a.action==='apply_selected_bore')Object.assign(result,{operation_id:a.operation_id,request_hash:a.request_hash,committed:true});
  res.end(JSON.stringify(result));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 await mkdir(join(data,'instances'));
 await writeFile(join(data,'instances',pid+'.json'),JSON.stringify({instance_id,pid,url:'http://127.0.0.1:'+server.address().port+'/command',secret:randomUUID()}));
 const c=new McpClient(fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url)),{env:{TFLEX_ASSISTANT_DATA:data},args:['--dsh-vision']});
 t.after(async()=>{c.close();server.close();await rm(data,{recursive:true,force:true,maxRetries:4})});
 await c.initialize();await c.tool('tflex_connect',{process_id:pid});
 return {c,calls};
}

test('Harness exposes preview and idempotent selected bore edit', async t=>{
 const {c,calls}=await lab(t);
 const {tools}=await c.request('tools/list',{});
 assert.equal(tools.find(v=>v.name==='tflex_apply_selected_bore').annotations.destructiveHint,true);
 await assert.rejects(c.tool('tflex_preview_selected_bore',{radius_delta_mm:0}),/INVALID_RADIUS_DELTA/);
 const {preview_id}=await c.tool('tflex_preview_selected_bore',{radius_delta_mm:2});
 assert.equal(calls.at(-1).allow_face_change,false);
 const args={preview_id,operation_id:randomUUID()};
 const first=await c.tool('tflex_apply_selected_bore',args);
 assert.equal(first.committed,true);
 assert.equal((await c.tool('tflex_apply_selected_bore',args)).committed,true);
 await assert.rejects(c.tool('tflex_apply_selected_bore',{...args,preview_id:randomUUID()}),/IDEMPOTENCY_CONFLICT/);
 assert.equal(calls.filter(x=>x.action==='apply_selected_bore').length,1);
 await c.tool('tflex_disconnect');
});
test('older native bridge refuses selected bore edit without fallback',async t=>{
 const {c,calls}=await lab(t,0);
 await assert.rejects(c.tool('tflex_preview_selected_bore',{radius_delta_mm:2}),/BRIDGE_UPDATE_REQUIRED/);
 assert.deepEqual(calls.map(x=>x.action),['connect']);
 await c.tool('tflex_disconnect');
});
