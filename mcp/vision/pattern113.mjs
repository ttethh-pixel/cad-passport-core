import {centerReview} from './holes112.mjs';

const list=v=>Array.isArray(v)?v:[];
const positive=v=>Number.isFinite(v)&&v>0;
const point=p=>list(p).length===2&&p.every(Number.isFinite);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const unique=a=>new Set(a).size===1?a[0]:undefined;
const empty=a=>a==null||Array.isArray(a)&&!a.length;
function numericRow(o,i){
 if(!Array.isArray(o))return false;
 if(i===0)return (o[0]==='cylinder'&&o.length===3||
  ['block','ring'].includes(o[0])&&o.length===4)&&o.slice(1).every(positive);
 const n=o[0]==='pattern'?6:o[0]==='hole'?4:0;
 return n>0&&(o.length===n||o.length===n+1&&o[n]==='Z')&&
  o.slice(1,n).every(Number.isFinite);
}

// Every location needs its own pair of projected walls. A bolt circle
// inferred from similar-looking rims alone cannot determine cut depth.
function datum(sheet,plan,links){
 const layout=sheet?.roles?.layout,view=layout?.plan;
 const ops=list(plan?.ops);
 if(!view||layout.status!=='candidate'||(plan?.frame??'plan')!=='plan'||
    !ops.length||ops.length>32||!Array.from(ops).every(numericRow)||
    !empty(plan.evidence)||!empty(plan.constraints))return;
 const [type,w,b,c]=ops[0],block=type==='block',h=block?b:w,t=type==='cylinder'?b:c;
 if(type==='ring'&&b>=w)return;
 const size=plan.size_mm;
 if(size!=null&&(Array.isArray(size)?size.length!==3:typeof size!=='object'))return;
 if(size!=null&&[w,h,t].some((d,i)=>{
  const k='XYZ'[i],v=Array.isArray(size)?size[i]:size[k]??size[k.toLowerCase()];
  return !positive(v)||Math.abs(d-v)>Math.max(.02,.01*d);
 }))return;
 const m=sheet.material,box=list(m?.views).find(v=>v?.id===view)?.box;
 if(list(box).length!==4||!box.every(Number.isFinite))return;
 const [x,y,a,d]=box,sx=a/w,sy=d/h,ppm=(sx+sy)/2;
 if(!positive(ppm)||Math.abs(sx-sy)>.03*ppm)return;
 const mid=[x+a/2,y+d/2],px=(u,v)=>[mid[0]+u*ppm,mid[1]-v*ppm];
 const onFace=r=>r?.view===view;
 const bores=list(m?.bores).filter(onFace);
 if(bores.length<3||bores.length>100||list(m?.conflicts).some(onFace)||
    list(sheet.axial?.hypotheses).some(r=>onFace(r)&&r.kind==='blind_bore')||
    bores.some(r=>r.kind!=='through_bore'||!point(r.center_px)||!positive(r.diameter_px)))return;
 const circular=[...list(links?.links??links),...list(sheet.dimensions?.links).filter(l=>l?.status==='candidate')]
  .filter(l=>l?.view_id===view&&point(l.center_px)&&['radius','diameter'].includes(l.kind));
 return {view,bores,mid,px,ppm,circular,w,h};
}

function matches(bores,centers,d){
 if(bores.length!==centers.length)return false;
 const used=new Set();
 for(const p of centers){
  const hits=bores.filter(b=>distance(b.center_px,p)<=Math.max(3,.05*d)&&
   Math.abs(b.diameter_px-d)<=Math.max(3,.06*d));
  if(hits.length!==1||used.has(hits[0]))return false;
  used.add(hits[0]);
 }
 return true;
}

// Fill a missing corner using the two existing X and Y stations. Never
// convert a pixel distance to a nominal or move an already drawn hole.
function rectangle(plan,{view,px,ppm,bores,circular,w,h}){
 const cuts=plan.ops.slice(1);
 if(cuts.length!==3||cuts.some(o=>o[0]!=='hole'||!positive(o[1])))return;
 const d=unique(cuts.map(o=>o[1])),levels=i=>[...new Set(cuts.map(o=>o[i]))];
 const xs=levels(2),ys=levels(3);
 if(!d||[xs,ys].some(a=>a.length!==2||Math.abs(a[1]-a[0])<=d))return;
 const grid=xs.flatMap(x=>ys.map(y=>[x,y]));
 const missing=grid.filter(([x,y])=>!cuts.some(o=>o[2]===x&&o[3]===y));
 if(missing.length!==1||grid.some(([x,y])=>2*Math.abs(x)+d>=w||2*Math.abs(y)+d>=h))return;
 // An asymmetric assignment of Y requires an independently known convention.
 if(ys[0]!==-ys[1]||!matches(bores,grid.map(([x,y])=>px(x,y)),d*ppm))return;
 if(circular.some(l=>bores.some(b=>distance(b.center_px,l.center_px)<=4)&&
    (l.depth_mm!=null||diameter(l)!==d||l.quantity>1&&l.quantity!==4)))return;
 return {ops:[...plan.ops,['hole',d,...missing[0]]],code:'GRID_CORNER',view,count:4,diameter_mm:d};
}

