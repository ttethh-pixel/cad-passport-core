// Correct representation only. A centre, radius, or two corners do not specify a polygon.
const contour=new Set(['profile','boss','pocket']);
const number=n=>Number.isFinite(n)&&Math.abs(n)<=1e6;
const xy=p=>Array.isArray(p)&&p.length===2&&p.every(number);
const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];
const turn=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
function simple(p){
 const n=p.length;
 if(n<3||n>200||!p.every(xy)||new Set(p.map(v=>v.join(','))).size!==n)return false;
 let area=0;
 for(let i=0;i<n;i++){
  const a=p[i],b=p[(i+1)%n],next=p[(i+2)%n];
  area+=turn(p[0],a,b);
  if(!turn(a,b,next)&&(a[0]-b[0])*(next[0]-b[0])+(a[1]-b[1])*(next[1]-b[1])>0)return false;
  for(let j=i+2;j<n;j++){
   if(!i&&j===n-1)continue;
   const c=p[j],d=p[(j+1)%n];
   if([0,1].some(k=>Math.max(a[k],b[k])<Math.min(c[k],d[k])||Math.max(c[k],d[k])<Math.min(a[k],b[k])))continue;
   if(turn(a,b,c)*turn(a,b,d)<=0&&turn(c,d,a)*turn(c,d,b)<=0)return false;
  }
 }
 return Math.abs(area)>1e-10;
}

export function normalizePoints(draft){
 if(!Array.isArray(draft?.ops))return draft;
 let result=draft;
 draft.ops.forEach((op,i)=>{
  if(!Array.isArray(op)||!contour.has(op[0])||!Array.isArray(op[2]))return;
  // Changing vertex indices might invalidate an annotation or a corner operation.
  if(op[0]==='profile'&&op[3]!==undefined||draft.evidence?.some?.(e=>e?.op===i+1))return;
  let p=op[2];
  if(p.length>402)return;
  if(p.length===1&&Array.isArray(p[0])&&p[0].length>=3)p=p[0];
  if(p.length>402)return;
  if(p.every(number)&&p.length%2===0)p=Array.from({length:p.length/2},(_,j)=>p.slice(j*2,j*2+2));
  if(p.every(v=>v&&typeof v==='object'&&Object.keys(v).length===2&&number(v.x)&&number(v.y)))p=p.map(v=>[v.x,v.y]);
  if(!p.every(xy))return;
  p=p.filter((v,j)=>!j||!same(v,p[j-1]));
  if(p.length>1&&same(p[0],p.at(-1)))p.pop();
  if(JSON.stringify(p)===JSON.stringify(op[2])||!simple(p))return;
  if(result===draft)result=structuredClone(draft);
  result.ops[i][2]=structuredClone(p);
 });
 return result;
}

export function pointIssues(draft){
 if(!Array.isArray(draft?.ops))return [];
 return draft.ops.flatMap((op,i)=>{
  if(!Array.isArray(op)||!contour.has(op[0]))return [];
  const rows=op[2],count=Array.isArray(rows)?rows.length:0;
  const reason=count<3||count>200?'POINTS':!rows.every(p=>Array.isArray(p)&&p.length===2)?
   'POINT_ARITY':rows.every(xy)&&!simple(rows)?'INVALID_CONTOUR':null;
  return reason?[{op:i+1,type:op[0],count,expected:'3–200 [x,y] mm, simple polygon',reason}]:[];
 });
}

const size=a=>Array.isArray(a)&&a.length===3&&a.every(n=>number(n)&&n>0);
const heightIndex={profile:1,block:3,cylinder:2,ring:3};
// Each hypothesis modifies one slot. The caller reprojects and checks locks before review.
export function operationVariants(ops,candidates){
 if(!ops?.length||!Array.isArray(candidates))return [];
 const initial=candidates.find(c=>c.origin==='draft')?.size_mm;
 if(!size(initial))return [];
 const found=[],seen=new Set([JSON.stringify(ops),...candidates.map(c=>JSON.stringify(c.ops))]);
 function patch(i,op,dimensions){
  const replacement=ops.slice();replacement[i]=op;
  const key=JSON.stringify(replacement);
  if(seen.has(key)||found.length>=4)return;
  seen.add(key);
  found.push({origin:'operation_patch',ops:structuredClone(replacement),size_mm:dimensions.slice()});
 }
 const stock=ops[0],h=heightIndex[stock[0]];
 const outer=candidates.find(c=>c.origin==='stock'&&size(c.size_mm)&&c.ops?.length===1);
 if(outer&&Number.isInteger(h)&&number(stock[h])&&stock[h]>0&&
    Math.abs(stock[h]-initial[2])<.001&&!ops.some(op=>['boss','pad'].includes(op[0]))){
  const [x,y,z]=outer.size_mm,profile=outer.ops[0];
  const roundStock=['ring','cylinder'].includes(stock[0]);
  if(Math.abs(z-stock[h])>.02&&(!roundStock||profile[0]==='cylinder')){
   const revised=stock.slice();revised[h]=z;
   patch(0,revised,[initial[0],initial[1],z]);
   if((stock[0]==='block'||stock[0]==='profile'&&stock[3]===undefined)&&
      ['block','profile'].includes(profile[0])){
    const planar=profile.slice();planar[heightIndex[profile[0]]]=stock[h];
    patch(0,planar,[x,y,initial[2]]);
   }
  }
 }
 // Keep the datum. Do not retype blind bores or choose between concentric rims.
 const holes=ops.map((o,i)=>({o,i})).filter(({o})=>o[0]==='hole'&&(o[4]??'Z')==='Z'&&o.slice(1,4).every(number));
 const rims=candidates.filter(c=>c.origin==='possible_bore').map(c=>c.ops[1]).filter(o=>o?.[0]==='hole'&&o[1]>0);
 const near=(a,b)=>Math.hypot(a[2]-b[2],a[3]-b[3])<=Math.max(.15,.05*a[1]);
 for(const {o,i} of holes){
  const matches=rims.filter(r=>near(o,r));
  if(matches.length!==1||holes.filter(t=>near(t.o,matches[0])).length!==1)continue;
  const d=matches[0][1];
  if(Math.abs(o[1]-d)<=Math.max(.1,.02*o[1]))continue;
  const revised=o.slice();revised[1]=d;
  patch(i,revised,initial);
 }
 return found;
}
