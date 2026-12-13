// Controlled input perturbations for the offline benchmark only.
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {decode} from '../../mcp/dsh-raster.mjs';
const require=createRequire(new URL('../../mcp/package.json',import.meta.url));
const {PNG}=require('pngjs'),jpeg=require('jpeg-js');
const hash=b=>createHash('sha256').update(b).digest('hex');
const [out,...inputs]=process.argv.slice(2);
if(!inputs.length)throw Error('Specify an empty output directory and input files');
fs.mkdirSync(out);
function reduce(src){
 const {width:w,height:h,data}=src,width=Math.round(.75*w),height=Math.round(.75*h);
 const dst=new PNG({width,height});
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const x0=x*w/width,x1=(x+1)*w/width,y0=y*h/height,y1=(y+1)*h/height;
   const sum=[0,0,0,0];
   for(let j=Math.floor(y0);j<y1;j++)for(let i=Math.floor(x0);i<x1;i++){
     const weight=(Math.min(i+1,x1)-Math.max(i,x0))*(Math.min(j+1,y1)-Math.max(j,y0));
     for(let k=0;k<4;k++)sum[k]+=weight*data[4*(j*w+i)+k];
   }
   for(let k=0;k<4;k++)dst.data[4*(y*width+x)+k]=Math.round(sum[k]/((x1-x0)*(y1-y0)));
 }
 return dst;
}
const map=[];
for(const [index,file] of inputs.entries()){
 const src=await decode(file),original=hash(fs.readFileSync(file)),small=reduce(src);
 for(const [variant,image,bytes] of [['scale75',small,PNG.sync.write(small)],['jpeg85',src,jpeg.encode(src,85).data]]){
   const name=variant+'-'+String(index+1).padStart(2,'0')+(variant==='jpeg85'?'.jpg':'.png');
   fs.writeFileSync(path.join(out,name),bytes);
   map.push({name,original,sha256:hash(bytes),variant,width:image.width,height:image.height,sx:image.width/src.width,sy:image.height/src.height});
 }
}
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(map,null,2)+'\n');
console.log(map.length,'fixtures');
