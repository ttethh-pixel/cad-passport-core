import {ink} from './graphics.mjs';

const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const round=n=>Math.round(n*1000)/1000;
const validPoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const directions=Array.from({length:48},(_,i)=>[Math.cos(i*Math.PI/24),Math.sin(i*Math.PI/24)]);

// The full-sheet detector can miss small circles. Propose diameters between
// opposite ink runs, skipping intervening centre marks, and verify the rim
// all around on the source. Do not complete a broken arc by extrapolation.
function smallRings(src,box){
 if(!src?.data||src.data.length!==4*src.width*src.height)return [];
 const [x,y,w,h]=box.map(Math.round);
 if(x<0||y<0||w*h>4e6||w>8000||h>8000||x+w>src.width||y+h>src.height)return [];
 const found=[];
 let budget=90000;
 for(let j=y+5;j<y+h-5;j++){
  const row=[];
  for(let i=x;i<x+w;){
   if(!ink(src,i,j)){i++;continue;}
   const start=i++;
   while(i<x+w&&ink(src,i,j))i++;
   if(i-start<=7)row.push((start+i-1)/2);
  }
  for(let i=0;i<row.length;i++)for(let k=i+1;k<=i+5&&k<row.length;k++){
   const r=(row[k]-row[i])/2,cx=row[i]+r;
   if(r>40)break;
   if(r<5||j-r<y+1||j+r>y+h-1||cx-r<x+1||cx+r>x+w-1)continue;
   if(--budget<0)return found;
   let hits=0,blank=0,error=0;
   const sectors=Array(8).fill(0);
   for(let t=0;t<48;t++){
    const [u,v]=directions[(t*13)%48];
    const mark=d=>ink(src,cx+u*(r+d),j+v*(r+d));
    if(mark(0)||mark(-1)||mark(1)||r>=8&&(mark(-2)||mark(2))){
     hits++;sectors[Math.floor(((t*13)%48)/6)]++;
     error+=Number(!mark(0));
    }
    if(r<8?!mark(-3)&&!mark(3):(!mark(-4)||!mark(-6))&&(!mark(4)||!mark(6)))blank++;
    if(t+1-hits>4||t+1-blank>19)break;
   }
   if(hits<44||blank<29||sectors.some(n=>n<4))continue;
   const center=[cx,j],quality=hits-error/3+blank/16;
   const other=found.find(c=>dist(c.center,center)<=Math.min(8,r*.5)&&Math.abs(r-c.radius)<=3);
   const c={center,radius:r,quality};
   if(other){if(quality>other.quality)Object.assign(other,c);}
   else found.push(c);
   if(found.length>=96)return found;
  }
 }
 // Centre marks crossing a larger rim can create four small pseudo-circles.
 return found.filter(c=>!found.some(t=>t.radius>c.radius*1.6&&dist(t.center,c.center)>3&&
   Math.abs(t.radius-dist(t.center,c.center))<c.radius+1));
}

