// Offline scoring only. Generation never loads the annotations.
import fs from 'node:fs';
const labels=JSON.parse(fs.readFileSync(new URL('./regions.json',import.meta.url)));
const read=f=>JSON.parse(fs.readFileSync(f));
function iou(a,b){
 const intersection=[0,1].reduce((s,i)=>s*Math.max(0,Math.min(a[i]+a[i+2],b[i]+b[i+2])-Math.max(a[i],b[i])),1);
 return intersection/(a[2]*a[3]+b[2]*b[3]-intersection);
}
const used=new Set();
const header=['run','id','expected','predicted','tp','fp','fn','role_hits','layout','all_three','links','tasks','overview_s','sheet_s','total_s','matches'];
const lines=[header];
for(const dir of process.argv.slice(2)){
 const jobs=fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(l=>JSON.parse(l));
 const ids=new Set();
 for(const job of jobs){
  const ref=labels.find(x=>x.sha256===job.sha),root=dir+'/'+job.index+'/';
  const raw=read(root+'prepare_drawing_passport.json'),s=read(root+'interpret_sheet.json');
  if(!ref||ids.has(ref.id)||used.has(raw.drawing_id)||raw.package_lookup!=='SKIPPED_BY_REQUEST'||raw.source.sha256!==job.sha)throw Error('Panel integrity');
  used.add(raw.drawing_id);ids.add(ref.id);
  const predicted=s.material.views.map(v=>({box:v.box,role:s.roles.views.find(q=>q.id===v.id)?.role}));
  const hits=[],taken=new Set();
  let roles=0,axes=0;
  // At IoU >= .8 reference boxes on this panel cannot compete for one detection.
  for(const v of ref.views){
   const candidates=predicted.map((p,i)=>({i,score:iou(v.box,p.box),role:p.role}))
      .filter(p=>p.score>=.8&&!taken.has(p.i)).sort((a,b)=>b.score-a.score);
   const c=candidates[0];if(!c)continue;
   taken.add(c.i);
   hits.push(v.kind+'='+c.score.toFixed(3)+'/'+c.role);
   if(c.role===(v.kind==='iso'?'isometric':v.kind)){
    roles++;
    if(['front','plan','side'].includes(v.kind))axes++;
   }
  }
  const tp=hits.length;
  lines.push([dir,ref.id,ref.views.length,predicted.length,tp,predicted.length-tp,ref.views.length-tp,roles,
   Number(!!s.roles.layout),Number(axes===3),job.links,job.tasks,job.seconds.start_analysis,job.seconds.interpret_sheet,job.total_s,hits.join('|')]);
 }
}
console.log(lines.map(r=>r.join(',')).join('\n'));
