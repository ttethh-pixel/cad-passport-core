// Compare against annotations recorded before implementation.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const local=file=>read(new URL('../../docs/results/'+file,import.meta.url));

const a=local('chain-ref2011-139.json').reduced;
const b=local('chain-color-ref139.json');
const truth=new Map([
 [a.sha256,{id:2011,rows:a.chain.map(t=>t.ends_px)}],
 [b.reduced_sha256,{id:2010,rows:[
  [[b.reduced.stations[0],b.reduced.total_row],[b.reduced.stations.at(-1),b.reduced.total_row]],
  ...b.reduced.stations.slice(1).map((x,k)=>[[b.reduced.stations[k],b.reduced.part_row],[x,b.reduced.part_row]])
 ]}]
]);
const observations=process.argv.slice(2).map(read);
assert.equal(new Set(observations.map(r=>r.sha256)).size,2);
assert.equal(observations.length,2);
const scored=observations.map(r=>{
 const expected=truth.get(r.sha256);
 assert(expected);
 const result=(r.confirmed?.checks??[]).filter(c=>c.status==='CHAIN_FOR_REVIEW'&&c.view_id===r.view);
 const [check,...extra]=result;
 if(extra.length)throw Error('Competing confirmed chains');
 let matched=0,wrong=0;
 const used=new Set();
 for(const row of check?.chain.rows??[]){
  const matches=expected.rows.map((points,k)=>({points,k})).filter(({points,k})=>!used.has(k)&&
   row.anchors_px.every((p,i)=>Math.hypot(p[0]-points[i][0],p[1]-points[i][1])<=5));
  if(matches.length===1){used.add(matches[0].k);matched++}else wrong++;
 }
 return {...r,id:expected.id,expected:expected.rows.length,matched,wrong,
  passed:matched===expected.rows.length&&wrong===0&&check?.registration?.certainty==='projection_review'};
});
console.log(JSON.stringify({scored,passed:scored.filter(r=>r.passed).length,expected:2},null,2));