function clusters(values,tolerance){
 const bins=[];
 for(const n of values.slice().sort((a,b)=>a-b)){
  if(!bins.length||n-bins.at(-1)[0]>tolerance)bins.push([]);
  bins.at(-1).push(n);
 }
 return bins.map(mean);
}
function arrangements(circles,ppm){
 const bands=[];
 for(const c of circles.slice().sort((a,b)=>a.radius-b.radius)){
  const band=bands.at(-1);
  if(!band||c.radius-band[0].radius>Math.max(1.5,c.radius*.07))bands.push([c]);
  else band.push(c);
 }
 const groups=[];
 for(const band of bands){
  if(band.length<3||band.some(c=>c.concentric))continue;
  const radius=mean(band.map(c=>c.radius)),tol=Math.max(3,radius*.12);
  const data={count:band.length,diameter_mm:round(radius*2/ppm),centers_mm:band.map(c=>c.xy_mm)};
  const center=[0,1].map(i=>mean(band.map(c=>c.center[i])));
  const pitch=mean(band.map(c=>dist(c.center,center)));
  const angles=band.map(c=>Math.atan2(c.center[1]-center[1],c.center[0]-center[0])).sort((a,b)=>a-b);
  const step=2*Math.PI/band.length;
  // Compare each centre to the common angular phase rather than
  // accumulating the first centre's localisation error across the group.
  const phase=mean(angles.map((a,i)=>a-i*step));
  if(pitch*Math.sin(step/2)>radius+tol&&band.every(c=>Math.abs(dist(c.center,center)-pitch)<=tol)&&
    angles.every((a,i)=>Math.abs(a-phase-i*step)<=Math.min(.09,tol/pitch))){
   groups.push({...data,kind:'bolt_circle',center_mm:[0,1].map(i=>round(mean(data.centers_mm.map(c=>c[i])))),
    pcd_mm:round(pitch*2/ppm),axis_start:angles.some(a=>Math.abs(a)<=Math.min(.09,tol/pitch))});
   continue;
  }
  const [xs,ys]=[0,1].map(i=>clusters(band.map(c=>c.center[i]),tol));
  const regular=levels=>levels.every((v,i)=>!i||Math.abs(v-levels[0]-i*(levels.at(-1)-levels[0])/(levels.length-1))<=tol);
  if(xs.length*ys.length===band.length&&regular(xs)&&regular(ys)&&xs.every(x=>ys.every(y=>
    band.filter(c=>dist([x,y],c.center)<=tol).length===1))){
   groups.push({...data,kind:'grid',columns:xs.length,rows:ys.length});
  }
 }
 return groups;
}

