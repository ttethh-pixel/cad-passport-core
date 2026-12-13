// Match cuts to the face used for extrusion. Pixel measurements only
// corroborate a candidate. They must never replace a drawing nominal.
const positive=x=>Number.isFinite(x)&&x>0;
const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const list=v=>Array.isArray(v)?v:[];
const frames=new Set(['plan','front','side']);
const centered=(p,t=0.02)=>Math.hypot(...p)<=t;
const same=(a,b,t)=>Math.abs(a-b)<=t;
const round=x=>Math.round(x*1000)/1000;

// One entry per pattern member. The pattern origin need not be cut.
function expand(ops){
 const features=[],invalid=[];
 for(const [i,row] of list(ops).slice(0,32).entries()){
  if(!Array.isArray(row))continue;
  const [kind,a,b,c,n,p,axis]=row;
  if(!['hole','blind','ring','pattern'].includes(kind))continue;
  const op=i+1,pattern=kind==='pattern',ring=kind==='ring',blind=kind==='blind';
  const diameter_mm=ring?b:a,dir=(kind==='hole'?n:axis)??'Z';
  if(!positive(diameter_mm)||!['X','Y','Z'].includes(dir)||(!ring&&!point([b,c]))||
    pattern&&(!Number.isInteger(n)||n<2||n>100||!positive(p))||
    blind&&(!positive(n)||!['min','max'].includes(p))){
   invalid.push({op,code:'INVALID_HOLE'});continue;
  }
  const count=pattern?n:1;
  if(features.length+count>512){invalid.push({op,code:'HOLE_BUDGET'});break;}
  for(let j=0;j<count;j++){
   const angle=j*2*Math.PI/count,radius=pattern?p/2:0;
   const center_mm=ring?[0,0]:[b+radius*Math.cos(angle),c+radius*Math.sin(angle)];
   features.push({op,kind,diameter_mm,axis:dir,center_mm,
    ...(blind&&{depth_mm:n,entry:p}),...(pattern&&{member:j+1,count,pitch_mm:p})});
  }
 }
 return {features,invalid};
}

function datum(sheet,draft){
 const frame=draft?.frame??'plan',layout=sheet?.roles?.layout;
 if(!frames.has(frame)||layout?.status!=='candidate'||!layout[frame])return;
 const view=layout[frame],box=list(sheet.material?.views).find(v=>v?.id===view)?.box;
 const ops=list(draft?.ops),base=ops[0];
 if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite)||!Array.isArray(base)||
  ops.some(row=>['boss','pad'].includes(row?.[0])))return;
 const [x,y,w,h]=box;
 let origin=[0,0],size;
 const [type,a,b,c]=base;
 if(type==='block')size=[a,b,c];
 if(type==='cylinder'||type==='ring')size=[a,a,type==='ring'?c:b];
 if(type==='profile'&&Array.isArray(b)&&b.length>=3&&b.length<=200&&b.every(point)){
  const lo=[0,1].map(i=>Math.min(...b.map(p=>p[i]))),hi=[0,1].map(i=>Math.max(...b.map(p=>p[i])));
  origin=lo.map((v,i)=>(v+hi[i])/2);
  size=[hi[0]-lo[0],hi[1]-lo[1],a];
 }
 if(!size?.every(positive)||!(w>0&&h>0))return;
 const sx=w/size[0],sy=h/size[1],ppm=(sx+sy)/2;
 if(!positive(ppm)||Math.abs(sx-sy)>.05*ppm)return;
 const declared=draft.size_mm;
 const dims=Array.isArray(declared)?declared:['X','Y','Z'].map(k=>declared?.[k]??declared?.[k.toLowerCase()]);
 if(size.some((n,i)=>positive(dims[i])&&Math.abs(n-dims[i])>Math.max(.02,.05*n)))return;
 return {view,frame,origin,ppm,w,h,mid:[x+w/2,y+h/2]};
}

