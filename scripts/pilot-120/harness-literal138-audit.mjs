import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [crop,context,model,...extra]=process.argv.slice(2);
assert(crop&&context&&model&&extra.length===0);
function observation(role,dir){
 const read=file=>fs.readFileSync(path.join(dir,file));
 const log=read('events.jsonl').toString('utf8').replace(/^\uFEFF/,'').trim();
 const events=log.split(/\r?\n/).map(JSON.parse);
 const started=events.find(e=>e.type==='session'),finished=events.at(-1);
 assert.equal(finished.type,'final');
 assert.equal(finished.sessionId,started.sessionId);
 assert.equal(finished.reason.kind,'completed');
 const answer=JSON.parse(finished.text.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
 assert.deepEqual(Object.keys(answer),['literal']);
 assert(typeof answer.literal==='string'&&answer.literal.length&&answer.literal.length<=100);
 const reads=events.filter(e=>e.type==='tool_call');
 assert(reads.every(e=>e.tool==='glob'?e.input.pattern==='input.png'&&e.input.path===undefined:['read','read_image'].includes(e.tool)&&typeof e.input.file_path==='string'&&path.resolve(dir,e.input.file_path)===path.resolve(dir,'input.png')));
 const imageRead=reads.filter(e=>e.tool==='read_image'&&events.some(r=>r.type==='tool_result'&&r.callId===e.callId&&r.status==='completed'));
 assert.equal(imageRead.length,1);
 return {
  role,session_id:started.sessionId,literal:answer.literal,image_sha256:createHash('sha256').update(read('input.png')).digest('hex'),
  events_sha256:createHash('sha256').update(read('events.jsonl')).digest('hex'),
  successful_tool:imageRead[0].tool
 };
}
const observations=[observation('crop',crop),observation('context',context)];
assert.notEqual(observations[0].session_id,observations[1].session_id);
assert.notEqual(observations[0].image_sha256,observations[1].image_sha256);
console.log(JSON.stringify({
 harness:'headless',model,observations,literals_agree:observations[0].literal===observations[1].literal
},null,2));