export function reviewHoles(report,g,src,voids=[],ops=[],ppm){
 const issues=[],candidates=[],circles=[];
 const result={groups:[],issues,circles,candidates};
 const layouts=(report.layout_candidates??[]).filter(l=>l.status==='candidate');
 const plan=report.views?.find(v=>v.id===layouts[0]?.plan);
 if(layouts.length!==1||!plan||!Number.isFinite(ppm)||ppm<=0)return result;
 const [x,y,w,h]=plan.box;
 const origin=[x+w/2,y+h/2];
 const rims=voids.filter(f=>f.view===plan.id);
 function include(c,source){
  const {center,radius}=c;
  if(!validPoint(center)||!Number.isFinite(radius)||radius<4||c.layer==='outer')return;
  if(Math.abs(center[0]-origin[0])+radius>=w*.48||Math.abs(center[1]-origin[1])+radius>=h*.48)return;
  if(circles.some(t=>dist(center,t.center)<=Math.min(8,radius*.5)&&Math.abs(radius-t.radius)<=3)||circles.length>=128)return;
  const f=rims.find(t=>dist(t.center,center)<=3&&Math.abs(t.radius-radius)<=2);
  if(['boss','step'].includes(f?.kind)||f?.alternatives?.includes('outer_profile'))return;
  const evidence=f?.evidence?.find(e=>e.hint==='blind_bore'&&e.floor_segment);
  const side=evidence&&report.views.find(v=>v.id===evidence.view);
  const [a,b]=evidence?.interval_px??[];
  const floor=side&&Number.isFinite(b-a)&&b>a?{depth_mm:round((b-a)/ppm),
   entry:a-side.box[1]<side.box[1]+side.box[3]-b?'max':'min'}:{};
  circles.push({source,center,radius,diameter_mm:round(radius*2/ppm),
   xy_mm:[round((center[0]-origin[0])/ppm),round((origin[1]-center[1])/ppm)],
   kind:f?.kind??'unknown',...floor});
 }
 for(const c of g.circles??[])include(c,'vector');
 for(const f of rims)include(f,'view');
 for(const c of smallRings(src,plan.box))include(c,'pixels');
 for(const c of circles)c.concentric=circles.some(t=>t!==c&&dist(c.center,t.center)<=3);
 result.groups=arrangements(circles,ppm);
 const patterns=ops.filter(op=>op[0]==='pattern'&&(op[6]??'Z')==='Z');
 const drilled=ops.filter(op=>op[0]==='hole'&&(op[4]??'Z')==='Z'||op[0]==='blind'&&(op[6]??'Z')==='Z');
 const matches=(a,b)=>Math.abs(a-b)*ppm<=Math.max(3,b*ppm*.045);
 const compare=(op,index)=>{
  const [type,d,cx,cy,depth,entry]=op;
  const sorted=circles.slice().sort((a,b)=>dist(a.xy_mm,[cx,cy])-dist(b.xy_mm,[cx,cy]));
  const near=sorted.filter(c=>dist(c.xy_mm,[cx,cy])*ppm<=Math.max(3,c.radius*.1));
  if(!near.length){
   issues.push({code:'CHECK_HOLE_POSITION',index,nearest_mm:sorted[0]?.xy_mm});return;
  }
  const rim=near.find(c=>matches(d,c.diameter_mm));
  if(!rim){issues.push({code:'CHECK_HOLE_DIAMETER',index,diameters_mm:near.map(c=>c.diameter_mm)});return;}
  if(rim.kind==='blind_bore'&&(type!=='blind'||rim.depth_mm&&(!matches(depth,rim.depth_mm)||entry!==rim.entry)))
   issues.push({code:'CHECK_BLIND_DEPTH',index,depth_mm:rim.depth_mm,entry:rim.entry});
  if(rim.kind==='through_bore'&&type==='blind')issues.push({code:'CHECK_THROUGH_HOLE',index});
 };
 if(ops[0]?.[0]==='ring')compare(['hole',ops[0][2],0,0],0);
 for(const op of drilled)compare(op,ops.indexOf(op));
 for(const op of patterns){
  const [,d,cx,cy,n,pcd]=op,index=ops.indexOf(op);
  if(!Number.isInteger(n)||n<2||n>100)continue;
  const expected=Array.from({length:n},(_,i)=>[cx+pcd/2*Math.cos(i*Math.PI*2/n),cy+pcd/2*Math.sin(i*Math.PI*2/n)]);
  const matched=new Set();
  for(const p of expected){
   const c=circles.find(t=>!matched.has(t)&&matches(d,t.diameter_mm)&&dist(p,t.xy_mm)*ppm<=Math.max(3,t.radius*.12));
   if(c)matched.add(c);
  }
  if(matched.size===n)continue;
  const group=result.groups.filter(t=>t.kind==='bolt_circle'?
   matches(t.pcd_mm,pcd)&&(t.count===n||t.count>=3&&Math.hypot(...t.center_mm)*ppm<=3):
   t.count===n&&Math.abs(d-t.diameter_mm)<=.08*t.diameter_mm);
  issues.push({code:'CHECK_PATTERN_LAYOUT',index,expected:n,matched:matched.size});
  if(group.length!==1||patterns.length!==1||!['block','ring','cylinder'].includes(ops[0]?.[0]))continue;
  const t=group[0];
  const diameter=matches(d,t.diameter_mm)?d:t.diameter_mm;
  if(diameter!==d)issues.push({code:'CHECK_PATTERN_DIAMETER',index,estimate_mm:t.diameter_mm});
  if(n!==t.count)issues.push({code:'CHECK_PATTERN_COUNT',index,observed:t.count});
  if(t.centers_mm.some(p=>circles.some(c=>c.xy_mm===p&&c.kind==='blind_bore')||
   drilled.some(a=>dist(p,[a[2],a[3]])<(a[1]+diameter)/2)))continue;
  const replacement=t.kind==='bolt_circle'&&t.axis_start?
    [['pattern',diameter,...t.center_mm,t.count,pcd]]:t.centers_mm.map(p=>['hole',diameter,...p]);
  const [stock,w,h]=ops[0],r=diameter/2;
  const outside=t.centers_mm.some(([u,v])=>stock==='block'?Math.abs(u)+r>w/2||Math.abs(v)+r>h/2:
   Math.hypot(u,v)+r>w/2||stock==='ring'&&Math.hypot(u,v)-r<h/2);
  if(outside)issues.push({code:'CHECK_PATTERN_STOCK_CONFLICT',index});
  if(ops.length-1+replacement.length<=32)candidates.push({origin:'pattern_from_rims',
   ops:[...ops.slice(0,index),...replacement,...ops.slice(index+1)],warnings:['VERIFY_CENTER_DATUM','PIXEL_ESTIMATE','VERIFY_DEPTH_AND_MATERIAL',
    ...(outside?['CHECK_PATTERN_STOCK_CONFLICT']:[])]});
 }
 return result;
}
