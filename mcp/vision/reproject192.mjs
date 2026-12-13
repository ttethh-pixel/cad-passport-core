// Diagnostic raster CSG. No CAD execution, model calls, or per-view rescaling.
// Each axis has the same number of cells but retains its own physical pitch.
const N=96, area=N*N, cube=area*N;
const finite=v=>Number.isFinite(v)&&Math.abs(v)<=1e6;
const positive=v=>finite(v)&&v>0;
const round=v=>Math.round(v*1e4)/1e4;
const requireValue=(ok,reason='INVALID_OPERATION')=>{if(!ok)throw Error(reason);};
function polygon(points){
 requireValue(Array.isArray(points)&&points.length>=3&&points.length<=200&&
  points.every(p=>Array.isArray(p)&&p.length===2&&p.every(finite)),'INVALID_PROFILE');
 const bounds=[0,1].map(i=>[Math.min(...points.map(p=>p[i])),Math.max(...points.map(p=>p[i]))]);
 requireValue(bounds.every(([a,b])=>b>a),'INVALID_PROFILE');
 return {bounds,inside(x,y){
  let inPoly=false;
  for(let i=0,j=points.length-1;i<points.length;j=i++){
   const [a,b]=points[i],[c,d]=points[j];
   if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)inPoly=!inPoly;
  }
  return inPoly;
 }};
}
function build(ops,warnings){
 requireValue(Array.isArray(ops)&&ops.length>0&&ops.length<=32,'OPERATION_LIMIT');
 const slabs=[];
 let box,complexity=0;
 const centered=d=>[-d/2,d/2];
 for(const [idx,row] of ops.entries()){
  requireValue(Array.isArray(row)&&row.length<=7);
  const [type,a,b,c,d,e,f]=row;
  if(idx===0){
   let inside;
   if(type==='block'&&row.length===4&&[a,b,c].every(positive)){
    box=[a,b,c].map(centered);inside=()=>true;
   }else if((type==='ring'&&row.length===4&&positive(b)&&a>b&&positive(c))||
            (type==='cylinder'&&row.length===3&&positive(b))){
    requireValue(positive(a));
    const r2=a*a/4,bore=type==='ring'?b*b/4:0;
    box=[a,a,row.at(-1)].map(centered);
    inside=(x,y)=>x*x+y*y<=r2&&x*x+y*y>=bore;
   }else if(type==='profile'&&row.length===3&&positive(a)){
    const profile=polygon(b);
    box=[...profile.bounds,[0,a]];inside=profile.inside;complexity+=b.length;
   }else throw Error('UNSUPPORTED_STOCK');
   slabs.push({axis:2,lo:box[2][0],hi:box[2][1],inside,fill:1});
  }else if(type==='pad'){
   requireValue(row.length===6&&positive(a)&&finite(b)&&finite(c)&&positive(d)&&(e==='max'||e==='min'));
   requireValue([b,c].every((x,i)=>x-a/2>=box[i][0]&&x+a/2<=box[i][1]),'PAD_OUTSIDE');
   const top=e==='max',start=top?slabs[0].hi:slabs[0].lo,end=start+(top?d:-d);
   slabs.push({axis:2,lo:Math.min(start,end),hi:Math.max(start,end),fill:1,inside:(x,y)=>(x-b)**2+(y-c)**2<=a*a/4});
   box[2]=[Math.min(box[2][0],end),Math.max(box[2][1],end)];
   complexity++;
  }else if(type==='pocket'||type==='boss'){
   const fill=Number(type==='boss'),top=c==='max';
   requireValue(row.length===4&&positive(a)&&(top||c==='min'));
   const q=polygon(b);complexity+=b.length;
   requireValue(fill||a<box[2][1]-box[2][0],'DEPTH_OR_FACE');
   // Bosses outside the base rectangle need a different registration.
   if(fill)requireValue(q.bounds.every(([lo,hi],i)=>lo>=box[i][0]&&hi<=box[i][1]),'BOSS_OUTSIDE');
   const z=box[2][Number(top)],lo=z-((top!==!!fill)?a:0);
   slabs.push({axis:2,lo,hi:lo+a,inside:q.inside,fill});
   if(fill)box[2][Number(top)]=top?z+a:z-a;
  }else if(['hole','blind','pattern'].includes(type)){
   const blind=type==='blind',pattern=type==='pattern',arity=type==='hole'?4:6;
   requireValue((row.length===arity||row.length===arity+1)&&positive(a)&&finite(b)&&finite(c));
   const axis=['X','Y','Z'].indexOf((arity===4?d:f)??'Z');
   requireValue(axis>=0);
   const [min,max]=box[axis];
   if(blind)requireValue(positive(d)&&d<max-min&&['min','max'].includes(e),'BLIND_DEPTH');
   if(pattern)requireValue(Number.isInteger(d)&&d>=2&&d<=100&&positive(e));
   const count=pattern?d:1;complexity+=count;
   for(let j=0;j<count;j++){
    const u=b+(pattern?e/2*Math.cos(j*2*Math.PI/count):0);
    const v=c+(pattern?e/2*Math.sin(j*2*Math.PI/count):0);
    slabs.push({axis,lo:blind&&e==='max'?max-d:min,hi:blind&&e==='min'?min+d:max,
     inside:(x,y)=>(x-u)**2+(y-v)**2<=a*a/4,fill:0});
   }
  }else throw Error('UNSUPPORTED_OPERATION');
  requireValue(complexity<=512&&slabs.length<=128,'PREVIEW_LIMIT');
 }
 const pitch=box.map(([lo,hi])=>(hi-lo)/N);
 requireValue(pitch.every(positive),'INVALID_PITCH');
 const cells=new Uint8Array(cube),stride=[1,N,area];
 const mm=box.map(([lo],i)=>Array.from({length:N},(_,k)=>lo+(k+.5)*pitch[i]));
 for(const {axis,lo,hi,inside,fill} of slabs){
  const [u,v]=[0,1,2].filter(k=>k!==axis);
  const start=Math.max(0,Math.ceil((lo-box[axis][0])/pitch[axis]-.5));
  const end=Math.min(N,Math.ceil((hi-box[axis][0])/pitch[axis]-.5));
  let changed=0;
  for(let j=0;j<N;j++)for(let i=0;i<N;i++){
   if(!inside(mm[u][i],mm[v][j]))continue;
   let k=i*stride[u]+j*stride[v]+start*stride[axis];
   for(let n=start;n<end;n++,k+=stride[axis]){
    if(cells[k]!==fill){cells[k]=fill;changed++;}
   }
  }
  if(!changed)warnings.add('NO_CHANGE_AT_GRID_RESOLUTION');
 }
 const front=new Uint8Array(area),plan=new Uint8Array(area),side=new Uint8Array(area);
 let material=0;
 for(let z=0,k=0;z<N;z++)for(let y=0;y<N;y++)for(let x=0;x<N;x++,k++)if(cells[k]){
  material++;front[x+N*z]=plan[x+N*y]=side[y+N*z]=1;
 }
 requireValue(material>0,'EMPTY_PREVIEW');
 return {front,plan,side,pitch,volume:material*pitch[0]*pitch[1]*pitch[2]};
}

