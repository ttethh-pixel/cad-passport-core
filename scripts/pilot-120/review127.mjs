// Diagnostic data only. The detector never imports the annotations.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const lines=p=>fs.readFileSync(p,'utf8').trim().split(/\r?\n/);
const panel=read(new URL('../pilot-1.10.8/regions.json',import.meta.url));
const sheets=dir=>new Map(lines(dir+'/jobs.jsonl').map(JSON.parse).map(j=>{
 const id=panel.find(r=>r.sha256===j.sha).id;
 return [String(id),read(dir+'/'+j.index+'/interpret_sheet.json')];
}));
const [before,after,repeat,ends]=process.argv.slice(2);
const old=sheets(before),fresh=sheets(after),again=sheets(repeat);
const misses=[],evidence=[],groups=[],held=[];
for(const line of lines(ends)){
 const [run,id,n,side,expected,actual,source,label]=line.split(',');
 if(run!==before||expected!=='edge'||actual!=='unknown')continue;
 let reason=source;
 if(source==='unverified_support'){
   const s=old.get(id),l=s.dimensions.links.find(x=>x.label_id===label);
   const v=s.material.views.find(w=>w.id===l.view_id);
   const [p,q]=l.anchors,i=Math.abs(p[0]-q[0])>Math.abs(p[1]-q[1])?0:1;
   reason=v.boundaries.some(e=>e.layer==='hidden'&&e.axis===(i?'x':'y')&&Math.abs(e.coordinate_px-l.anchors[side][i])<=4)?'hidden_nearby':'no_aligned_hidden';
 }
 misses.push({id,n,side,label,reason});
}
for(const [id,s] of fresh){
 const d=s.dimensions,other=again.get(id).dimensions;
 assert.deepEqual(d.local127,other.local127);
 assert.deepEqual(d.datums123,other.datums123);
 if(d.local127)groups.push({id,...d.local127});
 for(const a of d.datums123??[])for(const e of a.evidence)if(e.source.startsWith('hidden_'))
   evidence.push({id,label:a.label_id,...e});
 for(const l of d.links.filter(x=>x.kind==='overall'&&!x.witness122?.verified)){
   const a=d.datums123?.find(x=>x.label_id===l.label_id);
   held.push({id,label:l.label_id,from:a?.from,to:a?.to,reasons:l.witness122?.ends?.map(x=>x.reason)});
 }
}
console.log(JSON.stringify({misses,evidence,groups,held},null,2));
