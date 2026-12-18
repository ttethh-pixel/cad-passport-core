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
 assert.deepEqual(q.next,{action:'zone_batch',ticket:q.ticket});
 const row={zone_id:'z2',outcome:'read',observation:'В контуре отверстие',visible:[{kind:'hole',box:[200,60,14,14]}]};
 const reports=[{...row,zone_id:'z1',observation:'Контур',visible:[{kind:'profile',box:[20,20,70,45]}]},
  row,{...row,outcome:'unreadable'}];
 const conflict=await call('zone_batch',{ticket:q.ticket,zone_review_ticket:'other',reports});
 assert.equal(conflict.status,'COVERAGE_STALE');
 assert.equal(conflict.revision,q.revision);
 const a=await call('zone_batch',{zone_review_ticket:q.ticket,reports});
 assert.equal(a.revision,q.revision+1);
 assert.deepEqual(a.zone_accepted,['z1']);
 assert.deepEqual(a.zone_errors.map(x=>x.code),['ZONE_REPORT_CONFLICT','ZONE_REPORT_CONFLICT']);
 const stale=await call('zone_batch',{zone_review_ticket:q.ticket,reports:[row]});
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

 const {tools}=await c.request('tools/list');
 const {properties}=tools.find(tool=>tool.name==='tflex_passport_reading').inputSchema;
 assert.deepEqual(properties.entries.items.properties.status.enum,['linked','unsupported','unresolved','excluded']);
 const inventory=await call('coverage');
 const [profile,hole]=inventory.evidence;
 const openProfile={id:profile.id,status:'unresolved',reason:'Требуется проверить опоры контура'};
 const unresolvedClaim={id:'width',refs:[],value:10,kind:'scalar',origin:'unknown'};
 const entries=[openProfile,{id:hole.id,status:'ignored',reason:'Отверстие'},
  {id:'absent',status:'unresolved',reason:'Не найдено'}, {id:'duplicate'},{id:'duplicate'}];
 const claims=[unresolvedClaim,{id:'malformed',refs:[null],value:12,kind:'scalar',origin:'read'}];
 const mixed=await call('inventory',{ticket:inventory.ticket,entries,claims});
 assert.equal(mixed.status,'INVENTORY_PARTIAL');
 assert.equal(mixed.revision,inventory.revision+1);
 assert.deepEqual(mixed.inventory_accepted,[profile.id]);
 assert.deepEqual(mixed.inventory_claims_accepted,['width']);
 assert.deepEqual(mixed.inventory_errors.map(({collection,index,field,reason})=>[collection,index,field,reason]),[
  ['entries',1,'status','UNSUPPORTED_STATUS'],['entries',2,'id','UNKNOWN_EVIDENCE'],
  ['entries',3,'id','DUPLICATE_ID'],['entries',4,'id','DUPLICATE_ID'],['claims',1,'refs','INVALID_SOURCE_REFS'],
 ]);
 assert.deepEqual(mixed.inventory_errors[0].allowed,properties.entries.items.properties.status.enum);
 assert.equal(mixed.ready_for_construction,false);
 assert.equal(mixed.evidence[1].status,'unresolved');
 assert.deepEqual(mixed.next,{action:'inventory',ticket:mixed.ticket});
 const old=await call('inventory',{ticket:inventory.ticket,entries:[openProfile]});
 assert.equal(old.status,'COVERAGE_STALE');
 assert.deepEqual(old.next,{action:'inventory',ticket:mixed.ticket,revision:mixed.revision});
 const wrongRevision=await call('inventory',{ticket:mixed.ticket,revision:inventory.revision,entries:[openProfile]});
 assert.equal(wrongRevision.status,'COVERAGE_STALE');
 const repeated=await call('inventory',{ticket:mixed.ticket,entries:[openProfile],claims:[unresolvedClaim]});
 assert.equal(repeated.revision,mixed.revision);
 const stored=await read(repeated.revision);
 assert.deepEqual(stored.ocr.managed_reading.coverage.claims,[unresolvedClaim]);
 const blocked=await c.tool('tflex_verify_passport',{drawing_id:p.drawing_id,revision:repeated.revision});
 assert.equal(blocked.ready_for_construction,false);
 assert(blocked.issues.some(i=>i.code==='UNACCOUNTED_FEATURE'&&i.id===hole.id));
 assert(blocked.issues.some(i=>i.code==='UNPROVED_CLAIM'&&i.id==='width'));
});
