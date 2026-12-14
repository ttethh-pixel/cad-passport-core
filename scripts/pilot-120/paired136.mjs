// Alternate which process goes first, using a new server and data directory per observation.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const [a,b,...images]=process.argv.slice(2);
assert(images.length>0&&a!==b);
for(const dir of [a,b])fs.mkdirSync(dir);
for(const [k,image] of images.entries()){
 const runs=[[a,'baseline'],[b,'combined']];
 if(k%2)runs.reverse();
 for(const [dir,mode] of runs){
  const tmp=path.join(dir,'run-'+(k+1));
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('run136.mjs',import.meta.url)),mode,tmp,image],
   {encoding:'utf8',windowsHide:true});
  if(result.error)throw result.error;
  if(result.status!==0)throw Error(result.stderr+' '+result.stdout);
  const j=JSON.parse(fs.readFileSync(path.join(tmp,'jobs.jsonl'),'utf8'));
  assert.equal(j.index,1);
  assert.equal(j.study136,mode==='baseline'?'':mode);
  const dest=path.join(dir,String(k+1));
  fs.cpSync(path.join(tmp,'1'),dest,{recursive:true,force:false,errorOnExist:true});
  fs.appendFileSync(path.join(dir,'jobs.jsonl'),JSON.stringify({...j,index:k+1,order:runs[0][0]===dir?1:2})+'\n');
  fs.appendFileSync(dir+'.log',result.stdout);
  console.log(dir,k+1,j.total_s);
 }
}
