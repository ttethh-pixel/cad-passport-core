import {profile} from './profiles.mjs';

// Integrate the ordered CSG history in Z columns. Crossings in X and the
// layer depths are analytic. Only Y is sampled, split at every feature edge.
const number=n=>Number.isFinite(n)&&Math.abs(n)<=1e6;
const positive=n=>number(n)&&n>0;
const demand=(ok,why='INVALID_GEOMETRY')=>{if(!ok)throw Error(why);};
const sorted=values=>[...new Set(values)].sort((a,b)=>a-b);
function compile(ops){
 demand(Array.isArray(ops)&&ops.length>0&&ops.length<=32,'OPERATION_LIMIT');
 const faces=[],ys=[],edges=[],circles=[];
 let low=0,high=0,stock=0,orthogonal=true;
 for(const [i,row] of ops.entries()){
  demand(Array.isArray(row)&&row.length<=7);
  const [kind,a,b,c,d,e,f]=row;
  const circle=(x,y,r,sign=1)=>{
   demand(circles.length<128,'CIRCLE_LIMIT');
   circles.push({x,y,r,i,sign});ys.push(y-r,y+r);
   orthogonal=false;
  };
  const polygon=p=>{
   demand(Array.isArray(p)&&p.length<=200&&edges.length+p.length<=512&&
    p.every(q=>Array.isArray(q)&&q.length===2&&q.every(number)),'PROFILE_LIMIT');
   const area=profile({points:p}).area_mm2;
   for(const [j,[x,y]] of p.entries()){
    const [u,v]=p[(j+1)%p.length];
    ys.push(y);
    if(y===v)continue;
    if(x!==u)orthogonal=false;
    edges.push({i,x,y,u,v});
   }
   return area;
  };
  if(i===0){
   let h;
   if(kind==='block'&&row.length===4){
    demand([a,b,c].every(positive));
    polygon([[-a/2,-b/2],[a/2,-b/2],[a/2,b/2],[-a/2,b/2]]);
    h=c;stock=a*b*c;
   }else if(kind==='profile'&&row.length===3){
    demand(positive(a));h=a;stock=polygon(b)*a;
   }else if(kind==='ring'&&row.length===4||kind==='cylinder'&&row.length===3){
    h=row.at(-1);demand(positive(a)&&positive(h));
    circle(0,0,a/2);
    if(kind==='ring'){demand(positive(b)&&b<a);circle(0,0,b/2,-1);}
    stock=Math.PI*(a*a-(kind==='ring'?b*b:0))*h/4;
   }else throw Error('UNSUPPORTED_STOCK');
   low=kind==='profile'?0:-h/2;high=low+h;
   faces.push({lo:low,hi:high,fill:true});
  }else if(kind==='pad'){
   demand(row.length===6&&positive(a)&&positive(d)&&number(b)&&number(c)&&(e==='max'||e==='min'));
   circle(b,c,a/2);
   const top=e==='max',start=top?faces[0].hi:faces[0].lo,end=start+(top?d:-d);
   faces.push({lo:Math.min(start,end),hi:Math.max(start,end),fill:true});
   high=Math.max(high,end);low=Math.min(low,end);
  }else if(kind==='pocket'||kind==='boss'){
   const fill=kind==='boss',top=c==='max';
   demand(row.length===4&&positive(a)&&(top||c==='min')&&(fill||a<high-low));
   polygon(b);
   const start=top?high:low,end=start+(top===fill?a:-a);
   faces.push({lo:Math.min(start,end),hi:Math.max(start,end),fill});
   if(fill){if(top)high=end;else low=end;}
  }else if(['hole','blind','pattern'].includes(kind)){
   const arity=kind==='hole'?4:6;
   demand(row.length===arity||row.length===arity+1);
   demand(row.length===arity||(arity===4?d:f)==='Z','UNSUPPORTED_AXIS');
   demand(positive(a)&&number(b)&&number(c));
   let lo=low,hi=high;
   if(kind==='blind'){
    demand(positive(d)&&d<high-low&&(e==='max'||e==='min'));
    if(e==='max')lo=high-d;else hi=low+d;
   }
   if(kind==='pattern'){
    demand(Number.isInteger(d)&&d>=2&&d<=100&&positive(e));
    for(let j=0;j<d;j++)circle(b+e/2*Math.cos(j*2*Math.PI/d),c+e/2*Math.sin(j*2*Math.PI/d),a/2);
   }else circle(b,c,a/2);
   faces.push({lo,hi,fill:false});
  }else throw Error('UNSUPPORTED_OPERATION');
 }
 return {faces,ys:sorted(ys),edges,circles,stock,orthogonal};
}

