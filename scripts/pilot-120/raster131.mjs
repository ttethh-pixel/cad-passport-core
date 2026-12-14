// Offline stability test. The original regions and labels are held fixed.
// Run from the pilot workspace containing transfer129 and the 130 trials.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const jpeg=createRequire(new URL('../../mcp/dsh-raster.mjs',import.meta.url))('jpeg-js');
import {decode} from '../../mcp/dsh-raster.mjs';
import {local122} from '../../mcp/vision/local122.mjs';
import {raster131} from '../../mcp/vision/raster131.mjs';
const out=['series,index,sha256,format,layout,views,initial_local,after_local,initial_stable,after_stable,new_labels,short_missing,short_outside,short_ok'];
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const docs=f=>new URL('../../docs/results/'+f,import.meta.url);
function resize(src){
 const width=Math.round(.75*src.width),height=Math.round(.75*src.height);
 const data=Buffer.alloc(width*height*4,255);
 // Bilinear interpolation in pixel centre coordinates.
 for(let j=0;j<height;j++)for(let i=0;i<width;i++){
  const x=(i+.5)*src.width/width-.5,y=(j+.5)*src.height/height-.5;
  const a=x-Math.floor(x),b=y-Math.floor(y);
  const k=4*(Math.floor(x)+Math.floor(y)*src.width),s=4*src.width;
  for(let c=0;c<4;c++){
   const t=k+c,p=src.data;
   data[4*(i+j*width)+c]=Math.round((1-b)*((1-a)*p[t]+a*p[t+4])+b*((1-a)*p[t+s]+a*p[t+s+4]));
  }
 }
 return {width,height,data};
}
function stable(ref,observed,s){
 return ref.filter(r=>observed.some(o=>r.label_id===o.label_id&&r.view_id===o.view_id&&
  r.anchors.every((p,i)=>Math.hypot(...p.map((v,j)=>(o.anchors[i][j]+.5)/s[j]-.5-v))<=5))).length;
}
const jobs=dir=>fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
const intervals=fs.readFileSync(docs('intervals130.csv'),'utf8').trim().split(/\r?\n/).slice(1).map(row=>row.split(','));
const panel=read(new URL('../pilot-1.10.8/regions.json',import.meta.url));
const variants=read('raster123/manifest.json');
for(const run of ['clean130','reduced130','jpeg130','transfer129']){
 for(const {index,sha} of jobs(run)){
  const fixed=run==='transfer129';
  if(fixed&&![1,7,15,19].includes(index))continue;
  const dir=run+'/'+index+'/';
  const file=dir+fs.readdirSync(dir).find(n=>/^source\.(png|jpg|jpeg)$/i.test(n));
  assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),sha);
  const orig=read(dir+'interpret_sheet.json');
  const reference=orig.dimensions.local122?.local_links??[];
  const labels=read(dir+'detect_labels.json').items;
  const src=fixed||orig.roles.layout==null?await decode(file):null;
  const id=panel.find(r=>r.sha256===(variants.find(v=>v.sha256===sha)?.original??sha))?.id;
  const short=intervals.filter(r=>r[0]===run&&+r[1]===id);
  if(!fixed)assert(id);
  const score=fixed?['','','']:['NOT_MATCHED','OUTSIDE_TOLERANCE','OK'].map(reason=>short.filter(r=>r[8]===reason).length);
  for(const format of (fixed?['original','bilinear75','jpeg85']:['logged'])){
   const sheet=structuredClone(orig);
   const img=format==='bilinear75'?resize(src):format==='jpeg85'?jpeg.decode(jpeg.encode(src,85).data):src;
   const s=src?[img.width/src.width,img.height/src.height]:[1,1];
   const box=b=>b?.map((v,n)=>Math.round(v*s[n%2]));
   const scale=p=>p.map((v,n)=>Math.round((v+.5)*s[n]-.5));
   const items=labels.map(l=>({...l,box:box(l.box),reading_box120:box(l.reading_box120)}));
   if(fixed){
    for(const view of sheet.material.views)view.box=box(view.box);
    const d=sheet.dimensions;
    const pending=d.local122?.pending??[];
    for(const l of [...pending,...d.links])if(l.anchors)l.anchors=l.anchors.map(scale);
    d.local122={...local122(img,items,sheet),pending};
   }
   const observed=sheet.dimensions.local122?.local_links??[];
   const count=observed.length;
   const before=fixed?stable(reference,observed,s):'';
   raster131(img,sheet,items);
   const after=fixed?stable(reference,observed,s):'';
   out.push([run,index,sha,format,sheet.roles.layout?.status??'unknown',sheet.roles.views.length,count,observed.length,before,after,
    observed.slice(count).map(l=>l.label_id).join('|'),...score].join(','));
  }
 }
}
fs.writeFileSync(docs('raster131.csv'),out.join('\n')+'\n');
