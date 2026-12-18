import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {bindingContextKey} from './inventory-repair.mjs';
import {effectiveReadings} from '../reading-source.mjs';
import {confirmedMetadata} from './sheet-metadata.mjs';
import {calloutDispositions} from './callout-dispositions.mjs';
import {ink} from './graphics.mjs';
import {clip,labelCrop} from './regions.mjs';

const STOCK=1,HOLE=2,ANNOTATION=4;
const within=([x,y,w,h],[a,b,c,d])=>a>=x&&b>=y&&a+c<=x+w&&b+d<=y+h;
const overlaps=([x,y,w,h],[a,b,c,d])=>x<a+c&&a<x+w&&y<b+d&&b<y+h;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

function currentKey(record,map){
 return bindingContextKey(record,[effectiveReadings(record),map.sha256,map.complete,map.labels,map.evidence,
  map.zones.map(z=>[z.id,z.status,z.raw_box,z.view_id,z.labels,z.inspection?.source_sha256]),
  [...confirmedMetadata(record,map).values()], [...calloutDispositions(record,map).values()]]);
}

export function rasterInventoryReceipt(record,map,row){
 const review=map.raster_inventory_review;
 if(!review||review.source_sha256!==record.source.sha256||review.key!==currentKey(record,map))return;
 return review.rows.find(r=>r.id===row.id&&isDeepStrictEqual(r.observation,row));
}

export function completeRasterInventory(record){
 const review=currentRasterInventory(record);
 return review&&review.whole_sheet.uncovered===0&&review.unresolved.length===0?review.key:null;
}

export function currentRasterInventory(record){
 const map=record.ocr?.managed_reading?.coverage,review=map?.raster_inventory_review;
 return review&&record.source?.sha256&&review.source_sha256===record.source.sha256&&review.key===currentKey(record,map)?review:undefined;
}

function maskFor(src){
 const {width,height}=src,mask=new Uint8Array(width*height),shapes=[];
 const paint=(box,role,source,predicate=()=>true)=>{
  const [x,y,w,h]=box;
  for(let v=Math.max(0,y);v<Math.min(height,y+h);v++)for(let u=Math.max(0,x);u<Math.min(width,x+w);u++)if(predicate(u,v))mask[v*width+u]|=role;
  shapes.push({role,source,box});
 };
 const line=(p,q,r,role,source)=>{
  const dx=q[0]-p[0],dy=q[1]-p[1],n=dx*dx+dy*dy;
  if(!n)return;
  const box=clip(Math.min(p[0],q[0])-r-1,Math.min(p[1],q[1])-r-1,Math.max(p[0],q[0])+r+2,Math.max(p[1],q[1])+r+2,src);
  paint(box,role,source,(x,y)=>{const t=Math.max(0,Math.min(1,((x-p[0])*dx+(y-p[1])*dy)/n));return Math.hypot(x-p[0]-t*dx,y-p[1]-t*dy)<=r;});
 };
 const rect=(box,role,source)=>{
  const [x,y,w,h]=box,p=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
  for(let i=0;i<4;i++)line(p[i],p[(i+1)%4],4,role,source);
 };
 const ring=(center,r,role,source)=>{
  const [x,y]=center;
  paint(clip(x-r-5,y-r-5,x+r+6,y+r+6,src),role,source,(u,v)=>Math.abs(Math.hypot(u-x,v-y)-r)<=4);
 };
 const arrow=(p,q,role,source)=>{
  const n=Math.hypot(q[0]-p[0],q[1]-p[1]);if(n<30)return;
  const dx=(q[0]-p[0])/n,dy=(q[1]-p[1])/n;
  paint(clip(p[0]-22,p[1]-22,p[0]+23,p[1]+23,src),role,source,(x,y)=>{
   const a=(x-p[0])*dx+(y-p[1])*dy,b=Math.abs((y-p[1])*dx-(x-p[0])*dy);
   return a>=-2&&a<=20&&b<=Math.min(8,2+.5*Math.max(0,a));
  });
 };
 const inspect=box=>{
  const [x,y,w,h]=box;let stock=0,hole=0,annotation=0,uncovered=0,first;
  for(let v=y;v<y+h;v++)for(let u=x;u<x+w;u++)if(ink(src,u,v,220)){
   const role=mask[v*width+u];if(role&STOCK)stock++;if(role&HOLE)hole++;if(role&ANNOTATION)annotation++;
   if(!role){uncovered++;first??=[u,v];}
  }
  return {stock,hole,annotation,uncovered,...(first&&{first_uncovered:first})};
 };
 return {line,rect,ring,arrow,paint,inspect,shapes};
}

