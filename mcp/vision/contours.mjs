import cv from '@techstark/opencv-js';
import Clipper from 'clipper2-wasm';
import {ready,ink} from './graphics.mjs';
import {valid,contains} from './regions.mjs';
let clipper;
// Trace connected paper regions at native resolution. Holes in a region are
// subtracted with even-odd fill, including isolated lettering inside a cavity.
export async function contours(src,{box,probes=[],threshold=150,trace=false}){
  const [x,y,w,h]=valid(box,src);
  if(w*h>4000000||w<12||h<12||!Number.isInteger(threshold)||threshold<80||threshold>220||
    !Array.isArray(probes)||probes.length>16)throw Error('Use 12 px or larger local region up to 4 MP, threshold 80–220, up to 16 probes');
  for(const p of probes){
    const [a,b,c,d]=valid(p,src);
    if(!contains(box,[a,b])||!contains(box,[a+c-1,b+d-1]))throw Error('Probe outside region');
  }
  await ready;
  const m=await(clipper??=Clipper()),allocated=[];
  const own=o=>{allocated.push(o);return o;};
  function push(paths,coords){
    const p=m.MakePath64(coords);
    try{paths.push_back(p);}finally{p.delete();}
  }
  try{
    const mask=own(cv.Mat.zeros(h,w,cv.CV_8UC1)),data=mask.data;
    for(let v=0;v<h;v++)for(let u=0;u<w;u++)data[v*w+u]=ink(src,x+u,y+v,threshold)?0:255;
    const shapes=own(new cv.MatVector()),tree=own(new cv.Mat());
    cv.findContours(mask,shapes,tree,cv.RETR_CCOMP,cv.CHAIN_APPROX_SIMPLE);
    const hierarchy=tree.data32S;
    const windows=probes.map(([a,b,c,d])=>{
      const rect=own(new m.Paths64());
      push(rect,[a,b,a+c,b,a+c,b+d,a,b+d]);
      return rect;
    });
    const regions=[],matches=probes.map(()=>[]);
    const n=shapes.size();
    if(n>12000)throw Error('Too many contours, select a smaller section');
    for(let i=0;i<n;i++){
      if(hierarchy[4*i+3]!==-1)continue;
      const shape=shapes.get(i);
      try{
        const r=cv.boundingRect(shape);
        if(r.width<5||r.height<5||cv.contourArea(shape)<30)continue;
        const paths=new m.Paths64();
        try{
          const add=c=>{if(c.rows>=3)push(paths,Array.from(c.data32S,(v,j)=>v+(j%2?y:x)));};
          add(shape);
          let holes=0;
          for(let j=hierarchy[4*i+2];j>=0;j=hierarchy[4*j]){
            const child=shapes.get(j);
            try{add(child);holes++;}finally{child.delete();}
          }
          const id='C'+i,closed=r.x>0&&r.y>0&&r.x+r.width<w&&r.y+r.height<h;
          const bounds=[x+r.x,y+r.y,r.width,r.height];
          const area=Math.abs(m.AreaPaths64(paths));
          let points_px;
          if(trace&&closed){
            const out=new cv.Mat();
            try{
              cv.approxPolyDP(shape,out,1.5,true);
              if(out.rows<=200)points_px=Array.from({length:out.rows},(_,j)=>[x+out.data32S[2*j],y+out.data32S[2*j+1]]);
            }finally{out.delete();}
          }
          regions.push({id,box:bounds,closed,holes,area_px2:area,...(points_px&&{points_px})});
          for(const [k,win] of windows.entries()){
            const [a,b,c,d]=probes[k];
            if(a>=bounds[0]+r.width||b>=bounds[1]+r.height||a+c<=bounds[0]||b+d<=bounds[1])continue;
            const cut=m.Intersect64(paths,win,m.FillRule.EvenOdd);
            try{
              const fraction=Math.abs(m.AreaPaths64(cut))/(c*d);
              if(fraction>.5)matches[k].push({id,closed,fraction:+fraction.toFixed(3)});
            }finally{cut.delete();}
          }
        }finally{paths.delete();}
      }finally{shape.delete();}
    }
    const connected=[];
    for(let i=0;i<matches.length;i++)for(let j=0;j<i;j++){
      const a=matches[i][0],b=matches[j][0];
      connected.push({probes:[j,i],status:!a?.closed||!b?.closed?'review':a.id===b.id?'same_closed_region':'separate_closed_regions'});
    }
    const used=new Set(matches.flat().map(t=>t.id));
    regions.sort((a,b)=>Number(used.has(b.id))-Number(used.has(a.id))||b.area_px2-a.area_px2);
    return {box,threshold,total:regions.length,regions:regions.slice(0,60),matches,connected,
      scope:'Связность светлых областей на разрезе. Линии осей, штриховка и текст могут разделить полость. Открытые края требуют сверки. Вывод о материале проверяй через tflex_analyze_section.'};
  }finally{for(const o of allocated.reverse())o.delete();}
}

// A diameter in a section can project to a circle in another orthographic view.
// Candidate matches never replace landmark verification.
export function autoProjection(graph,g,views){
  const result=[];
  for(const e of graph.edges){
    if(!e.view_id||e.kind!=='diameter'||!e.line||e.count||e.flags.includes('SCALE_OUTLIER'))continue;
    for(const v of views){
      const fit=graph.scales.find(s=>s.view_id===v.id)?.fit;
      if(!fit||v.id===e.view_id)continue;
      const k=fit.px_per_mm;
      const matches=g.circles.filter(c=>contains(v.box,c.center)&&Math.abs(2*c.radius-e.mm*k)<=Math.max(4,.055*e.mm*k))
        .map(c=>({...c,delta_mm:+(2*c.radius/k-e.mm).toFixed(3)})).sort((a,b)=>Math.abs(a.delta_mm)-Math.abs(b.delta_mm));
      const distinct=[];
      for(const c of matches)if(!distinct.some(d=>Math.hypot(c.center[0]-d.center[0],c.center[1]-d.center[1])<5))distinct.push(c);
      if(distinct.length)result.push({id:e.id,from:e.view_id,to:v.id,parameters:e.parameters,mm:e.mm,
        status:distinct.length===1?'candidate':'ambiguous',matches:distinct.slice(0,6)});
    }
  }
  return result;
}
