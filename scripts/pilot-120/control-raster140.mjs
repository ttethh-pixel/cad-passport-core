// Reproducible laboratory controls for the pre-annotated 2011 raster.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';

const require=createRequire(new URL('../../mcp/package.json',import.meta.url));
const {PNG}=require('pngjs');
const [file,out]=process.argv.slice(2);
assert(file&&out);
const bytes=fs.readFileSync(file);
assert.equal(createHash('sha256').update(bytes).digest('hex'),'0172b6cd4bcec67bd48896523135ee0cfdb0a5f912aa69764178328507c4e712');
fs.mkdirSync(out);
for(const variant of ['missing','neighbor']){
 const image=PNG.sync.read(bytes);
 const target=[666,852,18,13],donor=[636,819,18,13];
 if(variant==='neighbor')PNG.bitblt(image,image,...donor,target[0],target[1]);
 else for(let y=target[1];y<target[1]+target[3];y++)image.data.fill(255,4*(y*image.width+target[0]),4*(y*image.width+target[0]+target[2]));
 fs.writeFileSync(out+'/'+variant+'.png',PNG.sync.write(image));
}
