// Only test the alternative on current image pixels and fresh detector boxes.
import {merge} from './merge128.mjs';
import fs from 'node:fs';
import {decode} from '../../mcp/dsh-raster.mjs';
import {detect128} from '../../mcp/vision/opposing128.mjs';
const extra=[];
for(const run of process.argv.slice(2)){
 const jobs=fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
 for(const job of jobs){
   const root=run+'/'+job.index+'/';
   const src=await decode(root+fs.readdirSync(root).find(x=>x.startsWith('source.')));
   const labels=JSON.parse(fs.readFileSync(root+'detect_labels.json','utf8')).items;
   for(const l of labels){
     let changed=false;
     const pair=detect128(src,l,(opts,i)=>{
       const m=merge(opts,i);
       if(m)changed=true;
       return m;
     });
     if(changed)extra.push({run,index:job.index,label:l.id,pair});
   }
 }
}
console.log(JSON.stringify(extra,null,2));
