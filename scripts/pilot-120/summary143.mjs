import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [before,after]=process.argv.slice(2);
assert(before&&after,'node summary143.mjs fresh-baseline fresh-candidate');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const plan=read(new URL('../pilot-1.10.8/regions.json',import.meta.url));
const orders={
  clean:[3001,2011,1003,1022,1038,1007,1029,1055,2004,1053,2006],
  transfer:[1012,1020,1025,1052]
};
const knownStages=['prepare_drawing_passport','detect_labels','start_analysis','interpret_sheet','crops'];
const candidates=['supports143','bores143','features143'];
const report={};
const avg=items=>+(items.reduce((a,b)=>a+b,0)/items.length).toFixed(6);
function observations(root,series){
  const base=path.join(root,series);
  return fs.readFileSync(path.join(base,'jobs.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse).map(job=>{
    const dir=path.join(base,String(job.index));
    const sheet=read(path.join(dir,'interpret_sheet.json'));
    const prep=read(path.join(dir,'prepare_drawing_passport.json'));
    const inputs=fs.readdirSync(dir).filter(file=>/^source\./.test(file));
    assert.equal(inputs.length,1);
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(dir,inputs[0]))).digest('hex'),job.sha);
    assert.equal(prep.source.sha256,job.sha);
    assert.equal(prep.package_lookup,'SKIPPED_BY_REQUEST');
    assert.equal(sheet.ready_for_construction,false);
    assert.deepEqual(sheet.observations133.items,[]);
    return {job,sheet};
  });
}
for(const series of ['clean','reduced','jpeg','transfer']){
  const a=observations(before,series),b=observations(after,series);
  const ids=orders[series]??orders.clean;
  assert.equal(a.length,ids.length);
  assert.equal(b.length,ids.length);
  const byHash=new Map(a.map(row=>[row.job.sha,row]));
  const byIndex=new Map(a.map(row=>[row.job.index,row.job.sha]));
  assert.equal(byHash.size,ids.length);
  const rows=[];
  for(const {job,sheet} of b){
    const baseline=byHash.get(job.sha);
    assert(baseline && byIndex.get(job.index)===job.sha);
    assert.notEqual(sheet.drawing_id,baseline.sheet.drawing_id);
    const id=ids[job.index-1];
    if(series==='clean')assert.equal(job.sha,plan.find(row=>row.id===id)?.sha256);
    assert.equal(job.study143,'combined');
    assert.deepEqual(sheet.dimensions.links,baseline.sheet.dimensions.links);
    assert.deepEqual(sheet.reading_tasks,baseline.sheet.reading_tasks);
    const added=[];
    for(const datum of sheet.dimensions.datums123??[]){
      const original=baseline.sheet.dimensions.datums123.find(row=>row.label_id===datum.label_id);
      assert(original);
      for(const [i,evidence] of datum.evidence.entries()){
        if(evidence.source?.endsWith('143')){
          assert.equal(original.evidence[i].kind,'unknown');
          assert.equal(evidence.kind,'outer');
          added.push({label_id:datum.label_id,side:i+1,source:evidence.source,support_px:evidence.support_px,
            corroboration:evidence.corroboration});
        }else assert.deepEqual(evidence,original.evidence[i]);
      }
    }
    rows.push({id,sha256:job.sha,added_supports:added,bores:sheet.bores143,
      raised:sheet.raised_features143,base_seconds:baseline.job.total_s,candidate_seconds:job.total_s});
  }
  const timing=items=>{
    const total=items.map(row=>row.job.total_s).sort((x,y)=>x-y);
    return {stages_s:Object.fromEntries(knownStages.map(k=>[k,avg(items.map(row=>row.job.seconds[k]))])),
      mean_s:avg(total),median_s:avg(total.slice(Math.floor((total.length-1)/2),Math.floor(total.length/2)+1)),
      max_s:total.at(-1)};
  };
  const timings_ms=Object.fromEntries(candidates.map(k=>[k,avg(b.map(row=>row.sheet.timings_ms[k]))]));
  assert(Object.values(timings_ms).every(Number.isFinite));
  report[series]={base:timing(a),candidate:timing(b),candidate_added_stages_ms:timings_ms,rows};
}
console.log(JSON.stringify(report,null,2));
