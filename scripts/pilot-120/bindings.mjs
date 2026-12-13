// Offline only. A link must match the actual caption AND both endpoints.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const local=name=>read(new URL(name,import.meta.url));
const truth=local('bindings.json'),text=local('text.json'),panel=local('../pilot-1.10.8/regions.json');
const ids=new Set();
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function same(a,b){
 return [0,1].some(i=>distance(a[0],b[i])<=5&&distance(a[1],b[1-i])<=5);
}
function caption([x,y,w,h],[a,b,u,v]){
 const area=Math.max(0,Math.min(a+u,x+w)-Math.max(a,x))*Math.max(0,Math.min(b+v,y+h)-Math.max(b,y));
 return area>=.9*w*h&&u*v<=4*w*h;
}
console.log('run,id,expected,proposed,paired,correct,fp,fn,overall_total,overall_ok,step_total,step_ok,task_links,task_ok,misses,extra,matched,total_s,unique_correct,candidate_correct,held,mode,prepare_s,detect_s,start_s,interpret_s,crops_s,mode122,candidates,candidate_fp,verified,verified_fp,within_scale,local,local_ok,local_diameter,local_questions,correct_ids');
for(const dir of process.argv.slice(2)){
 const seen=new Set();
 for(const job of fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse)){
  const path=dir+'/'+job.index+'/';
  const p=read(path+'prepare_drawing_passport.json'),sheet=read(path+'interpret_sheet.json');
  const ref=panel.find(r=>r.sha256===job.sha);
  assert(ref&&p.drawing_id===sheet.drawing_id&&!ids.has(p.drawing_id)&&!seen.has(job.sha)&&
    p.source.sha256===job.sha&&p.package_lookup==='SKIPPED_BY_REQUEST'&&!p.cad_package);
  ids.add(p.drawing_id);seen.add(job.sha);
  const id=ref.id;
  if(!truth[id])continue;
  const crops=new Map(read(path+'crops.json').map(f=>[f.label_id,f.crop]));
  const tasks=new Set(sheet.reading_tasks.map(t=>t.label_id));
  const expected=truth[id].filter(t=>!t.diameter);
  const links=sheet.dimensions.links.filter(l=>['overall','step'].includes(l.kind));
  const used=new Set(),hits=[],miss=[],ok=k=>hits.filter(t=>t.kind===k).length;
  let paired=0,within=0;
  for(const t of expected){
    const label=text[id][t.n-1];
    assert(label&&t.ends.length===2&&['overall','step'].includes(t.kind));
    const candidates=links.filter(l=>!used.has(l)&&same(t.ends,l.anchors)&&caption(label.box,crops.get(l.label_id)));
    if(candidates.length)paired++;
    const found=candidates.find(l=>l.kind===t.kind&&sheet.roles.views.find(v=>v.id===l.view_id)?.role===t.view);
    if(found){
      used.add(found);hits.push(t);
      const span=distance(...t.ends),tol=Math.min(5,span*.1);
      if(span>=6&&[0,1].some(i=>distance(t.ends[0],found.anchors[i])<=tol&&distance(t.ends[1],found.anchors[1-i])<=tol))within++;
    }else miss.push(t.n);
  }
  const overall=expected.filter(t=>t.kind==='overall').length;
  const unique=l=>l.status==='candidate'&&!sheet.dimensions.ambiguous.includes(l.label_id);
  const candidates=links.filter(unique);
  const verified=links.filter(l=>l.witness122?.verified);
  const local=sheet.dimensions.local122?.local_links??[],seenLocal=new Set();
  let localOK=0,localDia=0;
  for(const l of local){
    assert(!l.axis&&l.status==='review'&&!l.nominal_mm);
    const v=sheet.material.views.find(v=>v.id===l.view_id);
    const centre=v&&v.box.slice(0,2).map((c,i)=>c+v.box[i+2]/2);
    const t=truth[id].find(t=>!seenLocal.has(t)&&same(t.ends,l.anchors)&&
      caption(text[id][t.n-1].box,crops.get(l.label_id))&&
      ref.views.some(z=>z.kind===t.view&&centre?.every((c,i)=>c>=z.box[i]&&c<=z.box[i]+z.box[i+2])));
    if(t){seenLocal.add(t);localOK++;if(t.diameter)localDia++}
  }
  console.log([dir,id,expected.length,links.length,paired,hits.length,links.length-hits.length,miss.length,
    overall,ok('overall'),expected.length-overall,ok('step'),links.filter(l=>tasks.has(l.label_id)).length,
    [...used].filter(l=>tasks.has(l.label_id)).length,miss.join('|'),links.filter(l=>!used.has(l)).map(l=>l.label_id).join('|'),
    hits.map(t=>t.n).join('|'),job.total_s,
    [...used].filter(l=>!sheet.dimensions.ambiguous.includes(l.label_id)).length,
    [...used].filter(l=>l.status==='candidate'&&!sheet.dimensions.ambiguous.includes(l.label_id)).length,
    sheet.dimensions.review121?.length??0,job.study121??'',job.seconds.prepare_drawing_passport,
    job.seconds.detect_labels,job.seconds.start_analysis,job.seconds.interpret_sheet,job.seconds.crops,job.study122??'',candidates.length,candidates.filter(l=>!used.has(l)).length,verified.length,verified.filter(l=>!used.has(l)).length,within,local.length,localOK,localDia,sheet.dimensions.local122?.questions.length??0,[...used].map(l=>l.label_id).join('|')].join(','));
 }
}
