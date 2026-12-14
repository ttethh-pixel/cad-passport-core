import {PNG} from 'pngjs';
import {clip,cropTransform,labelCrop} from './regions.mjs';

const one=(items,key,value)=>{
 const hits=items.filter(item=>item[key]===value);
 if(hits.length===1)return hits[0];
};
const point=(p,src)=>Array.isArray(p)&&p.length===2&&p.every((v,i)=>
 Number.isSafeInteger(v)&&v>=0&&v<(i?src.height:src.width));
const box=(b,src)=>Array.isArray(b)&&b.length===4&&point(b.slice(0,2),src)&&
 b.slice(2).every((v,i)=>Number.isSafeInteger(v)&&v>0&&b[i]+v<=(i?src.height:src.width));
const bounded=(a,b)=>[0,1].every(i=>a[i]>=b[i]&&a[i]+a[i+2]<=b[i]+b[i+2]);

function lineDirection(anchors,src){
 if(anchors?.length!==2||!anchors.every(p=>point(p,src)))return null;
 const [a,b]=anchors,dx=Math.abs(a[0]-b[0]),dy=Math.abs(a[1]-b[1]);
 if(Math.min(dx,dy)>2||Math.max(dx,dy)<4)return null;
 return dx>dy?'horizontal':'vertical';
}

function confirmedChains(sheet,view_id,items){
 const chains=[];
 for(const link of sheet.local131?.chains??[]){
  if(link.view_id!==view_id||!['READ_CAPTION','READ_CHAIN'].includes(link.code))continue;
  const chain=one(sheet.views132?.chains??[],'total_id',link.total_id);
  const ids=[link.total_id,...link.part_ids];
  if(!chain||chain.view_id!==view_id||!['READ_CAPTION','READ_CHAIN'].includes(chain.code)||
     !link.part_ids.every((id,i)=>id===chain.part_ids[i])||link.part_ids.length!==chain.part_ids.length||
     new Set(ids).size!==ids.length||!ids.every(id=>items.some(r=>r.label_id===id&&r.direction===link.direction))||
     chain.traces.length!==ids.length||
     !chain.traces.every(t=>t.code==='CONTINUOUS'&&t.boundary_ids.length))continue;
  chains.push({total_id:link.total_id,part_ids:link.part_ids,direction:link.direction,traces:chain.traces});
 }
 return chains;
}

function buildViews(src,sheet,labels){
 const d=sheet.dimensions,local=d.local122?.local_links??[],views=[];
 const excluded=new Set([...d.links.map(l=>l.label_id),...d.ambiguous??[]]);
 const requests=sheet.caption_review123?.requests??[];
 for(const region of sheet.material.views){
  const view_id=region.id,role=one(sheet.roles.views,'id',view_id);
  const request=one(requests,'view_id',view_id);
  if(!request||!role||role.role!=='unknown'||role.axes||role.section||role.isometric||
     !box(region.box,src)||!request.local_ids?.length)continue;
  const accepted=sheet.caption_evidence124?.accepted.filter(c=>c.view_id===view_id)??[];
  if(accepted.some(c=>!c.axes))continue;
  const ids=new Set(request.local_ids),items=[];
  for(const id of ids){
   const link=one(local,'label_id',id),label=one(labels,'id',id);
   if(!link||!label||link.view_id!==view_id||link.status!=='review'||link.axis||link.nominal_mm!=null||
      excluded.has(id)||link.raster131?.review_only||!box(label.box,src)||
      label.reading_box120&&!box(label.reading_box120,src))continue;
   const direction=lineDirection(link.anchors,src);
   if(!direction)continue;
   const rotation=label.rotation??label.turn120;
   items.push({label_id:id,anchors_px:link.anchors,direction,span_px:
    Math.abs(link.anchors[0][direction==='horizontal'?0:1]-link.anchors[1][direction==='horizontal'?0:1]),
    text_box_px:label.reading_box120??label.box,
    rotation_matches:Number.isFinite(rotation)&&rotation%90===0?Boolean(rotation%180)===(direction==='vertical'):null,
    status:'CHECK_LOCAL_ASSOCIATION'});
  }
  if(!items.length)continue;
  const chains=confirmedChains(sheet,view_id,items);
  const checked=new Set(chains.flatMap(chain=>[chain.total_id,...chain.part_ids]));
  for(const item of items)if(checked.has(item.label_id))item.status='CONTINUOUS_WITNESSES';
  views.push({view_id,view_box_px:region.box,caption_id:request.caption_id,items,chains});
 }
 return views;
}

function ink(src,x,y){
 if(!point([x,y],src))return 0;
 const k=4*(y*src.width+x);
 const [r,g,b,a]=src.data.subarray(k,k+4);
 return (765-r-g-b)*a/195075;
}

