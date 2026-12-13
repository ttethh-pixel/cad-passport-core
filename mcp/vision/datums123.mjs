// Datum hypotheses belong to the drawing only. The measured interval and
// the order of its two witnesses must not be changed by this check.
const array=x=>Array.isArray(x)?x:[];
const point=p=>array(p).length===2 && p.every(Number.isFinite);
const valid=s=>point(s?.a)&&point(s?.b);
const gap=(u,l,r)=>Math.max(0,l-u,u-r);
const near=(a,b,e)=>Math.abs(a-b)<=e;
const interval=(s,i)=>[Math.min(s.a[i],s.b[i]),Math.max(s.a[i],s.b[i])];

// The middle of a view can contain a real wall. Demand repeated long and
// short runs with regular gaps, rather than treating any dashed stroke as
// a centreline. Ordinary hidden lines generally have equal-length dashes.
function centerPattern(stroke,u,a,b){
 const runs=[];
 let start;
 for(let v=Math.ceil(a)+2;v<=b-2;v++){
  if(stroke(u,v)){start??=v;continue}
  if(start!==undefined){runs.push({start,end:v,len:v-start});start=undefined}
 }
 if(start!==undefined)runs.push({start,end:Math.floor(b)-1,len:Math.floor(b)-1-start});
 for(let m=0;m+4<runs.length;m++){
  const seq=runs.slice(m,m+5);
  const long=[seq[0].len,seq[2].len,seq[4].len];
  const short=[seq[1].len,seq[3].len];
  const spaces=seq.slice(1).map((r,k)=>r.start-seq[k].end);
  if(Math.min(...long)>=6 && Math.max(...long)<=2*Math.min(...long) &&
     Math.max(...short)<=.45*Math.min(...long) && Math.min(...spaces)>=2 &&
     Math.max(...spaces)<=1.8*Math.min(...spaces) &&
     seq[4].end-seq[0].start>=.5*(b-a))return [seq[0].start,seq[4].end];
 }
}

function classify(ctx,link,k,i,box){
 const {src,segments,byId,circles}=ctx;
 const p=link.anchors[k],u=p[i],j=1-i,t=p[j];
 const l=box[i],r=l+box[i+2],a=box[j],b=a+box[j+2];
 const eps=Math.min(5,Math.max(2.5,(r-l)*.007));
 const result=(kind,source,detail={})=>({kind,point_px:[...p],source,...detail});
 const unknown=reason=>result('unknown',reason);
 if(gap(u,l,r)>eps)return unknown('outside_view');
 const outer=near(u,l,eps)||near(u,r,eps);
 const cross=i?'x':'y';
 const aligned=s=>s?.axis===cross && near(s.a[i],u,eps)&&near(s.b[i],u,eps);
 const witness=byId.get(link.extensions?.[k]);
 const ext=aligned(witness)&&gap(t,...interval(witness,j))<=5?witness:null;
 const sample=(h,v)=>{
  const x=Math.round(i?v:h),y=Math.round(i?h:v);
  if(!src || x<0 || x>=src.width || y<0 || y>=src.height)return false;
  const n=4*(y*src.width+x),d=src.data;
  return (765-d[n]-d[n+1]-d[n+2])*d[n+3]>135*255;
 };
 const stroke=(h,v)=>sample(h,v)||sample(h-1,v)||sample(h+1,v);
 // A projected coordinate alone can coincide with unrelated edges in the
 // same view. Require a witness ending near the feature or a raster path.
 const reaches=(v,allow=7)=>{
  if(Math.abs(v-t)<=3)return 'contact';
  if(ext&&gap(v,...interval(ext,j))<=allow)return 'extension';
  if(!src)return;
  let hits=0,run=0,largest=0;
  const count=Math.min(512,Math.ceil(Math.abs(v-t)));
  for(let z=1;z<=count;z++){
   if(stroke(u,t+(v-t)*z/count)){run=0;hits++}
   else largest=Math.max(largest,++run);
  }
  if(hits>=Math.max(2,.66*count) && largest<=Math.ceil(allow*count/Math.abs(v-t)))return 'raster';
 };
 const candidates=[];
 function add(kind,source,v,detail,allow){
  const path=reaches(v,allow);
  if(!path)return;
  candidates.push(result(kind,source,{support_px:i?[v,u]:[u,v],path,
   ...(path==='extension'&&{extension:ext.id}),...detail}));
 }
 for(const s of segments){
  if(!aligned(s)||s===ext||s.id!=null&&s.id===link.segment||
     !['outer','inner','axis'].includes(s.layer))continue;
  const [lo,hi]=interval(s,j),start=Math.max(a,lo),end=Math.min(b,hi);
  if(end-start<5)continue;
  const v=Math.max(start,Math.min(end,t));
  if(s.layer==='axis')add('axis','centerline',v,{segment:s.id});
  else if(lo>=a-eps&&hi<=b+eps)add(outer?'outer':'edge','boundary',v,{segment:s.id});
 }
 for(const c of circles){
  const center=c.center,R=c.radius;
  if(center[i]-R<l-eps||center[i]+R>r+eps||center[j]-R<a-eps||center[j]+R>b+eps)continue;
  if(near(center[i],u,Math.min(eps,R*.35)))
   add('axis','circle_center',center[j],{circle:c.id,center_px:[...center]},Math.max(7,R));
  else if(outer&&near(Math.abs(center[i]-u),R,eps))
   add('outer','circle_tangent',center[j],{circle:c.id});
 }
 if(src && b-a>=30 && b-a<=4096 && near(u,(l+r)/2,eps)){
  const pattern=centerPattern(stroke,u,a,b);
  if(pattern)add('axis','dash_dot',Math.max(pattern[0],Math.min(t,pattern[1])),{});
 }
 // A continuous material edge can be missed by line fitting when the
 // witness shares its column. Require an actual corner in the view.
 if(src && !candidates.length && outer){
  const dir=u-l<r-u?1:-1;
  for(const v of [a,b]){
   const inward=v===a?1:-1;
   let along=0,across=0;
   for(let n=2;n<=9;n++){
    if(stroke(u,v+n*inward))along++;
    const h=u+dir*n;
    if(sample(h,v-1)||sample(h,v)||sample(h,v+1))across++;
   }
   if(along>=6&&across>=6)add('outer','raster_corner',v,{});
  }
 }
 if(!candidates.length)return unknown('unverified_support');
 const types=[...new Set(candidates.map(c=>c.kind))];
 if(types.length>1)return result('unknown','competing_supports',{options:types});
 return candidates.sort((x,y)=>Math.abs(x.support_px[j]-t)-Math.abs(y.support_px[j]-t))[0];
}

