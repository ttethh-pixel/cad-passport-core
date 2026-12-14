import assert from 'node:assert/strict';
import test from 'node:test';
import {checkChainValues140} from '../mcp/vision/chain-values140.mjs';

function fixture(stations=[234,658.5,692,891]){
 const ids=['whole','first','second','third'];
 const rows=ids.map((label_id,i)=>{
  const edge=i?[stations[i-1],stations[i]]:[stations[0],stations.at(-1)];
  const anchors_px=edge.map(x=>[x,i?867:896]);
  return {label_id,anchors_px};
 });
 const proof={status:'CHAIN_FOR_REVIEW',chain:{view_id:'view',direction:'horizontal',
  total_id:ids[0],part_ids:ids.slice(1),stations_px:stations,rows,
  traces:stations.map(x=>({from_px:[x,867],to_px:[x,720]}))}};
 const frames=ids.map((label_id,i)=>({label_id,frame_id:'frame-'+i}));
 const answers=frames.map((f,i)=>({...f,literal:['920','595','45','280'][i]}));
 return {proof,frames,answers};
}

test('retains each literal, source frame, orientation and independently observed bases',()=>{
 const {proof,frames,answers}=fixture();
 const result=checkChainValues140(proof,frames,answers,'mm');
 assert.equal(result.status,'CHAIN_VALUES_FOR_REVIEW');
 assert.equal(result.ready_for_construction,false);
 assert.deepEqual(result.questions,[]);
 assert.deepEqual(result.sum,{matches:true,parts:920,total:920});
 const reading=result.readings[2];
 assert.equal(reading.direction,'horizontal');
 assert.deepEqual(reading.stations_px,[658.5,692]);
 assert.deepEqual(reading.basis_px.map(x=>x.edge_point_px),[[658.5,720],[692,720]]);
 assert.equal(reading.frame_id,frames[2].frame_id);
 assert.equal(reading.value,45);
});

test('missing, unreadable, changed literal syntax, wrong frame and duplicate are local questions',()=>{
 const {proof,frames,answers}=fixture();
 const missing=checkChainValues140(proof,frames,answers.filter(a=>a.label_id!=='second'),'mm');
 assert.equal(missing.status,'CHECK_CHAIN_READINGS');
 assert.equal(missing.readings.length,3);
 assert.equal(missing.sum,undefined);
 assert.equal(missing.questions[0].label_id,'second');
 for(const patch of [{literal:'UNREADABLE'},{literal:null},{literal:'?45'},{literal:'Ø45'},{literal:'45 ±0.1'},{literal:'45 in'}]){
  const result=checkChainValues140(proof,frames,answers.map((a,i)=>i===2?{...a,...patch}:a),'mm');
  assert.equal(result.status,'CHECK_CHAIN_READINGS');
  assert(!result.readings.some(r=>r.label_id==='second'));
 }
 const swapped=answers.map((a,i)=>i===2?{...a,frame_id:frames[3].frame_id}:i===3?{...a,frame_id:frames[2].frame_id}:a);
 assert.deepEqual(checkChainValues140(proof,frames,swapped,'mm').questions.map(q=>q.code),['WRONG_FRAME','WRONG_FRAME']);
 assert.equal(checkChainValues140(proof,frames,[...answers,answers[0]],'mm').questions[0].code,'DUPLICATE_READING');
 const repeatedFrame=frames.map((f,i)=>i===2?{...f,frame_id:frames[3].frame_id}:f);
 assert.deepEqual(checkChainValues140(proof,repeatedFrame,answers,'mm').questions.map(q=>q.code),['CHECK_FRAME','CHECK_FRAME']);
});

test('wrong neighboring number fails sum, and compensating wrong numbers fail proportions',()=>{
 const {proof,frames,answers}=fixture();
 const bad=answers.map((row,i)=>i===2?{...row,literal:'38'}:row);
 assert.equal(checkChainValues140(proof,frames,bad,'mm').status,'CHECK_CHAIN_SUM');
 bad[1]={...bad[1],literal:'602'};
 const result=checkChainValues140(proof,frames,bad,'mm');
 assert.equal(result.status,'CHECK_CHAIN_PROPORTIONS');
 assert(result.sum.matches);
 assert(result.questions.some(q=>q.label_id==='second'&&q.code==='CHECK_PROPORTIONS'));
 assert(!result.ready_for_construction);
});

test('only checked geometry and an explicit supported unit allow decimal literal review',()=>{
 const {proof,frames,answers}=fixture([12,32,52,72]);
 const decimals=answers.map((a,i)=>({...a,literal:i?'0,10 in':'0.30 in'}));
 const result=checkChainValues140(proof,frames,decimals,'in');
 assert.equal(result.status,'CHAIN_VALUES_FOR_REVIEW');
 assert.deepEqual(result.sum,{matches:true,parts:.3,total:.3});
 assert.equal(checkChainValues140(proof,frames,decimals,null).status,'CHECK_CHAIN_UNIT');
 assert.equal(checkChainValues140({...proof,status:'READ_CAPTION'},frames,decimals,'in').status,'CHECK_CHAIN_GEOMETRY');
 proof.chain.traces[1].to_px=[84,720];
 assert.equal(checkChainValues140(proof,frames,decimals,'in').status,'CHECK_CHAIN_GEOMETRY');
});