const diameter=l=>l.diameter_mm??l.nominal_mm*(l.kind==='radius'?2:1);
function flange(sheet,plan,{view,px,ppm,mid,bores,circular,w}){
 const families=list(sheet.families).filter(f=>f?.view===view&&f.frame==='plan'&&f.bolt_circle);
 if(families.length!==1)return;
 const family=families[0],bolt=family.bolt_circle;
 const {count:n,pitch_diameter_px:p,diameter_px:d,phase_deg:phase}=bolt;
 if(!Number.isInteger(n)||n<3||n>100||!positive(p)||!positive(d)||
    !Number.isFinite(phase)||Math.abs(phase)>Math.min(2,45/n))return;
 const [base,...cuts]=plan.ops;
 const pattern=cuts.find(o=>o[0]==='pattern'),hole=cuts.find(o=>o[0]==='hole');
 if(cuts.length!==Number(!!pattern)+Number(!!hole)||base[0]==='ring'&&hole)return;
 if(pattern&&(!positive(pattern[1])||!positive(pattern[5])||
    !Number.isInteger(pattern[4])||pattern[4]<2||pattern[4]>100||
    Math.hypot(pattern[2],pattern[3])*ppm>3))return;
 if(hole&&(hole[2]!==0||hole[3]!==0||!positive(hole[1])))return;
 const peripheral=bores.filter(r=>distance(mid,r.center_px)>4);
 const labels=circular.filter(l=>peripheral.some(b=>distance(l.center_px,b.center_px)<=4));
 if(labels.some(l=>l.depth_mm!=null||l.quantity>1&&l.quantity!==n))return;
 const central=base[0]==='ring'?base[2]:hole?.[1];
 const near=(mm,span)=>positive(mm)&&Math.abs(mm*ppm-span)<=Math.max(3,.045*span);
 const defer=central!=null&&bores.length===n&&!family.bore_px&&
  !circular.some(l=>distance(l.center_px,mid)<=4)&&centerReview(sheet,plan).reason==='UNSUPPORTED_CENTER';
 // A possible misassignment of an existing nominal is only recoverable
 // when the entire pattern agrees and there is no independent centre cut.
 const diameters=labels.map(diameter);
 if(near(pattern?.[1],d))diameters.push(pattern[1]);
 if(!diameters.length&&defer&&near(central,d))diameters.push(central);
 const pitches=labels.map(l=>l.pitch_diameter_mm).filter(v=>v!=null);
 if(near(pattern?.[5],p))pitches.push(pattern[5]);
 const dia=unique(diameters),pcd=unique(pitches);
 if(!near(dia,d)||!near(pcd,p)||pcd+dia>=w||pcd*Math.sin(Math.PI/n)<=dia||
    !defer&&central!=null&&pcd-dia<=central)return;
 const centers=Array.from({length:n},(_,i)=>{
  const angle=i*2*Math.PI/n;
  return px(pcd/2*Math.cos(angle),pcd/2*Math.sin(angle));
 });
 if(!matches(peripheral,centers,dia*ppm))return;
 const replacement=['pattern',dia,0,0,n,pcd,...(pattern?.[6]?['Z']:[])];
 const ops=plan.ops.filter(o=>!(defer&&o===hole)).map(o=>o===pattern?replacement:o);
 if(defer&&base[0]==='ring')ops[0]=['cylinder',w,base[3]];
 if(!pattern)ops.push(replacement);
 return {ops,code:'BOLT_CIRCLE',view,count:n,diameter_mm:dia,pitch_diameter_mm:pcd,
  label_ids:labels.map(l=>l.label_id),...(defer&&{deferred:hole??base})};
}

export function pattern113(sheet,plan,links=[]){
 const ref=datum(sheet,plan,links);
 const proposal=ref&&(plan.ops[0][0]==='block'?rectangle(plan,ref):flange(sheet,plan,ref));
 if(!proposal)return {plan,evidence:null,changed:false};
 const {ops,...evidence}=proposal;
 const changed=JSON.stringify(ops)!==JSON.stringify(plan.ops);
 return {plan:changed?{...plan,ops}:plan,evidence:{...evidence,review_only:true},changed};
}
