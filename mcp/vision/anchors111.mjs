// A linked label is a reading request, never a confirmed datum or a CAD lock.
const positive=x=>Number.isFinite(x)&&x>0;
const axisIndex=a=>['X','Y','Z'].indexOf(a);
const radial=k=>['circle_leader','diameter','radius'].includes(k);
const validId=s=>typeof s==='string'&&/^L\d{1,8}$/.test(s);
const near=(x,y)=>Math.abs(x-y)<=Math.max(.02,.0001*y);
const factors=new Map([['mm',1],['мм',1],['cm',10],['см',10],['in',25.4],['дюйм',25.4]]);

function linksById(sheet){
 const byId=new Map(),ambiguous=new Set(sheet?.dimensions?.ambiguous??[]);
 for(const l of sheet?.dimensions?.links??[]){
  if(!validId(l.label_id))continue;
  byId.set(l.label_id,byId.has(l.label_id)||ambiguous.has(l.label_id)?null:l);
 }
 return byId;
}

export function anchorBrief(sheet){
 const ranked=[...linksById(sheet).values()].filter(l=>l&&positive(l.span_px)&&
  (radial(l.kind)||axisIndex(l.axis)>=0));
 const score=l=>(l.status==='candidate'?100:0)+(l.kind==='overall'?10:0)+(l.score??0);
 ranked.sort((a,b)=>score(b)-score(a));
 const chosen=[],used=new Set();
 for(const l of ranked){
  const key=l.kind==='overall'?l.axis:radial(l.kind)?JSON.stringify([l.view_id,l.center_px,l.span_px]):l.segment;
  if(used.has(key))continue;
  used.add(key);chosen.push(l);
  if(chosen.length===4)break;
 }
 const names=chosen.map(l=>[l.label_id,l.view_id,l.kind,l.axis].filter(Boolean).join('/'));
 return {label_ids:chosen.map(l=>l.label_id),text:chosen.length?
  'Фрагменты надписей по порядку (предположительно) '+names.join(', ')+
  '. Добавь readings:[{label_id,value,unit,kind}] с числом без допуска, единицами mm/cm/in и видом overall/step/depth/diameter/radius. Не путай уступ с габаритом и R с Ø. Нечитаемые или спорные пропусти.':''};
}

function length(raw){
 if(typeof raw==='number')return raw;
 if(typeof raw==='string'&&/^\d+(?:[.,]\d+)?$/.test(raw.trim()))return Number(raw.trim().replace(',','.'));
}
function stockSpan(ops,i){
 if(ops.some(o=>['boss','pad'].includes(o[0])))return;
 const [k,a,b,c]=ops[0]??[];
 if(k==='block')return [a,b,c][i];
 if(k==='cylinder'||k==='ring')return i===2?(k==='ring'?c:b):a;
 if(k==='profile'&&i===2)return a;
 if(k==='turn'&&Array.isArray(a)&&a.length<=200&&a.every(p=>Number.isFinite(p?.[0])&&positive(p?.[1]))){
  const z=a.map(p=>p[0]);
  return i===2?Math.max(...z)-Math.min(...z):Math.max(...a.map(p=>p[1]));
 }
}

// Resolve a leader against the actual centre and projected rim. Equal nominal
// diameters elsewhere on the sheet are not evidence for this operation.
function rims(sheet,l,axes,size,ops){
 const box=sheet.material?.views?.find(v=>v.id===l.view_id)?.box;
 if(!box||!l.center_px||!axes||!['block','ring','cylinder','turn'].includes(ops[0]?.[0])||
  ops.some(o=>['boss','pad'].includes(o[0])))return [];
 const scale=axes.map((a,i)=>box[2+i]/size?.[axisIndex(a)]);
 if(!scale.every(positive)||Math.abs(scale[0]-scale[1])>.05*Math.max(...scale))return [];
 const ppm=(scale[0]+scale[1])/2;
 const axis=['X','Y','Z'].find(k=>!axes.includes(k)),options=[];
 const px=l.span_px*(l.kind==='radius'?2:1);
 const add=(i,d,x=0,y=0)=>{
  if(!positive(d)||Math.abs(px-ppm*d)>Math.max(4,.04*px))return;
  const [u,v]=l.center_px;
  if(Math.hypot(u-box[0]-box[2]/2-x*ppm,Math.abs(v-box[1]-box[3]/2)-Math.abs(y*ppm))<=4)
   options.push({op:i,diameter_mm:d});
 };
 for(const [i,[k,a,b,c,,,normal]] of ops.entries()){
  if(axis==='Z'){
   if(k==='ring'){add(i,a);add(i,b);}
   if(k==='cylinder')add(i,a);
   if(k==='turn'&&Array.isArray(a)&&a.length<=200)
    for(const d of new Set(a.flatMap(p=>[p?.[1],p?.[2]])))add(i,d);
  }
  if((k==='hole'||k==='blind')&&((k==='hole'?ops[i][4]:normal)??'Z')===axis&&
   Number.isFinite(b)&&Number.isFinite(c))add(i,a,b,c);
  if(k==='pattern'&&(normal??'Z')===axis&&Number.isFinite(b)&&Number.isFinite(c)){
   const [, , , ,count,pitch]=ops[i];
   if(Number.isInteger(count)&&count>=2&&count<=100&&positive(pitch)){
    for(let j=0;j<count;j++){
     const angle=2*Math.PI*j/count;
     add(i,a,b+pitch*Math.cos(angle)/2,c+pitch*Math.sin(angle)/2);
    }
   }
  }
 }
 return options;
}

