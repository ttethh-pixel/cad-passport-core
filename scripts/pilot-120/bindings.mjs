// Offline only. A link must match the actual caption AND both endpoints.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const local=name=>read(new URL(name,import.meta.url));
const truth=local('bindings.json'),text=local('text.json'),panel=local('../pilot-1.10.8/regions.json');
const datums=local('datums123.json');
const variants=process.env.TFLEX_OFFLINE_VARIANTS?read(process.env.TFLEX_OFFLINE_VARIANTS):[];
const audit=process.env.TFLEX_OFFLINE_ENDS;
const short=['run,id,n,expected_px,label,error_px,tolerance_px,within,reason'];
const records=['run,id,n,side,expected,actual,source,label,transfer'];
const ids=new Set();
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function same(a,b){
 return [0,1].some(i=>distance(a[0],b[i])<=5&&distance(a[1],b[1-i])<=5);
}
function caption([x,y,w,h],[a,b,u,v]){
 const area=Math.max(0,Math.min(a+u,x+w)-Math.max(a,x))*Math.max(0,Math.min(b+v,y+h)-Math.max(b,y));
 return area>=.9*w*h&&u*v<=4*w*h;
}
console.log('run,id,expected,proposed,paired,correct,fp,fn,overall_total,overall_ok,step_total,step_ok,task_links,task_ok,misses,extra,matched,total_s,unique_correct,candidate_correct,held,mode,prepare_s,detect_s,start_s,interpret_s,crops_s,mode122,candidates,candidate_fp,verified,verified_fp,within_scale,local,local_ok,local_diameter,local_questions,correct_ids,mode123,variant,tiny,compact,oriented,known_ends,correct_ends,wrong_ends,known_pairs,correct_pairs,axis_hits,datum_errors,unmatched_datums,mode124,mode125,mode126,mode127,mode128,mode129,mode130,mode131,mode132,mode133,mode134,mode135,mode136,mode137,mode138,mode139,mode140,mode141');
for(const dir of process.argv.slice(2)){
 const seen=new Set();
 for(const job of fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse)){
  const path=dir+'/'+job.index+'/';
  const p=read(path+'prepare_drawing_passport.json'),sheet=read(path+'interpret_sheet.json');
  const test=variants.find(v=>v.sha256===job.sha);
  const ref=panel.find(r=>r.sha256===(test?.original??job.sha));
  const factors=[test?.sx??1,test?.sy??1];
  const normalize=box=>box.map((v,i)=>v/factors[i%2]);
  if(test){
    assert(test.width===p.source.width&&test.height===p.source.height);
    assert(test.sx===test.width/ref.width&&test.sy===test.height/ref.height);
    for(const l of [...sheet.dimensions.links,...sheet.dimensions.local122?.local_links??[]]){
      l.anchors=l.anchors.map(pt=>pt.map((v,i)=>(v+.5)/factors[i]-.5));
    }
    for(const v of sheet.material.views)v.box=normalize(v.box);
  }
  assert(ref&&p.drawing_id===sheet.drawing_id&&!ids.has(p.drawing_id)&&!seen.has(job.sha)&&
    p.source.sha256===job.sha&&p.package_lookup==='SKIPPED_BY_REQUEST'&&!p.cad_package);
  ids.add(p.drawing_id);seen.add(job.sha);
  const id=ref.id;
  if(!truth[id])continue;
  const frames=read(path+'crops.json');
  const crops=new Map(frames.map(f=>[f.label_id,normalize(f.crop)]));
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
    if(process.env.TFLEX_OFFLINE_SHORT&&distance(...t.ends)<=32){
      const span=distance(...t.ends),tol=Math.min(5,span*.1);
      const error=found?Math.min(...[0,1].map(k=>Math.max(distance(t.ends[0],found.anchors[k]),distance(t.ends[1],found.anchors[1-k])))):null;
      const code=!found?'NOT_MATCHED':span<6?'NEEDS_DETAIL':error>tol?'OUTSIDE_TOLERANCE':'OK';
      short.push([dir,id,t.n,span,found?.label_id??'',error?.toFixed(4)??'',tol.toFixed(4),Number(code==='OK'),code].join(','));
    }
    if(found){
      used.add(found);hits.push(t);
      const span=distance(...t.ends),tol=Math.min(5,span*.1);
      if(span>=6&&[0,1].some(i=>distance(t.ends[0],found.anchors[i])<=tol&&distance(t.ends[1],found.anchors[1-i])<=tol))within++;
    }else miss.push(t.n);
  }
  const base=datums[id],pred=sheet.dimensions.datums123??[];
  assert.equal(base.length,expected.length);
  let ends=0,good=0,pairs=0,complete=0,axisHits=0;
  const errors=[];
  const matchedLinks=[...used];
  for(const t of base){
    const i=hits.findIndex(h=>h.n===t.n);
    const l=matchedLinks[i],answer=pred.find(p=>p.label_id===l?.label_id);
    const expectedTypes=[t.from,t.to];
    const actual=[answer?.from,answer?.to];
    const reverse=l&&distance(hits[i].ends[0],l.anchors[1])<distance(hits[i].ends[0],l.anchors[0]);
    if(reverse)actual.reverse();
    if(!expectedTypes.includes('unknown')){
      pairs++;
      if(expectedTypes.every((k,j)=>k===actual[j]))complete++;
    }
    expectedTypes.forEach((k,j)=>{
      if(k==='unknown')return;
      if(audit){
        const e=answer?.evidence[reverse?1-j:j];
        if(e)assert.equal(e.kind,actual[j]);
        const paths=e?.projections?.map(p=>p.transfer+(p.raster?'_raster':'_vector')).join('|');
        records.push([dir,id,t.n,j,k,actual[j]??'unknown',e?.source??(l?'missing_datum':'missing_link'),l?.label_id,paths].join(','));
      }
      ends++;
      if(k===actual[j]){good++;if(k==='axis')axisHits++}
      else if(actual[j]&&actual[j]!=='unknown')errors.push(t.n+'-'+j+'-'+k+'-'+actual[j]);
    });
  }
  const unmatched=pred.filter(p=>!matchedLinks.some(l=>l.label_id===p.label_id)&&(p.from!=='unknown'||p.to!=='unknown'));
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
  const tiny=expected.filter(t=>distance(...t.ends.map(pt=>pt.map((x,i)=>x*factors[i])))<6).length;
  const has=(t,angle)=>frames.some(f=>caption(text[id][t.n-1].box,crops.get(f.label_id))&&
    (!angle||text[id][t.n-1].angle===f.rotation));
  console.log([dir,id,expected.length,links.length,paired,hits.length,links.length-hits.length,miss.length,
    overall,ok('overall'),expected.length-overall,ok('step'),links.filter(l=>tasks.has(l.label_id)).length,
    [...used].filter(l=>tasks.has(l.label_id)).length,miss.join('|'),links.filter(l=>!used.has(l)).map(l=>l.label_id).join('|'),
    hits.map(t=>t.n).join('|'),job.total_s,
    [...used].filter(l=>!sheet.dimensions.ambiguous.includes(l.label_id)).length,
    [...used].filter(l=>l.status==='candidate'&&!sheet.dimensions.ambiguous.includes(l.label_id)).length,
    sheet.dimensions.review121?.length??0,job.study121??'',job.seconds.prepare_drawing_passport,
    job.seconds.detect_labels,job.seconds.start_analysis,job.seconds.interpret_sheet,job.seconds.crops,job.study122??'',candidates.length,candidates.filter(l=>!used.has(l)).length,verified.length,verified.filter(l=>!used.has(l)).length,within,local.length,localOK,localDia,sheet.dimensions.local122?.questions.length??0,[...used].map(l=>l.label_id).join('|'),job.study123??'',test?.variant??'original',tiny,expected.filter(t=>has(t,false)).length,expected.filter(t=>has(t,true)).length,ends,good,errors.length,pairs,complete,axisHits,errors.join('|'),unmatched.length,job.study124??'',job.study125??'',job.study126??'',job.study127??'',job.study128??'',job.study129??'',job.study130??'',job.study131??'',job.study132??'',job.study133??'',job.study134??'',job.study135??'',job.study136??'',job.study137??'',job.study138??'',job.study139??'',job.study140??'',job.study141??''].join(','));
 }
}

if(audit)fs.writeFileSync(audit,records.join('\n')+'\n');
if(process.env.TFLEX_OFFLINE_SHORT)fs.writeFileSync(process.env.TFLEX_OFFLINE_SHORT,short.join('\n')+'\n');
