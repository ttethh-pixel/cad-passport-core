import test from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execute} from '../scripts/task10-drawing-acceptance.mjs';

test('task 10 sequences pinned probes and stops on unknown outcome', async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'task10-')); t.after(()=>rm(dir,{recursive:true,force:true}));
  const hash='a'.repeat(64), events=[];
  const options={pid:'123',frame:path.join(dir,'A3.grb'),outputDir:dir,sideSelector:'{"mid_x_mm":228,"mid_y_mm":110,"length_mm":20,"offset_mm":10}'};
  let fail=false, evidenceFailed=false;
  const dependencies={env:{TFLEX_EXPECTED_BRIDGE_SHA256:hash},
    inspectEvidence:async name=>({complete:!evidenceFailed||name!=='bushing'}),
    preflight:async()=>({diagnostic_ready:true,side_selector:{ok:true},hashes:{build:{sha256:hash}}}),
    checkCad:async(pid,digest,expected)=>{events.push('check');assert.equal(pid,123);assert.equal(digest,hash);if(expected)assert.equal(expected,'instance');return {pid,instance_id:'instance'};},
    runChild:async(script,args,env)=>{
      events.push(script); assert.equal(env.TFLEX_EXPECTED_INSTANCE_ID,'instance');assert.equal(env.TFLEX_EXPECTED_BRIDGE_SHA256,hash);
      assert.equal(args[0],'123');
      if(script.includes('shaft')) {const journal=path.join(args[1],'journal.json');await writeFile(journal,JSON.stringify([{connection:{instance_id:'instance'}}]));return {code:0,signal:null,stdout:JSON.stringify({status:'diagnostic_only',reopened:true,sheet_layout_confirmed:true,journal}),stderr:''};}
      if(script.includes('bushing')) return fail?{code:null,signal:'SIGTERM',stdout:'',stderr:'unknown'}:{code:0,signal:null,stdout:JSON.stringify({status:'native_checks_passed',buildInstanceId:'instance',reopenedInstanceId:'instance'}),stderr:''};
      assert.equal(args[1],'123');assert.ok(args.includes('--resize-bore')&&args.includes('--try-width')&&args.includes('--try-end-width'));
      return {code:0,signal:null,stdout:JSON.stringify({status:'native_checks_passed',build:{instance_id:'instance'},reopen:{instance_id:'instance'},width:{status:'created'},end_width:{status:'created'}}),stderr:''};
    }};
  let result=await execute(options,dependencies);
  assert.equal(result.outcome,'diagnostic_checks_passed');assert.equal(result.status,'draft');
  assert.deepEqual(result.steps.map(x=>x.name),['shaft','bushing','plate']);
  assert.equal(JSON.parse(await readFile(result.report_file,'utf8')).outcome,result.outcome);
  assert.equal(events.filter(x=>x==='check').length,7);
  events.length=0; fail=true; result=await execute(options,dependencies);
  assert.equal(result.outcome,'stopped'); assert.equal(result.error,'BUSHING_STOPPED_OR_UNKNOWN');
  assert.equal(result.steps.length,2);assert.ok(!events.some(x=>x.includes('square-plate')));
  events.length=0;fail=false;evidenceFailed=true;result=await execute(options,dependencies);
  assert.equal(result.error,'BUSHING_EVIDENCE_INCOMPLETE');assert.equal(result.steps[1].evidence.complete,false);
  assert.ok(!events.some(x=>x.includes('square-plate')));
});

test('task 10 validates persisted journals and distinct artifacts before advancing', async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'task10-evidence-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const hash='a'.repeat(64),instance='instance';
  const options={pid:'123',frame:path.join(dir,'A3.grb'),outputDir:dir,sideSelector:'{}'};
  async function artifact(directory,name,data){
    await writeFile(path.join(directory,name),data);
    return {file:name,bytes:Buffer.byteLength(data),sha256:createHash('sha256').update(data).digest('hex')};
  }
  const seen=[];
  const deps={env:{TFLEX_EXPECTED_BRIDGE_SHA256:hash},
    preflight:async()=>({diagnostic_ready:true,side_selector:{ok:true},hashes:{build:{sha256:hash}}}),
    checkCad:async()=>({instance_id:instance}),runChild:async(script,args)=>{
      seen.push(script);
      if(!script.includes('shaft'))return {code:null,signal:'SIGTERM',stdout:'',stderr:''};
      const folder=args[1];
      const journal=path.join(folder,'journal.json');
      const rows=[{connection:{instance_id:instance}}];
      for(const [stage,operation,diameter,length] of [
        ['initial','create_shaft_drawing',36,20],
        ['rebuilt','regenerate_shaft_drawing',46,30],
        ['reopened','regenerate_shaft_drawing',46,30]
      ]){
        const operation_id=randomUUID();
        rows.push({request:{id:operation,operation_id}},{result:{status:'succeeded',operation_id,
          measurement:{valid:true,body_count:1,size_mm:[diameter,diameter,length],volume_mm3:Math.PI*diameter**2*length/4},
          drawing_evidence:{dimensions:[{native_type:'CircularDimension',value:diameter},{native_type:'LinearDimension',value:length}]}}});
        rows.push({stage,grb:await artifact(folder,stage+'.grb','GRB fixture '+stage),
          pdf:await artifact(folder,stage+'.pdf','%PDF-1.4 '+stage)});
      }
      if(tamper)await writeFile(path.join(folder,'reopened.pdf'),'%PDF-1.4 changed');
      await writeFile(journal,JSON.stringify(rows));
      return {code:0,signal:null,stdout:JSON.stringify({status:'diagnostic_only',reopened:true,sheet_layout_confirmed:true,journal}),stderr:''};
    }};
  let tamper=false;
  const passed=await execute(options,deps);
  assert.equal(passed.steps[0].evidence.complete,true);
  assert.equal(passed.steps[0].evidence.integrity.status,'verified');
  assert.equal(passed.error,'BUSHING_STOPPED_OR_UNKNOWN');
  tamper=true;seen.length=0;
  const failed=await execute(options,deps);
  assert.equal(failed.error,'SHAFT_EVIDENCE_INCOMPLETE');
  assert.equal(failed.steps[0].evidence.integrity.status,'failed');
  assert.equal(seen.length,1);
});
