import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {readWithSingleRetry,passportCheckpoint,interruptedPassport} from '../mcp/vision/passport-recovery.mjs';
import {passportOutcome} from '../mcp/vision/passport-core/outcome.mjs';
import {assessQuestionTargets} from '../mcp/vision/managed-reading.mjs';
import {McpClient,payload} from './mcp-client.mjs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');

test('read recovery has a one-retry limit and ambiguous writes preserve the acknowledged revision',async t=>{
 let count=0;
 assert.equal(await readWithSingleRetry(async()=>{if(++count===1)throw Object.assign(Error('busy'),{code:'EBUSY'});return 'data';}),'data');
 assert.equal(count,2);
 count=0;
 await assert.rejects(readWithSingleRetry(async()=>{count++;throw Object.assign(Error('timeout'),{code:'ETIMEDOUT'});}),/timeout/);
 assert.equal(count,2);
 count=0;
 await assert.rejects(readWithSingleRetry(async()=>{count++;throw Error('bad request');}),/bad request/);
 assert.equal(count,1);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'passport-checkpoint-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store={directory:()=>dir};
 const record={drawing_id:'sheet',source:{sha256:'source'},revision:4,body:{features:[]},
  ocr:{reading_mode:'hybrid',candidates:[{id:'m1'}],managed_reading:{token:'sheet/run',phase:'primary'}}};
 const failed=await interruptedPassport(store,record,'submit',Object.assign(Error('connection reset'),{code:'ECONNRESET'}),3);
 assert.equal(failed.status,'PASSPORT_WRITE_OUTCOME_UNKNOWN');assert.equal(failed.last_confirmed.revision,4);
 assert.equal(failed.continuation.arguments.resume_token,'sheet/run');
 assert.equal(failed.ready_for_construction,false);
 const first=await passportCheckpoint(store,record,'stop'),again=await passportCheckpoint(store,record,'stop');
 assert.equal(first.revision,again.revision);assert.equal(first.state,'stopped_resumable');
 const journal=(await fs.readFile(path.join(dir,'passport-interruptions.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
 assert.equal(journal.length,2);assert.equal(journal[0].reason,'ECONNRESET');assert.equal(journal[1].reason,'USER_STOP');
 assert.equal(passportOutcome({status:'HUMAN_DIMENSION_UNRESOLVED',decision:{scope:'unknown'}},'verify').state,'source_insufficient');
});

test('physical blockers are grouped by actual source; schema errors do not become human questions',()=>{
 const r={body:{features:[],passport:{views:[]}},ocr:{candidates:[{id:'m1',text:'58',role:'size',kind:'linear',box:[0,0,20,20]}]}};
 const blockers={problems:[{code:'CHECK_ANCHOR',detail:{parameter:'f1.y',value:'m1',reason:'OUTSIDE_VIEW'}},
  {code:'CHECK_ANCHOR',detail:{parameter:'f2.cy_1',value:'m1',reason:'MISSING_EVIDENCE'}}]};
 assert.deepEqual(assessQuestionTargets(r,blockers),[{parameter:'f1.y',ref:'m1',reason:'OUTSIDE_VIEW',views:[]}]);
});

test('MCP restarts after a committed zone response was lost, and rejects the stale replay',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lost-zone-response-'));
 const server=fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url));
 const env={TFLEX_ASSISTANT_DATA:root,TFLEX_BRIDGE_DATA:path.join(root,'no-cad'),TFLEX_ZONE_BATCH:'1',TFLEX_DISABLE_OPTIONAL_OCR:'1'};
 let client=new McpClient(server,{args:['--dsh-vision'],env});
 t.after(async()=>{client.close();await fs.rm(root,{recursive:true,force:true,maxRetries:4});});
 await client.initialize();
 const img=new PNG({width:320,height:200});img.data.fill(255);
 const image_path=path.join(root,'sheet.png');await fs.writeFile(image_path,PNG.sync.write(img));
 const p=await client.tool('tflex_prepare_drawing_passport',{image_path,passport_mode:'fresh',ocr_engine:'model',user_request:'Паспорт с нуля'});
 const dir=path.join(root,'drawing-passports',p.drawing_id);
 const record=JSON.parse(await fs.readFile(path.join(dir,'revision-1.json')));
 record.revision=2;record.ocr.sweep={'1':{more:false,observation:'synthetic'}};
 record.ocr.managed_reading={phase:'coverage',queue:[],retry:[],binding_attempts:[],token:p.drawing_id+'/test',coverage:{
  sha256:record.source.sha256,complete:false,labels:[],evidence:[],claims:[],retries:[],zones:[{id:'z1',box:[0,0,320,200],status:'pending',labels:[]}]}};
 await fs.writeFile(path.join(dir,'revision-2.json'),JSON.stringify(record),{flag:'wx'});
 const q=await client.tool('tflex_passport_reading',{action:'resume',resume_token:record.ocr.managed_reading.token});
 assert.equal(q.status,'ZONE_BATCH_REQUIRED');
 const args={action:'zone_batch',ticket:q.ticket,reports:[{zone_id:'z1',outcome:'read',observation:'Synthetic empty sheet',visible:[],empty:true}]};
 // Simulate lost acknowledgement: discard the response after the durable write.
 await client.request('tools/call',{name:'tflex_passport_reading',arguments:args});
 client.close();client=new McpClient(server,{args:['--dsh-vision'],env});await client.initialize();
 const checkpoint=await client.tool('tflex_passport_reading',{action:'checkpoint',resume_token:record.ocr.managed_reading.token});
 assert.equal(checkpoint.revision,3);assert.equal(checkpoint.last_confirmed.zones.inspected,1);
 await client.tool('tflex_passport_reading',{action:'resume',resume_token:record.ocr.managed_reading.token});
 const retry=await client.tool('tflex_passport_reading',args);
 assert.equal(retry.status,'COVERAGE_STALE');assert.equal(retry.revision,3);
 const loaded=JSON.parse(await fs.readFile(path.join(dir,'revision-3.json')));
 assert.equal(loaded.ocr.managed_reading.coverage.zones[0].status,'read');
 const files=await fs.readdir(dir);assert(!files.includes('revision-4.json'));
 const wrong=payload(await client.request('tools/call',{name:'tflex_passport_reading',arguments:{action:'checkpoint',drawing_id:p.drawing_id,source_sha256:'foreign'}}));
 assert.equal(wrong.status,'READING_CONTEXT_REQUIRED');
});

test('invalid fresh import gives an explicit technical error and no invented checkpoint',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'invalid-passport-source-'));
 const client=new McpClient(fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url)),{
  args:['--dsh-vision'],env:{TFLEX_ASSISTANT_DATA:root,TFLEX_BRIDGE_DATA:path.join(root,'no-cad'),TFLEX_DISABLE_OPTIONAL_OCR:'1'}});
 t.after(async()=>{client.close();await fs.rm(root,{recursive:true,force:true,maxRetries:4});});
 await client.initialize();
 const image_path=path.join(root,'invalid.pdf');await fs.writeFile(image_path,'not a PDF');
 const result=payload(await client.request('tools/call',{name:'tflex_prepare_drawing_passport',
  arguments:{image_path,passport_mode:'fresh',ocr_engine:'model',pdf_page:1,user_request:'Подготовить паспорт'}}));
 assert.equal(result.status,'failed');assert.equal(result.state,'technical_error');assert.equal(result.last_confirmed,null);
 assert.equal(result.continuation.tool,'tflex_prepare_drawing_passport');assert.equal(result.ready_for_construction,false);
});
