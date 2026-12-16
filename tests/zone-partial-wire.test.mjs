import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {McpClient} from './mcp-client.mjs';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');

test('Штатный tool-call сохраняет корректную зону с текущим ключом и блокирует конфликт',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'zone-partial-'));
 const c=new McpClient(fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url)),{
  args:['--dsh-vision'],env:{TFLEX_ASSISTANT_DATA:dir,TFLEX_BRIDGE_DATA:dir,TFLEX_ZONE_BATCH:'1'}
 });
 t.after(async()=>{c.close();await fs.rm(dir,{recursive:true,force:true,maxRetries:4});});
 await c.initialize();
 const image=new PNG({width:320,height:200});image.data.fill(255);
 const image_path=path.join(dir,'synthetic.png');await fs.writeFile(image_path,PNG.sync.write(image));
 const p=await c.tool('tflex_prepare_drawing_passport',{image_path,passport_mode:'fresh',ocr_engine:'model',user_request:'Паспорт с нуля'});
 const base=path.join(dir,'drawing-passports',p.drawing_id);
 const read=async revision=>JSON.parse(await fs.readFile(path.join(base,'revision-'+revision+'.json')));
 const r=await read(p.revision);
 r.revision++;
 r.ocr.sweep={'1':{more:false,observation:'Синтетические рамки'}};
 r.ocr.managed_reading={phase:'coverage',queue:[],retry:[],binding_attempts:[],token:'synthetic-session',coverage:{
  sha256:r.source.sha256,complete:false,labels:[],evidence:[],claims:[],retries:[],
  zones:[
   {id:'z1',box:[0,0,160,180],status:'pending',labels:[]},
   {id:'z2',box:[120,0,200,180],status:'pending',labels:[]}
  ]}};
 await fs.writeFile(path.join(base,'revision-'+r.revision+'.json'),JSON.stringify(r),{flag:'wx'});
 const call=(action,args)=>c.tool('tflex_passport_reading',{action,...args});
 const q=await call('open',{drawing_id:p.drawing_id,source_sha256:r.source.sha256});
 assert.equal(q.status,'ZONE_BATCH_REQUIRED');
 const row={zone_id:'z2',outcome:'read',observation:'В контуре отверстие',visible:[{kind:'hole',box:[200,60,14,14]}]};
 const reports=[{...row,zone_id:'z1',observation:'Контур',visible:[{kind:'profile',box:[20,20,70,45]}]},
  row,{...row,outcome:'unreadable'}];
 const a=await call('zone_batch',{ticket:q.ticket,reports});
 assert.equal(a.revision,q.revision+1);
 assert.deepEqual(a.zone_accepted,['z1']);
 assert.deepEqual(a.zone_errors.map(x=>x.code),['ZONE_REPORT_CONFLICT','ZONE_REPORT_CONFLICT']);
 const stale=await call('zone_batch',{ticket:q.ticket,reports:[row]});
 assert.equal(stale.status,'COVERAGE_STALE');assert.equal(stale.ticket,a.ticket);
 assert.equal(stale.revision,a.revision);
 assert.deepEqual(stale.zones.map(z=>z.id),['z2']);
 const b=await call('zone_batch',{ticket:a.ticket,reports:[row]});
 assert.equal(b.revision,a.revision+1);assert.equal(b.status,'COVERAGE_RECORDED');
 const duplicate=await call('zone_batch',{ticket:a.ticket,reports:[row]});
 assert.equal(duplicate.status,'COVERAGE_STALE');assert.equal(duplicate.revision,b.revision);
 const final=await read(b.revision);
 assert.deepEqual(final.ocr.managed_reading.coverage.zones.map(z=>z.status),['read','read']);
 assert.equal(final.ocr.managed_reading.coverage.evidence.length,2);
 const verify=await c.tool('tflex_verify_passport',{drawing_id:p.drawing_id,revision:b.revision});
 assert(!verify.ready_for_construction);
 assert(verify.issues.some(i=>i.code==='UNACCOUNTED_FEATURE'));
});
