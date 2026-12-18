import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {McpClient,payload} from './mcp-client.mjs';

const fixture=process.env.TFLEX_OPERATOR_TEST_PASSPORT;
const answersFile=process.env.TFLEX_OPERATOR_TEST_ANSWERS;

test('Qwen cannot answer its own questions; a separate operator resumes the actual draft once',
 {skip:!(fixture&&answersFile)},async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'operator-mcp-replay-'));
 const id=path.basename(fixture),folder=path.join(root,'drawing-passports',id);
 await fs.cp(fixture,folder,{recursive:true});
 const supplied=JSON.parse(await fs.readFile(answersFile,'utf8'));
 const answers=supplied.map(row=>({question_id:row.question_id,choice:row.choice}));
 const latest=async()=>{
  const files=(await fs.readdir(folder)).filter(f=>/^revision-\d+\.json$/.test(f)).sort((a,b)=>Number(a.match(/\d+/)[0])-Number(b.match(/\d+/)[0]));
  return JSON.parse(await fs.readFile(path.join(folder,files.at(-1)),'utf8'));
 };
 const before=await latest();
 const journal=JSON.parse(await fs.readFile(path.join(folder,'managed-check-attempts.json'),'utf8'));
 const {draft}=Object.values(journal).find(row=>row.draft);
 const calls=[];
 const server=fileURLToPath(new URL('../mcp/engineer-server.mjs',import.meta.url));
 const open=async mode=>{
  const client=new McpClient(server,{args:['--dsh-vision'],env:{TFLEX_ASSISTANT_DATA:root,TFLEX_BRIDGE_DATA:path.join(root,'no-cad'),
   TFLEX_DISABLE_OPTIONAL_OCR:'1',TFLEX_TEST_READER:mode==='reader'?'1':'0',TFLEX_TEST_OPERATOR:mode==='operator'?'codex':''}});
  calls.push(client);await client.initialize();return client;
 };
 t.after(async()=>{for(const client of calls)client.close();await fs.rm(root,{recursive:true,force:true,maxRetries:4});});
 const read=async(client,action,args={})=>payload(await client.request('tools/call',{name:'tflex_passport_reading',arguments:{action,...args,include_image:false}}));
 let c=await open('reader');
 const initial=await read(c,'resume',{resume_token:before.ocr.managed_reading.token});
 assert.equal(initial.status,'HUMAN_DIMENSION_REQUIRED');
 const refused=await read(c,'answer_dimensions',{...initial.answer_scope,operator_confirmed:true,answers});
 assert.equal(refused.status,'EVALUATION_OPERATOR_REQUIRED');assert.equal((await latest()).revision,before.revision);c.close();
 c=await open('operator');
 const resumed=await read(c,'resume',{resume_token:before.ocr.managed_reading.token});
 const result=await read(c,'answer_dimensions',{...resumed.answer_scope,operator_confirmed:true,answers});
 assert.equal(result.status,'ANSWERS_SAVED');assert.equal(result.recheck?.status,'succeeded');
 assert.equal(result.recheck?.links.length,8);assert(result.recheck.links.every(l=>l.confirmed));
 const after=await latest();assert.equal(after.revision,before.revision+answers.length+1);
 assert.deepEqual(after.ocr.candidates,before.ocr.candidates);
 assert(after.ocr.managed_reading.questions.every(q=>q.resolved&&q.decisions.at(-1)?.actor==='test_operator_codex'&&q.decisions.at(-1).approval_verified===false));
 const repeat=await read(c,'assess',{revision:after.revision,resume_token:after.ocr.managed_reading.token,
  draft_ticket:result.recheck.draft_ticket,draft});
 assert.equal(repeat.revision,after.revision);assert.equal((await latest()).revision,after.revision);
 const commit=await read(c,'commit',{revision:after.revision,resume_token:after.ocr.managed_reading.token,
  draft_ticket:repeat.draft_ticket,draft});
 assert.equal(commit.status,'succeeded');assert.equal(commit.revision,after.revision+1);
 const verified=payload(await c.request('tools/call',{name:'tflex_verify_passport',arguments:{drawing_id:id,revision:commit.revision}}));
 assert.equal(verified.ready_for_construction,false);assert(verified.issues.some(issue=>issue.code==='DIMENSION_BINDING'));
 assert.deepEqual((await latest()).ocr.candidates,before.ocr.candidates);
});