function sheetEnvelopes(proof){
 const x=proof.coordinates.find(p=>p.axis==='x')?.supports.overall.map(v=>v[0]);
 const y=proof.coordinates.find(p=>p.axis==='y')?.supports.overall.map(v=>v[1]);
 const {second}=proof.stock_projection.pair,front=proof.bore_projection.front_y_px;
 if(!x||!y)return [];
 return [[x[0],y[0],x[1]-x[0],y[1]-y[0]],[second.origin[0],front[0],second.target[0]-second.origin[0],front[1]-front[0]]];
}

// Only the already supported rectangular stock with one through bore is covered.
// A wider bounding box is accounted for only when its actual ink is explained
// by the independently proved geometry and the exact bound source annotations.
export function auditPlateInventory(record,map,proof,geometry,graph,src){
 const fail=reason=>({reason,rows:[]});
 if(!map?.complete||map.sha256!==record.source.sha256||!proof?.leader||!proof.stock_projection||!proof.bore_projection)return fail('MISSING_PROOF');
 if(src.width*src.height>6000000)return fail('RASTER_REVIEW_LIMIT');
 const envelopes=sheetEnvelopes(proof),[stock,cut]=record.body.passport.engineering.construction;
 if(envelopes.length!==2||stock.type!=='block'||cut.type!=='hole'||cut.through!==true||
    record.body.passport.views.some(v=>v.reviewed&&['view','section','detail','isometry'].includes(v.kind)&&
     ![proof.view_id,proof.bore_projection.view_id].includes(v.id)))return fail('UNSUPPORTED_SCOPE');
 const inspected=z=>z?.status==='read'&&z.inspection?.source_sha256===record.source.sha256;
 if(map.zones.some(z=>!inspected(z)))return fail('INCOMPLETE_ZONE_REVIEW');
 const m=maskFor(src),readings=effectiveReadings(record),segments=new Map(geometry.segments.map(s=>[s.id,s]));
 const markRefs=[...proof.coordinates.flatMap(p=>[p.overall_ref,p.offset_ref]),proof.stock_projection.thickness_ref,proof.callout_ref];
 const text=markRefs.flatMap(id=>readings.filter(r=>r.id===id&&['size','location'].includes(r.role)).map(r=>({id,box:r.box})));
 if(text.length!==markRefs.length||text.some(t=>envelopes.some(b=>overlaps(b,t.box))))return fail('TEXT_GEOMETRY_OVERLAP');
 for(const item of confirmedMetadata(record,map).values())text.push({id:item.label_id,box:item.box});
 for(const item of text)m.paint(item.box,ANNOTATION,item.id);
 for(const env of envelopes)m.rect(env,STOCK,stock.feature_id);
 m.ring(proof.circle_px.center,proof.circle_px.radius,HOLE,cut.feature_id);
 const [top,bottom]=proof.bore_projection.front_y_px,[left,right]=proof.bore_projection.wall_x_px;
 for(const x of [left,right])m.line([x,top],[x,bottom],2,HOLE,cut.feature_id);
 for(const id of markRefs.filter(id=>id!==proof.callout_ref)){
  const edge=graph.edges.find(e=>e.id===id),line=edge?.line;
  if(!line||line.arrow_evidence?.length!==2||!line.arrow_evidence.every(Boolean)||new Set(line.extensions).size!==2)return fail('DIMENSION_LINE_UNPROVED');
  for(const sid of [line.segment,...line.extensions]){
   const s=segments.get(sid);if(!s)return fail('EXTENSION_MISSING');m.line(s.a,s.b,3,ANNOTATION,sid);
  }
  m.arrow(line.anchors[0],line.anchors[1],ANNOTATION,id);m.arrow(line.anchors[1],line.anchors[0],ANNOTATION,id);
 }
 const leader=proof.leader,[lx,ly]=leader.end_px;
 m.line(leader.tip_px,leader.end_px,3,ANNOTATION,leader.segment_id);m.arrow(leader.tip_px,leader.end_px,ANNOTATION,leader.segment_id);
 const callout=text.find(t=>t.id===proof.callout_ref);
 // Unique horizontal leader shelf beneath the associated source inscription.
 const shelves=geometry.segments.filter(s=>s.axis==='x'&&Math.abs(s.a[1]-ly)<=3&&Math.abs(s.a[0]-lx)<=16&&s.b[0]>=callout.box[0]+callout.box[2]);
 if(shelves.length&&Math.max(...shelves.map(s=>s.b[0]))-Math.min(...shelves.map(s=>s.b[0]))<=4){
  const shelf=shelves.sort((a,b)=>Math.abs(a.a[0]-lx)-Math.abs(b.a[0]-lx))[0];m.line(leader.end_px,shelf.b,3,ANNOTATION,shelf.id);
 }
 // Centre mark in the second view must align with the midpoint of the two
 // independently observed hidden walls and extend slightly beyond the stock.
 const cx=(left+right)/2;
 const axes=geometry.segments.filter(s=>s.axis==='y'&&Math.abs(s.a[0]-cx)<=2&&s.a[1]<top&&s.b[1]>bottom&&
  top-s.a[1]<=24&&s.b[1]-bottom<=24);
 if(axes.length===1){
  const axis=axes[0];let heavy=0,light=0;
  for(let y=axis.a[1];y<=axis.b[1];y++)if(Math.abs(y-top)>4&&Math.abs(y-bottom)>4){
   if(ink(src,axis.a[0],y,100))heavy++;else if(ink(src,axis.a[0],y,235))light++;
  }
  if(heavy<3&&light>=8)m.line(axis.a,axis.b,2,ANNOTATION,axis.id);
 }
 const rows=[];
 for(const row of map.evidence){
  if(row.status==='linked'||!['other','circle_candidate','profile','hole'].includes(row.kind))continue;
  const zone=map.zones.find(z=>z.id===row.zone);
  if(!inspected(zone)||!within([0,0,src.width,src.height],row.box))continue;
  const counts=m.inspect(row.box);
  if(counts.uncovered||!counts.stock&&!counts.hole&&!counts.annotation)continue;
  if(row.kind==='circle_candidate'){
   const c=geometry.circles.find(c=>c.support>=.8&&c.radius===row.radius&&isDeepStrictEqual(c.center,row.center));
   const notes=text.filter(t=>within(t.box,row.box));
   if(!c||notes.length!==1||envelopes.some(b=>overlaps(b,row.box))||counts.stock||counts.hole)continue;
  }
  if(row.kind==='profile'&&!counts.stock||row.kind==='hole'&&!counts.hole)continue;
  rows.push({id:row.id,kind:'raster_accounted',observation:structuredClone(row),counts,
   feature_ids:[...(counts.stock?[stock.feature_id]:[]),...(counts.hole?[cut.feature_id]:[])],
   sources:m.shapes.filter(s=>overlaps(s.box,row.box)).map(s=>s.source).filter((v,i,a)=>a.indexOf(v)===i)});
 }
 return {rows,whole_sheet:m.inspect([0,0,src.width,src.height]),unresolved:map.evidence.filter(e=>e.status!=='linked'&&!rows.some(r=>r.id===e.id)).map(e=>({id:e.id,box:e.box,counts:m.inspect(e.box)}))};
}

