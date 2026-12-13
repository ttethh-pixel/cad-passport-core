// Sparse orthographic sheets of bodies of revolution. Use the original
// pixels, since a long leader may otherwise become part of the silhouette.
const overlap=(a,b,k)=>Math.min(a[k]+a[k+2],b[k]+b[k+2])-Math.max(a[k],b[k]);
function components(bits,w,h,count){
 const queue=new Int32Array(count),out=[];
 const minimum=Math.max(18,Math.min(w,h)*.016);
 for(let start=0;start<bits.length;start++){
  if(bits[start]!==1)continue;
  let n=1,l=w,t=h,r=0,b=0;
  bits[start]=2;queue[0]=start;
  for(let j=0;j<n;j++){
   const p=queue[j],x=p%w,y=(p/w)|0;
   if(x<l)l=x;if(x>r)r=x;if(y<t)t=y;if(y>b)b=y;
   for(let yy=Math.max(y-1,0);yy<=Math.min(h-1,y+1);yy++){
    for(let q=yy*w+Math.max(x-1,0),end=yy*w+Math.min(x+1,w-1);q<=end;q++)
     if(bits[q]===1){bits[q]=2;queue[n++]=q;}
   }
  }
  const a=r-l+1,d=b-t+1;
  if(Math.min(a,d)<minimum||a>.72*w||d>.72*h||n<1.5*(a+d))continue;
  if(out.length>=48)return [];
  const x=new Uint32Array(a),y=new Uint32Array(d);
  for(let j=0;j<n;j++){x[queue[j]%w-l]++;y[((queue[j]/w)|0)-t]++;}
  out.push({box:[l,t,a,d],n,x,y});
 }
 const groups=[];
 for(const g of out.sort((a,b)=>b.n-a.n)){
  if(groups.some(v=>[0,1].every(k=>overlap(v.box,g.box,k)>=.93*g.box[k+2])))continue;
  groups.push(g);
 }
 return groups;
}

// Find pairs of strong bands. Matching the length on the other profile
// removes many dimension and centre lines joined to the component.
function pairs(hist,offset){
 const peaks=[];
 let max=0;
 for(const v of hist)max=Math.max(max,v);
 for(let i=0;i<hist.length;){
  if(hist[i]<.45*max){i++;continue;}
  const left=i;let score=0;
  while(i<hist.length&&hist[i]>=.45*max)score=Math.max(score,hist[i++]);
  peaks.push({left:left+offset,right:i+offset,score:score/max});
 }
 if(peaks.length>18)return [];
 const out=[];
 for(const a of peaks)for(const b of peaks){
  const len=b.right-a.left;
  if(a===b||len<hist.length*.42)continue;
  out.push({start:a.left,len,score:a.score+b.score+len/hist.length});
 }
 return out;
}
function match(a,b){
 const pairs=[];
 for(const p of a)for(const q of b){
  const error=Math.abs(p.len-q.len);
  if(error<=Math.max(3,.025*Math.min(p.len,q.len)))
   pairs.push({p,q,score:p.score+q.score-error/10});
 }
 return pairs.sort((a,b)=>b.score-a.score);
}
function ring(bits,w,cx,cy,r){
 let on=0,off=0;
 for(let i=0;i<96;i++){
  const x=Math.cos(i*Math.PI/48),y=Math.sin(i*Math.PI/48);
  const hit=d=>bits[Math.round(cy+y*d)*w+Math.round(cx+x*d)];
  if(hit(r-2)||hit(r-1)||hit(r)||hit(r+1))on++;
  if(hit(r+5))off++;
 }
 return on>=79&&off<30;
}
function proposal(face,a,b,iso,bits,w){
 const f=face.box,u=a.box,v=b.box,s=iso.box;
 if(overlap(f,u,0)<.4*f[2]||overlap(f,v,1)<.4*f[3]||
    overlap(f,u,1)>=0||overlap(f,v,0)>=0||overlap(s,u,1)<=0||overlap(s,v,0)<=0)return;
 // An additional rectangular orthographic view cannot be assumed isometric.
 if(iso.x.some(n=>n>.65*s[3])&&iso.y.some(n=>n>.65*s[2]))return;
 const depths=match(pairs(a.y,u[1]),pairs(b.x,v[0]));
 if(!depths.length)return;
 const {p:z,q:t}=depths[0];
 for(const {p:x,q:y} of match(pairs(a.x,u[0]),pairs(b.y,v[1])).slice(0,30)){
  const circle=[x.start,y.start,x.len,y.len];
  if([0,1].some(k=>overlap(f,circle,k)<.94*circle[k+2]))continue;
  if(!ring(bits,w,x.start+(x.len-1)/2,y.start+(y.len-1)/2,(x.len+y.len)/4))continue;
  return [circle,[x.start,z.start,x.len,z.len],[t.start,y.start,t.len,y.len],s];
 }
}
export function sparse119(src,views=[]){
 const {width:w,height:h,data}=src??{};
 if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||Math.min(w,h)<96||
    w*h>16000000||data?.length!==w*h*4||!Array.isArray(views))return null;
 const bits=new Uint8Array(w*h);
 let count=0;
 for(let i=0,j=0;i<bits.length;i++,j+=4){
  if((255-Math.max(data[j],data[j+1],data[j+2]))*data[j+3]>45*255){
   bits[i]=1;count++;
  }
 }
 if(count<300||count>.1*bits.length)return null;
 const groups=components(bits,w,h,count);
 if(groups.length<4||groups.length>4&&groups[4].n>.5*groups[3].n)return null;
 const main=groups.slice(0,4);
 let answer=null;
 for(const f of main)for(const a of main)for(const b of main){
  if(f===a||a===b||f===b)continue;
  const s=main.find(v=>v!==f&&v!==a&&v!==b);
  const result=proposal(f,a,b,s,bits,w);
  if(result){
   if(answer)return null;
   answer=result;
  }
 }
 return answer;
}
