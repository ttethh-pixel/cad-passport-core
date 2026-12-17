import {effectiveReadings} from '../reading-source.mjs';
import {PNG} from 'pngjs';
import {dimensions,ink} from './graphics.mjs';
import {center,contains} from './regions.mjs';
import {classifyRegions} from './evidence.mjs';

export function semantics(record){
 const views=record.body.passport.views;
 return classifyRegions(effectiveReadings(record)).map(c=>{
  const t=c.text.trim(),zone=views.find(v=>v.reviewed&&v.kind==='title'&&contains(v.box,c.box)&&contains(v.box,[c.box[0]+c.box[2]-1,c.box[1]+c.box[3]-1]));
  const kind=[
   ['scale',/^(?:scale|масштаб|\d+\s*:\s*\d+$)/iu],['view',/^[A-ZА-Я]\s*[-–]\s*[A-ZА-Я]$/iu],
   ['gdt',/[⌖⏥⊥∥◎⌭]/u],['thread',/^[МM]\d/iu],['chamfer',/^[CС]\d|[xх×]\s*45°/iu],
   ['pitch_circle',/pcd|бцд/iu],['pitch',/шаг|pitch/iu],['spacing',/межос|spacing/iu],
   ['thickness',/толщ|wall|^s\s*\d/iu],['depth',/[↧↓]|глуб/iu],['count',/отв|holes|^\d+\s*[x×х]/iu],
   ['diameter',/[ØФΦ⌀]\s*\d/iu],['radius',/^R\s*\d/iu],['angle',/°/u],['tolerance',/±/u],
   ['coordinate',/^[XYZ]\s*[=+-]?\s*\d/iu],['overall',/габарит|overall/iu]
  ].find(([,re])=>re.test(t))?.[0]??(c.hint==='possible_grid'?'grid':zone||c.hint==='metadata'?'title':
   c.role==='location'?'coordinate':c.mark?'linear':'unknown');
  const service=['grid','title','scale','view'].includes(kind);
  const severity=service?'service':kind==='unknown'?'unknown':c.role==='reference'?'reference':
   ['tolerance','gdt','chamfer','thread'].includes(kind)?'significant':'critical';
  return {...c,kind,severity,confirmed_service:service&&!!zone&&c.role==='note'};
 });
}
// Green and red are reserved for explicit review results. A closed contour
// alone never confirms a feature. Unknown ink stays neutral.
const colors={outer:[0,0,0],inner:[0,0,0],dimension:[25,89,195],extension:[25,89,195],leader:[25,89,195],
 axis:[121,57,172],hatch:[145,145,145],uncertain:[90,90,90],hidden:[94,94,94],break:[90,90,90],
 confirmed:[0,126,72],review:[220,117,0],conflict:[201,29,29]};

// Label the areas of paper separated by dark ink. Label 1 is the outside,
// including every region that reaches the crop edge. These are 2D contours,
// not proof of material or an empty volume in the part.
function paper(src,[x,y,w,h]){
 const size=w*h,region=new Int32Array(size),queue=new Int32Array(size);
 for(let i=0;i<size;i++)if(ink(src,x+i%w,y+Math.floor(i/w),56))region[i]=-1;
 let id=1,tail;
 function visit(i){if(region[i]===0){region[i]=id;queue[tail++]=i;}}
 function fill(start){
  tail=0;visit(start);
  for(let j=0;j<tail;j++){
   const i=queue[j],u=i%w;
   if(i>=w)visit(i-w);
   if(i+w<size)visit(i+w);
   if(u>0)visit(i-1);
   if(u+1<w)visit(i+1);
  }
 }
 for(let u=0;u<w;u++){fill(u);fill(size-w+u);}
 for(let v=0;v<size;v+=w){fill(v);fill(v+w-1);}
 for(let i=0;i<size;i++)if(!region[i]){
  id++;fill(i);
  // Ignore pinholes inside the stroke itself.
  if(tail<24)for(let j=0;j<tail;j++)region[queue[j]]=0;
 }
 return (a,b)=>{
  const u=Math.round(a)-x,v=Math.round(b)-y;
  return u>=0&&v>=0&&u<w&&v<h?region[v*w+u]:0;
 };
}

