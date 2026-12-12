// Local transport test only. Never reads reference passports or calls a model or CAD.
import {readdir} from 'node:fs/promises';
import path from 'node:path';
import {worker,fragment} from '../mcp/dsh-raster.mjs';
import {tiles} from '../mcp/vision-sweep.mjs';
const root=path.resolve(process.argv[2]);
let sheets=0,frames=0;
for(const task of await readdir(root)){
  if(!/^\d+$/.test(task))continue;
  if(Number(task)<Number(process.argv[3]??0))continue;
  if(!(await readdir(path.join(root,task))).includes('source')){
    console.warn('Skipped: no source directory',task);continue;
  }
  const source=path.join(root,task,'source');
  for(const file of await readdir(source)){
    if(!/\.(png|jpe?g)$/i.test(file))continue;
    const img=path.join(source,file);
    const meta=JSON.parse(await worker(img,'ink'));
    const plan=tiles(meta);
    const preview=Buffer.from(await worker(img,'overlay'),'base64');
    if(Math.max(preview.readUInt32BE(16),preview.readUInt32BE(20))>1400)throw Error(file);
    for(const box of plan){
      const buf=Buffer.from((await fragment(img,box)).png,'base64');
      if(buf.readUInt32BE(16)!==box[2]||buf.readUInt32BE(20)!==box[3])throw Error(file);
      frames++;
    }
    sheets++;
    console.log(task,file,meta.width,meta.height,plan.length);
  }
}
console.log({sheets,frames});