export function datums123(src,sheet,g,useWitness=false){
 const segments=array(g?.segments).filter(valid);
 const ctx={src:src?.data?.length===4*src?.width*src?.height?src:null,
   segments,byId:new Map(segments.filter(s=>s.id!=null).map(s=>[s.id,s])),
   circles:array(g?.circles).filter(c=>point(c?.center)&&Number.isFinite(c.radius)&&c.radius>=4)};
 const views=new Map(array(sheet?.material?.views).filter(v=>array(v?.box).length===4&&
  v.box.every(Number.isFinite)&&v.box[2]>0&&v.box[3]>0).map(v=>[v.id,v.box]));
 const ambiguous=new Set(array(sheet?.dimensions?.ambiguous));
 const out=[];
 for(const link of array(sheet?.dimensions?.links)){
  if(!['step','overall'].includes(link?.kind)||array(link.anchors).length!==2||
    !link.anchors.every(point))continue;
  const {label_id,view_id,axis=null,anchors:[p,q]}=link;
  const i=Math.abs(p[0]-q[0])>Math.abs(p[1]-q[1])?0:1;
  const b=views.get(view_id);
  const reason=!b?'missing_view':ambiguous.has(label_id)?'ambiguous_binding':
   !near(p[1-i],q[1-i],2)||near(p[i],q[i],3)?'unresolved_interval':null;
  const evidence=link.anchors.map((pt,k)=>reason?
   {kind:'unknown',point_px:[...pt],source:reason}:classify(ctx,link,k,i,b));
  const ends=link.witness122?.ends;
  if(useWitness&&!reason&&link.kind==='overall'&&link.status==='candidate'&&
     link.witness122?.verified&&array(ends).length===2&&ends[0]?.edge!==ends[1]?.edge&&
     ends.every((e,k)=>e?.edge&&Number.isFinite(e.contact)&&
       e.side===Number(link.anchors[k][i]>link.anchors[1-k][i]))){
   for(const [k,e] of ends.entries()){
    const d=evidence[k];
    if(d.source!=='unverified_support')continue;
    const contact=[...d.point_px];
    contact[1-i]=e.contact;
    evidence[k]={...d,kind:'outer',source:'verified_witness',support_px:contact,segment:e.edge};
   }
  }
  out.push({label_id,view_id,axis,from:evidence[0].kind,to:evidence[1].kind,evidence,status:'review'});
 }
 return out;
}