// Rasterize only the observed crop, preserving its pixel scale. An integral
// image lets a sampled edge be checked against the local source ink in O(1).
function inkMap(src,view){
 const [x,y,w,h]=view.box;
 requireValue([x,y,w,h].every(finite)&&w>=8&&h>=8&&x>=0&&y>=0&&x+w<=src.width&&y+h<=src.height,'VIEW_BOX');
 const x0=Math.max(0,Math.floor(x)-2),y0=Math.max(0,Math.floor(y)-2);
 const width=Math.min(src.width,Math.ceil(x+w)+2)-x0,height=Math.min(src.height,Math.ceil(y+h)+2)-y0;
 requireValue(width*height<=4000000,'VIEW_TOO_LARGE');
 const stride=width+1,sum=new Uint32Array(stride*(height+1));
 for(let j=0;j<height;j++){
  let count=0;
  for(let i=0,k=4*((j+y0)*src.width+x0);i<width;i++,k+=4){
   const d=src.data;
   if((765-d[k]-d[k+1]-d[k+2])*d[k+3]>3*75*255)count++;
   sum[(j+1)*stride+i+1]=sum[j*stride+i+1]+count;
  }
 }
 const density=sum.at(-1)/(width*height);
 requireValue(density>0&&density<.45,'UNRELIABLE_INK');
 return (u,v,r)=>{
  const a=Math.max(0,Math.floor(u-x0-r)),b=Math.min(width,Math.ceil(u-x0+r)+1);
  const c=Math.max(0,Math.floor(v-y0-r)),d=Math.min(height,Math.ceil(v-y0+r)+1);
  return a<b&&c<d&&sum[d*stride+b]-sum[d*stride+a]-sum[c*stride+b]+sum[c*stride+a]>0;
 };
}

