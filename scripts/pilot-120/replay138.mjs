// Compare the final guard to the measured revision on frozen detector outputs.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import {decode} from '../../mcp/dsh-raster.mjs';
import {caption123} from '../../mcp/vision/caption123.mjs';
import {findCaptionRegions138} from '../../mcp/vision/caption-region138.mjs';
import {caption138} from '../../mcp/vision/caption138.mjs';

const report=[];
for(const run of ['clean138','repeat138','reduced138','jpeg138']){
 const jobs=fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse);
 assert.equal(jobs.length,11);
 for(const job of jobs){
  const dir=path.join(run,String(job.index));
  const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));
  const sheet=read('interpret_sheet.json'),labels=read('detect_labels.json').items;
  const src=await decode(path.join(dir,fs.readdirSync(dir).find(f=>/^source\./.test(f))));
  const fresh=caption138(src,sheet,caption123(src,sheet),labels,findCaptionRegions138);
  assert.deepEqual(fresh.caption138,sheet.caption138);
  assert.deepEqual(fresh.caption_review123,sheet.caption_review123);
  report.push({run,sha256:job.sha,recovered:fresh.caption138?.candidates.length??0});
 }
}
console.log(JSON.stringify({checked:report.length,identical:true,report},null,2));
