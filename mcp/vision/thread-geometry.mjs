import {isDeepStrictEqual} from 'node:util';
import {contains,center} from './regions.mjs';
import {ink} from './graphics.mjs';
import {closedStockEnvelope} from './hole-datum144.mjs';
import {threadSources} from './scenario-trace.mjs';

const near=(a,b,t=4)=>Math.abs(a-b)<=t;
const interval=(s,i)=>[Math.min(s.a[i],s.b[i]),Math.max(s.a[i],s.b[i])];
const covers=(s,i,p,t=3)=>{const [a,b]=interval(s,i);return p>=a-t&&p<=b+t;};
const supported=e=>e?.kind==='linear'&&e.line?.arrow_evidence?.length===2&&e.line.arrow_evidence.every(Boolean)&&
 !e.flags.some(f=>['CHECK_ALTERNATE_LINE','SCALE_OUTLIER'].includes(f));
const unique=rows=>rows.length===1?rows[0]:undefined;
const grouped=(rows,key,t=3)=>{
 const out=[];
 for(const row of rows.sort((a,b)=>key(a)-key(b))){const list=out.at(-1);if(list&&near(key(list[0]),key(row),t))list.push(row);else out.push([row]);}
 return out.map(g=>g.sort((a,b)=>b.length-a.length)[0]);
};
const aligned=(s,i,value)=>s.axis===(i?'x':'y')&&near(s.a[i],value,3)&&near(s.b[i],value,3);

function coordinateWitness(edges,geometry,view,envelope,circle,axis,overall){
 const i=axis==='x'?0:1,j=1-i,[lo,hi]=envelope[i],other=envelope[j],scale=overall.line.length/overall.mm;
 const options=[];
 const segments=geometry.segments.filter(s=>contains(view.box,s.a)&&contains(view.box,s.b));
 for(const edge of edges){
  if(edge.role!=='location'||edge.view_id!==view.id||edge.line?.axis!==axis||!supported(edge)||edge.mm>=overall.mm||
     Math.abs(edge.line.length/edge.mm-scale)>.06*scale)continue;
  const line=edge.line,shaft=line.anchors[0][j];
  const side=near(line.span[0],lo)&&near(line.span[1],circle.center[i])?0:
   near(line.span[1],hi)&&near(line.span[0],circle.center[i])?1:undefined;
  if(side===undefined||shaft>=other[0]-4&&shaft<=other[1]+4)continue;
  const outer=side?hi:lo,corner=shaft<other[0]?other[0]:other[1],direction=Math.sign(corner-shaft);
  const bound=Math.max(7,Math.min(22,Math.min(...edge.box.slice(2))*.45,line.length*.18));
  const touches=segments.filter(s=>aligned(s,i,outer)&&covers(s,j,other[0])&&covers(s,j,other[1]));
  if(!touches.length)continue;
  const baseCandidates=segments.filter(s=>{
   if(!aligned(s,i,outer)||s.length<8||touches.some(t=>t.id===s.id))return false;
   const span=interval(s,j),start=span[direction>0?0:1],end=span[direction>0?1:0];
   const a=direction*(start-shaft),b=direction*(corner-end);
   return a>=-3&&a<=bound&&b>=-4&&b<=bound;
  });
  const base=baseCandidates.sort((a,b)=>b.length-a.length)[0];
  if(!base)continue;
  const centerValue=line.span[1-side];
  const centreCandidates=segments.filter(s=>{
   if(!aligned(s,i,centerValue)||!covers(s,j,circle.center[j]-circle.radius,4)||!covers(s,j,circle.center[j]+circle.radius,4))return false;
   const reach=interval(s,j)[direction>0?0:1];
   return direction*(reach-shaft)<=bound&&covers(s,j,circle.center[j]);
  });
  const axisLine=centreCandidates.sort((a,b)=>b.length-a.length)[0];
  if(!axisLine||base.id===axisLine.id)continue;
  const fromMinimum=axis==='x'?side===0:side===1,half=['half',overall.id];
  options.push({axis,offset_ref:edge.id,overall_ref:overall.id,from:fromMinimum?'min':'max',
   expression:fromMinimum?['sub',edge.id,half]:['sub',half,edge.id],value_mm:(fromMinimum?1:-1)*(edge.mm-overall.mm/2),
   scale,anchors:line.anchors,overall_anchors:overall.line.anchors,outer_contact:i?[corner,outer]:[outer,corner],circle_center:circle.center,extension_ids:[base.id,axisLine.id]});
 }
 return unique(options);
}

