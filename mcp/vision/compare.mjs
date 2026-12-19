import {PNG} from 'pngjs';
import {valid} from './regions.mjs';
const N=180;
export function edges(src,box,mask=[],{rendered=false}={}){
 const [x,y,w,h]=valid(box,src),{width,data}=src;
 let l=w,r=-1,t=h,b=-1;
 const m=new Uint8Array(w*h);
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const k=4*((y+j)*width+x+i);
  if(rendered){
   if(i===0||j===0||i+1===w||j+1===h)continue;
   const horizontal=4,vertical=4*width;
   for(let channel=0;channel<3;channel++){
    const c=k+channel;
    if(Math.max(data[c-horizontal],data[c+horizontal],
      data[c-vertical],data[c+vertical])-data[c]>=22){m[j*w+i]=1;break;}
   }
  }else if(Math.min(data[k],data[k+1],data[k+2])<198)m[j*w+i]=1;
 }
 for(const [a,c,d,e] of mask){
  const start=Math.max(0,a-x-2),end=Math.min(w,a+d-x+2);
  if(start>=end)continue;
  for(let j=Math.max(0,c-y-2);j<Math.min(h,c+e-y+2);j++)m.fill(0,j*w+start,j*w+end);
 }
 for(let j=0;j<h;j++)for(let i=0;i<w;i++)if(m[j*w+i]){
  l=Math.min(i,l);r=Math.max(i,r);t=Math.min(t,j);b=Math.max(b,j);
 }
 if(r-l<6||b-t<6)return null;
 const out=new Uint8Array(N*N),k=(N-7)/Math.max(r-l,b-t);
 for(let j=t;j<=b;j++)for(let i=l;i<=r;i++){
  const index=j*w+i;
  if(!m[index]||(i>0&&i+1<w&&m[index+1]&&m[index-1]&&m[index+w]&&m[index-w]))continue;
  const u=Math.round((i-(l+r)/2)*k+(N-1)/2),v=Math.round((j-(t+b)/2)*k+(N-1)/2);
  out[v*N+u]=1;
 }
 return {out,ratio:(r-l)/(b-t),bounds:[l+x,t+y,r-l+1,b-t+1]};
}
function near(a){
 const out=new Uint8Array(N*N);
 for(let i=0;i<a.length;i++)if(a[i])for(let j=-2;j<=2;j++)out.fill(1,i+j*N-2,i+j*N+3);
 return out;
}
function hit(a,b){
 let n=0,count=0;
 for(let i=0;i<a.length;i++)if(a[i]){n++;if(b[i])count++;}
 return n?count/n:0;
}
function longestUnmatched(strokes,reference){
 const pending=strokes.map((pixel,i)=>pixel&&!reference[i]?1:0);
 let largest=0;
 for(let i=0;i<pending.length;i++){
  if(!pending[i])continue;
  const queue=[i];
  pending[i]=0;
  for(let j=0;j<queue.length;j++){
   const at=queue[j],x=at%N,y=Math.floor(at/N);
   for(let row=Math.max(0,y-1);row<=Math.min(N-1,y+1);row++){
    for(let col=Math.max(0,x-1);col<=Math.min(N-1,x+1);col++){
     const next=row*N+col;
     if(pending[next]){pending[next]=0;queue.push(next);}
    }
   }
  }
  largest=Math.max(largest,queue.length);
 }
 return largest;
}
export function compareEdges(a,b){
 if(!a||!b)return {status:'empty',score:0};
 const options=[];
 const pad=near(a.out);
 for(const mirror of [false,true]){
  const data=mirror?b.out.map((_,i)=>b.out[i+N-1-2*(i%N)]):b.out;
  const nearModel=near(data),found=hit(data,pad),coverage=hit(a.out,nearModel);
  const score=2*found*coverage/(found+coverage||1);
  options.push({mirror,found,coverage,score,...(!mirror&&{
   largest_missing_px:longestUnmatched(a.out,nearModel),largest_extra_px:longestUnmatched(data,pad)
  })});
 }
 const best=options.sort((a,b)=>b.score-a.score)[0],ratio_error=Math.abs(Math.log(b.ratio/a.ratio));
 return {...best,direct:options.find(option=>!option.mirror),ratio_error,mirror_ambiguous:Math.abs(options[0].score-options[1].score)<.03,
  status:ratio_error>.13||best.score<.45?'review':'candidate'};
}
export async function compareNative(src,found,views,a,preview){
 const request=a.matches??['front','top','right'].map(view=>({view}));
 if(!Array.isArray(request)||!request.length||request.length>6)throw Error('Select one to six orthographic views');
 const unavailable=[],matches=[],cache=new Map(),fragments=[];
 for(const {view,box,view_id} of request){
  if(!['front','back','top','bottom','left','right'].includes(view))throw Error('Expected orthographic view');
  const options=box?[{id:view_id,box}]:views.filter(v=>!view_id||v.id===view_id).slice(0,16);
  let result;
  try{result=await preview({document_id:a.document_id,expected_revision:a.expected_revision,view});}
  catch(e){
   if(!/MODEL_PREVIEW_UNKNOWN_VIEW|UNSUPPORTED_VIEW/.test(e.message))throw e;
   unavailable.push({view,reason:e.message});continue;
  }
  if(result.document_id!==a.document_id||result.revision!==a.expected_revision)throw Error('CAD_REVISION_CHANGED');
  const png=PNG.sync.read(Buffer.from(result.png,'base64')),ref=edges(png,[0,0,png.width,png.height],[],{rendered:true});
  const scores=options.map(v=>{
   const key=JSON.stringify(v.box);
   if(!cache.has(key))cache.set(key,edges(src,v.box,found.map(l=>l.box)));
   const x=cache.get(key);
   return {view_id:v.id,box:v.box,ink:x?.bounds,...compareEdges(x,ref)};
  }).sort((a,b)=>b.score-a.score);
  const ambiguous=scores.length>1&&scores[0].score-scores[1].score<.04;
  matches.push({view,ambiguous,candidates:scores.slice(0,3)});
  fragments.push({view,png:result.png});
 }
 return {matches,fragments,unavailable,complete:!unavailable.length,document_id:a.document_id,expected_revision:a.expected_revision,
  scope:'Согласованность контуров с допуском 2 пикселя на нормализованном поле 180×180. Выносные, штриховка и соседние виды влияют на оценку. Совпадение проекций не доказывает форму.'};
}
