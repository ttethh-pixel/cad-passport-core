import {ink} from './graphics.mjs';

const close=(a,b,eps)=>Math.abs(a-b)<=eps;
const box=b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[2]>0&&b[3]>0;
const round=x=>Math.round(x*10)/10;
const visible=e=>e.layer==='outer'||e.layer==='inner';
const extent=e=>e.interval_px[1]-e.interval_px[0];
const far=(a,i)=>a[i]+a[i+2];
const tracks=Array.from({length:96},(_,i)=>{
  const angle=Math.PI*i/48;
  return [Math.cos(angle),Math.sin(angle)];
});

function ratio(test,steps){
  let n=0;
  for(let i=0;i<steps;i++)if(test((i+.5)/steps))n++;
  return n/steps;
}

function inkBand(src,x,y,dx,dy,tolerance){
  for(let d=-tolerance;d<=tolerance;d++)if(ink(src,x+d*dx,y+d*dy))return true;
  return false;
}

function along(src,axis,constant,[lo,hi],tolerance){
  return ratio(t=>{
    const variable=lo+t*(hi-lo);
    return axis==='x'?inkBand(src,variable,constant,0,1,tolerance):
      inkBand(src,constant,variable,1,0,tolerance);
  },40);
}

function sameElevation(a,b,eps){
  return a.end===b.end&&close(a.shoulder,b.shoulder,eps)&&close(a.cap,b.cap,eps)&&
    a.width.every((v,i)=>close(v,b.width[i],eps));
}

// Confirm an additive silhouette on one elevation. The elevated cap and
// both of its walls must be outer edges. The shoulder has material extending
// away from that cap on both sides, at the outer limits of the base.
function elevations(src,view,eps){
  const [x,y,w,h]=view.box, end=y+h;
  const edges=(view.boundaries??[]).filter(e=>visible(e)&&['x','y'].includes(e.axis)&&
    Number.isFinite(e.coordinate_px)&&Array.isArray(e.interval_px)&&
    e.interval_px.length===2&&e.interval_px.every(Number.isFinite)&&extent(e)>=8);
  const horizontal=edges.filter(e=>e.axis==='x');
  const vertical=edges.filter(e=>e.axis==='y'&&e.layer==='outer');
  const found=[];
  for(const cap of horizontal){
    if(cap.layer!=='outer')continue;
    const z=cap.coordinate_px, width=cap.interval_px;
    const upper=close(z,y,eps), lower=close(z,end,eps);
    if(upper===lower||width[0]<x+2*eps||width[1]>x+w-2*eps||extent(cap)<4*eps)continue;
    const from=upper?0:1, to=1-from;
    const capWalls=width.map(u=>vertical.filter(e=>close(e.coordinate_px,u,eps)&&
      close(e.interval_px[from],z,eps)));
    for(const left of capWalls[0])for(const right of capWalls[1]){
      const a=left.interval_px[to],b=right.interval_px[to], shoulder=(a+b)/2;
      const mark={end:upper?'top':'bottom', cap:z,shoulder,width,
        height:Math.abs(shoulder-z),edge_ids:[cap.id,left.id,right.id]};
      if(!close(a,b,eps)||mark.height<2*eps||h-mark.height<2*eps||
        found.some(e=>sameElevation(e,mark,eps)))continue;
      const support=horizontal.find(e=>close(e.coordinate_px,shoulder,eps)&&
        e.interval_px[0]<=x+eps&&e.interval_px[1]>=x+w-eps);
      if(!support)continue;
      const baseWalls=[x,x+w].map(u=>vertical.find(e=>close(e.coordinate_px,u,eps)&&
        close(e.interval_px[from],shoulder,eps)&&extent(e)>=Math.max(2*eps,.6*(h-mark.height))));
      if(baseWalls.some(e=>!e))continue;
      const check=e=>along(src,e.axis,e.coordinate_px,e.interval_px,eps)>=.85;
      if(![cap,left,right,support,...baseWalls].every(check))continue;
      mark.edge_ids.push(support.id,...baseWalls.map(e=>e.id));
      found.push(mark);
    }
  }
  return found;
}