function circleInk(src,c,r){
 let count=0;
 for(let i=0;i<72;i++){
  const a=i*Math.PI/36;
  if([-2,-1,0,1,2].some(d=>ink(src,c.center[0]+(r+d)*Math.cos(a),c.center[1]+(r+d)*Math.sin(a),220)))count++;
 }
 return count/72;
}

function threadLeader(geometry,view,mark,circle,major,src){
 const hits=[];
 const distanceToBox=([x,y])=>Math.hypot(Math.max(0,mark.box[0]-x,x-mark.box[0]-mark.box[2]),Math.max(0,mark.box[1]-y,y-mark.box[1]-mark.box[3]));
 const lines=geometry.segments.filter(s=>s.axis==='oblique'&&s.length>=16&&contains(view.box,s.a)&&contains(view.box,s.b));
 for(const seed of lines){
  const [dx,dy]=seed.b.map((v,i)=>v-seed.a[i]),n=Math.hypot(dx,dy),u=[dx/n,dy/n];
  const along=p=>(p[0]-seed.a[0])*u[0]+(p[1]-seed.a[1])*u[1];
  const cross=p=>Math.abs((p[1]-seed.a[1])*u[0]-(p[0]-seed.a[0])*u[1]);
  const peers=lines.filter(s=>cross(s.a)<=3&&cross(s.b)<=3).map(s=>({s,lo:Math.min(along(s.a),along(s.b)),hi:Math.max(along(s.a),along(s.b))})).sort((a,b)=>a.lo-b.lo);
  const groups=[];for(const p of peers){const g=groups.at(-1);if(g&&p.lo<=g.hi+7){g.hi=Math.max(g.hi,p.hi);g.rows.push(p)}else groups.push({lo:p.lo,hi:p.hi,rows:[p]});}
  for(const g of groups){
   const ends=[g.lo,g.hi].map(t=>seed.a.map((v,i)=>v+t*u[i]));
   const [tip,end]=distanceToBox(ends[0])<distanceToBox(ends[1])?[ends[1],ends[0]]:ends;
   const radius=Math.hypot(tip[0]-circle.center[0],tip[1]-circle.center[1]);
   if(Math.min(Math.abs(radius-circle.radius),Math.abs(radius-major))>4||distanceToBox(end)>Math.max(16,mark.box[3]*.65))continue;
   const [rx,ry]=tip.map((v,i)=>v-circle.center[i]),[ex,ey]=end.map((v,i)=>v-tip[i]);
   if((rx*ex+ry*ey)/(radius*Math.hypot(ex,ey))<.6)continue;
   const shelf=geometry.segments.filter(s=>s.axis==='x'&&near(s.a[1],end[1],4)&&near(s.b[1],end[1],4)&&
    covers(s,0,center(mark.box)[0])&&Math.min(Math.abs(s.a[0]-end[0]),Math.abs(s.b[0]-end[0]))<=16&&
    near(s.a[1],mark.box[1]+mark.box[3],Math.max(8,mark.box[3]*.65)));
   if(!shelf.length)continue;
   const len=Math.ceil(Math.hypot(ex,ey));let visible=0;
   for(let i=0;i<=len;i++)if([-2,-1,0,1,2].some(d=>ink(src,tip[0]+ex*i/len-d*ey/len,tip[1]+ey*i/len+d*ex/len,220)))visible++;
   if(visible/(len+1)<.84)continue;
   if(!hits.some(h=>Math.hypot(h.tip_px[0]-tip[0],h.tip_px[1]-tip[1])<=5&&Math.hypot(h.end_px[0]-end[0],h.end_px[1]-end[1])<=8))
    hits.push({tip_px:tip.map(Math.round),end_px:end.map(Math.round),segment_ids:g.rows.map(p=>p.s.id),shelf_id:shelf.sort((a,b)=>b.length-a.length)[0].id});
  }
 }
 return unique(hits);
}

