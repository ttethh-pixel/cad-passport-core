import {PNG} from 'pngjs';
import {dimensions,ink} from './graphics.mjs';
import {contains} from './regions.mjs';
import {classifyRegions} from './evidence.mjs';

export function semantics(record){
 const views=record.body.passport.views;
 return classifyRegions(record.ocr.candidates).map(c=>{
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
const colors={outer:[0,155,75],inner:[30,110,255],dimension:[230,34,33],extension:[230,34,33],leader:[230,34,33],
 axis:[252,125,0],hatch:[150,50,225],uncertain:[230,181,0],hidden:[40,90,200],break:[225,175,0]};
export function layers(src,g,labels){
 const links=dimensions(src,g,labels).map(d=>d.options[0]).filter(Boolean);
 const lines=new Set(links.map(o=>o.segment)),witness=new Set(links.flatMap(o=>o.extensions)),slant=g.segments.filter(s=>s.axis==='oblique');
 const segments=g.segments.map(s=>{
  const [x,y]=s.a,u=s.b[0]-x,v=s.b[1]-y;
  const slope=t=>((t.b[1]-t.a[1])*u-(t.b[0]-t.a[0])*v)/(s.length*t.length);
  let layer='uncertain';
  if(lines.has(s.id))layer=s.axis==='oblique'?'leader':'dimension';
  else if(witness.has(s.id))layer='extension';
  else if(s.axis==='oblique'){
   const near=slant.filter(t=>t!==s&&Math.hypot(t.a[0]-x,t.a[1]-y)<100);
   if(near.filter(t=>Math.abs(slope(t))<.06).length>=3)layer='hatch';
   else if(near.some(t=>Math.hypot(t.a[0]-s.b[0],t.a[1]-s.b[1])<4&&Math.abs(slope(t))>.65&&t.length<40&&s.length<40))layer='break';
  }else{
   const i=s.axis==='x'?0:1;
   const axis=g.circles.some(c=>Math.abs(c.center[1-i]-s.a[1-i])<4&&s.a[i]<=c.center[i]&&s.b[i]>=c.center[i]);
   let runs=0,last=false;
   for(let j=0;j<s.length;j+=2){
    const on=ink(src,x+u*j/s.length,y+v*j/s.length);
    if(on&&!last)runs++;last=on;
   }
   const mid=[x+u/2,y+v/2],view=g.views.find(z=>contains(z.box,mid));
   if(axis)layer='axis';
   else if(runs>=4)layer='hidden';
   else if(view){
    const k=1-i,rel=(mid[k]-view.box[k])/view.box[k+2];
    layer=rel<.1||rel>.9?'outer':'inner';
   }
  }
  return {...s,layer};
 });
 const circles=g.circles.map(c=>({...c,layer:g.circles.some(o=>o.radius>c.radius+Math.hypot(o.center[0]-c.center[0],o.center[1]-c.center[1]))?'inner':'outer'}));
 return {segments,circles,arcs:g.arcs,views:g.views,links,colors};
}
export function render(src,g){
 const k=Math.min(1,1700/Math.max(src.width,src.height)),width=Math.round(src.width*k),height=Math.round(src.height*k);
 const raw=new PNG({width,height}),clean=new PNG({width,height}),overlay=new PNG({width,height});
 clean.data.fill(255);
 for(let y=0;y<src.height;y++)for(let x=0;x<src.width;x++){
  const j=4*(Math.floor(y*height/src.height)*width+Math.floor(x*width/src.width)),i=4*(y*src.width+x);
  const v=255-(255-src.data[i])*src.data[i+3]/255;
  if(raw.data[j+3]&&raw.data[j]<v)continue;
  raw.data.fill(v,j,j+3);overlay.data.fill(150+v*.41,j,j+3);raw.data[j+3]=overlay.data[j+3]=255;
 }
 function dot(x,y,layer){
  x=Math.round(x*k);y=Math.round(y*k);
  if(x<0||y<0||x>=width||y>=height)return;
  const i=4*(y*width+x);overlay.data.set(colors[layer],i);
  if(['outer','inner','hidden'].includes(layer))clean.data.fill(0,i,i+3);
 }
 for(const {a,b,length,layer} of g.segments)for(let j=0;j<length;j+=.6)dot(a[0]+(b[0]-a[0])*j/length,a[1]+(b[1]-a[1])*j/length,layer);
 for(const {center:[x,y],radius:r,layer} of g.circles)for(let t=0;t<Math.PI*2;t+=.7/r)dot(x+r*Math.cos(t),y+r*Math.sin(t),layer);
 return Object.entries({raw,clean,overlay}).map(([role,p])=>({role,width,height,png:PNG.sync.write(p).toString('base64')}));
}
