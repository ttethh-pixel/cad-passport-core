import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {inspectAssembly} from '../mcp/assembly/native.mjs';
import {describeOperation} from '../mcp/catalog.mjs';

const request={
  document_id:'bound',expected_revision:3,
  items:[
    {row:1,code:'a',stem:'Винт',qty:2,occurrences:[{id:'a-1',label:'Винт М6×25'},{id:'a-2',label:'Винт М6×16'}]},
    {row:2,code:'b',stem:'Рукоятка',qty:1}
  ]
};
const fragment=(id,name,overrides={})=>({
  type:'Fragment3D',top_level:true,name,
  ref:{kind:'operation',id,document_id:'bound',revision:3},...overrides
});
const context=(operations,doc={})=>({
  status:'succeeded',document:{document_id:'bound',revision:3,active:true,...doc},
  operations,lcss:[{name:'Рабочая ЛСК'}]
});

test('assembly inspection reads only bound operations; labels cannot prove links or poses',async()=>{
  const result=await inspectAssembly(request,{post:async args=>{
    assert.deepEqual(args,{action:'context'});
    return context([fragment(1,'Винт М6×16'),fragment(2,'вИНт М6×25'),fragment(3,'Рукоятка.grb'),
      fragment(4,'Рукоятка',{type:'Cylinder'}),fragment(5,'Винт',{top_level:false}),
      fragment(6,'D:\\private\\Винт.grb')]);
  }});
  assert.equal(result.status,'partial');
  assert.equal(result.cad_changed,false);
  assert.equal(result.verified,false);
  assert.equal(result.evidence.top_level_fragment_operations,4);
  assert.equal(result.evidence.unmatched_names,1);
  assert.equal(result.evidence.lcs_count,1);
  assert.equal(result.evidence.rows[1].name_matches,1);
  assert.deepEqual(result.evidence.rows[0].occurrence_hints,['a-2','a-1']);
  assert.equal(JSON.stringify(result).includes('private'),false);
  for(const row of result.evidence.rows){
    assert.equal(row.actual,null);
    assert.equal(row.link_state,'unknown');
    assert.equal(row.verification,'name_only');
  }
});

test('lookalikes and repeated occurrences never collapse two BOM rows',async()=>{
  const ask={...request,items:[...request.items,{row:3,code:'c',stem:'Рукоятка',qty:1}]};
  const {evidence}=await inspectAssembly(ask,{post:async()=>context([
    fragment(2,'Винт М6×25'),fragment(3,'Винт М6×25'),fragment(4,'Рукоятка')])});
  assert.equal(evidence.rows[0].verification,'possible_duplicate');
  assert.equal(evidence.ambiguous_names,1);
  assert.equal(evidence.rows[1].name_matches,0);
  assert.equal(evidence.rows[2].name_matches,0);
});

test('no read against an implicit document; stale and inactive documents do not expose their trees',async()=>{
  let reads=0;
  const result=await inspectAssembly({},{post:async()=>reads++});
  assert.equal(result.code,'DOCUMENT_REQUIRED');
  assert.equal(reads,0);
  for(const doc of [{active:false},{document_id:'changed'},{revision:4}]){
    const r=await inspectAssembly(request,{post:async()=>context([fragment(1,'Винт')],doc)});
    assert.equal(r.code,'REVISION_MISMATCH');
    assert.equal(r.evidence,undefined);
  }
  for(const ops of [[fragment(1,'Винт',{ref:null})],[fragment(1,'Винт'),fragment(1,'Винт')]]){
    const r=await inspectAssembly(request,{post:async()=>context(ops)});
    assert.equal(r.code,'STALE_REFERENCE');
  }
  const unavailable=await inspectAssembly(request,{post:async()=>{throw Error('private path');}});
  assert.equal(unavailable.code,'CAD_CONTEXT_UNAVAILABLE');
  assert.ok(!JSON.stringify(unavailable).includes('private'));
});

test('no engineering insert or relink in this bridge; avoid legacy command dispatch',async()=>{
  let calls=0;
  for(const action of ['insert','relink']){
    const result=await inspectAssembly({...request,action},{post:async()=>calls++});
    assert.equal(result.code,'UNSUPPORTED_OPERATION');
    assert.equal(result.cad_changed,false);
    assert.equal(result.retry_allowed,false);
  }
  assert.equal(calls,0);
  for(const id of ['insert_fragment','insert_fragment_at_lcs','tflex_insert_fragment','tflex_insert_fragment_at_lcs'])
    assert.throws(()=>describeOperation(id),/UNKNOWN_OPERATION/);
});

test('after timeout read journal first, never retry and never infer installation from name',async()=>{
  const operation_id=randomUUID();
  const ask={...request,action:'reconcile',operation_id};
  let calls=[];
  const post=async args=>{calls.push(args);return context([fragment(1,'Рукоятка')]);};
  for(const record of [{status:'running'},{status:'outcome_unknown'},{status:'not_found'},
    {status:'succeeded',document_id:'other'},{status:'succeeded',operation_id:randomUUID()}]){
    const r=await inspectAssembly(ask,{post,status:async()=>({document_id:'bound',operation_id,...record})});
    assert.equal(r.retry_allowed,false);
    assert.equal(r.status,'outcome_unknown');
  }
  assert.equal(calls.length,0);
  const result=await inspectAssembly(ask,{post,status:async id=>{
    assert.equal(id,operation_id);
    return {operation:{operation_id:id,status:'succeeded',document_before:{document_id:'bound'}}};
  }});
  assert.deepEqual(calls,[{action:'context'}]);
  assert.equal(result.status,'outcome_unknown');
  assert.equal(result.journal.status,'succeeded');
  assert.equal(result.evidence.rows[1].actual,null);
  assert.equal(result.cad_changed,null);
  assert.equal(result.retry_allowed,false);
  assert.equal(result.verified,false);
});
