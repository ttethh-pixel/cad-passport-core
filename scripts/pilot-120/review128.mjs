// Compare locations only after the MCP processes exit. No predictions are fed back.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {joint128} from '../../mcp/vision/joint128.mjs';
const file=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const get=p=>file(new URL(p,import.meta.url));
const panel=get('../pilot-1.10.8/regions.json'),manifest=get('../../docs/results/manifest123.json');
const truth=get('bindings.json'),texts=get('text.json');
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const summary=[];
for(const run of process.argv.slice(2)){
 const jobs=fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
 const rows=[];
 for(const job of jobs){
   const path=run+'/'+job.index+'/';
   const sheet=file(path+'interpret_sheet.json'),d=sheet.dimensions;
   const v=manifest.find(v=>v.sha256===job.sha);
   const id=panel.find(p=>p.sha256===(v?.original??job.sha)).id;
   const xy=(p)=>p.map((x,i)=>(x+.5)/(i?v?.sy??1:v?.sx??1)-.5);
   const targets=truth[id].filter(t=>!t.diameter);
   const tiny=targets.filter(t=>dist(...t.ends)<=2);
   const candidates=[];
   for(const l of d.links.filter(l=>l.origin==='opposing128'||l.check128)){
     const norm=l.anchors.map(xy);
     const matched=targets.filter(t=>t.kind===l.kind&&sheet.roles.views.find(v=>v.id===l.view_id)?.role===t.view)
       .map(t=>({n:t.n,span:dist(...t.ends),error:Math.min(...[0,1].map(k=>Math.max(...norm.map((p,i)=>dist(p,t.ends[i^k])))))}))
       .filter(t=>t.error<=5);
     assert.equal(matched.length,1);
     const best=matched[0];
     const frame=file(path+'crops.json').find(f=>f.label_id===l.label_id);
     const [x,y,w,h]=texts[id][best.n-1].box;
     const [a,b,c,e]=frame.crop.map((n,i)=>n/(i%2?v?.sy??1:v?.sx??1));
     const overlap=Math.max(0,Math.min(a+c,x+w)-Math.max(a,x))*Math.max(0,Math.min(b+e,y+h)-Math.max(b,y));
     const caption_ok=overlap>=.90*w*h&&c*e<=4*w*h;
     candidates.push({label:l.label_id,origin:l.origin,...best,caption_ok,strict:caption_ok&&best.error<=Math.min(5,.10*best.span),
       ambiguous:d.ambiguous.includes(l.label_id),decision:l.status,trace:l.check128});
   }
   const before=d.detail128?.requests??[];
   const simulated=!['guarded','joint'].includes(job.study128);
   if(simulated)joint128(d);
   const held=d.joint128?.held??[];
   const details=[...before,...(!simulated?held:[])].map(r=>{
     const p=xy(r.focus_px);
     const near=tiny.filter(t=>t.ends.every(pt=>dist(pt,p)<=5));
     return {...r,near:near.map(t=>t.n),joint:held.find(x=>x.label_id===r.label_id)?.joint};
   });
   rows.push({id,simulated_joint_filter:simulated,tiny:tiny.map(t=>t.n),candidates,details});
 }
 summary.push({run,rows});
}
console.log(JSON.stringify(summary,null,2));