// Vote at several places along the same stroke, including slanted edges.
// Open strokes, unmatched ends and ambiguous intersections stay unclassified.
function boundary(label,point){
 let outer=0,inner=0;
 for(let i=0;i<9;i++){
  const [x,y,nx,ny]=point((i+.5)/9);
  let left=0,right=0,dark=false;
  for(let j=-5;j<=5;j++){
   const v=label(x+nx*j,y+ny*j);
   if(v===-1&&Math.abs(j)<=2)dark=true;
   if(v>0&&j<0&&!left)left=v;
   if(v>0&&j>0)right=v;
  }
  if(!dark||!left||!right||left===right)continue;
  if(left===1||right===1)outer++;else inner++;
 }
 return outer>=6?'outer':inner>=6?'inner':'uncertain';
}
function boundaries(src,g){
 const result=new Map();
 let budget=12000000;
 for(const {box} of g.views){
  const area=box[2]*box[3];
  if(area>4000000||area>budget)continue;
  budget-=area;
  const label=paper(src,box);
  for(const s of g.segments){
   if(!s.length||!contains(box,s.a)||!contains(box,s.b))continue;
   const [x,y]=s.a,u=s.b[0]-x,v=s.b[1]-y;
   result.set(s,boundary(label,t=>[x+u*t,y+v*t,-v/s.length,u/s.length]));
  }
  for(const c of g.circles){
   const [x,y]=c.center,r=c.radius;
   if(!contains(box,[x-r,y-r])||!contains(box,[x+r,y+r]))continue;
   result.set(c,boundary(label,t=>{
    const u=Math.cos(2*Math.PI*t),v=Math.sin(2*Math.PI*t);
    return [x+u*r,y+v*r,u,v];
   }));
  }
 }
 return result;
}

