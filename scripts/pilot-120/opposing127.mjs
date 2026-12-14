// Isolated feasibility check only. No reference positions or old MCP answers.
import fs from 'node:fs';
import {decode} from '../../mcp/dsh-raster.mjs';
function pair(src,l){
 const i=l.rotation%180?1:0,j=1-i,b=l.box;
 const width=b[2+i],height=b[2+j];
 if(width<20||width>240||height<10||height>65)return;
 const ink=(u,v)=>{
   const x=i?v:u,y=i?u:v;
   if(x<0||x>=src.width||y<0||y>=src.height)return false;
   const k=(x+y*src.width)*4,d=src.data;
   return (765-d[k]-d[k+1]-d[k+2])*d[k+3]>189*255;
 };
 const options=[];
 const center=Math.round(b[j]+(height-1)/2);
 for(let t=center-4;t<=center+4;t++){
   const heads=dir=>{
     const result=[];
     for(let u=b[i];u<b[i]+width;u++){
       if(!ink(u,t)||ink(u-dir,t)||!ink(u+dir*3,t))continue;
       const broad=(q,w)=>ink(u+q*dir,t-w)&&ink(u+q*dir,t+w);
       if(broad(2,3))continue;
       for(let k=8;k<=24;k++){
         if(!broad(k,3)||broad(k+1,2)||!broad(k-2,2)||!broad(Math.round(k*.65),2))continue;
         if(!ink(u+dir*(k+5),t)||!ink(u+dir*(k+7),t))continue;
         let length=0;
         while(length<k&&ink(u+dir*length,t))length++;
         if(length===k)result.push({u,k});
       }
     }
     return result;
   };
   const left=heads(-1);
   if(!left.length)continue;
   const right=heads(1);
   for(const a of left)for(const b of right){
     const delta=b.u-a.u;
     if(Math.abs(a.k-b.k)>2||delta<5||delta>Math.min(36,a.k+b.k))continue;
     options.push({points:[a.u,b.u].map(u=>i?[t,u]:[u,t]),lengths:[a.k,b.k]});
   }
 }
 if(options.length===1)return options[0];
}
const dir=process.argv[2];
for(const job of fs.readFileSync(dir+'/jobs.jsonl','utf8').trim().split('\n').map(JSON.parse)){
 const base=dir+'/'+job.index+'/';
 const src=await decode(base+fs.readdirSync(base).find(x=>x.startsWith('source.')));
 const labels=JSON.parse(fs.readFileSync(base+'detect_labels.json','utf8')).items;
 for(const l of labels){
   const found=pair(src,l);
   if(found)console.log(JSON.stringify({index:job.index,label_id:l.id,...found}));
 }
}
