// Run in the pilot data directory. Ground truth is read only after collecting the outputs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {decode} from '../../mcp/dsh-raster.mjs';
import {caption123} from '../../mcp/vision/caption123.mjs';
import {views136} from '../../mcp/vision/views136.mjs';

const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const base=n=>read(new URL(n,import.meta.url));
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const same=(a,b)=>[0,1].some(i=>distance(a[0],b[i])<=5&&distance(a[1],b[1-i])<=5);
const caption=([x,y,w,h],[a,b,u,v])=>
 Math.max(0,Math.min(a+u,x+w)-Math.max(a,x))*Math.max(0,Math.min(b+v,y+h)-Math.max(b,y))>=.9*w*h&&u*v<=4*w*h;
const panel=base('../pilot-1.10.8/regions.json');
const variants=read('raster123/manifest.json');
const rows=['run,id,sha256,views,items,continuous,matched_original,matched_continuous,held_before,held_after,conflicts,seconds,detail_seconds,frames'];
for(const run of process.argv.slice(2).length?process.argv.slice(2):['clean135','reduced135','jpeg135']){
 const logs=fs.readFileSync(path.join(run,'jobs.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
 for(const j of logs){
  const dir=path.join(run,String(j.index)),sheet=read(path.join(dir,'interpret_sheet.json'));
  const labels=read(path.join(dir,'detect_labels.json')).items;
  const source=path.join(dir,fs.readdirSync(dir).find(f=>/^source\./.test(f)));
  assert.equal(createHash('sha256').update(fs.readFileSync(source)).digest('hex'),j.sha);
  const src=await decode(source);
  assert(!sheet.local_review126&&!sheet.caption_evidence124&&!sheet.ready_for_construction);
  const snapshot=JSON.stringify(sheet);
  const t=performance.now();
  const {local136,fragments}=views136(src,sheet,labels);
  const seconds=(performance.now()-t)/1000;
  assert.equal(fragments,undefined);
  assert.equal(snapshot,JSON.stringify(sheet));
  const views=local136?.views??[],items=views.flatMap(v=>v.items);
  const checked=items.filter(item=>item.status==='CONTINUOUS_WITNESSES');
  let frames=0, detail_s=0;
  if(views.length){
   const enriched={...sheet,...caption123(src,sheet)};
   for(const v of views){
    const emitted=new Set();
    let offset=0;
    do{
     const start=performance.now();
     const page=views136(src,enriched,labels,{view_id:v.view_id,offset});
     detail_s+=(performance.now()-start)/1000;
     const crops=page.fragments.filter(f=>f.purpose==='local_label136');
     assert.deepEqual(crops.map(f=>f.label_id),page.local136.page.label_ids);
     for(const crop of crops){
      assert(!emitted.has(crop.label_id)&&crop.png.length>0);
      emitted.add(crop.label_id);
     }
     assert(page.fragments.some(f=>f.view_id===v.view_id&&f.purpose==='local_view136'));
     assert(page.fragments.some(f=>f.view_id===v.view_id&&f.purpose==='view_caption'&&f.label_id===v.caption_id));
     frames+=page.fragments.length;
     offset=page.local136.page.next_offset;
    }while(offset!==null);
    assert.equal(emitted.size,v.items.length);
   }
  }
  const ref=panel.find(r=>r.sha256===j.sha||r.sha256===variants.find(v=>v.sha256===j.sha)?.original);
  assert(ref);
  const held=sheet.dimensions.held133?.items??[],conflicts=local136?.direction_checks??[];
  assert.deepEqual(held.map(x=>x.label_id),conflicts.map(x=>x.label_id));
  let matched='',matchedChecked='';
  if(j.sha===ref.sha256){
   const truth=base('bindings.json')[ref.id],text=base('text.json')[ref.id];
   const seen=new Set();matched=0;matchedChecked=0;
   for(const v of views)for(const item of v.items){
    const centre=v.view_box_px.slice(0,2).map((c,i)=>c+v.view_box_px[i+2]/2);
    const target=truth.find(t=>!seen.has(t.n)&&same(t.ends,item.anchors_px)&&caption(text[t.n-1].box,item.text_box_px)&&
      ref.views.some(z=>z.kind===t.view&&centre.every((c,i)=>c>=z.box[i]&&c<=z.box[i]+z.box[i+2])));
    if(target){seen.add(target.n);matched++;if(item.status==='CONTINUOUS_WITNESSES')matchedChecked++}
   }
  }
  rows.push([run,ref.id,j.sha,views.length,items.length,checked.length,matched,matchedChecked,held.length,held.length,
   conflicts.length,seconds.toFixed(6),detail_s.toFixed(6),frames].join(','));
 }
}
fs.writeFileSync(new URL('../../docs/results/views136.csv',import.meta.url),rows.join('\n')+'\n');
for(const row of rows)if(row.includes(',2011,')||row.includes(',3001,'))console.log(row);
