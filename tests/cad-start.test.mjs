import assert from 'node:assert/strict';
import test from 'node:test';
import {cadStarter,selectCadInstance} from '../mcp/cad-start.mjs';

test('CAD start reuses a ready instance and requires a choice among multiple',async()=>{
  assert.throws(()=>selectCadInstance([{pid:11},{pid:12}]),/CAD_INSTANCE_CHOICE_REQUIRED/);
  const start=cadStarter(async()=>({instances:[{pid:23}]}),{
    listProcesses:async()=>assert.fail('already connected'),
    launch:async()=>assert.fail('do not open another instance')
  });
  assert.deepEqual(await start(),{pid:23,launched:false});
});

test('CAD start waits for the bridge of the process it launches',async()=>{
  let checks=0,launches=0;
  const start=cadStarter(async pid=>({instances:pid===93&&++checks===2?[{pid}]:[]}),{
    platform:'win32',listProcesses:async()=>[],launch:async()=>{launches++;return 93;},wait:async()=>{},
    waitMs:10,interval:5
  });
  assert.deepEqual(await Promise.all([start(),start()]),[{pid:93,launched:true},{pid:93,launched:true}]);
  assert.equal(launches,1);
  await assert.rejects(start(12),/CAD_INSTANCE_NOT_AVAILABLE/);
});

test('CAD start does not launch a second process while an existing bridge is unavailable',async()=>{
  const start=cadStarter(async()=>({instances:[]}),{platform:'win32',listProcesses:async()=>[42],
    launch:async()=>assert.fail('process is already open'),wait:async()=>{},waitMs:0});
  await assert.rejects(start(),/CAD_BRIDGE_TIMEOUT/);
});
