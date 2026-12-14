// Replay the association on fresh MCP source artifacts, without reference CAD.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {associateRaisedFeatures143} from '../../mcp/vision/raised-features143.mjs';

const require=createRequire(new URL('../../mcp/package.json',import.meta.url));
const {PNG}=require('pngjs');
const jpeg=require('jpeg-js');
const roots=process.argv.slice(2);
assert(roots.length,'node raised143-audit.mjs <MCP run directory> ...');

for(const root of roots){
  const jobs=fs.readFileSync(path.join(root,'jobs.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
  for(const job of jobs){
    const work=path.join(root,String(job.index));
    const source=fs.readdirSync(work).filter(name=>/^source\.(png|jpe?g)$/i.test(name));
    assert.equal(source.length,1);
    const pixels=fs.readFileSync(path.join(work,source[0]));
    assert.equal(createHash('sha256').update(pixels).digest('hex'),job.sha);
    const src=source[0].toLowerCase().endsWith('.png')?PNG.sync.read(pixels):
      jpeg.decode(pixels,{maxMemoryUsageInMB:256,useTArray:true,formatAsRGBA:true});
    const sheet=JSON.parse(fs.readFileSync(path.join(work,'interpret_sheet.json'),'utf8'));
    const start=performance.now();
    const output=associateRaisedFeatures143(src,sheet);
    const elapsed_ms=+(performance.now()-start).toFixed(3);
    assert.equal(output.ready_for_construction,false);
    console.log(JSON.stringify({run:path.basename(root),index:job.index,sha256:job.sha,elapsed_ms,...output}));
  }
}
