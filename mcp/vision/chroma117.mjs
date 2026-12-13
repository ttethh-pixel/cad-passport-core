// The public detector verifies at most 120 candidate centres. Avoid paying
// for thousands of radius searches on a dense sheet. The threshold remains
// unchanged on small windows and on sheets with sparse linework.
export function circleBudget117(count,area,oldVotes,edgeMask,smallPass){
 if(oldVotes!==35||!Number.isSafeInteger(count)||!Number.isSafeInteger(area)||
   area<640000||area>1210000||count<42000||count<area*.055||count>area*.09)return oldVotes;
 const {cols:w,rows:h,data}=edgeMask??{};
 if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w*h!==area||data?.length!==area)return oldVotes;
 // A regular pattern of small holes can disappear at high vote thresholds.
 // Even one isolated, approximately circular Canny boundary vetoes this path.
 const visited=new Uint8Array(area),queue=new Int32Array(count),repeated=smallPass&&new Map();
 let preserve=false;
 for(let j=0;j<area;j++){
  if(!data[j]||visited[j])continue;
  let l=w,r=0,t=h,b=0,end=1;
  queue[0]=j;visited[j]=1;
  for(let i=0;i<end;i++){
   const k=queue[i],x=k%w,y=(k-x)/w;
   l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
   for(let a=Math.max(x-1,0);a<=Math.min(x+1,w-1);a++)for(let u=Math.max(y-1,0);u<=Math.min(y+1,h-1);u++){
    const m=u*w+a;
    if(!data[m]||visited[m])continue;
    if(end===count)return oldVotes;
    visited[m]=1;queue[end++]=m;
   }
  }
  const dx=r-l,dy=b-t;
  // Centre lines split small rims into arcs or connect them to crosses.
  // Repeated compact components are a reason to try smaller radii separately,
  // not a count of drillings. Compare inclusive bounds and ink mass to
  // tolerate rasterisation differences. Never add circles from these votes.
  const width=dx+1,height=dy+1;
  if(repeated&&end>=24&&Math.min(width,height)>=8&&Math.max(width,height)<=120){
   const key=[Math.round(width/3),Math.round(height/3),Math.round(end/16)].join(',');
   const frequency=(repeated.get(key)??0)+1;
   if(frequency>=8){
    smallPass.maxRadius=Math.max(smallPass.maxRadius??0,Math.min(48,Math.max(12,Math.min(width,height)+3)));
    smallPass.repetitions=Math.max(smallPass.repetitions??0,frequency);
   }
   repeated.set(key,frequency);
  }
  if(dx<9||Math.abs(dx-dy)>2||end<2.5*dx||end>4.5*dx)continue;
  const radius=(dx+dy)/4;
  let support=0;
  for(let i=0;i<end;i++){
   const k=queue[i],x=k%w,y=(k-x)/w;
   if(Math.abs(Math.hypot(x-(l+r)/2,y-(t+b)/2)-radius)<=1.5)support++;
  }
  if(support>.87*end){
   if(!repeated)return oldVotes;
   preserve=true;
  }
 }
 return preserve?oldVotes:75;
}

// Analysis copy only. Never change the source, its coordinate system or
// the pixels that the text detector marked for the reader.
function palette(r,g,b){
 const hi=Math.max(r,g,b),d=hi-Math.min(r,g,b);
 const h=hi===r?(g-b)/d:hi===g?2+(b-r)/d:4+(r-g)/d;
 return (12+Math.round(2*h))%12;
}

// Recognise a frame only with all four long sides close to the paper
// margins. A full-height line alone may well be a real workpiece edge.
function paperFrame(xCounts,yCounts,w,h){
 function sides(counts,length){
  const n=counts.length,limit=Math.floor(n*.09);
  let a=-1,b=-1;
  for(let i=0;i<=limit;i++){
   if(counts[i]>=.83*length)a=i;
   if(counts[n-1-i]>=.83*length)b=n-1-i;
  }
  return a<0||b<0?null:[a,b];
 }
 const x=sides(xCounts,h),y=sides(yCounts,w);
 return x&&y?[...x,...y]:null;
}

