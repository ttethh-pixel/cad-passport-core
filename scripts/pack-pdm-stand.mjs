import {mkdir,realpath,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {createIO} from '../mcp/pdm/io.mjs';
import {findPart} from '../mcp/pdm/packages.mjs';
import {pixelHash} from '../mcp/pdm/stand.mjs';

const [source,destination]=process.argv.slice(2);
if(!source||!destination)throw Error('Usage: node scripts/pack-pdm-stand.mjs <PDM root> <new local export directory>');
const root=await realpath(source);
const out=path.join(await realpath(path.dirname(path.resolve(destination))),path.basename(destination));
const relative=path.relative(root,out);
if(!relative||!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative))
  throw Error('Choose an export directory outside the PDM source');
const io=createIO({root});
const raw=await io.json('_Стенд/Общие детали/Соответствие файлов.json');
const originIds=[1045,1056,1058,1019,1059,1046,1051,1015,1054,1040,1025,1047,1050,1057,1048,2007,1023,114,109,101];
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const packs=[];
for(const [i,task] of originIds.entries()){
  const matches=raw.files.filter(row=>row.source===task+'/source/input.png'&&/^Проекты\/.+\.png$/iu.test(row.destination));
  if(matches.length!==1)throw Error('Unresolved source drawing for '+task);
  const file=matches[0];
  const [bytes,pkg]=await Promise.all([
    io.read(file.destination,32*1024*1024),findPart(io,{sha256:file.sha256,exactOnly:true,operationsOnly:true})
  ]);
  const pixels=pixelHash(bytes);
  if(!pixels||!pkg.steps?.length||pkg.data.task!==task||digest(bytes)!==file.sha256)throw Error('Unverified source package '+task);
  const id='S'+String(i+1).padStart(2,'0');
  const notes=pkg.data.expected?{expected:pkg.data.expected}:{qualification:'registered_prototype'};
  const plan=Buffer.from(JSON.stringify({version:2,id,name:pkg.match.name,source_sha256:file.sha256,steps:pkg.steps,...notes})+'\n');
  packs.push({id,task,name:pkg.match.name,bytes,plan,steps:pkg.steps.length,expected:!!pkg.data.expected,
    index:{id,sha256:file.sha256,pixels,plan:digest(plan)}});
}
for(const key of ['sha256','pixels'])
  if(new Set(packs.map(p=>p.index[key])).size!==packs.length)throw Error('Duplicate source drawing');
await mkdir(out);
const stand=path.join(out,'_Стенд','T-FLEX-20');
for(const name of ['drawings','parts'])await mkdir(path.join(stand,name),{recursive:true});
for(const p of packs){
  await writeFile(path.join(stand,'drawings',p.id+'.png'),p.bytes);
  await writeFile(path.join(stand,'parts',p.id+'.json'),p.plan);
}
await writeFile(path.join(stand,'index.json'),JSON.stringify({version:1,parts:packs.map(p=>p.index)},null,2)+'\n');
await writeFile(path.join(stand,'manifest.json'),JSON.stringify({version:1,distribution:'local',
  parts:packs.map(p=>({id:p.id,task:p.task,name:p.name,steps:p.steps,reference_measurement:p.expected}))},null,2)+'\n');
console.log(packs.length+' real source PNGs and plans, '+packs.filter(p=>p.expected).length+' reference measurements');