function planTrace(src,rect,eps){
  const [l,t,w,h]=rect;
  // Examine the middle 76% of each edge. Small corner breaks can be chamfers,
  // so these observations justify the bounds, not a rectangular operation.
  const trimmed=(start,length)=>[start+.12*length,start+.88*length];
  const limits=[[l,t],[l+w,t+h]];
  const rectangular=limits.every(([u,v])=>along(src,'y',u,trimmed(t,h),eps)>=.88&&
    along(src,'x',v,trimmed(l,w),eps)>=.88);
  const radius=(w+h)/4,cx=l+w/2,cy=t+h/2;
  let circular=null;
  if(close(w,h,2*eps)){
    const samples=tracks.map(([dx,dy])=>inkBand(src,cx+radius*dx,cy+radius*dy,dx,dy,eps));
    const counts=[0,24,48,72].map(k=>samples.slice(k,k+24).filter(Boolean).length);
    if(counts.every(n=>n>=19))circular='dense_trace';
    // A hidden circumference can be interrupted. Require support around
    // the full inferred radius with many short alternating gaps. A partial
    // arc, a nearby concentric rim or two crossed axes are insufficient.
    if(!circular&&radius>=32&&counts.every(n=>n>=14)&&counts.reduce((a,b)=>a+b,0)>=60){
      const begin=samples.findIndex(Boolean);
      const pattern=[...samples.slice(begin),...samples.slice(0,begin)].map(hit=>hit?'1':'0').join('');
      const gaps=pattern.match(/0+/g)??[];
      const dashes=pattern.match(/1{2,}/g)??[];
      if(gaps.length>=10&&gaps.every(s=>s.length<=4)&&dashes.length>=8)circular='interrupted_trace';
    }
  }
  if(rectangular===Boolean(circular))return null;
  return rectangular?{footprint:'straight_sides',footprint_visibility:'dense_trace'}:
    {footprint:'circular_outline',footprint_visibility:circular};
}

function sameBox(a,b,eps){
  return a.every((v,i)=>close(v,b[i],eps));
}

function heightLabels(links,views,marks,axis,eps){
  const hits=[];
  for(const [i,view] of views.entries()){
    const mark=marks[i];
    const z=[mark.cap,mark.shoulder].sort((a,b)=>a-b);
    for(const link of links){
      if(link?.view_id!==view.id||link.axis!==axis||link.kind!=='step'||
        !Array.isArray(link.arrow_evidence)||link.arrow_evidence.length!==2||
        !link.arrow_evidence.every(x=>x===true)||!box(link.box)||
        typeof link.label_id!=='string'||link.label_id.length===0||
        !Array.isArray(link.anchors)||link.anchors.length!==2||
        !link.anchors.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))continue;
      const [a,b]=link.anchors.slice().sort((p,q)=>p[1]-q[1]);
      if(!close(a[0],b[0],eps)||!close(a[1],z[0],eps)||!close(b[1],z[1],eps)||
        a[0]>=mark.width[0]-eps&&a[0]<=mark.width[1]+eps)continue;
      hits.push({view_id:view.id,label_id:link.label_id,box_px:link.box,anchors_px:[a,b]});
    }
  }
  return hits.filter(a=>hits.filter(b=>b.label_id===a.label_id).length===1);
}

