import {contains} from './regions.mjs';
import {autoProjection} from './contours.mjs';
import {orthos} from './graph.mjs';
import {section} from './section.mjs';
export function supports(record,graph,g,ir={},src){
 const views=orthos(record),pairs=[],rules=[],sections=[],review=[];
 const edge=id=>graph.edges.find(e=>e.id===id);
 for(const r of graph.relations){
  const edges=r.ids.map(edge);
  if(edges.some(e=>!e||e.flags.length||e.parameters.length!==1))continue;
  const refs=edges.map(e=>e.parameters[0]);
  if(new Set(refs).size!==refs.length)continue;
  rules.push({kind:r.kind==='nested'?'blind_depth':r.kind,refs:r.kind==='nested'?refs.reverse():refs});
 }
 function frame(id){
  const v=views.find(v=>v.id===id),f=ir.frames?.find(f=>f.view_id===id);
  if(!v||!f||!Array.isArray(f.axes)||f.axes.length!==2||!f.axes.every(a=>/^-?[XYZ]$/.test(a))||f.axes[0].at(-1)===f.axes[1].at(-1))return;
  const k=graph.scales.find(t=>t.view_id===id)?.fit?.px_per_mm??f.px_per_mm;
  if(Number.isFinite(k)&&k>0)return {...f,box:v.box,k};
 }
 function side(f,i,points){
  const [origin,target]=points;
  if(!points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&contains(f.box,p))||Math.abs(target[i]-origin[i])<3)return;
  return {view_id:f.view_id,direction:i?'y':'x',reverse:f.axes[i].startsWith('-'),px_per_mm:f.k,origin,target};
 }
 for(const f of record.body.features){
  const frames=f.view_ids.map(frame).filter(Boolean);
  for(const a of frames)for(const b of frames){
   if(a.view_id>=b.view_id)continue;
   for(const [i,name] of a.axes.entries()){
    const axis=name.at(-1),j=b.axes.findIndex(t=>t.at(-1)===axis);
    if(j<0)continue;
    const mark=v=>v.landmarks?.find(m=>m.feature_id===f.id&&m.axis===axis)??null;
    const ma=mark(a),mb=mark(b);
    if(!ma||!mb)continue;
    const first=side(a,i,[ma.origin,ma.target]),second=side(b,j,[mb.origin,mb.target]);
    if(first&&second)pairs.push({feature_id:f.id,axis,first,second});
   }
  }
 }
 for(const suggestion of autoProjection(graph,g,views)){
  const a=frame(suggestion.from),b=frame(suggestion.to),e=edge(suggestion.id);
  if(!a||!b||suggestion.status!=='candidate'||e.flags.length){review.push(suggestion);continue;}
  const i=e.line.axis==='x'?0:1,axis=a.axes[i].at(-1),j=b.axes.findIndex(t=>t.at(-1)===axis);
  if(j<0)continue;
  const {center,radius}=suggestion.matches[0];
  const pts=[-1,1].map(sign=>center.map((c,k)=>k===j?c+sign*radius:c));
  if(a.axes[i]!==b.axes[j])pts.reverse();
  const first=side(a,i,e.line.anchors),second=side(b,j,pts);
  for(const f of record.body.features)if(first&&second&&f.view_ids.includes(b.view_id)&&f.view_ids.includes(a.view_id)&&
   e.parameters.some(p=>p.startsWith(f.id+'.')))pairs.push({feature_id:f.id,axis,first,second});
 }
 for(const op of ir.construction??[]){
  const f=record.body.features.find(z=>z.id===op.feature_id);
  if(!f)continue;
  const expected=op.type==='hole'?(op.through?'through_bore':'blind_bore'):op.type==='cylinder'?'outer_cylinder':null;
  if(!expected)continue;
  for(const v of views.filter(v=>v.kind==='section'&&f.view_ids.includes(v.id))){
   if(ir.sections?.some(s=>s.feature_id===f.id&&s.view_id===v.id))continue;
   const e=graph.edges.find(e=>e.view_id===v.id&&e.parameters.includes(op.diameter)&&e.line&&!e.flags.length);
   if(!e)continue;
   const i=e.line.axis==='x'?0:1,j=1-i,[l,h]=e.line.span;
   const walls=[l,h].map(x=>g.segments.filter(t=>t.axis===(i?'x':'y')&&Math.abs(t.a[i]-x)<4&&contains(v.box,t.a)&&contains(v.box,t.b))
    .sort((a,b)=>b.length-a.length)[0]);
   if(walls.some(w=>!w))continue;
   const lo=Math.max(...walls.map(w=>w.a[j])),hi=Math.min(...walls.map(w=>w.b[j]));
   if(hi-lo<20||h-l<14||(hi-lo)*(h-l)>4e6)continue;
   const box=(i?[lo,l,hi-lo+1,h-l+1]:[l,lo,h-l+1,hi-lo+1]).map(Math.round);
   const probe={feature_id:f.id,view_id:v.id,axis:i?'x':'y',entry:op.entry??'min',expected,box};
   // Never manufacture outer exits from the ends of internal walls.
   try{
    const evidence=section(src,probe);
    if(expected==='through_bore'||evidence.status!=='consistent_candidate')review.push({probe,evidence});
    else sections.push(probe);
   }catch{review.push({probe,reason:'CHECK_REGION'});}
  }
 }
 return {pairs,rules,sections,review};
}