// Hough often returns multiple fits along the width of a single stroke.
// Require four different, regularly spaced lines with overlapping spans.
function hatching(src,s,slant){
 const [x,y]=s.a,dx=(s.b[0]-x)/s.length,dy=(s.b[1]-y)/s.length,offsets=[0];
 // A thick section boundary can line up with a regular hatch. Compare the
 // actual ink widths, including when a Hough fit follows one side of a stroke.
 const width=t=>{
  const values=[.2,.4,.6,.8].map(f=>{
   const a=t.a[0]+(t.b[0]-t.a[0])*f,b=t.a[1]+(t.b[1]-t.a[1])*f;
   let n=0;
   for(let d=-5;d<=5;d++)if(ink(src,a-dy*d,b+dx*d))n++;
   return n;
  });
  return values.sort((a,b)=>a-b)[1];
 };
 const peers=[];
 for(const t of slant){
  if(s===t||!t.length)continue;
  const u=t.b[0]-t.a[0],v=t.b[1]-t.a[1];
  if(Math.abs(u*dy-v*dx)>.045*t.length)continue;
  const a=t.a[0]-x,b=t.a[1]-y,offset=dx*b-dy*a;
  if(Math.abs(offset)<5||Math.abs(offset)>100)continue;
  const l=a*dx+b*dy,r=l+dx*u+dy*v;
  if(Math.min(s.length,Math.max(l,r))-Math.max(0,Math.min(l,r))<.45*Math.min(s.length,t.length))continue;
  offsets.push(offset);
  peers.push(t);
 }
 if(offsets.length<4)return false;
 const distinct=[0];
 for(const v of offsets.sort((a,b)=>Math.abs(a)-Math.abs(b)))
  if(!distinct.some(x=>Math.abs(v-x)<5))distinct.push(v);
 distinct.sort((a,b)=>a-b);
 const k=distinct.indexOf(0);
 for(let i=Math.max(0,k-3);i<=k&&i+3<distinct.length;i++){
  const gaps=[0,1,2].map(j=>distinct[i+j+1]-distinct[i+j]);
  if(Math.max(...gaps)>1.25*Math.min(...gaps))continue;
  // A broad black stripe can also yield many parallel fits.
  const offset=distinct[k===i?k+1:k-1]/2;
  const gap=[.3,.5,.7].filter(t=>!ink(src,x+t*dx*s.length-dy*offset,y+t*dy*s.length+dx*offset));
  if(gap.length>=2){
   const widths=peers.slice(0,32).map(width).sort((a,b)=>a-b);
   return width(s)<=widths[Math.floor(widths.length/2)]+1;
  }
 }
 return false;
}
// A detected view can overlap a ruled table. Keep such lines visible, but
// don't suggest they are part edges. This never dismisses a reading.
function ruledAreas(g,labels){
 const boxes=[],rows=g.segments.filter(s=>s.axis==='x');
 const centres=labels.map(l=>center(l.box));
 if(centres.length<6)return boxes;
 for(const v of g.segments){
  if(v.axis!=='y'||v.length<40||boxes.some(box=>contains(box,v.a)))continue;
  const [x,y]=v.a;
  const lines=rows.filter(s=>Math.abs(s.a[0]-x)<5&&s.a[1]>=y-4&&s.a[1]<=v.b[1]+4&&s.length>=v.length);
  if(lines.length<4)continue;
  const heights=lines.map(s=>s.a[1]).sort((a,b)=>a-b).filter((p,i,a)=>!i||p-a[i-1]>5);
  if(heights.length<4)continue;
  const box=[x-4,y-4,Math.max(...lines.map(s=>s.length))+9,v.length+9];
  const text=centres.filter(p=>contains(box,p));
  if(text.length>=6&&new Set(text.map(p=>heights.findIndex(h=>h>p[1]))).size>=3)boxes.push(box);
 }
 return boxes;
}
// Retain original segment IDs for dimensions. Annotate the first member
// with the combined span, and point each other fit to that representative.
// Only group collinear edges of the same type. No across-gap ink is drawn.
function groupEdges(segments){
 const buckets=new Map();
 for(const t of segments){
  if(!t.length||!['outer','inner'].includes(t.layer))continue;
  const [x,y]=t.a,u=t.b[0]-x,v=t.b[1]-y,l=Math.hypot(u,v);
  if(!l)continue;
  const angle=Math.round(Math.atan2(v,u)*180/Math.PI);
  const key=t.layer+':'+angle;
  if(!buckets.has(key))buckets.set(key,[]);
  buckets.get(key).push({t,x,y,u:u/l,v:v/l,l});
 }
 for(const bucket of buckets.values()){
  const horizontal=Math.abs(bucket[0].u)>=Math.abs(bucket[0].v);
  bucket.sort((a,b)=>horizontal?a.x-b.x:(a.y-b.y)*Math.sign(a.v));
  const active=[];
  for(const edge of bucket){
   const {t,x,y,l}=edge;
   let joined=false;
   for(let j=active.length-1;j>=0;j--){
    const a=active[j];
    const dx=x-a.x,dy=y-a.y;
    if((horizontal?dx-a.u*a.span:(dy-a.v*a.span)*Math.sign(a.v))>4){
     active.splice(j,1);continue;
    }
    const offset=dx*a.v-dy*a.u,along=dx*a.u+dy*a.v;
    if(Math.abs(offset)>1.25||Math.abs(offset+l*(edge.u*a.v-edge.v*a.u))>1.25||
       along>a.span+3||along< -1.25)continue;
    t.stroke_id=a.t.id;
    a.span=Math.max(a.span,along+l);
    a.t.stroke={a:a.t.a,b:[Math.round(a.x+a.span*a.u),Math.round(a.y+a.span*a.v)],fits:++a.count};
    joined=true;break;
   }
   if(!joined)active.push({...edge,span:l,count:1});
  }
 }
}
export function layers(src,g,labels){
 const candidates=dimensions(src,g,labels),links=candidates.map(d=>d.options[0]).filter(Boolean);
 const supported=candidates.filter(d=>d.status==='supported_candidate').map(d=>d.options[0]);
 const lines=new Set(supported.map(o=>o.segment)),witness=new Set(supported.flatMap(o=>o.extensions));
 const edges=boundaries(src,g),slant=g.segments.filter(s=>s.axis==='oblique'),tables=ruledAreas(g,labels);
 const segments=g.segments.map(s=>{
  const [x,y]=s.a,u=s.b[0]-x,v=s.b[1]-y;
  if(tables.some(box=>contains(box,[x+u/2,y+v/2])))return {...s,layer:'uncertain'};
  let layer=edges.get(s)??'uncertain';
  if(layer==='outer')return {...s,layer};
  if(s.axis==='oblique'&&s.length&&hatching(src,s,slant))return {...s,layer:'hatch',...(layer==='inner'?{preserve_ink:true}:{})};
  else if(layer==='uncertain'){
   if(lines.has(s.id))layer=s.axis==='oblique'?'leader':'dimension';
   else if(witness.has(s.id))layer='extension';
   else if(s.axis!=='oblique'){
    const i=s.axis==='x'?0:1;
    const axis=g.circles.some(c=>Math.abs(c.center[1-i]-s.a[1-i])<4&&s.a[i]<=c.center[i]&&s.b[i]>=c.center[i]);
    let runs=0,last=false;
    for(let j=0;j<s.length;j+=2){
     const on=ink(src,x+u*j/s.length,y+v*j/s.length);
     if(on&&!last)runs++;last=on;
    }
    if(axis)layer='axis';
    else if(runs>=4)layer='hidden';
   }
  }
  return {...s,layer};
 });
 groupEdges(segments);
 const circles=g.circles.map(c=>({...c,layer:tables.some(box=>contains(box,c.center))?'uncertain':edges.get(c)??'uncertain'}));
 const hatch=segments.filter(s=>s.layer==='hatch');
 const views=g.views.map(v=>v.kind_hint==='possible_section'&&!hatch.some(s=>contains(v.box,s.a))
  ?{...v,kind_hint:'view_or_table'}:v);
 return {segments,circles,arcs:g.arcs,views,links,colors};
}
export function render(src,g,includeLayers=true){
 const k=Math.min(1,1700/Math.max(src.width,src.height)),width=Math.round(src.width*k),height=Math.round(src.height*k);
 const raw=new PNG({width,height});
 for(let y=0;y<src.height;y++)for(let x=0;x<src.width;x++){
  const j=4*(Math.floor(y*height/src.height)*width+Math.floor(x*width/src.width)),i=4*(y*src.width+x);
  const v=255-(255-(src.data[i]+src.data[i+1]+src.data[i+2])/3)*src.data[i+3]/255;
  if(raw.data[j+3]&&raw.data[j]<v)continue;
  raw.data.fill(v,j,j+3);raw.data[j+3]=255;
 }
 // Keep the actual unclassified ink, including curves and gaps in dashed
 // lines. Never reconstruct a white pixel from an extrapolated line fit.
 const coords={source_from_image:[[src.width/width,0,0],[0,src.height/height,0]]};
 if(!includeLayers)return [{role:'raw',width,height,...coords,png:PNG.sync.write(raw).toString('base64')}];
 const clean=new PNG({width,height}),overlay=new PNG({width,height});
 clean.data.set(raw.data);
 const priority={conflict:9,review:8,confirmed:7,outer:6,inner:5,hidden:4,hatch:3,axis:2,dimension:1,extension:1,leader:1};
 const mark=new Uint8Array(width*height);
 for(let i=0;i<raw.data.length;i+=4){
  overlay.data.fill(90+raw.data[i]*165/255,i,i+3);overlay.data[i+3]=255;
 }
 function dot(x,y,layer,preserve=false){
  if(!priority[layer])return;
  x=Math.floor(x*width/src.width);y=Math.floor(y*height/src.height);
  if(x<0||y<0||x>=width||y>=height)return;
  const p=y*width+x,i=4*p;
  if(raw.data[i]>=225||mark[p]>priority[layer]||(mark[p]===priority[layer]&&!preserve))return;
  mark[p]=priority[layer];overlay.data.set(colors[layer],i);
  const v=raw.data[i];
  clean.data.fill(preserve||priority[layer]>=4?v:Math.max(v,216),i,i+3);
 }
 for(const {a,b,length,layer,preserve_ink} of g.segments)for(let j=0;j<=length&&length>0;j+=.5)dot(a[0]+(b[0]-a[0])*j/length,a[1]+(b[1]-a[1])*j/length,layer,preserve_ink);
 for(const {center:[x,y],radius:r,layer} of g.circles)for(let t=0;t<Math.PI*2;t+=.7/r)dot(x+r*Math.cos(t),y+r*Math.sin(t),layer);
 return Object.entries({raw,clean,overlay}).map(([role,p])=>({role,width,height,...coords,png:PNG.sync.write(p).toString('base64')}));
}