function collect(sheet,base){
 const {view,mid,frame,w,h}=base,rims=[];
 function add(center,d,source,meta={}){
  if(!point(center)||!positive(d)||d<2||Math.abs(center[0])+d/2>=w/2||Math.abs(center[1])+d/2>=h/2)return;
  // Preserve concentric steps; collapse only duplicate detections.
  let rim=rims.find(r=>distance(center,r.center)<=2&&same(d,r.d,2));
  if(!rim){rim={center,d,sources:[]};rims.push(rim);}
  rim.sources.push(source);
  if(meta.kind&&rim.kind&&meta.kind!==rim.kind)rim.conflict=true;
  if(meta.depth&&rim.depth&&!same(meta.depth,rim.depth,4))rim.conflict=true;
  if(meta.entry&&rim.entry&&meta.entry!==rim.entry)rim.conflict=true;
  for(const [key,value] of Object.entries(meta))if(value!=null)rim[key]=value;
 }
 const local=p=>point(p)?[p[0]-mid[0],mid[1]-p[1]]:null;
 for(const group of [sheet.material?.bores,sheet.material?.conflicts,sheet.axial?.hypotheses]){
  for(const b of list(group).slice(0,128)){
   if(b?.view!==view||!['blind_bore','through_bore'].includes(b.kind))continue;
   const proof=b.evidence?.[0];
   add(local(b.center_px),b.diameter_px,'wall',{kind:b.kind,depth:b.depth_px??proof?.depth_px,
    entry:b.entry??proof?.entry,...(group===sheet.material?.conflicts&&{conflict:true})});
  }
 }
 for(const link of list(sheet.dimensions?.links).slice(0,256)){
  if(link?.view_id!==view||!['circle_leader','diameter','radius'].includes(link.kind))continue;
  const k=link.kind==='radius'?2:1;
  add(local(link.center_px),k*link.span_px,'leader',link.status==='candidate'&&positive(link.nominal_mm)?
    {nominal:k*link.nominal_mm,label_id:link.label_id}:{});
 }
 for(const seed of list(sheet.hypotheses).slice(0,32)){
  if(seed?.view!==view||seed.frame!==frame)continue;
  for(const f of expand(seed.ops_px).features){
   if(f.axis==='Z')add(f.center_mm,f.diameter_mm,'rim');
  }
 }
 const family=list(sheet.families).find(f=>f?.view===view&&f.frame===frame);
 if(family?.bore_px)add([0,0],family.bore_px,'family');
 return {rims,bolt:family?.bolt_circle};
}

// Choose a single Y convention for the entire face. Per-hole mirroring
// would let two holes on the same side satisfy a symmetric pair.
function assign(holes,rims,base,sign){
 const pool=[];
 for(const [i,f] of holes.entries()){
  const d=f.diameter_mm*base.ppm;
  const center=f.center_mm.map((v,k)=>(v-base.origin[k])*base.ppm*(k?sign:1));
  for(const [j,r] of rims.entries()){
   const delta=distance(center,r.center),diameter=Math.abs(d-r.d),tol=Math.max(4,.05*r.d);
   if(delta<=tol)pool.push({i,j,delta,diameter,score:delta+diameter});
  }
 }
 const used=new Set(),pairs=new Map();
 let error=0;
 for(const p of pool.sort((a,b)=>a.score-b.score)){
  if(used.has(p.j)||pairs.has(p.i))continue;
  pairs.set(p.i,p);used.add(p.j);error+=p.score;
 }
 return {pairs,error,used};
}

