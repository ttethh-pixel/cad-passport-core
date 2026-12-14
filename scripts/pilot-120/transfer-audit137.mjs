// Score only after MCP has completed. Match distinct captions, roles and both endpoints.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const local=f=>read(new URL(f,import.meta.url));
const panel=local('../pilot-1.10.8/regions.json');
const all=local('bindings.json'),texts=local('text.json');
const reports=process.argv.slice(2).map(read);
const originals=reports.filter(r=>r.arm==='original');
assert.equal(originals.length,2);
assert.notEqual(originals[0].drawing_id,originals[1].drawing_id);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function overlap(box,other){
 const [x,y,w,h]=box,[a,b,u,v]=other;
 return u*v<=4*w*h&&Math.max(0,Math.min(a+u,x+w)-Math.max(a,x))*
  Math.max(0,Math.min(b+v,y+h)-Math.max(b,y))>=.9*w*h;
}
for(const r of originals){
 const ref=panel.find(p=>p.sha256===r.sha256);
 assert(ref);
 const seen=new Set();
 r.matches=r.links.map(l=>{
   assert(l.axis==='X'&&l.nominal_mm===null);
   const role=r.roles.find(v=>v.id===l.view_id)?.role;
   const hits=all[ref.id].filter(t=>!t.diameter&&t.kind===l.kind&&t.view===role&&overlap(texts[ref.id][t.n-1].box,l.box)&&
    [0,1].some(i=>distance(t.ends[0],l.anchors[i])<=5&&distance(t.ends[1],l.anchors[1-i])<=5));
   assert.equal(hits.length,1);
   assert(!seen.has(hits[0].n));
   seen.add(hits[0].n);
   return {annotation:hits[0].n,label_id:l.label_id};
 });
 assert.equal(seen.size,2);
}
assert.deepEqual(originals[0].matches,originals[1].matches);
console.log(JSON.stringify({mode:'manual_caption_only',reports},null,2));
