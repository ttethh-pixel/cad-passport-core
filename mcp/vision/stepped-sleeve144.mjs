import {ink} from './graphics.mjs';
import {contains,center} from './regions.mjs';

const near=(a,b,t=4)=>Math.abs(a-b)<=t;
const nominalPart=t=>t.field==='value'&&Number.isFinite(t.value)&&t.value>0;
const good=e=>e.line?.extensions.every(Boolean)&&!e.flags.some(f=>['SCALE_OUTLIER','CHECK_ALTERNATE_LINE'].includes(f));

export function steppedSleeve144(draft,geometry,graph,marks,views,src){
 if(!Array.isArray(draft.ops)||draft.ops.length>2||!['turn','ring'].includes(draft.ops[0]?.[0]))return null;
 const bores=marks.filter(t=>nominalPart(t)&&t.kind==='diameter'&&t.through);
 const outside=marks.filter(t=>nominalPart(t)&&t.kind==='diameter'&&!t.through);
 const [width,,length]=draft.size_mm;
 if(bores.length!==1||outside.length!==2||
    !outside.some(t=>t.value===width))return null;
 const [bore]=bores;
 if(outside.some(t=>t.value<=bore.value)||new Set(outside.map(t=>t.value)).size!==2)return null;
 const spans=graph.edges.filter(e=>e.kind==='linear'&&e.mm===length&&good(e));
 if(spans.length!==1)return null;
 const [axial]=spans,k=axial.line.length/length,axis=axial.line.axis==='y'?1:0,j=1-axis;
 const [start,end]=axial.line.span;
 if(!Number.isFinite(k)||k<=1||end<=start)return null;
 const inAxial=views.filter(v=>[...outside,bore].every(t=>contains(v.box,center(t.box))));
 if(inAxial.length!==1)return null;
 const [section]=inAxial;
 const spansOf=[...outside,bore].map(t=>graph.edges.find(e=>t.ref===e.id));
 if(spansOf.some(e=>!e||!good(e)||e.line.axis===axial.line.axis||!near(e.line.length,e.mm*k,Math.max(5,e.mm*k*.04))))return null;
 const mids=spansOf.map(e=>e.line.span.reduce((a,b)=>a+b,0)/2);
 const origin=mids[2];
 if(mids.some(c=>!near(c,origin)))return null;
 const steps=graph.edges.filter(e=>e.kind==='linear'&&e.mm<length&&e.id!==axial.id&&good(e)&&
  e.line.axis===axial.line.axis&&near(e.line.length,e.mm*k,Math.max(5,e.mm*k*.045))&&
  (near(e.line.span[0],start)!==near(e.line.span[1],end)));
 if(steps.length!==1)return null;
 const [step]=steps,atEnd=near(step.line.span[1],end);
 const shoulder=step.line.span[atEnd?0:1];
 if(shoulder<=start+8||shoulder>=end-8)return null;
 const sample=(u,v)=>axis?ink(src,u,v,200):ink(src,v,u,200);
 const density=(along,from,to,position)=>{
  const [a,b]=[Math.ceil(Math.min(from,to))+3,Math.floor(Math.max(from,to))-3];
  if(b<=a)return 0;
  let best=0;
  for(let d=-3;d<=3;d++){
   let n=0;
   for(let p=a;p<=b;p++)if(along?sample(position+d,p):sample(p,position+d))n++;
   best=Math.max(best,n/(b-a+1));
  }
  return best;
 };
 const legs=spansOf.slice(0,2).map((e,i)=>({mark:outside[i],edges:e.line.span}));
 const inner=spansOf[2].line.span;
 if(inner.some(x=>density(true,start,end,x)<.82)||
    [origin-bore.value*k*.22,origin+bore.value*k*.22].some(x=>density(true,start,end,x)>.15))return null;
 const assignments=[[legs[0],legs[1]],[legs[1],legs[0]]].filter(([a,b])=>{
  if(a.edges.some(x=>density(true,start,shoulder,x)<.79)||b.edges.some(x=>density(true,shoulder,end,x)<.79))return false;
  return [0,1].every(i=>density(false,inner[i],a.edges[i],start)>=.72&&
   density(false,inner[i],b.edges[i],end)>=.72&&density(false,a.edges[i],b.edges[i],shoulder)>=.72);
 });
 if(assignments.length!==1)return null;
 const [low,high]=assignments[0];
 const diameterOrder=[...outside,bore].sort((a,b)=>a.value-b.value);
 const endViews=[];
 for(const view of views.filter(v=>v.id!==section.id)){
  const disks=geometry.circles.filter(c=>c.support>=.7&&contains(view.box,c.center)).sort((a,b)=>a.radius-b.radius);
  if(disks.length!==3)continue;
  const scale=2*disks[2].radius/width;
  if(disks.every((c,i)=>near(c.center[0],disks[2].center[0],3)&&near(c.center[1],disks[2].center[1],3)&&
     near(c.radius*2,diameterOrder[i].value*scale,Math.max(4,c.radius*.04))))endViews.push({view,disks,scale});
 }
 if(endViews.length!==1)return null;
 const [{view:front,disks,scale}]=endViews;
 const wide=legs.find(t=>t.mark.value===width);
 const at=wide===low?start:shoulder;
 const imagePoint=(u,v)=>axis?[u,v]:[v,u];
 const rim=disks[2];
 const first={view_id:section.id,origin:imagePoint(wide.edges[0],at),target:imagePoint(wide.edges[1],at),
  direction:j===0?'x':'y',px_per_mm:(wide.edges[1]-wide.edges[0])/width};
 const second={view_id:front.id,origin:[rim.center[0]-rim.radius,rim.center[1]],target:[rim.center[0]+rim.radius,rim.center[1]],direction:'x',px_per_mm:scale};
 return {review_only:true,section_id:section.id,end_id:front.id,axial_ref:axial.id,step_ref:step.id,bore_ref:bore.ref,
  axial_mm:length,step_mm:step.mm,bore_mm:bore.value,step_from_bottom:axis===1?atEnd:!atEnd,
  axial_line:{axis:axial.line.axis,centre_px:origin,span_px:[start,end]},
  lower:axis===1?high.mark:low.mark,upper:axis===1?low.mark:high.mark,
  projection:{feature_id:'f1',axis:'X',first,second}};
}

export function sleeveStations144(proof,numeric=false){
 const shoulder=numeric?(proof.step_from_bottom?proof.step_mm:proof.axial_mm-proof.step_mm):
  proof.step_from_bottom?proof.step_ref:['sub',proof.axial_ref,proof.step_ref];
 const lower=numeric?proof.lower.value:proof.lower.ref,upper=numeric?proof.upper.value:proof.upper.ref;
 const bore=numeric?proof.bore_mm:proof.bore_ref,total=numeric?proof.axial_mm:proof.axial_ref;
 return [[0,lower,bore],[shoulder,lower,bore],[shoulder,upper,bore],[total,upper,bore]];
}

export function committedSleeve144(record,geometry,graph,marks,src){
 const passport=record.body.passport;
 if(!passport.engineering||passport.steps.length!==1||passport.engineering.construction?.[0]?.type!=='revolved')return null;
 let ops;
 try{ops=passport.steps.map(step=>JSON.parse(step.operation));}
 catch{return null;}
 const proof=steppedSleeve144({ops,size_mm:passport.engineering.size_mm},geometry,graph,marks,passport.views,src);
 if(!proof||JSON.stringify(ops[0][1])!==JSON.stringify(sleeveStations144(proof)))return null;
 return proof;
}