export function checkReadings(sheet,readings,draft){
 const input=Array.isArray(readings)?readings.slice(0,64):[];
 const byId=linksById(sheet),scales=[],counts=new Map();
 const ops=Array.isArray(draft?.ops)?draft.ops.slice(0,32).filter(Array.isArray):[];
 const size=draft?.size_mm;
 const dims=Array.isArray(size)?size:['X','Y','Z'].map(a=>size?.[a]??size?.[a.toLowerCase()]);
 for(const r of input)counts.set(r?.label_id,(counts.get(r?.label_id)??0)+1);
 const checks=input.map(r=>{
  const label_id=validId(r?.label_id)?r.label_id:null;
  const l=byId.get(label_id);
  const item={label_id,codes:[]},flag=code=>{item.codes.push(code);return item;};
  if(!l)return flag(byId.has(label_id)?'AMBIGUOUS_ANCHOR':'UNKNOWN_LABEL');
  if(counts.get(label_id)>1)return flag('DUPLICATE_READING');
  const factor=factors.get(typeof r.unit==='string'?r.unit.trim().toLowerCase():'');
  if(!factor)return flag('CHECK_UNIT');
  const mm=length(r.value)*factor;
  if(!positive(mm)||mm>1e6)return flag('CHECK_NUMBER');
  Object.assign(item,{mm,kind:l.kind,axis:l.axis,view_id:l.view_id});
  const kind=r.kind;
  if(!(l.kind==='circle_leader'?['diameter','radius'].includes(kind):
   l.kind===kind||kind==='linear'&&!radial(l.kind)||kind==='depth'&&l.kind==='step'))return flag('KIND_CONFLICT');
  const axes=sheet.roles?.views?.find(v=>v.id===l.view_id)?.axes;
  if(l.status!=='candidate'||!positive(l.span_px)||axes?.length!==2)return flag('VERIFY_SUPPORT');
  if(positive(l.nominal_mm)&&!near(mm,l.nominal_mm))flag('NOMINAL_CONFLICT');
  const i=axisIndex(l.axis);
  if(radial(kind)){
   const options=rims(sheet,l,axes,dims,ops);
   if(options.length!==1)flag('VERIFY_RIM');
   else{
    item.op=options[0].op;
    item.expected_mm=options[0].diameter_mm/(kind==='radius'?2:1);
    if(!near(mm,item.expected_mm))flag('OPERATION_CONFLICT');
   }
  }else{
   if(i<0||!axes.includes(l.axis)||l.supports?.length!==2)return flag('VERIFY_SUPPORT');
   if(l.kind==='overall'){
    if(![0,1].every(side=>l.supports.some(s=>s.side===side)))return flag('VERIFY_SUPPORT');
    const stock=stockSpan(ops,i);
    if(positive(stock)){
     item.op=0;item.expected_mm=stock;
     if(!near(mm,stock))flag('OPERATION_CONFLICT');
    }
    if(!positive(dims[i]))flag('VERIFY_ENVELOPE');
    else if(!near(mm,dims[i]))flag('ENVELOPE_CONFLICT');
   }else{
    if(!l.supports.some(s=>s.edge))return flag('VERIFY_SUPPORT');
    if(positive(dims[i])&&mm>dims[i]&&!near(mm,dims[i]))flag('SPAN_CONFLICT');
    if(kind==='depth'){
     const depths=[];
     for(const [op,[k,a,,,d,,axis]] of ops.entries()){
      if(k==='blind'&&(axis??'Z')===l.axis&&positive(d))depths.push({op,depth:d});
      if(k==='pocket'&&l.axis==='Z'&&positive(a))depths.push({op,depth:a});
     }
     if(depths.length===1){
      item.op=depths[0].op;item.expected_mm=depths[0].depth;
      if(!near(mm,item.expected_mm))flag('DEPTH_CONFLICT');
     }
     flag('VERIFY_FLOOR');
    }else flag('VERIFY_STEP');
   }
  }
  const span=l.span_px/(l.kind==='circle_leader'&&kind==='radius'?2:1);
  scales.push({span,item});
  return item;
 });
 // Views can have different magnifications. Flag both members of a conflicting
 // pair inside a single view without deciding which nominal to overwrite.
 for(const a of scales){
  if(scales.some(b=>b!==a&&a.item.view_id===b.item.view_id&&
   Math.abs(a.span/a.item.mm-b.span/b.item.mm)>Math.max(4/a.item.mm+4/b.item.mm,.05*Math.max(a.span/a.item.mm,b.span/b.item.mm))))
   a.item.codes.push('SCALE_CONFLICT');
 }
 const summary={total:checks.length,matched:0,review:0,conflicts:0};
 for(const c of checks){
  c.status=c.codes.some(code=>code.endsWith('_CONFLICT'))?'conflicts':c.codes.length?'review':'matched';
  summary[c.status]++;
 }
 const warnings=checks.filter(c=>c.codes.length&&c.label_id).sort((a,b)=>(b.status==='conflicts')-(a.status==='conflicts'));
 const advice=warnings.length?'Сверь по исходнику '+warnings.slice(0,4).map(c=>
  c.label_id+(c.mm?' '+Number(c.mm.toFixed(4))+' мм':'')+' '+c.codes.join('/')).join(', ')+'. Не исправляй автоматически.':'';
 return {checks,summary,advice};
}
