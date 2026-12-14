import assert from 'node:assert/strict';
import test from 'node:test';
import {designChainCad141} from '../mcp/vision/chain-cad-plan141.mjs';

function fixture(){
 const total=[0,10],left=[0,4],right=[4,10];
 const rows=[['a','total',10,total],['b','part',4,left],['c','part',6,right]];
 return {source:'a'.repeat(64),view:'front',checked:{status:'CHAIN_VALUES_FOR_REVIEW',review_only:true,
  ready_for_construction:false,sum:{matches:true,parts:10,total:10},questions:[],
  unit_evidence:{unit:'mm',frame_id:'unit'},readings:rows.map(([label_id,kind,value,stations_px])=>
   ({label_id,kind,value,stations_px,unit:'mm',frame_id:label_id,view_id:'front',direction:'horizontal',
    basis_px:stations_px.map(x=>({station_px:x,edge_point_px:[x,0]})),
    anchors_px:stations_px.map(x=>[x,13])}))},
  frames:[...rows.map(([label_id])=>({frame_id:label_id,label_id,purpose:'chain_value140',sha256:'b'.repeat(64)})),
   {frame_id:'unit',purpose:'chain_unit140',sha256:'c'.repeat(64)}]};
}

test('uses independent part parameters and their cumulative station expressions',()=>{
 const draft=designChainCad141(fixture());
 assert.deepEqual(draft.stations.map(s=>[s.offset_mm,s.expression]),[
  [0,'0'],[4,'CHAIN_PART_1'],[10,'CHAIN_PART_1+CHAIN_PART_2']]);
 assert.deepEqual(draft.dimensions.map(d=>[d.from_id,d.to_id,d.value_mm]),[
  ['station-0','station-2',10],['station-0','station-1',4],['station-1','station-2',6]]);
 assert.equal(draft.ready_for_construction,false);
});

test('rejects broken proof, provenance, reversed station and mismatching physical junction',()=>{
 for(const [modify,error] of [
  [r=>{r.checked.ready_for_construction=true},/EVIDENCE/],
  [r=>{r.frames[0].label_id='c'},/FRAME/],
  [r=>{for(const row of r.checked.readings)row.direction='vertical'},/DIRECTION/],
  [r=>{r.checked.readings[0].stations_px=[10,0]},/BASIS/],
  [r=>{r.checked.readings[2].basis_px[0].edge_point_px[1]++},/JUNCTION/],
  [r=>{r.checked.readings[1].value=5},/SUM/]
 ]){
  const r=fixture();
  modify(r);
  assert.throws(()=>designChainCad141(r),error);
 }
});