// Boundary transitions include the rims of open holes in the binary silhouette.
// Neither a successful match nor the estimated volume proves a blind feature.
function compare(mask,view,da,db,ink,sx,sy,circles){
 const [x,y,w,h]=view.box;
 const [spanX,spanY]=view.span_px??[w,h];
 requireValue(positive(spanX)&&positive(spanY),'VIEW_SPAN');
 const cx=x+w/2,cy=y+h/2;
 let hits=0,total=0,left=N,right=0,bottom=N,top=0;
 const border=new Uint8Array(area);
 const tolerance=Math.max(2,Math.min(9,.7*Math.max(da,db)));
 function edge(i,j){
  total++;if(ink(cx+(i-N/2)*da*sx,cy+(j-N/2)*db*sy,tolerance))hits++;
 }
 for(let j=0;j<N;j++)for(let i=0;i<N;i++){
  const k=i+j*N;if(!mask[k])continue;
  left=Math.min(left,i);right=Math.max(right,i+1);bottom=Math.min(bottom,j);top=Math.max(top,j+1);
  if(i&&i<N-1&&j&&j<N-1&&mask[k-1]&&mask[k+1]&&mask[k-N]&&mask[k+N])continue;
  border[k]=1;
  if(!i||!mask[k-1])edge(i,j+.5);
  if(i===N-1||!mask[k+1])edge(i+1,j+.5);
  if(!j||!mask[k-N])edge(i+.5,j);
  if(j===N-1||!mask[k+N])edge(i+.5,j+1);
 }
 const width=(right-left)*da,height=(top-bottom)*db;
 const fit=Math.min(width/spanX,spanX/width,height/spanY,spanY/height);
 // Check in the reverse direction too. A visible inner rim can be a recess
 // or boss rather than an open bore, so report it separately from the score.
 let rims=0,unmatched=0;
 for(const {center:[u,v],radius:r,support,layer} of circles){
  if(layer==='outer'||!(support>=.75)||!(r>=2*Math.max(da,db))||
     u-r<=x||u+r>=x+w||v-r<=y||v+r>=y+h)continue;
  rims++;
  let matched=0;
  for(let k=0;k<32;k++){
   const a=k*Math.PI/16;
   const i=Math.floor(N/2+sx*(u+r*Math.cos(a)-cx)/da);
   const j=Math.floor(N/2+sy*(v+r*Math.sin(a)-cy)/db);
   let hit=false;
   for(let p=Math.max(0,j-1);p<=Math.min(N-1,j+1)&&!hit;p++){
    for(let q=Math.max(0,i-1);q<=Math.min(N-1,i+1);q++)if(border[p*N+q]){hit=true;break;}
   }
   if(hit)matched++;
  }
  if(matched<24)unmatched++;
 }
 return {id:view.id,edge_support:round(hits/total),span_fit:round(fit),inner_rims:rims,unmatched_rims:unmatched,
  score:round(fit*hits/total),projected_px:[round(width),round(height)]};
}

export function reproject(ops,report,scale,src,g,frame='plan'){
 try{
  requireValue(positive(scale),'SCALE_REQUIRED');
  const candidates=report.layout_candidates.filter(l=>l.status==='candidate');
  requireValue(candidates.length===1,'UNIQUE_LAYOUT_REQUIRED');
  requireValue(Number.isInteger(src.width)&&Number.isInteger(src.height)&&src.data.length===4*src.width*src.height,'INVALID_SOURCE');
  const layout=candidates[0],warnings=new Set(['GRID_APPROXIMATION','VERIFY_DEPTH_AND_MATERIAL']);
  const grid=build(ops,warnings);
  // Local XY can coincide with XZ or YZ on the drawing. Remap the
  // projected masks, including the transposition, before checking spans.
  const transpose=mask=>{
   const out=new Uint8Array(area);
   for(let j=0;j<N;j++)for(let i=0;i<N;i++)out[i*N+j]=mask[j*N+i];
   return out;
  };
  const {plan,front:frontMask,side:sideMask,pitch}=grid;
  if(frame==='front')Object.assign(grid,{front:plan,plan:frontMask,side:transpose(sideMask),pitch:[pitch[0],pitch[2],pitch[1]]});
  else if(frame==='side')Object.assign(grid,{side:plan,plan:transpose(frontMask),front:transpose(sideMask),pitch:[pitch[2],pitch[0],pitch[1]]});
  else requireValue(frame==='plan','UNKNOWN_FRAME');
  const p=grid.pitch.map(v=>v*scale);
  const data={};
  for(const role of ['front','plan','side']){
   const view=report.views.find(q=>q.id===layout[role]);
   requireValue(view&&Array.isArray(view.box),'VIEW_REQUIRED');
   data[role]={view,ink:inkMap(src,view)};
  }
  const circles=(g?.circles??[]).slice(0,128);
  const evaluate=(role,a,b,sx,sy)=>compare(grid[role],data[role].view,p[a],p[b],data[role].ink,sx,sy,circles);
  const front=evaluate('front',0,2,1,-1);
  const above=data.plan.view.box[1]<data.front.view.box[1];
  const right=data.side.view.box[0]>data.front.view.box[0];
  // Explore the unknown depth direction jointly in the plan and side views.
  const choices=[1,-1].map(sign=>{
   const plan=evaluate('plan',0,1,1,sign);
   const side=evaluate('side',1,2,above===right?-sign:sign,-1);
   return {views:{front,plan,side},score:round((front.score+plan.score+side.score)/3),plan_y_sign:sign};
  }).sort((a,b)=>b.score-a.score);
  if(choices[0].score-choices[1].score<.01)warnings.add('DEPTH_DIRECTION_AMBIGUOUS');
  if(Object.values(choices[0].views).some(v=>v.unmatched_rims))warnings.add('CHECK_UNMATCHED_RIM_IN_SECTION');
  return {status:'review',...choices[0],warnings:[...warnings],grid:N,volume_mm3_estimate:round(grid.volume)};
 }catch(error){
  return {status:'unsupported',score:0,views:{},warnings:[error instanceof TypeError?'INVALID_INPUT':error.message]};
 }
}
