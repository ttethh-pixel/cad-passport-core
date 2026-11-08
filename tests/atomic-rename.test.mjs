import test from 'node:test';
import assert from 'node:assert/strict';
import {renameWithRetry} from '../scripts/atomic-rename.mjs';
test('transient Windows sharing errors retry only identical rename arguments',async()=>{
 const calls=[],delays=[];
 await renameWithRetry('durable-intent.tmp','state.json',{renameFile:async(...args)=>{calls.push(args);if(calls.length<4)throw Object.assign(Error('sharing lock'),{code:['EPERM','EBUSY','EACCES'][calls.length-1]});},wait:async ms=>delays.push(ms)});
 assert.equal(calls.length,4);for(const args of calls)assert.deepEqual(args,['durable-intent.tmp','state.json']);assert.deepEqual(delays,[25,50,100]);
});
test('permanent errors and exhausted sharing retries propagate unchanged',async()=>{
 const missing=Object.assign(Error('missing'),{code:'ENOENT'});let calls=0;
 await assert.rejects(renameWithRetry('a','b',{renameFile:async()=>{calls++;throw missing;},wait:async()=>assert.fail('must not wait')}),e=>e===missing);assert.equal(calls,1);
 const locked=Object.assign(Error('locked'),{code:'EPERM'});calls=0;
 await assert.rejects(renameWithRetry('a','b',{renameFile:async()=>{calls++;throw locked;},wait:async()=>{},delays:[1,2]}),e=>e===locked);assert.equal(calls,3);
});
