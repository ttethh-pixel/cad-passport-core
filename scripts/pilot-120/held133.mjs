// Offline diagnostics on frozen observations. Never called from the MCP server.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {decode} from '../../mcp/dsh-raster.mjs';
import {held133,context133} from '../../mcp/vision/held133.mjs';
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const rows=['series,index,sha256,label,decision,code,candidate_count,collapsed,neighbors,context_width,context_height,context_sha256'];
for(const run of ['clean132','jpeg132','reduced132','transfer129']){
 let released=0,review=0,skipped=0;
 const jobs=fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse);
 for(const job of jobs){
  const dir=run+'/'+job.index+'/';
  const sheet=read(dir+'interpret_sheet.json'),d=sheet.dimensions;
  const blocked=d.links.filter(l=>d.ambiguous.includes(l.label_id)&&['step','overall'].includes(l.kind));
  if(!blocked.length)continue;
  const src=await decode(dir+fs.readdirSync(dir).find(f=>f.startsWith('source.')));
  const labels=read(dir+'detect_labels.json').items;
  const before=JSON.stringify(d.links);
  held133(src,sheet,labels);
  assert.equal(before,JSON.stringify(d.links));
  const info=d.held133;
  for(const l of blocked){
    const id=l.label_id;
    const a=info?.released.find(a=>a.label_id===id),b=info?.items.find(a=>a.label_id===id);
    const row=[run,job.index,job.sha,id];
    if(a){
      assert(!d.ambiguous.includes(id)&&l.status==='review'&&l.nominal_mm==null);
      rows.push([...row,'READ',a.code,a.candidates.length,'','','','',''].join(','));
      released++;
    }else if(b){
      const f=context133(src,sheet,id);
      assert(d.ambiguous.includes(id)&&f.review_only);
      for(const c of f.candidates)for(const p of c.anchors)for(let i=0;i<2;i++)
        assert(p[i]>=f.crop[i]&&p[i]<f.crop[i]+f.crop[i+2]);
      const hash=createHash('sha256').update(Buffer.from(f.png,'base64')).digest('hex');
      rows.push([...row,'HOLD',b.code,b.candidates.length,b.collapsed,b.neighbors.length,f.width,f.height,hash].join(','));
      review++;
    }else{
      rows.push([...row,'HOLD','NO_REGION','','','','','',''].join(','));
      skipped++;
    }
  }
 }
 console.log(run,jobs.length,{released,review,skipped});
}
fs.writeFileSync(new URL('../../docs/results/held133.csv',import.meta.url),rows.join('\n')+'\n');
