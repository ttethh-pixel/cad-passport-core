import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [model,...dirs]=process.argv.slice(2);
assert(model&&dirs.length);
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const observations=dirs.map(dir=>{
 const read=file=>fs.readFileSync(path.join(dir,file));
 const bytes=read('events.jsonl');
 const events=bytes.toString('utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/).map(JSON.parse);
 const started=events.find(e=>e.type==='session'),finished=events.at(-1);
 assert(started?.sessionId);
 assert.equal(finished.type,'final');
 assert.equal(finished.sessionId,started.sessionId);
 assert.equal(finished.reason.kind,'completed');
 const answer=JSON.parse(finished.text.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
 assert.deepEqual(Object.keys(answer),['literal']);
 assert(typeof answer.literal==='string'&&answer.literal.trim().length&&answer.literal.length<=100);
 const reads=events.filter(e=>e.type==='tool_call');
 const expected=path.resolve(dir,'input.png');
 assert(reads.every(e=>e.tool==='glob'?
  e.input.pattern==='input.png'&&(e.input.path===undefined||path.resolve(dir,e.input.path)===path.resolve(dir)):
  ['read','read_image'].includes(e.tool)&&typeof e.input.file_path==='string'&&path.resolve(dir,e.input.file_path)===expected));
 const imageReads=reads.filter(e=>e.tool==='read_image'&&events.some(r=>r.type==='tool_result'&&r.callId===e.callId&&r.status==='completed'));
 assert.equal(imageReads.length,1);
 return {
  role:path.basename(path.resolve(dir)),session_id:started.sessionId,literal:answer.literal,
  image_sha256:sha256(read('input.png')),events_sha256:sha256(bytes),successful_tool:'read_image'
 };
});
assert.equal(new Set(observations.map(o=>o.session_id)).size,observations.length);
console.log(JSON.stringify({harness:'headless',model,observations},null,2));