export function holeReview(sheet,draft){
 const {features,invalid}=expand(draft?.ops),checks=invalid.slice();
 const base=datum(sheet,draft);
 const done=()=>{
  const warnings=checks.filter(c=>c.code!=='RIM_MATCH');
  const advice=warnings.length?'Сверь отверстия по торцу и разрезу. '+warnings.slice(0,6).map(c=>
   [c.code,c.op?'операция '+c.op:'',c.member?'элемент '+c.member:'',
    c.code==='HOLE_COUNT'?'предложено '+c.actual+', признаков '+c.expected:''].filter(Boolean).join(' ')).join(', ')+
   '. Проверь центры, Ø, шаг, вход и дно. Не переноси оценки по пикселям в номиналы.':'';
  return {features,checks,advice};
 };
 if(!base){checks.push({code:'VERIFY_DATUM'});return done();}
 const {rims,bolt}=collect(sheet,base);
 const holes=features.filter(f=>f.axis==='Z');
 for(const f of features)if(f.axis!=='Z')checks.push({code:'VERIFY_TRANSVERSE_FACE',op:f.op,axis:f.axis});
 if(!rims.length){if(holes.length)checks.push({code:'VERIFY_RIMS'});return done();}
 if(rims.length!==holes.length)checks.push({code:'HOLE_COUNT',actual:holes.length,expected:rims.length,view:base.view});
 const best=[1,-1].map(sign=>assign(holes,rims,base,sign))
  .sort((a,b)=>b.pairs.size-a.pairs.size||a.error-b.error)[0];
 for(const [i,f] of holes.entries()){
  const pair=best.pairs.get(i);
  const issue=(code,extra={})=>checks.push({code,op:f.op,...(f.member&&{member:f.member}),view:base.view,...extra});
  if(f.member===1&&bolt){
   if(bolt.count!==f.count)issue('PATTERN_COUNT',{expected:bolt.count});
   if(!same(f.pitch_mm*base.ppm,bolt.pitch_diameter_px,4))issue('PATTERN_PITCH');
   if(!same(f.diameter_mm*base.ppm,bolt.diameter_px,4))issue('PATTERN_DIAMETER');
  }
  if(!pair){issue('VERIFY_CENTER');continue;}
  const r=rims[pair.j];
  if(r.conflict){issue('CONFLICTING_WALLS');continue;}
  if(pair.diameter>Math.max(4,.05*r.d))issue('HOLE_DIAMETER');
  else issue('RIM_MATCH',{center_delta_px:round(pair.delta),diameter_delta_px:round(pair.diameter),sources:r.sources});
  if(r.nominal&&!same(f.diameter_mm,r.nominal,Math.max(.02,r.nominal*.0001)))
   issue('NOMINAL_DIAMETER',{label_id:r.label_id,nominal_mm:r.nominal});
  if(!r.kind){issue('VERIFY_THROUGH_OR_BLIND');continue;}
  if((r.kind==='blind_bore')!==(f.kind==='blind'))issue('HOLE_TYPE');
  else if(f.kind==='blind'){
   if(!positive(r.depth)||!same(r.depth,f.depth_mm*base.ppm,4))issue('HOLE_DEPTH');
   if(!r.entry||r.entry!==f.entry)issue('HOLE_ENTRY');
  }
 }
 for(const [j,r] of rims.entries())if(!best.used.has(j))
  checks.push({code:'UNMATCHED_RIM',view:base.view,offset_px:r.center,diameter_px:r.d});
 return done();
}

export function centerReview(sheet,draft){
 const clear={blocked:false,reason:null,advice:''};
 const verify={blocked:false,reason:'VERIFY_DATUM',advice:'Сверь базу и наличие центральной полости по торцу.'};
 const {features,invalid}=expand(draft?.ops);
 const cuts=features.filter(f=>f.axis==='Z');
 if(!cuts.length)return clear;
 const base=datum(sheet,draft);
 if(!base||invalid.length)return verify;
 const central=cuts.filter(f=>distance(f.center_mm,base.origin)*base.ppm<=3);
 if(!central.length)return clear;
 const {rims}=collect(sheet,base);
 const centerRims=rims.filter(r=>centered(r.center,Math.max(4,.012*Math.min(base.w,base.h))));
 if(centerRims.length){
  const supported=central.every(f=>centerRims.some(r=>!r.conflict&&r.kind===(f.kind==='blind'?'blind_bore':'through_bore')&&
   same(f.diameter_mm*base.ppm,r.d,Math.max(4,.05*r.d))));
  return supported?clear:verify;
 }
 // Absence of linework alone is not proof. Require a resolved circular
 // array or multiple distinct peripheral centres before deferring a cut.
 const peripheral=rims.filter(r=>!r.conflict&&r.sources.some(s=>s==='rim'||s==='wall'));
 if(!peripheral.some(r=>peripheral.some(q=>distance(q.center,r.center)>5))||
  central.some(f=>f.diameter_mm*base.ppm<8))return verify;
 return {blocked:true,reason:'UNSUPPORTED_CENTER',
  advice:'Нет опоры для центрального отверстия. Центр массива не является сверлением. Отложи вариант до проверки торца и сечения.'};
}
