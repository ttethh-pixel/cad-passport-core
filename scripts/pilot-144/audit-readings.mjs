import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';

const [progressPath,referenceImage,annotationFile]=process.argv.slice(2);
assert(progressPath&&referenceImage&&annotationFile,'Usage: node audit-readings.mjs progress.json reference-image annotation.json');
const progress=JSON.parse(fs.readFileSync(progressPath,'utf8'));
const image=fs.readFileSync(referenceImage);
assert.equal(createHash('sha256').update(image).digest('hex'),progress.source_sha256,'Annotations must match the exact raster');
assert.equal(image.toString('ascii',1,4),'PNG','Use the annotated PNG raster');
const width=image.readUInt32BE(16),height=image.readUInt32BE(20);
const input=JSON.parse(fs.readFileSync(annotationFile,'utf8'));
const targets=input.annotations.flatMap((row,index)=>{
  if(!['dimension','callout'].includes(row.type))return [];
  const [l,t,r,b]=row.box;
  return [{index,view:row.view,reference:row.text,box:[l*width,t*height,r*width,b*height]}];
});
const normalized=text=>String(text??'').normalize('NFKC').toUpperCase()
  .replace(/\s+/gu,'').replaceAll(',','.').replace(/[⌀ΦФ]/gu,'Ø').replace(/[XХ]/gu,'×').replace(/[−–]/gu,'-');

function match(source){
  const matches=new Map(), unlocated=[];
  for(const row of source){
    if(!Array.isArray(row.crop)||row.crop.length!==4||!row.crop.every(Number.isFinite))continue;
    const [x,y,w,h]=row.crop;
    const candidates=targets.filter(({box:[l,t,r,b]})=>{
      const cx=(l+r)/2,cy=(t+b)/2;
      return cx>=x&&cx<=x+w&&cy>=y&&cy<=y+h;
    });
    if(candidates.length!==1){
      if(row.dimension&&row.literal&&row.literal!=='?')unlocated.push({
        label_id:row.label_id,literal:row.literal,box:row.crop,reason:candidates.length?'AMBIGUOUS_CROP':'NO_REFERENCE_BOX'});
      continue;
    }
    const key=candidates[0].index;
    if(!matches.has(key))matches.set(key,new Set());
    if(row.literal&&row.literal!=='?')matches.get(key).add(row.literal);
  }
  const rows=targets.map(target=>{
    const readings=[...(matches.get(target.index)??[])];
    const equal=readings.filter(r=>normalized(r)===normalized(target.reference)).length;
    const status=!readings.length?'missing':equal===readings.length?'exact':equal?'conflict':'wrong';
    return {...target,readings,status};
  });
  return {total:rows.length,exact:rows.filter(r=>r.status==='exact').length,rows,unlocated};
}
const priority=progress.pages.flatMap(page=>page.rows.map(r=>({...r,dimension:r.value!==null,
  crop:page.evidence?.find(e=>e.label_id===r.label_id)?.crop})));
const sweep=(progress.sweep_batches??[]).flatMap(batch=>batch.items.map(row=>({
  label_id:row.label_id,literal:row.text,crop:row.box,dimension:['size','location'].includes(row.role)})));
console.log(JSON.stringify({source_sha256:progress.source_sha256,
  priority:match(priority),sweep:match(sweep),combined:match([...priority,...sweep])},null,2));