// Report the shape observation only. Nominals and model coordinates require
// separate evidence. Opposite projection conventions remain alternatives
// until the actual plan footprint disambiguates their image locations.
export function associateRaisedFeatures143(src,sheet){
  const result={status:'NOT_ESTABLISHED',items:[],requests:[],ready_for_construction:false,units:'source_px'};
  const layout=sheet?.roles?.layout;
  if(!src?.data||layout?.status!=='candidate')return result;
  const ids=[layout.plan,layout.front,layout.side];
  if(new Set(ids).size!==3)return result;
  const views=ids.map(id=>sheet.material?.views?.find(v=>v.id===id));
  if(views.some(v=>!box(v?.box)||sheet.roles.views?.some(r=>r.id===v.id&&(r.isometric||r.section))))return result;
  const [frontRole,sideRole]=ids.slice(1).map(id=>sheet.roles.views?.find(v=>v.id===id));
  const heightAxis=frontRole?.axes?.[1]===sideRole?.axes?.[1]?frontRole?.axes?.[1]:null;
  const [plan,front,side]=views,[px,py,pw,ph]=plan.box,[fx,fy,fw,fh]=front.box,[sx,sy,sw,sh]=side.box;
  const eps=Math.ceil(Math.max(3,Math.min(6,.025*Math.min(fh,sh))));
  if(!close(fx,px,eps)||!close(fw,pw,2*eps)||!close(sw,ph,2*eps)||
    !close(fy,sy,eps)||!close(fh,sh,2*eps))return result;
  const [first,second]=[front,side].map(view=>elevations(src,view,eps));
  const candidates=[];
  const incomplete=[];
  for(const a of first)for(const b of second){
    if(a.end!==b.end||!close(a.cap,b.cap,eps)||!close(a.shoulder,b.shoulder,eps))continue;
    const [x1,x2]=a.width.map(v=>px+v-fx);
    const [y1,y2]=b.width.map(v=>py+v-sx);
    const centers=[y1,2*py+ph-y2];
    const possible=[];
    let matched=false;
    for(const y of centers){
      const rect=[x1,y,x2-x1,y2-y1];
      if([0,1].some(i=>rect[i]<plan.box[i]+eps||
        far(rect,i)>far(plan.box,i)-eps))continue;
      if(!possible.some(other=>sameBox(other,rect,eps)))possible.push(rect);
      const trace=planTrace(src,rect,eps);
      if(!trace)continue;
      matched=true;
      if(candidates.some(p=>p.a.end===a.end&&sameBox(p.rect,rect,eps)&&
        close(p.a.shoulder,a.shoulder,eps)))continue;
      candidates.push({rect,trace,a,b});
    }
    if(!matched&&possible.length)incomplete.push({a,b,possible});
  }
  for(const p of candidates){
    if(candidates.some(q=>q!==p&&(q.a===p.a||q.b===p.b))){
      if(!result.requests.some(r=>r.end===p.a.end))
        result.requests.push({code:'CHECK_COMPETING_FOOTPRINTS',view_id:plan.id,end:p.a.end,
          candidate_boxes_px:candidates.filter(q=>q.a===p.a||q.b===p.b).map(q=>q.rect.map(round))});
      continue;
    }
    result.items.push({kind:'raised_feature',...p.trace,
      footprint_box_px:p.rect.map(round),projection_end:p.a.end,
      height_px:[p.a.height,p.b.height].map(round),
      observations:[{view_id:plan.id,method:'footprint_trace'},
        ...[[front,p.a],[side,p.b]].map(([view,m])=>({view_id:view.id,edge_ids:m.edge_ids,
          cap_px:round(m.cap),shoulder_px:round(m.shoulder)}))],
      height_reading_candidates:heightAxis?
        heightLabels(sheet.dimensions?.links??[],[front,side],[p.a,p.b],heightAxis,eps):[],
      requires:['READ_HEIGHT','READ_FOOTPRINT','VERIFY_DATUM']});
  }
  for(const {a,b,possible} of incomplete)if(!candidates.some(q=>q.a===a||q.b===b)){
    result.requests.push({code:'CHECK_UNTRACED_FOOTPRINT',view_id:plan.id,end:a.end,
      candidate_boxes_px:possible.map(rect=>rect.map(round))});
  }
  if(result.items.length)result.status='CHECK_NOMINALS';
  if(result.requests.length)result.status='CHECK_FOOTPRINT';
  return result;
}