function sectionProof(graph,geometry,views,main,axis,overall,thickness,circle,major,src){
 const options=[];
 for(const view of views.filter(v=>v.id!==main.id&&v.kind==='section'&&v.reviewed)){
  const e=unique(graph.edges.filter(e=>e.view_id===view.id&&e.role!=='location'&&e.mm===thickness&&e.line?.axis==='y'&&supported(e)));
  const span=e?.line.span,outer=e?.line.outer_support??e?.line.local_outer_support;
  if(!span||!outer?.contacts)continue;
  const scale=(span[1]-span[0])/thickness;
  if(Math.abs(scale-axis.scale)>.06*axis.scale)continue;
  const segs=geometry.segments.filter(s=>contains(view.box,s.a)&&contains(view.box,s.b));
  const walls=grouped(segs.filter(s=>s.axis==='y'&&near(s.a[0],s.b[0],2)&&near(s.a[1],span[0],4)&&near(s.b[1],span[1],4)),s=>s.a[0]);
  if(walls.length<4)continue;
  const candidates=walls.flatMap((a,i)=>walls.slice(i+1).filter(b=>near(b.a[0]-a.a[0],overall.mm*scale,Math.max(5,scale*.3))&&
   [a,b].some(w=>near(w.a[0],outer.contacts[0][0],4))).map(b=>[a.a[0],b.a[0]]));
  const bounds=unique(candidates);if(!bounds)continue;
  const [left,right]=bounds;
  const expected=left+(circle.center[0]-overall.line.span[0])*scale/axis.scale;
  const inner=walls.filter(w=>w.a[0]>left+5&&w.a[0]<right-5&&Math.abs(w.a[0]-expected)<major*scale/axis.scale+5);
  const [a,b]=[...inner.filter(w=>w.a[0]<expected).slice(-1),...inner.filter(w=>w.a[0]>expected).slice(0,1)];
  if(!a||!b||!near((a.a[0]+b.a[0])/2,expected,4)||!near(b.a[0]-a.a[0],2*circle.radius*scale/axis.scale,5))continue;
  const majorWalls=[-1,1].map(sign=>unique(walls.filter(w=>w.id!==a.id&&w.id!==b.id&&
   near(w.a[0],expected+sign*major*scale/axis.scale,4))));
  if(majorWalls.some(w=>!w))continue;
  const rails=[span[0],span[1]].every(y=>[[left,a.a[0]],[b.a[0],right]].every(([lo,hi])=>
   segs.some(s=>s.axis==='x'&&near(s.a[1],y,3)&&near(s.b[1],y,3)&&s.a[0]<=lo+4&&s.b[0]>=hi-4)));
  if(!rails)continue;
  if(span.some(y=>segs.some(s=>s.axis==='x'&&near(s.a[1],y,3)&&near(s.b[1],y,3)&&s.a[0]<=a.a[0]+4&&s.b[0]>=b.a[0]-4)))continue;
  // The open corridor has no material boundary closing the bore, apart from its centre line.
  const [lo,hi]=[a.a[0]+5,b.a[0]-5];let dark=0,total=0;
  for(let y=span[0]+4;y<span[1]-4;y++)for(let x=lo;x<=hi;x++){if(Math.abs(x-expected)<=3)continue;total++;if(ink(src,x,y,185))dark++;}
  if(!total||dark/total>.015)continue;
  options.push({view_id:view.id,thickness_ref:e.id,thickness_mm:thickness,scale,outer_px:[left,right],opening_wall_ids:[a.id,b.id],opening_wall_px:[a.a[0],b.a[0]],
   major_wall_ids:majorWalls.map(w=>w.id),span_px:span});
 }
 return unique(options);
}

