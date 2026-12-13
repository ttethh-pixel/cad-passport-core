// Verify preservation of identities and report all changes in view boxes.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const [base,next]=process.argv.slice(2);
const rows=dir=>fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
const frames=(dir,j)=>JSON.parse(fs.readFileSync(dir+'/'+j.index+'/crops.json')).map(x=>[x.label_id,x.box]);
const panel=JSON.parse(fs.readFileSync(new URL('../pilot-1.10.8/regions.json',import.meta.url)));
const scores=fs.readFileSync(process.argv[4],'utf8').trim().split(/\r?\n/);
const keys=scores.shift().split(',');
const matches=new Map(scores.map(line=>{
 const row=line.split(',');
 return [row[0]+'/'+row[1],row[keys.indexOf('matched')]];
}));
console.log('id,retained,added,view_deltas_xywh');
for(const {id,sha256} of panel){
 const get=dir=>{
  const jobs=rows(dir).filter(j=>j.sha===sha256);
  assert.equal(jobs.length,1);
  return jobs[0];
 };
 const a=get(base),b=get(next);
 const drawing=(dir,j)=>JSON.parse(fs.readFileSync(dir+'/'+j.index+'/interpret_sheet.json')).drawing_id;
 assert.notEqual(drawing(base,a),drawing(next,b));
 assert.deepEqual(frames(base,a),frames(next,b));
 assert.deepEqual(a.roles,b.roles);
 assert.equal(a.views.length,b.views.length);
 const diffs=b.views.map((v,k)=>v.map((x,i)=>x-a.views[k][i]));
 const targets=d=>matches.get(d+'/'+id).split('|').filter(Boolean);
 const old=targets(base),now=targets(next);
 assert(old.every(t=>now.includes(t)));
 console.log([id,old.length,now.length-old.length,diffs.map(x=>x.join('/')).join('|')].join(','));
}
