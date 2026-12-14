// Run offline in the experiment directory after bindings.mjs. Nothing in
// this file is loaded by the MCP server.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {decode} from '../../mcp/dsh-raster.mjs';
import {radial131} from '../../mcp/vision/radial131.mjs';
import {gap131} from '../../mcp/vision/gap131.mjs';
import {local131} from '../../mcp/vision/local131.mjs';
import {raster131} from '../../mcp/vision/raster131.mjs';
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const file=f=>new URL('../../docs/results/'+f,import.meta.url);
const truth=json(new URL('bindings.json',import.meta.url));
const [keys,...lines]=fs.readFileSync(file('bindings131.csv'),'utf8').trim().split(/\r?\n/).map(x=>x.split(','));
const items=lines.map(r=>Object.fromEntries(keys.map((k,i)=>[k,r[i]])));
const out={};
for(const r of items.filter(r=>r.mode131)){
 const sheet=json(r.run+'/'+(items.filter(t=>t.run===r.run).indexOf(r)+1)+'/interpret_sheet.json');
 const d=sheet.dimensions;
 const global=d.links.filter(l=>l.origin?.endsWith('131'));
 const local=(d.local122?.local_links??[]).filter(l=>l.raster131);
 assert(!sheet.ready_for_construction);
 for(const l of [...global,...local]){
  assert.equal(l.status,'review');
  assert(l.nominal_mm==null);
  assert(!l.ref);
 }
 assert.equal(+r.fp,0);
 assert.equal(+r.wrong_ends,0);
 assert.equal(+r.unmatched_datums,0);
 assert.equal(+r.local,+r.local_ok);
 assert.equal(new Set([...d.links,...(d.local122?.local_links??[])].map(l=>l.label_id)).size,d.links.length+(d.local122?.local_links.length??0));
 const missing=r.misses.split('|').filter(Boolean).map(n=>{
  const {ends}=truth[r.id].find(t=>t.n===+n);
  return {n:+n,span_original_px:+Math.hypot(...ends[0].map((x,i)=>x-ends[1][i])).toFixed(3)};
 });
 const detail={id:r.id,global,local,missing,chains:sheet.local131?.chains};
 (out[r.run]??=[]).push(detail);
}
assert.deepEqual(out.cleanF131,out.repeatF131);
for(const [k,v] of Object.entries(out)){
 console.log(k,v.reduce((n,s)=>n+s.global.length,0),v.reduce((n,s)=>n+s.local.length,0));
}
out.transfer=[];
for(const j of fs.readFileSync('transfer129/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse)){
 const dir='transfer129/'+j.index+'/';
 const sheet=json(dir+'interpret_sheet.json');
 const labels=json(dir+'detect_labels.json').items;
 const src=await decode(dir+fs.readdirSync(dir).find(n=>n.startsWith('source.')));
 const d=sheet.dimensions;
 const before=d.links.length,local=d.local122?.local_links.length??0;
 raster131(src,sheet,labels);
 gap131(src,sheet,labels);
 radial131(src,sheet,labels);
 const answer=local131(src,sheet,labels);
 out.transfer.push({index:j.index,sha:j.sha,added:d.links.length-before,addedLocal:(d.local122?.local_links.length??0)-local,chains:answer.local131?.chains.length??0});
}
console.log('transfer',out.transfer.length,out.transfer.filter(r=>r.added||r.addedLocal||r.chains));
fs.writeFileSync(file('review131.json'),JSON.stringify(out,null,2)+'\n');
