import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {jobs} from '../mcp/assembly/jobs.mjs';
import {createIO} from '../mcp/pdm/io.mjs';

const root=process.env.TFLEX_PDM_TEST_ROOT;
test('Jobs: trial consent, isolated document, measured save, restart and timeout',{skip:!root},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'проверка пресса '));
  const source=createIO({root,cache:join(dir,'cache'),output:join(dir,'output')});
  const io={...source,list:async()=>(await source.list()).filter(p=>!/(00\.00\.06 Ось|Ручной пресс СБ)\.(grb|step|png)$/i.test(p))};
  const cfg={io,experimental:true},calls=[];
  let timeout=false;
  const deps={
    async run(a){
      calls.push(a.id);
      if(timeout)throw Error('timeout');
      if(a.id==='save_document')await writeFile(a.args.path,'simulated',{flag:'wx'});
      return {status:'succeeded',context:{document:{document_id:'empty',revision:1}}};
    },
    async execute(a,p){
      calls.push('execute');
      return {status:'succeeded',document:{document_id:a.document_id,revision:2},
        measurement:{...p.data.expected,valid:true,body_count:p.data.expected_bodies}};
    },
    async status(){return {status:'running'};}
  };
  const j=jobs(deps),chat_id='test',active=()=>true;
  const begin=async()=>{
    const r=await j.start(io,{chat_id},{product:'Ручной пресс'});
    assert.deepEqual(r.proposal.codes,['D110']);
    return {chat_id,assembly_job_id:r.assembly_job_id,proposal_id:r.proposal_id,user_request:'Разрешаю пробное построение'};
  };
  const a=await begin();
  const resume=(args,runner=j)=>runner.resume(cfg,args,'recover',active);
  assert.equal((await resume({...a,user_request:'да'})).reason,'EXPLICIT_TRIAL_REQUIRED');
  assert.equal((await resume({...a,chat_id:'other'})).reason,'CHAT_MISMATCH');
  assert.deepEqual(calls,[]);
  const saved=await resume(a);
  assert.equal(saved.results.D110.saved,true,JSON.stringify(saved.results));
  assert.deepEqual(calls,['create_document','execute','save_document']);
  assert.equal((await resume(a)).reason,'STALE_PROPOSAL');
  assert.equal((await resume(a,jobs(deps))).reason,'RECONFIRM_SESSION');
  timeout=true;
  const b=await begin();
  assert.equal((await resume(b)).status,'outcome_unknown');
  assert.equal((await resume(b,jobs(deps))).reason,'OUTCOME_UNKNOWN');
  assert.equal(calls.length,4);
});
