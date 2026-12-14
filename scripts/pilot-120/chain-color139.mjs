// Replays the retained MCP detector output. Ground truth is read only after
// finding the chain, never supplied to the detector.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {decode} from '../../mcp/dsh-raster.mjs';
import {caption138} from '../../mcp/vision/caption138.mjs';
import {findCaptionRegions138} from '../../mcp/vision/caption-region138.mjs';
import {colorChains139} from '../../mcp/vision/chain-color139.mjs';
const [dir]=process.argv.slice(2);
assert(dir);
const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));
const file=fs.readdirSync(dir).find(n=>/^source\./.test(n));
assert(file);
const input=path.join(dir,file),bytes=fs.readFileSync(input);
const src=await decode(input);
const sha=createHash('sha256').update(bytes).digest('hex');
const sheet=read('interpret_sheet.json'),labels=read('detect_labels.json').items;
const caption=caption138(src,sheet,{},labels,findCaptionRegions138);
const t=performance.now(),chains=colorChains139(src,{...sheet,...caption},labels),milliseconds=performance.now()-t;
const ref=JSON.parse(fs.readFileSync(new URL('../../docs/results/chain-color-ref139.json',import.meta.url),'utf8'));
assert.equal(sha,ref.reduced_sha256);
assert.equal(chains.length,1);
const [chain]=chains,truth=ref.reduced;
assert.equal(chain.stations_px.length,truth.stations.length);
const errors=chain.stations_px.map((x,k)=>Math.abs(x-truth.stations[k]));
assert(Math.max(...errors)<=truth.tolerance_px);
assert.equal(chain.traces[0].from_px[1],truth.part_row);
assert(Math.abs(chain.rows[0].anchors_px[0][1]-truth.total_row)<=truth.tolerance_px);
const copied={...src,data:Uint8Array.from(src.data)};
const {from_px,to_px}=chain.traces[1];
const midpoint=Math.floor((from_px[1]+to_px[1])/2);
for(let y=midpoint-5;y<=midpoint+5;y++)for(let x=from_px[0]-2;x<=from_px[0]+2;x++)
 copied.data.fill(255,4*(y*src.width+x),4*(y*src.width+x+1));
assert.deepEqual(colorChains139(copied,{...sheet,...caption},labels),[]);
console.log(JSON.stringify({sha,chains,errors_px:errors,milliseconds,broken_trace:'refused'},null,2));