// Describe the line outward from each tip before interpreting the orientation.
// An interrupted or overlapped shaft leaves the corresponding hypothesis open.
function endSamples(src,anchors,direction,b){
 if(!direction||!box(b,src))return [];
 const i=direction==='horizontal'?0:1,j=1-i;
 return anchors.map((a,k)=>{
  const sign=Math.sign(anchors[1-k][i]-a[i]);
  const out=flip=>{
   const step=flip?-sign:sign;
   const limit=Math.min(24,Math.floor(Math.abs(anchors[1-k][i]-a[i])/2));
   let hits=0,count=0,mass=0;
   for(let d=1;d<=limit;d++){
    const p=a[i]+step*d,u=a[j];
    const at=t=>i?ink(src,u+t,p):ink(src,p,u+t);
    if(p>=b[i]&&p<b[i]+b[i+2]&&u>=b[j]-2&&u<b[j]+b[j+2]+2)break;
    if(p<0||p>=(i?src.height:src.width))break;
    hits+=Number(Math.max(at(-1),at(0),at(1))>=.16);
    mass+=at(-2)+at(-1)+at(0)+at(1)+at(2);
    count++;
   }
   return {count,hits,mean_mass:count?+(mass/count).toFixed(3):null};
  };
  return {inward:out(false),outward:out(true)};
 });
}

function directionChecks(src,sheet,labels){
 return (sheet.dimensions.held133?.items??[]).map(t=>{
  const label=one(labels,'id',t.label_id),rotation=label?.rotation??label?.turn120;
  return {label_id:t.label_id,code:t.code,candidates:t.candidates.map(c=>{
   const direction=lineDirection(c.anchors,src);
   return {...c,direction,rotation_matches:direction&&Number.isFinite(rotation)&&rotation%90===0?
    Boolean(rotation%180)===(direction==='vertical'):null,
    tip_samples:endSamples(src,c.anchors,direction,t.box)};
  })};
 });
}

function contextFrame(src,view){
 const boxes=[view.view_box_px,...view.items.map(item=>item.text_box_px)];
 const points=view.items.flatMap(item=>item.anchors_px);
 const b=clip(...[0,1].map(i=>Math.min(...boxes.map(b=>b[i]),...points.map(p=>p[i]))-12),
  ...[0,1].map(i=>Math.max(...boxes.map(b=>b[i]+b[i+2]),...points.map(p=>p[i]+1))+12),src);
 const crop=b[2]*b[3]<=1000000?b:view.view_box_px;
 const [x,y,width,height]=crop;
 if(width*height>1000000)return null;
 const image=new PNG({width,height});
 PNG.bitblt(src,image,x,y,width,height,0,0);
 return {label_id:'view-'+view.view_id,purpose:'local_view136',view_id:view.view_id,crop,
  context_scope:bounded(b,crop)?'view_and_dimensions':'view_only',rotation:0,factor:1,
  ...cropTransform(crop,0,1),png:PNG.sync.write(image).toString('base64')};
}

export function views136(src,sheet,labels,{view_id,offset=0}={}){
 const views=buildViews(src,sheet,labels);
 const direction_checks=directionChecks(src,sheet,labels);
 const local136={review_only:true,views,direction_checks,
  instruction:'Сверь локальные концы на изображении и прочитай надпись дословно. Роль вида, глобальная ось, фактическая поверхность и номинал ещё требуют проверки. CONTINUOUS_WITNESSES отмечает непрерывные выносные проверенной цепи в координатах листа. У спорных направлений сохраняются все варианты.'};
 if(view_id===undefined)return views.length||direction_checks.length?{local136}:{};
 const view=one(views,'view_id',view_id);
 if(!view)throw Error('UNKNOWN_LOCAL_VIEW');
 if(!Number.isSafeInteger(offset)||offset<0||offset>=view.items.length||offset%4)throw Error('INVALID_LOCAL_OFFSET');
 const items=view.items.slice(offset,offset+4),fragments=[];
 const context=contextFrame(src,view);
 if(context)fragments.push(context);
 const caption=(sheet.fragments??[]).find(f=>f.label_id===view.caption_id&&f.view_id===view_id&&f.purpose==='view_caption');
 if(caption)fragments.push(caption);
 for(const item of items){
  const label=one(labels,'id',item.label_id);
  if(item.text_box_px[2]*item.text_box_px[3]>60000)continue;
  fragments.push({...labelCrop(src,label),purpose:'local_label136',view_id});
 }
 local136.page={view_id,offset,next_offset:offset+4<view.items.length?offset+4:null,label_ids:items.map(r=>r.label_id)};
 return {local136,fragments};
}
