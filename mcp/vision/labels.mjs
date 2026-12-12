import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import * as ort from 'onnxruntime-web';
let session;
async function load(){
  ort.env.wasm.numThreads=1;
  const bytes=await readFile(new URL('./PP-OCRv5_mobile_det.onnx',import.meta.url));
  if(createHash('sha256').update(bytes).digest('hex')!=='a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d')throw Error('Detector checksum mismatch');
  return ort.InferenceSession.create(bytes,{executionProviders:['wasm']});
}
async function pass({width:w,height:h,data},target){
  const net=await (session??=load());
  const scale=target/Math.max(w,h),W=Math.max(1,Math.round(w*scale/32))*32,H=Math.max(1,Math.round(h*scale/32))*32,N=W*H;
  const buf=new Float32Array(3*N);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
   const i=(Math.floor(y*h/H)*w+Math.floor(x*w/W))*4;
   for(let c=0;c<3;c++)buf[c*N+y*W+x]=((data[i+c]/255-1)*data[i+3]/255+1-[.485,.456,.406][c])/[.229,.224,.225][c];
  }

  const p=(await net.run({[net.inputNames[0]]:new ort.Tensor('float32',buf,[1,3,H,W])}))[net.outputNames[0]];

  if(p.data.length!==N)throw Error('shape');
  const heat=p.data,found=[];
  for(let i=0;i<N;i++)if(heat[i]>.3){
   const q=[i];let l=W,r=0,u=H,b=0,score=heat[i];heat[i]=0;
   for(let j=0;j<q.length;j++){
     const k=q[j],x=k%W,y=Math.floor(k/W);l=Math.min(l,x);r=Math.max(r,x);u=Math.min(u,y);b=Math.max(b,y);
     for(const m of [k-W,k+W,k-1,k+1])if(heat[m]>.3&&Math.abs(m%W-x)<=1){q.push(m);score+=heat[m];heat[m]=0}
   }
   if(q.length>=8&&score/q.length>.5){
     const pad=Math.min(r-l+1,b-u+1)*.6;
     const box=[Math.max(0,l-pad)*w/W,Math.max(0,u-pad)*h/H,Math.min(W,r+1+pad)*w/W,Math.min(H,b+1+pad)*h/H].map(Math.round);
     if(box[2]>box[0]&&box[3]>box[1]) found.push(box);
   }
  }
  return found;
}

export async function detectLabels(src){
  const scales=Math.max(src.width,src.height)<=1400?[1280,864]:[2048,1536];
  const boxes=[];
  for(const scale of scales)for(const [x,y,r,b] of await pass(src,scale)){
    const w=r-x,h=b-y;
    if(boxes.some(({box:[u,v,a,d]})=>{
      const area=Math.max(0,Math.min(r,u+a)-Math.max(x,u))*Math.max(0,Math.min(b,v+d)-Math.max(y,v));
      return area/(w*h+a*d-area)>.42||Math.hypot(x+r-2*u-a,y+b-2*v-d)<Math.min(16,w,h,a,d);
    }))continue;
    boxes.push({box:[x,y,w,h],rotation:h>w?90:0});
    if(boxes.length>3000)throw Error('Too many regions. Split the drawing.');
  }
  return boxes.sort((a,b)=>a.box[1]-b.box[1]||a.box[0]-b.box[0]).map((item,i)=>({id:'L'+(i+1),...item}));
}
