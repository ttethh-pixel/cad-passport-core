// Offline evaluation of rendered MCP fragments. No labels available to the runner.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const panel=read(new URL('../pilot-1.10.8/regions.json',import.meta.url));
const truth=read(new URL('text.json',import.meta.url));
const ids=new Set();
function grade([x,y,w,h],{crop:[u,v,a,b],rotation,label_id},angle){
 const area=Math.max(0,Math.min(x+w,u+a)-Math.max(x,u))*Math.max(0,Math.min(y+h,v+b)-Math.max(y,v));
 const coverage=area/(w*h),iou=area/(w*h+a*b-area),scale=a*b/(w*h);
 const full=coverage>=.9,tight=full&&scale<=4,rotated=angle===rotation;
 return {label_id,coverage,iou,scale,full,tight,uncut:tight&&area===w*h,uncutTurn:tight&&rotated&&area===w*h,exact:iou>=.5,oriented:tight&&rotated,
   horizontal:tight&&rotated&&angle===0,vertical:tight&&rotated&&(angle===90||angle===270),angle,rotation};
}
// Maximum cardinality for each criterion. Never count one crop twice.
function match(groups,criterion){
 const pairs=new Map();
 function assign(i,seen){
  for(const p of groups[i]){
   if(!p[criterion]||seen.has(p.label_id))continue;
   seen.add(p.label_id);
   const old=pairs.get(p.label_id);
   if(!old||assign(old.i,seen)){pairs.set(p.label_id,{i,p});return true}
  }
  return false;
 }
 groups.forEach((_,i)=>assign(i,new Set()));
 return new Map([...pairs.values()].map(({i,p})=>[i,p]));
}
console.log('run,id,crops,total,critical,full,tight,critical_tight,iou50,angles,oriented,h_ok,h_total,v_ok,v_total,missing,misoriented,crops_s,total_s,uncut,uncut_turn,tight_frames,duplicate_frames,unmatched_frames,tight_first8,tight_first24,task_ids,task_tight,task_oriented,link_ids,link_tight');
for(const dir of process.argv.slice(2)){
 const seen=new Set();
 const rows=fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(x=>JSON.parse(x));
 for(const job of rows){
  const root=dir+'/'+job.index+'/';
  const p=read(root+'prepare_drawing_passport.json');
  const ref=panel.find(r=>r.sha256===job.sha);
  assert(ref&&p.drawing_id&&!ids.has(p.drawing_id)&&!seen.has(job.sha)&&p.source.sha256===job.sha&&
    p.package_lookup==='SKIPPED_BY_REQUEST'&&!p.cad_package);
  ids.add(p.drawing_id);seen.add(job.sha);
  if(!truth[ref.id])continue;
  const labels=truth[ref.id],crops=read(root+'crops.json');
  assert.equal(new Set(crops.map(c=>c.label_id)).size,crops.length);
  for(const {crop:[x,y,w,h],rotation,factor,width,height} of crops){
   assert(x>=0&&y>=0&&x+w<=ref.width&&y+h<=ref.height&&Math.min(w,h)>0);
   assert.equal(width,(rotation%180?h:w)*factor);
   assert.equal(height,(rotation%180?w:h)*factor);
  }
  const groups=labels.map(l=>crops.map(c=>grade(l.box,c,l.angle)).sort((a,b)=>b.iou-a.iou));
  const [full,tight,exact,oriented,h,v]=['full','tight','exact','oriented','horizontal','vertical'].map(k=>match(groups,k));
  const frames=new Set(groups.flat().filter(p=>p.tight).map(p=>p.label_id));
  const first=n=>{
    const top=new Set(crops.slice(0,n).map(c=>c.label_id));
    return match(groups.map(g=>g.filter(p=>top.has(p.label_id))),'tight').size;
  };
  const sheet=read(root+'interpret_sheet.json');
  const subset=entries=>{
    const labels=new Set(entries.map(e=>e.label_id).filter(Boolean));
    const selected=groups.map(g=>g.filter(p=>labels.has(p.label_id)));
    return [labels.size,match(selected,'tight').size,match(selected,'oriented').size];
  };
  const count=f=>labels.filter(f).length;
  const which=f=>labels.flatMap((l,i)=>f(l,i)?[i+1]:[]).join('|');
  console.log([dir,ref.id,crops.length,labels.length,count(l=>l.critical),full.size,tight.size,
    count((l,i)=>l.critical&&tight.has(i)),exact.size,count(l=>l.angle!==null),oriented.size,
    h.size,count(l=>l.angle===0),v.size,count(l=>l.angle===90||l.angle===270),which((l,i)=>!tight.has(i)),
    which((l,i)=>l.angle!==null&&tight.has(i)&&!oriented.has(i)),job.seconds.crops,job.total_s,match(groups,"uncut").size,match(groups,"uncutTurn").size,
    frames.size,frames.size-tight.size,crops.length-frames.size,first(8),first(24),...subset(sheet.reading_tasks),...subset(sheet.dimensions.links).slice(0,2)].join(','));
 }
}
