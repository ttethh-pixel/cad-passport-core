// Offline selection from a measured baseline only. Candidate observations cannot affect membership.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const key=r=>JSON.stringify([r.id,r.n,r.side,r.expected]);
const ok=r=>r.expected===r.actual;
const read=f=>{
 const [header,...lines]=fs.readFileSync(f,'utf8').trim().split(/\r?\n/);
 const fields=header.split(',');
 return lines.map(l=>{
  const values=l.split(',');assert.equal(values.length,fields.length);
  return Object.fromEntries(fields.map((k,i)=>[k,values[i]]));
 });
};
export function choose(rows,costs,kind){
 const targets=new Map(),choices=[];
 for(const [id,seconds] of costs){
  assert(Number.isFinite(seconds)&&seconds>=0);
  const relevant=rows.filter(r=>r.id===id&&(!kind||r.expected===kind));
  if(!relevant.length)continue;
  let mask=0n;
  for(const r of relevant.filter(r=>!ok(r))){
   const reason=r.expected+'/'+r.source;
   if(!targets.has(reason))targets.set(reason,1n<<BigInt(targets.size));
   mask|=targets.get(reason);
  }
  choices.push({id,mask,seconds});
 }
 const states=new Map([[0n,{ids:[],seconds:0}]]);
 for(const {id,mask,seconds} of choices){
  if(!mask)continue;
  for(const [seen,p] of [...states]){
   const next=seen|mask,old=states.get(next),cost=p.seconds+seconds;
   if(!old||p.ids.length+1<old.ids.length||p.ids.length+1===old.ids.length&&cost<old.seconds)
    states.set(next,{ids:[...p.ids,id],seconds:cost});
  }
 }
 const selection=states.get((1n<<BigInt(targets.size))-1n);
 const control=choices.filter(c=>!c.mask).sort((a,b)=>a.seconds-b.seconds)[0];
 return {...selection,control:control?.id??null,seconds:selection.seconds+(control?.seconds??0),reasons:[...targets.keys()]};
}

export function changes(before,after,ids){
 const index=new Map(before.map(r=>[key(r),r]));
 assert.equal(index.size,before.length);
 const changes=[];
 for(const row of after){
  const k=key(row),prev=index.get(k);assert(prev);index.delete(k);
  if(prev.actual===row.actual)continue;
  changes.push({id:row.id,n:row.n,side:row.side,expected:row.expected,from:prev.actual,to:row.actual,
   result:ok(row)?'gain':ok(prev)?'loss':'changed_error',covered:ids.includes(row.id)});
 }
 assert.equal(index.size,0);
 const count=(type,visible=false)=>changes.filter(c=>c.result===type&&(!visible||c.covered)).length;
 return {loss:count('loss'),loss_seen:count('loss',true),gain:count('gain'),gain_seen:count('gain',true),changes};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [scores,ends,base,...variants]=process.argv.slice(2);
 const costs=new Map(read(scores).filter(r=>r.run===base).map(r=>[r.id,Number(r.total_s)]));
 const audit=read(ends),rows=audit.filter(r=>r.run===base);
 assert(rows.length&&rows.every(r=>costs.has(r.id)));
 const result={base};
 for(const kind of ['edge','outer','axis',null]){
  const plan=choose(rows,costs,kind);
  const group=run=>audit.filter(r=>r.run===run&&(!kind||r.expected===kind));
  const compare=variants.map(run=>[run,changes(group(base),group(run),[...plan.ids,plan.control])]);
  result[kind??'all']={...plan,compare:Object.fromEntries(compare)};
 }
 console.log(JSON.stringify(result,null,2));
}
