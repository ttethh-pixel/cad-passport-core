// Conservative invalidation. A change anywhere in the MCP source tree requires new observations.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const root=fileURLToPath(new URL('../../mcp/',import.meta.url));
function sources(dir){
 const rows=[];
 for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
  if(entry.name==='node_modules'||entry.name==='.git')continue;
  const f=path.join(dir,entry.name);
  if(entry.isDirectory())rows.push(...sources(f));
  else if(entry.isFile())rows.push([path.relative(root,f).replaceAll('\\','/'),hash(fs.readFileSync(f))]);
  else throw Error('Untracked dependency '+entry.name);
 }
 return rows;
}
export function fingerprint(){
 const files=sources(root).sort(([a],[b])=>a<b?-1:a>b?1:0);
 assert(files.some(([p])=>p==='package-lock.json'));
 return {schema:1,node:process.version,os:process.platform,arch:process.arch,files:files.length,mcp:hash(JSON.stringify(files))};
}
export function inputKey(stamp,job,dir){
 const settings=Object.fromEntries(Object.entries(job).filter(([k])=>/^study\d*$/.test(k)).sort());
 const hashes=['interpret_sheet.json','detect_labels.json'].map(f=>hash(fs.readFileSync(path.join(dir,f))));
 return hash(JSON.stringify([stamp,settings,job.version,job.sha,hashes]));
}
export function verify(stamp,job,dir,mode){
 assert.equal(job.study135,mode,'unexpected study mode');
 assert.equal(job.study134,'combined');
 assert.equal(job.input135,inputKey(stamp,job,dir),'Unverified inputs. Repeat from source.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(fingerprint()));