function integrate({ys,edges,circles,faces},samples){
 const zs=sorted(faces.flatMap(({lo,hi})=>[lo,hi]));
 const changes=new Float64Array(faces.length),cache=new Map();
 const counts=new Int16Array(faces.length);
 // Identical XY operation memberships share one ordered material history.
 function column(mask){
  if(cache.has(mask))return cache.get(mask);
  demand(cache.size<2048,'COLUMN_LIMIT');
  const amounts=new Float64Array(faces.length);
  for(let k=1;k<zs.length;k++){
   let filled=false;
   for(let i=0;i<faces.length;i++){
    if(!(mask&(1<<i)))continue;
    const {lo,hi,fill}=faces[i];
    if(fill===filled||zs[k-1]<lo||zs[k]>hi)continue;
    amounts[i]+=zs[k]-zs[k-1];filled=fill;
   }
  }
  cache.set(mask,amounts);
  return amounts;
 }
 const step=(ys.at(-1)-ys[0])/samples;
 let budget=1500000;
 function strip(y,weight){
  const events=[];
  for(const {i,x,y:v,u,v:w} of edges){
   if((v>y)!==(w>y))events.push({x:x+(y-v)*(u-x)/(w-v),i,sign:0});
  }
  for(const {i,x,y:v,r,sign} of circles){
   const l=r*r-(y-v)**2;
   if(l<=0)continue;
   const dx=Math.sqrt(l);
   events.push({x:x-dx,i,sign},{x:x+dx,i,sign:-sign});
  }
  budget-=events.length*faces.length;
  demand(budget>=0,'INTEGRATION_LIMIT');
  events.sort((a,b)=>a.x-b.x);
  counts.fill(0);
  let mask=0,last=0;
  for(const {x,i,sign} of events){
   if(mask&&x>last){
    const depths=column(mask),area=weight*(x-last);
    for(let k=0;k<depths.length;k++)changes[k]+=area*depths[k];
   }
   if(!sign)mask^=1<<i;
   else if((counts[i]+=sign)>0)mask|=1<<i;
   else mask&=~(1<<i);
   last=x;
  }
 }
 for(let k=1;k<ys.length;k++){
  // Refine near small bores even if the stock is orders of magnitude larger.
  const length=ys[k]-ys[k-1];
  let spacing=step;
  for(const {y,r} of circles){
   if(ys[k]>y-r&&ys[k-1]<y+r)spacing=Math.min(spacing,8*r/samples);
  }
  const n=Math.max(1,Math.ceil(length/spacing)),dy=length/n;
  demand(Number.isFinite(n)&&n<=samples+1);
  for(let j=0;j<n;j++){
   const mid=ys[k-1]+(j+.5)*dy;
   if(samples===1)strip(mid,dy);
   else for(const sign of [-1,1])strip(mid+sign*dy/Math.sqrt(12),dy/2);
  }
 }
 return Array.from(changes,(v,i)=>faces[i].fill||v===0?v:-v);
}

export function estimateVolume(ops){
 try{
  const spec=compile(ops),exact=spec.orthogonal||ops.length===1;
  const delta=ops.length===1?[spec.stock]:integrate(spec,exact?1:128);
  const coarse=exact?delta:integrate(spec,48);
  const variation=delta.reduce((s,v,i)=>s+Math.abs(v-coarse[i]),0);
  const volume=delta.reduce((a,b)=>a+b,0);
  demand(Number.isFinite(volume)&&volume>=0,'UNSTABLE_INTEGRAL');
  return {status:exact?'exact':'estimated',volume_mm3:volume,stock_mm3:delta[0],
   removed_mm3:delta.slice(1).reduce((s,v)=>s-Math.min(v,0),0),
   added_mm3:delta.slice(1).reduce((s,v)=>s+Math.max(v,0),0),
   delta_mm3:delta,sampling_change_mm3:variation};
 }catch(error){
  return {status:'unsupported',volume_mm3:null,removed_mm3:null,added_mm3:null,reason:error.message};
 }
}
