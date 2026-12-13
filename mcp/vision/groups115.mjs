import {cuts114} from './cuts114.mjs';
import {wall113} from './wall113.mjs';
import {profile} from './profiles.mjs';
import {holeReview} from './holes112.mjs';
import {lost113} from './select113.mjs';

const bore=o=>o[0]==='hole'||o[0]==='blind';
const positive=v=>Number.isFinite(v)&&v>0&&v<=1e6;
const same=(a,b)=>Math.abs(a-b)<.02;

// Test the whole swept disk, not just the centre or a rectangular envelope.
// Touching a boundary also makes edits dependent on the retained operation.
function separate([,d,x,y],points){
 let inside=false;
 for(const [i,[a,b]] of points.entries()){
  const [u,v]=points[(i+1)%points.length],dx=u-a,dy=v-b;
  const t=Math.max(0,Math.min(1,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy)));
  if(Math.hypot(x-a-t*dx,y-b-t*dy)<=d/2+.02)return false;
  if((b>y)!==(v>y)&&x<a+(y-b)*dx/dy)inside=!inside;
 }
 return !inside;
}

// Extract one contiguous drill group in a mixed history. Never move a cut
// across a boss or a pocket, or transplant a stock inferred by cuts114.
export function groups115(sheet,plan,links=[],src){
 const skip={plan,changed:false,evidence:null},ops=plan?.ops;
 if(!Array.isArray(ops)||ops.length<3||ops.length>32||!Array.from(ops).every(Array.isArray))return skip;
 const [stock,...rows]=ops,[kind,w,h,t]=stock;
 if(kind!=='block'||stock.length!==4||![w,h,t].every(positive))return skip;
 const start=ops.findIndex(bore),drills=rows.filter(bore),retained=rows.filter(o=>!bore(o));
 if(start<1||!retained.length||!ops.slice(start,start+drills.length).every(bore))return skip;
 let height=t;
 for(const op of retained){
  const [type,depth,points,side]=op;
  if(!['boss','pocket'].includes(type)||op.length!==4||!positive(depth)||!['min','max'].includes(side)||
    !Array.isArray(points)||points.length<3||points.length>200)return skip;
  try{profile({points});}catch{return skip;}
  if(points.some(([x,y])=>Math.abs(x)>w/2||Math.abs(y)>h/2))return skip;
  if(type==='boss')height+=depth;
 }
 const size=plan.size_mm;
 if(size!=null){
  const dims=Array.isArray(size)?size:['X','Y','Z'].map(k=>size[k]??size[k.toLowerCase()]);
  if(dims.length!==3||!Array.from(dims).every(positive)||dims[0]!==w||dims[1]!==h||
     !same(dims[2],height)&&!same(dims[2],t))return skip;
 }
 const isolated={...plan,ops:[stock,...drills],size_mm:[w,h,t]};
 const recovery=cuts114(sheet,isolated,links,src);
 if(!recovery.changed)return skip;
 const {plan:candidate,evidence}=recovery;
 const z=candidate.size_mm[2];
 if(!same(z,t)&&!same(z,height))return skip;
 const replacement=candidate.ops.slice(1);
 if(ops.length-drills.length+replacement.length>32)return skip;
 // A boss can shift the entry plane of a blind operation. A through cut
 // outside the boss remains independent, even if the total height changes.
 for(const op of replacement){
  if(retained.some(o=>!separate(op,o[2])))return skip;
  if(op[0]==='blind'&&ops.slice(1,start).some(o=>o[0]==='boss'&&o[3]===op[5]))return skip;
 }
 const after=[stock,...replacement];
 if(lost113(isolated.ops,after,{holes:holeReview(sheet,isolated)}).length)return skip;
 const merged=[...ops.slice(0,start),...replacement,...ops.slice(start+drills.length)];
 if(wall113({ops:merged}).issues.length||JSON.stringify(merged)===JSON.stringify(ops))return skip;
 const proposed={...plan,ops:merged,unresolved:[...(Array.isArray(plan.unresolved)?plan.unresolved:[]),
   'Сверь восстановленные отверстия с выносками, проверь глубины и зазоры до сохранённых карманов и выступов.']};
 return {changed:true,plan:proposed,evidence:{...evidence,code:'INDEPENDENT_CHANNELS',source:evidence.code,
  first_op:start+1,old_count:drills.length,new_count:replacement.length,retained:retained.length,review_only:true}};
}
