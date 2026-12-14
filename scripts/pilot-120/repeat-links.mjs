import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const [before,after]=process.argv.slice(2);
const panel=read(new URL('../pilot-1.10.8/regions.json',import.meta.url));
function bySource(dir){
 const rows=fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
 assert.equal(rows.length,panel.length);
 return new Map(rows.map(j=>{
   const root=dir+'/'+j.index+'/';
   const s=read(root+'interpret_sheet.json');
   const labels=new Set(read(root+'crops.json').map(l=>l.label_id));
   const active=new Set();
   for(const l of s.dimensions.links){
     assert(labels.has(l.label_id)&&!active.has(l.label_id));
     active.add(l.label_id);
     if(j.study122==='combined'&&l.kind==='overall'&&l.status==='candidate'){
       assert(l.witness122?.verified&&l.supports?.length===2);
       assert(l.supports.every(e=>e.edge&&e.gap>=0&&e.gap<=12));
       assert.notEqual(l.supports[0].edge,l.supports[1].edge);
       assert(!s.dimensions.ambiguous.includes(l.label_id));
     }
     if(['offset_shaft','paired_shaft','colour_witness','short_external','colour_shaft','external_row126','taper126','radial131','interior_gap131','outside_gap131'].includes(l.origin)){
       if(!j.study122||!l.witness122?.verified)assert.equal(l.status,'review');
       assert.equal(l.nominal_mm,null);
       assert(!l.ref);
     }
   }
   for(const a of s.dimensions.datums123??[])if(a.conditional126){
     const released=s.dimensions.held133?.released.find(t=>t.label_id===a.label_id&&['PAIRED_VS_CONTOUR','ARROWS_135'].includes(t.code));
     if(released){
       if(released.code==='ARROWS_135')assert(['combined','arrows'].includes(j.study135));
       assert(['combined','arrows'].includes(j.study134));
       assert(!s.dimensions.ambiguous.includes(a.label_id));
       assert(s.queue132.pages.some(p=>p.mode==='next'&&p.label_ids.includes(a.label_id)));
       const link=s.dimensions.links.find(t=>t.label_id===a.label_id);
       assert(link?.status==='review'&&link.nominal_mm==null&&link.view_id===released.view_id);
     }else assert(s.dimensions.ambiguous.includes(a.label_id));
     assert.equal(a.status,'review');
     assert(!s.reading_tasks.some(t=>t.label_id===a.label_id));
   }
   for(const l of s.dimensions.frame_review??[])assert(!active.has(l.label_id));
   for(const l of s.dimensions.alternate_review??[])assert(!s.dimensions.links.some(
     q=>q.label_id===l.label_id&&q.kind==='overall'));
   for(const l of s.dimensions.local122?.local_links??[]){
     assert(!l.axis&&!l.nominal_mm&&l.status==='review');
     assert(labels.has(l.label_id)&&!active.has(l.label_id));
   }
   for(const t of s.reading_tasks){
     assert(active.has(t.label_id)&&!s.dimensions.ambiguous.includes(t.label_id));
   }
   const data=JSON.stringify([s.roles,s.dimensions,s.reading_tasks,...(s.queue132?[s.queue132]:[]),...(s.views132?[s.views132]:[]),...(s.local131?[s.local131]:[])]);
   return [j.sha,{sha:createHash('sha256').update(data).digest('hex'),drawing:s.drawing_id,mode:j.study141||j.study140||j.study139||j.study138||j.study137||j.study136||j.study135||j.study134||j.study133||j.study132||j.study131||j.study130||j.study129||j.study128||j.study127||j.study126||j.study125||j.study124||j.study123||j.study122||j.study121}];
 }));
}
const a=bySource(before),b=bySource(after);
console.log('id,mode,sha256');
for(const p of panel){
 const x=a.get(p.sha256),y=b.get(p.sha256);
 assert(x&&y&&x.drawing!==y.drawing&&x.mode===y.mode);
 assert.equal(x.sha,y.sha);
 console.log([p.id,x.mode,x.sha].join(','));
}
