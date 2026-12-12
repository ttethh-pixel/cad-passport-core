import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {PNG} from 'pngjs';
import jpeg from 'jpeg-js';

export const guided=true;

export async function decode(file){
  const data=await readFile(file);
  if(data.length>32*1024*1024)throw Error('Image exceeds 32 MiB');
  if(data[0]===255&&data[1]===216)return jpeg.decode(data,{maxResolutionInMP:24,maxMemoryUsageInMB:384});
  if(data.length<33||data.toString('ascii',1,4)!=='PNG'||data.toString('ascii',12,16)!=='IHDR'
    ||data.readUInt32BE(16)*data.readUInt32BE(20)>24000000)throw Error('Use PNG/JPEG up to 24 MP');
  return PNG.sync.read(data);
}

export async function fragment(file,box){
  const [x,y,w,h]=box;
  if(box.length!==4||!box.every(Number.isSafeInteger)||x<0||y<0||w<1||h<1||w*h>4000000)
    throw Error('Invalid crop');
  const src=await decode(file);
  if(x+w>src.width||y+h>src.height)throw Error('Crop outside image');
  const out=new PNG({width:w,height:h});
  PNG.bitblt(src,out,x,y,w,h,0,0);
  return {box,png:PNG.sync.write(out).toString('base64')};
}

export async function worker(file,mode,{box=''}={}){
  const {data,width,height}=await decode(file);
  if(mode==='ink'){
    const points=[],step=Math.max(1,Math.ceil(Math.sqrt(width*height/50000)));
    for(let y=0;y<height;y+=step)for(let x=0;x<width;x+=step){
      const i=4*(y*width+x);
      if(data[i+3]>100&&data[i]+data[i+1]+data[i+2]<600)points.push([x,y]);
    }
    return JSON.stringify({width,height,points,layout_candidates:[]});
  }
  if(mode!=='overlay')throw Error('Unsupported raster mode');
  const scale=Math.min(1,1400/Math.max(width,height));
  const out=new PNG({width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))});
  // Area average preserves thin lines in the overview. All readings use original pixels.
  for(let y=0;y<out.height;y++)for(let x=0;x<out.width;x++){
    let n=0,r=0,g=0,b=0;
    for(let v=Math.floor(y*height/out.height);v<Math.floor((y+1)*height/out.height);v++)
      for(let u=Math.floor(x*width/out.width);u<Math.floor((x+1)*width/out.width);u++){
        const i=4*(v*width+u),a=data[i+3]/255;
        r+=255+(data[i]-255)*a;g+=255+(data[i+1]-255)*a;b+=255+(data[i+2]-255)*a;n++;
      }
    const j=4*(y*out.width+x);
    out.data[j]=r/n;out.data[j+1]=g/n;out.data[j+2]=b/n;out.data[j+3]=255;
  }
  for(const item of box.split(';').filter(Boolean)){
    const [x,y,w,h]=item.split(',').map(n=>Math.round(Number(n)*scale));
    for(let v=y;v<Math.min(y+h,out.height);v++)for(let u=x;u<Math.min(x+w,out.width);u++){
      const i=4*(v*out.width+u);
      out.data[i]=255;out.data[i+1]*=.7;out.data[i+2]*=.4;
    }
  }
  return PNG.sync.write(out).toString('base64');
}

export function enlarge(png,rotation=0){
  if(![0,90,180,270].includes(rotation))throw Error('Invalid rotation');
  const src=PNG.sync.read(Buffer.from(png,'base64')),w=src.width,h=src.height;
  const factor=Math.min(4,Math.max(1,Math.floor(1400/Math.max(w,h))));
  const out=new PNG({width:(rotation%180?h:w)*factor,height:(rotation%180?w:h)*factor});
  for(let y=0;y<out.height;y++)for(let x=0;x<out.width;x++){
    const u=Math.floor(x/factor),v=Math.floor(y/factor);
    const [a,b]=rotation===90?[v,h-1-u]:rotation===180?[w-1-u,h-1-v]:rotation===270?[w-1-v,u]:[u,v];
    const i=4*(b*w+a),j=4*(y*out.width+x);
    src.data.copy(out.data,j,i,i+4);
  }
  return {png:PNG.sync.write(out).toString('base64'),rotation,factor};
}

export async function secondOpinion(store,{drawing_id,revision,box,rotation}){
  const {fragments:[{png}]}=await store.requestModelOcr(drawing_id,revision,[box]);
  const exe=process.env.TFLEX_TESSERACT||fileURLToPath(new URL('./ocr-runtime/tesseract.exe',import.meta.url));
  if(!path.isAbsolute(exe))throw Error('Set absolute TFLEX_TESSERACT path');
  const args=['stdin','stdout','-l','eng','--psm','7'];
  if(!process.env.TFLEX_TESSERACT)args.push('--tessdata-dir',path.join(path.dirname(exe),'tessdata'));
  const input=Buffer.from(enlarge(png,rotation).png,'base64');
  const text=await new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{windowsHide:true,timeout:15000});
    let value='';
    child.on('error',()=>reject(Error('Optional Tesseract unavailable. Set TFLEX_TESSERACT.')));
    child.stdin.on('error',reject);
    child.stdout.setEncoding('utf8').on('data',x=>{value+=x;});
    child.stderr.resume();
    child.on('close',code=>code===0?resolve(value.trim()):reject(Error('Tesseract failed. Check eng.traineddata.')));
    child.stdin.end(input);
  });
  return {drawing_id,revision,box,text,engine:'tesseract',confirmed:false,passport_changed:false};
}