export async function reviewRasterInventory(store,record,a,base,src,check,geometry,graph){
 const fail=status=>({...base,status,fragments:[],ready_for_construction:false});
 if(a.drawing_id!==record.drawing_id||a.source_sha256!==record.source.sha256||a.revision!==record.revision)return fail('INVENTORY_CONTEXT_STALE');
 const session=record.ocr.managed_reading,map=session.coverage;
 const {proofs,bindings}=await check();
 if(bindings.length||!proofs.plate_basis_verified)return fail('INVENTORY_PROOF_REQUIRED');
 const result=auditPlateInventory(record,map,proofs.plate,geometry,graph,src);
 if(result.reason)return {...fail('NO_INVENTORY_GRAPHICS_DISPOSITION'),review:result};
 const focus=result.whole_sheet.first_uncovered;
 const question=focus?{source_sha256:record.source.sha256,box:clip(focus[0]-32,focus[1]-32,focus[0]+33,focus[1]+33,src),
  point:focus,text:'Какому элементу или размерной линии принадлежат штрихи в отмеченной области? Геометрическое доказательство пока отсутствует.'}:undefined;
 const fragments=question&&a.include_image!==false?[{purpose:'inventory_review',...labelCrop(src,{id:'unaccounted-raster',box:question.box},0)}]:[];
 const receipt={key:currentKey(record,map),source_sha256:record.source.sha256,...result};
 if(map.raster_inventory_review?.key===receipt.key&&hash(map.raster_inventory_review.rows)===hash(receipt.rows)&&
    isDeepStrictEqual(map.raster_inventory_review.whole_sheet,receipt.whole_sheet))return {...fail('INVENTORY_RASTER_REVIEWED'),review:result,cached:true,question,fragments};
 const saved=await store.addModelReadings(record.drawing_id,record.revision,[],{readingSession:{...session,coverage:{...map,raster_inventory_review:receipt}}});
 return {...fail('INVENTORY_RASTER_REVIEWED'),revision:saved.revision,review:result,question,fragments};
}
