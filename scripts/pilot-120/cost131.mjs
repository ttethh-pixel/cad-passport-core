// Frozen-input profiling only, excluded from the fresh end-to-end series.
import fs from 'node:fs';
import {decode} from '../../mcp/dsh-raster.mjs';
import {radial131,radialDatums131,radialCrops131} from '../../mcp/vision/radial131.mjs';
import {gap131} from '../../mcp/vision/gap131.mjs';
import {local131} from '../../mcp/vision/local131.mjs';
import {raster131} from '../../mcp/vision/raster131.mjs';
const rows=['input,id,trial,raster_s,gap_s,radial_s,local_s,total_s,proposed,local_count'];
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const panel=json(new URL('../pilot-1.10.8/regions.json',import.meta.url));
for(const job of fs.readFileSync('baseline131/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse)){
 const dir='baseline131/'+job.index+'/';
 const {id}=panel.find(p=>p.sha256===job.sha);
 const sheet=json(dir+'interpret_sheet.json'),labels=json(dir+'detect_labels.json').items;
 const src=await decode(dir+fs.readdirSync(dir).find(n=>n.startsWith('source.')));
 for(let n=0;n<6;n++){
  const s=structuredClone(sheet),times=[];
  for(const f of [raster131,gap131,radial131,local131]){
    const t=performance.now();
    f(src,s,labels);
    if(f===radial131){radialDatums131(s.dimensions);radialCrops131(s.dimensions,new Map())}
    times.push((performance.now()-t)/1000);
  }
  rows.push(['baseline131',id,n,...times.map(t=>t.toFixed(6)),times.reduce((a,b)=>a+b,0).toFixed(6),
   s.dimensions.links.length-sheet.dimensions.links.length,s.dimensions.local122?.local_links?.length??0].join(','));
 }
}
fs.writeFileSync(new URL('../../docs/results/cost131.csv',import.meta.url),rows.join('\n')+'\n');
