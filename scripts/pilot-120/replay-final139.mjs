// Compare native chain results after the final guards using the saved raw inputs.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {decode} from '../../mcp/dsh-raster.mjs';
import {witnessChains139} from '../../mcp/vision/chain-witness139.mjs';
import {colorChains139} from '../../mcp/vision/chain-color139.mjs';
import {registerChain139} from '../../mcp/vision/chain-registration139.mjs';
import {chains139} from '../../mcp/vision/chains139.mjs';

const report=[];
for(const run of ['clean139','repeat139','reduced139','jpeg139']){
 const jobs=fs.readFileSync(path.join(run,'jobs.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
 assert.equal(jobs.length,11);
 for(const job of jobs){
  const dir=path.join(run,String(job.index));
  const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));
  const sheet=read('interpret_sheet.json'),labels=read('detect_labels.json').items;
  const src=await decode(path.join(dir,fs.readdirSync(dir).find(f=>/^source\./.test(f))));
  const colours=colorChains139(src,sheet,labels);
  assert.equal(colours.length,0,'Colour path was active during the paired measurement');
  const replay=chains139(src,sheet,{},sheet,[],{
   colour:()=>colours,monochrome:(s,h)=>witnessChains139(s,h,labels),registration:registerChain139
  });
  assert.deepEqual(replay,sheet.chains139);
  report.push({run,sha256:job.sha,chains:replay?.checks.length??0});
 }
}
console.log(JSON.stringify({checked:report.length,same:true,report},null,2));
