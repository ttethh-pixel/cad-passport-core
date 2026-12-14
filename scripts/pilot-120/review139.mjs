// Offline, after all fresh observations. Compare strictly by image digest.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const json=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const output=f=>new URL('../../docs/results/'+f,import.meta.url);
const panel=json(new URL('../pilot-1.10.8/regions.json',import.meta.url));
const variants=json('raster123/manifest.json');
const csv=['run,id,first,next,held,groups,group_s,bulk_s,center_links,requests,held_details,chains,released,contexts,context_s'];
const audit={};
for(const run of ['baseline139','clean139','repeat139','reduced139','jpeg139']){
 const results=audit[run]={};
 for(const job of fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse)){
  const dir=run+'/'+job.index+'/';
  const {id}=panel.find(p=>p.sha256===(variants.find(r=>r.sha256===job.sha)?.original??job.sha));
  const s=json(dir+'interpret_sheet.json'),d=s.dimensions;
  const links=d.links.filter(l=>l.origin==='centers132');
  const requests=d.detail128?.requests??[],held=d.detail132?.held??[],chains=s.views132?.chains??[];
  const q=s.queue132;
  const pages=q?json(dir+'delivery132.json'):null;
  assert.equal(s.ready_for_construction,false);
  assert(!results[id]);results[id]={};
  for(const l of links){
   assert(l.status==='review'&&l.nominal_mm==null);
   assert(d.datums123.some(a=>a.label_id===l.label_id&&a.from==='axis'&&a.to==='axis'));
  }
  if(job.study132==='combined')assert(pages);
  const contexts=pages?.context??[],released=[];
  assert.equal(job.study138,'combined');assert.deepEqual(s.observations133.items,[]);
  if(q){
   const ids=mode=>q.pages.filter(p=>p.mode===mode).flatMap(p=>p.label_ids);
   // Radial leaders remain in the separate original task stream.
   const linear=t=>['step','overall'].includes(t.kind);
   assert.deepEqual(ids('first'),s.reading_tasks.filter(linear).map(t=>t.label_id));
   const previous=({baseline139:'clean138',clean139:'clean138',repeat139:'clean138',reduced139:'reduced138',jpeg139:'jpeg138'})[run];
   if(previous){
    const old=json(previous+'/'+job.index+'/interpret_sheet.json');
    assert.deepEqual(s.reading_tasks,old.reading_tasks);
    assert.notEqual(s.drawing_id,old.drawing_id);
    assert.deepEqual(d.links,old.dimensions.links);
    assert.equal(d.datums123?.length,old.dimensions.datums123?.length);
    const changes=[];
    for(const [k,a] of (d.datums123??[]).entries()){
     const prev=old.dimensions.datums123[k];
     assert.equal(a.label_id,prev.label_id);
     for(const [side,end] of ['from','to'].entries()){
      if(prev[end]===a[end]){assert.deepEqual(a.evidence[side],prev.evidence[side]);continue}
      assert.equal(prev[end],'unknown');
      assert.equal(prev.evidence[side].source,'unverified_support');
      assert(a.status==='review');
      assert.fail('Unexpected datum change without readings');
      if(a[end]==='edge')assert.equal(a.evidence[side].source,'hidden_wall139');
      else {assert.equal(a[end],'axis');assert.equal(a.evidence[side].source,'projected_dashed_pair139')}
      changes.push({label:a.label_id,side,evidence:a.evidence[side]});
     }
    }
    results[id].changes=changes;
    assert.deepEqual(s.roles,old.roles);
    assert.deepEqual(d.ambiguous,old.dimensions.ambiguous.filter(id=>!released.some(x=>x.label_id===id)));
    const before=mode=>old.queue132.pages.filter(p=>p.mode===mode).flatMap(p=>p.label_ids);
    assert.deepEqual(ids('next').sort(),[...before('next'),...released.map(l=>l.label_id)].sort());
    assert.deepEqual(before('held').sort(),[...ids('held'),...released.map(l=>l.label_id)].sort());
    assert.deepEqual(ids('held').sort(),contexts.map(l=>l.label_id).sort());
    for(const x of released){
     const l=d.links.find(l=>l.label_id===x.label_id);
     assert(l?.nominal_mm==null&&l.status==='review'&&!d.ambiguous.includes(x.label_id));
    }
   }
   for(const t of s.reading_tasks.filter(t=>!linear(t))){
    assert.equal(t.kind,'circle_leader');
    assert(json(dir+'crops.json').some(c=>c.label_id===t.label_id));
   }
   assert.deepEqual(ids('held').sort(),d.links.filter(l=>linear(l)&&d.ambiguous.includes(l.label_id)).map(l=>l.label_id).sort());
   for(const k of ['first','next','held'])assert.equal(pages.counts[k],ids(k).length);
  }
  if(d.detail132)for(const r of requests){
    assert(r.review_only&&r.next.request==='SOURCE_DETAIL');
    const b=r.source_box_px;
    for(const t of [r.text_box_px,r.stroke_box_px])assert([0,1].every(i=>b[i]<=t[i]&&b[i]+b[i+2]>=t[i]+t[i+2]));
  }
  assert(chains.every(c=>c.code!=='REVIEW'));
  const {first='',next='',held:pending=''}=pages?.counts??{};
  csv.push([run,id,first,next,pending,pages?.rows.length??'',pages?.paged_s.toFixed(6)??'',pages?.bulk_s.toFixed(6)??'',
    links.length,requests.length,held.length,chains.length,released.length,contexts.length,contexts.reduce((s,v)=>s+v.seconds,0).toFixed(6)].join(','));
  results[id]={...results[id],local136:s.local136,caption137:s.caption137,recovery:s.caption138,chains139:s.chains139,released,contexts:contexts.map(({seconds,...c})=>c),links,requests,held,chains,pages:q?.pages};
 }
}
assert.deepEqual(audit.clean139,audit.repeat139);
fs.writeFileSync(output('review139.json'),JSON.stringify(audit,null,2)+'\n');
fs.writeFileSync(output('delivery139.csv'),csv.join('\n')+'\n');