export function chroma117(src,labels=[],chromaFloor=36){
 const {width:w,height:h,data:p}=src??{},n=w*h;
 const skip={src,evidence:null};
 if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<96||h<96||n>8000000||
  !(p instanceof Uint8Array||p instanceof Uint8ClampedArray)||p.length!==n*4||
  !Array.isArray(labels)||labels.length>3000)return skip;
 const colors=new Uint32Array(12);
 let visible=0,color=0,black=0;
 const layer=new Uint8Array(n);
 for(let j=0,i=0;j<n;j++,i+=4){
  const a=p[i+3]/255,r=255-(255-p[i])*a,g=255-(255-p[i+1])*a,b=255-(255-p[i+2])*a;
  const min=Math.min(r,g,b);
  if(min>=220)continue;
  visible++;
  if((r+g+b)<168)black++;
  if(min<=180&&Math.max(r,g,b)-min>=chromaFloor){
   const k=palette(r,g,b);
   colors[k]++;color++;layer[j]=k+1;
  }else if(r+g+b<645)layer[j]=13;
 }
 if(visible>n*.24||visible<Math.max(w,h))return skip;
 const peak=colors.indexOf(Math.max(...colors));
 const faded=color<visible*.01&&black<visible*.04;
 if(!faded&&(colors[peak]<color*.55||colors[peak]<visible*.14))return skip;
 const xs=new Uint32Array(w),ys=new Uint32Array(h);
 let count=0;
 for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
  const d=Math.abs(layer[i]-peak-1);
  if(faded?layer[i]===13:layer[i]&&layer[i]<=12&&(d<=1||d===11)){
   layer[i]=1;xs[x]++;ys[y]++;count++;
  }else layer[i]=0;
 }
 const frame=paperFrame(xs,ys,w,h);
 // Opposite sides of a box or isolated labels must not establish an
 // entire geometry layer. Require multiple drawing-sized components.
 const q=new Int32Array(count);
 const regions=[];
 let bodies=0,frames=0,points=0,end=0;
 function visit(j){if(layer[j]===1){layer[j]=2;q[end++]=j;}}
 for(let seed=0;seed<n;seed++){
  if(layer[seed]!==1)continue;
  let left=w,right=0,top=h,bottom=0;
  end=0;visit(seed);
  for(let k=0;k<end;k++){
   const j=q[k],x=j%w,y=(j-x)/w;
   left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
   for(let t=j-w;t<=j+w;t+=w){
    if(t<0||t>=n)continue;
    if(x)visit(t-1);
    visit(t);
    if(x<w-1)visit(t+1);
   }
  }
  const dx=right-left+1,dy=bottom-top+1;
  if(frame&&left<=frame[0]+2&&right>=frame[1]-2&&top<=frame[2]+2&&bottom>=frame[3]-2){
   // Do not hide a silhouette, callout or table joined to the drawing
   // area. Leave borderline cases to the existing unmodified pipeline.
   for(let k=0;k<end;k++){
    const x=q[k]%w,y=(q[k]-x)/w;
    if(x>.16*w&&x<.84*w&&y>.23*h&&y<.77*h)return skip;
   }
   frames++;
   for(let k=0;k<end;k++)layer[q[k]]=3;
  }else if(dx*dy>=.003*n&&dx>=.045*w&&dy>=.04*h&&end>=dx+dy&&end<.28*dx*dy){
   bodies++;points+=end;
   if(regions.length<32)regions.push([left,top,dx,dy]);
  }
 }
 if(bodies<2||points<count*.12)return skip;
 let budget=n*2;
 for(const label of labels){
  const box=label?.box;
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isSafeInteger))return skip;
  const [x,y,a,b]=box;
  if(x<0||y<0||a<1||b<1||x+a>w||y+b>h||(budget-=a*b)<0)return skip;
  for(let j=y;j<y+b;j++)layer.fill(4,j*w+x,j*w+x+a);
 }
 const data=Buffer.from(p);
 let boosted=0,removed=0;
 for(let j=0,i=0;j<n;j++,i+=4){
  if(layer[j]===2){
   if((p[i]+p[i+1]+p[i+2])*p[i+3]+765*(255-p[i+3])>=168*255)boosted++;
   data[i]=data[i+1]=data[i+2]=0;data[i+3]=255;
  }else if(layer[j]===3){
   data[i]=data[i+1]=data[i+2]=255;removed++;
  }
 }
 if(boosted<points*.08)return skip;
 return {src:{...src,data},regions:faded?[]:regions,evidence:{code:'CHROMA_MASK',review_only:true,
  palette:faded?'faded':peak,bodies,frames,boosted,removed}};
}
