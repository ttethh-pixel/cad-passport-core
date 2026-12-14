// Offline only. Run from the pilot workspace after bindings.mjs.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const local=f=>new URL(f,import.meta.url);
const panel=read(local('../pilot-1.10.8/regions.json'));
const truth=read(local('bindings.json'));
const variants=read('raster123/manifest.json');
const lines=fs.readFileSync(local('../../docs/results/intervals130.csv'),'utf8').trim().split(/\r?\n/).slice(1).map(row=>row.split(','));
const out={};
for(const run of 'align130 contour130 focus130 tight130 tips130 clean130 repeat130 reduced130 jpeg130'.split(' ')){
 const hits=out[run]=[];
 for(const job of fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse)){
  const test=variants.find(v=>v.sha256===job.sha);
  const {id}=panel.find(p=>p.sha256===(test?.original??job.sha));
  const scale=[test?.sx??1,test?.sy??1];
  const d=read(run+'/'+job.index+'/interpret_sheet.json').dimensions;
  if(d.alignment129)hits.push({id,alignment:d.alignment129});
  for(const l of d.links){
   if(!l.tips130&&!l.contour130)continue;
   assert.equal(l.nominal_mm,null);
   assert.equal(l.status,l.contour130?'candidate':'review');
   const label=l.label_id;
   if(l.contour130){
    assert(l.witness122.verified);
    hits.push({id,label,previous:l.contour130.previous,verified:l.witness122.ends});
   }
   if(!l.tips130)continue;
   assert(l.tips130.review_only);
   const rows=lines.filter(r=>r[0]===run&&+r[1]===id&&r[4]===label);
   assert.equal(rows.length,1);
   const [,,n,,,error,tol]=rows[0];
   const {ends}=truth[id].find(t=>+t.n===+n);
   function metric(points){
    const q=points.map(p=>p.map((v,i)=>(v+.5)/scale[i]-.5));
    const dist=(i,k)=>Math.hypot(...ends[i].map((v,j)=>v-q[k][j]));
    return +Math.min(...[0,1].map(k=>Math.max(dist(0,k),dist(1,1-k)))).toFixed(4);
   }
   assert.equal(metric(l.anchors),+error);
   hits.push({id,label,n:+n,primary_px:+error,tolerance_px:+tol,hypothesis_px:metric(l.tips130.anchors_px),review:l.tips130});
  }
 }
 console.log(run,hits.map(h=>[h.id,h.label??'views',h.hypothesis_px].join('/')).join(' '));
}
assert.deepEqual(out.clean130,out.repeat130);
fs.writeFileSync(local('../../docs/results/review130.json'),JSON.stringify(out,null,2)+'\n');