export function threadedPlateGeometry(record,draft,geometry,graph,src){
 const fail=reason=>({reason});
 const [stock,cut]=draft?.ops??[];
 if(draft?.ops?.length!==2||stock?.[0]!=='block'||cut?.[0]!=='hole'||(cut[4]??'Z')!=='Z'||!isDeepStrictEqual(draft.datum?.center,[0,0,0])||
    !isDeepStrictEqual(draft.datum?.axes,['X','Y','Z']))return fail('THREAD_GEOMETRY_SCOPE_UNSUPPORTED');
 const thread=unique(threadSources(record).filter(t=>t.side==='internal'&&t.type==='metric'&&t.through===true&&t.pitch_mm>0&&t.nominal_diameter_mm>t.pitch_mm&&
  (!t.unsupported||t.reason==='THREAD_FIELDS_MISSING'&&isDeepStrictEqual(t.missing_fields,['standard']))&&
  record.ocr.candidates.some(c=>c.id===t.source_ref&&c.role==='size'&&!record.body.ignored_ids?.includes(c.id))));
 if(!thread||thread.missing_fields?.some(f=>f!=='standard'))return fail('THREAD_CALLOUT_UNPROVED');
 const views=draft.views??[];
 if(views.some(v=>v.reviewed&&!geometry.views?.some(g=>g.id===v.id&&isDeepStrictEqual(g.box,v.box))))return fail('THREAD_VIEW_GEOMETRY_MISMATCH');
 const main=unique(views.filter(v=>v.kind==='view'&&v.reviewed&&contains(v.box,center(thread.box))));
 if(!main)return fail('THREAD_VIEW_AMBIGUOUS');
 const [width,height,thickness]=draft.size_mm??[],envelope=closedStockEnvelope(graph.edges,main.id,width,height);
 if(!envelope)return fail('STOCK_CONTOUR_UNPROVED');
 const overall=['x','y'].map((axis,i)=>unique(graph.edges.filter(e=>e.view_id===main.id&&e.role!=='location'&&e.mm===[width,height][i]&&e.line?.axis===axis&&supported(e))));
 if(overall.some(e=>!e)||!isDeepStrictEqual(stock.slice(1),[overall[0].id,overall[1].id,stock[3]]))return fail('STOCK_SOURCE_MISMATCH');
 const scale=overall[0].line.length/width;
 if(!near(overall[1].line.length/height,scale,scale*.06))return fail('PROJECTION_SCALE_CONFLICT');
 const major=thread.nominal_diameter_mm*scale/2;
 const circles=geometry.circles.filter(c=>c.support>=.8&&c.center.every((v,i)=>v-c.radius>envelope[i][0]&&v+c.radius<envelope[i][1]));
 const circle=unique(circles.filter(c=>c.radius<major-2&&c.radius>major*.55&&circleInk(src,c,c.radius)>.8&&circleInk(src,c,major)>.45));
 if(!circle||circles.some(c=>Math.hypot(c.center[0]-circle.center[0],c.center[1]-circle.center[1])>4))return fail('THREAD_RIM_AMBIGUOUS');
 const leader=threadLeader(geometry,main,thread,circle,major,src);
 if(!leader)return fail('THREAD_LEADER_UNPROVED');
 const coordinates=['x','y'].map((axis,i)=>coordinateWitness(graph.edges,geometry,main,envelope,circle,axis,overall[i]));
 if(coordinates.some(c=>!c))return {reason:'THREAD_COORDINATE_SUPPORT_UNPROVED',leader,coordinates};
 const section=sectionProof(graph,geometry,views,main,coordinates[0],overall[0],thickness,circle,major,src);
 if(!section||section.thickness_ref!==stock[3])return {reason:'THREAD_SECTION_UNPROVED',leader,coordinates};
 return {kind:'thread_geometry_proved',view_id:main.id,feature_id:'f2',thread,leader,circle_px:circle,major_radius_px:major,coordinates,section,
  stock_refs:[overall[0].id,overall[1].id,section.thickness_ref],source_sha256:record.source.sha256};
}

export function correctedThreadDraft(draft,proof){
 if(proof?.kind!=='thread_geometry_proved')throw Error('THREAD_GEOMETRY_PROOF_REQUIRED');
 const {thread,coordinates,section}=proof;
 const missing=[...(thread.missing_fields??[]), 'pilot_diameter_mm','native_thread_fit_readback'];
 const evidence=draft.evidence.filter(e=>e.op===1);
 for(const coordinate of coordinates)evidence.push({op:2,ref:coordinate.offset_ref,view:proof.view_id,parameter:coordinate.axis,
  locator:['Наружная грань в точке '+coordinate.outer_contact.join(','),'Ось окружности в точке '+coordinate.circle_center.join(',')],checked:true});
 evidence.push({op:2,ref:thread.source_ref,view:proof.view_id,locator:['Наконечник выноски на окружности','Сквозное открытие на разрезе '+section.view_id],checked:true});
 return {...structuredClone(draft),description:'Прямоугольная заготовка с внутренним сквозным резьбовым отверстием '+thread.raw,
  datum:{origin:'Центр прямоугольной заготовки',axes:'X=вправо, Y=вверх, Z=вдоль оси отверстия'},
  ops:[['block',...proof.stock_refs],['thread_hole',thread.source_ref,...coordinates.map(c=>c.expression),'Z']],evidence,threads:[],
  unresolved:missing.map(field=>'THREAD_EXECUTION_REQUIREMENT: '+field)};
}

export function threadGeometryChecks(proof){
 const x=proof.coordinates[0],s=proof.section,[top,bottom]=s.span_px,y=(top+bottom)/2;
 const [left,right]=s.outer_px,[a,b]=s.opening_wall_px,[cx,cy]=proof.circle_px.center,r=proof.circle_px.radius;
 const main=(p,q)=>({view_id:proof.view_id,origin:p,target:q,direction:'x',px_per_mm:x.scale});
 const section=(p,q)=>({view_id:s.view_id,origin:p,target:q,direction:'x',px_per_mm:s.scale});
 return {pairs:[{feature_id:'f1',axis:'X',first:main([x.overall_anchors[0][0],cy],[x.overall_anchors[1][0],cy]),second:section([left,y],[right,y])},
  {feature_id:proof.feature_id,axis:'X',first:main([cx-r,cy],[cx+r,cy]),second:section([a,y],[b,y])}],
  sections:[{feature_id:proof.feature_id,view_id:s.view_id,box:[a,top,b-a,bottom-top],axis:'y',expected:'through_bore',exits:[[(a+b)/2,top],[(a+b)/2,bottom]]}]};
}
