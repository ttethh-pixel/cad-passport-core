// Offline comparison only. Retain every identity, not only the totals.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const [scores,ends,...pairs]=process.argv.slice(2);
const csv=f=>{
 const [h,...rows]=fs.readFileSync(f,'utf8').trim().split(/\r?\n/);
 const keys=h.split(',');
 return rows.map(s=>{
   const values=s.split(',');assert.equal(keys.length,values.length);
   return Object.fromEntries(keys.map((k,i)=>[k,values[i]]));
 });
};
const stats=csv(scores),audit=csv(ends);
console.log('before,after,metric,expected,kept,gained,lost,wrong,unresolved');
for(const pair of pairs){
 const [a,b]=pair.split('/');
 for(const metric of ['link','axis','outer','edge']){
   const map=d=>{
     const rows=stats.filter(r=>r.run===d);
     assert.equal(new Set(rows.map(r=>r.id)).size,11);
     if(metric==='link'){
       const keys=rows.flatMap(r=>r.matched.split('|').filter(Boolean).map(n=>r.id+'-'+n));
       assert.equal(keys.length,new Set(keys).size);
       return {hits:new Set(keys),wrong:rows.reduce((n,r)=>n+Number(r.fp),0),expected:126};
     }
     const group=audit.filter(r=>r.run===d&&r.expected===metric);
     const hits=new Set(group.filter(r=>r.actual===metric).map(r=>[r.id,r.n,r.side].join('-')));
     return {hits,wrong:group.filter(r=>r.actual!==metric&&r.actual!=='unknown').length,expected:group.length};
   };
   const x=map(a),y=map(b);
   const kept=[...x.hits].filter(k=>y.hits.has(k)).length;
   assert.equal(x.expected,y.expected);
   console.log([a,b,metric,y.expected,kept,y.hits.size-kept,x.hits.size-kept,y.wrong,
     y.expected-y.hits.size-(metric==='link'?0:y.wrong)].join(','));
 }
}
