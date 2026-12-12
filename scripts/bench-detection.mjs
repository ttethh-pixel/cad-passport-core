// Checks transport and coverage of detector runs, not recognition accuracy.
import fs from 'node:fs/promises';
import path from 'node:path';
import {decode} from '../mcp/dsh-raster.mjs';
import {detectLabels} from '../mcp/vision/labels.mjs';
import {valid} from '../mcp/vision/regions.mjs';
const root=path.resolve(process.argv[2]);
let sheets=0,total=0;
for(const task of await fs.readdir(root)){
  if(!/^\d+$/.test(task))continue;
  const src=path.join(root,task,'source');
  if(!(await fs.readdir(path.dirname(src))).includes('source'))continue;
  for(const file of await fs.readdir(src)){
    if(!/\.(png|jpe?g)$/i.test(file))continue;
    const image=await decode(path.join(src,file));
    const boxes=await detectLabels(image);
    for(const b of boxes)valid(b.box,image);
    if(!boxes.length)throw Error('No labels in '+task+'/'+file);
    console.log(task,file,boxes.length);
    sheets++;total+=boxes.length;
  }
}
console.log({sheets,total});
