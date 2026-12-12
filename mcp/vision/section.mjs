import {ink} from './graphics.mjs';
import {valid} from './regions.mjs';
// A longitudinal section is sampled along the symmetry axis. The operator supplies
// the two walls via the transverse span of box. Lack of hatch alone is inconclusive.
export function section(src,{box,axis='y',entry='min',expected}){
  const [x,y,w,h]=valid(box,src),vertical=axis==='y';
  if(!['x','y'].includes(axis)||!['min','max'].includes(entry))throw Error('Specify x/y and min/max');
  const span=vertical?w:h,length=vertical?h:w;
  if(span<14||length<20||w*h>4000000)throw Error('Use a local section box, at least 14 px across and 20 px deep, at most 4 MP');
  const at=(u,t)=>vertical?ink(src,x+u,y+t,222):ink(src,x+t,y+u,222);
  const pad=Math.min(60,Math.round(span*.42));
  function band(a,b,start,end){
    let dark=0,plus=0,minus=0,n=0;
    for(let t=start;t<end;t++)for(let u=a;u<b;u++){
      const X=vertical?x+u:x+t,Y=vertical?y+t:y+u;
      if(X<0||Y<0||X>=src.width||Y>=src.height)continue;
      n++;
      if(!at(u,t))continue;
      dark++;
      if(u-a<2||u+2>=b||t<start+2||t+2>=end)continue;
      for(const d of [-1,1]){
        if(at(u-2,t-2*d)&&at(u+2,t+2*d)&&!at(u-2,t+2*d)&&!at(u+2,t-2*d)){
          if(d>0)plus++;else minus++;
        }
      }
    }
    const density=n?dark/n:null;
    return {density,diagonal_hits:Math.max(plus,minus),hatch:n>=60&&Math.max(plus,minus)>=Math.max(4,n*.008)&&Math.max(plus,minus)>2*Math.min(plus,minus)};
  }
  const edge=Math.max(2,Math.round(span*.1)),core=band(edge,span-edge,0,length);
  const sides=[band(-pad,-1,0,length),band(span+1,span+pad,0,length)];
  const walls=[0,span-1].map(u=>{
    let n=0;
    for(let t=0;t<length;t++)if([-2,-1,0,1,2].some(d=>at(u+d,t)))n++;
    return n/length;
  });
  // A side opening must be bounded by two transverse strokes extending past
  // the broken wall. Missing ink alone is not evidence of a connected cavity.
  const openings=[];
  for(const side of [0,1]){
    const u=side?span-1:0,sign=side?1:-1;
    const dark=(a,b)=>vertical?ink(src,x+a,y+b,155):ink(src,x+b,y+a,155);
    const bars=[];
    for(let t=1;t<length-1;t++){
      let n=0;
      for(let d=0;d<pad;d++)if(dark(u+d*sign,t))n++;
      if(n>=.78*pad&&t-(bars.at(-1)??-5)>3)bars.push(t);
    }
    for(let i=1;i<bars.length;i++){
      const a=bars[i-1],b=bars[i];
      if(b-a<Math.max(9,length*.1)||a<3||b>length-4)continue;
      let gap=0;
      for(let t=a+2;t<b-1;t++)if(![-1,0,1].some(d=>dark(u+d,t)))gap++;
      const strip=band(side?span+2:-pad,side?span+pad:-2,a+3,b-2);
      if(gap>.65*(b-a-3)&&strip.density!==null&&strip.density<.2&&!strip.hatch)
        openings.push({side:side?'max':'min',interval_px:[a,b].map(t=>t+(vertical?y:x)),span_px:b-a});
    }
  }
  const floors=[];
  for(let t=0;t<length;t++){
    let n=0;
    for(let u=edge;u<span-edge;u++)if(at(u,t))n++;
    if(n/(span-2*edge)>.82&&(!floors.length||t-floors.at(-1)>2))floors.push(t);
  }
  const inner=[band(1,Math.ceil(span*.24),0,length),band(Math.floor(span*.76),span-1,0,length)];
  const ordered=entry==='min'?floors:floors.map(t=>length-1-t).reverse();
  const end=ordered.find(t=>t>.2*length&&t<length*.9);
  const front=entry==='min'?band(edge,span-edge,0,end??length):band(edge,span-edge,length-(end??length),length);
  const back=end===undefined?null:entry==='min'?band(edge,span-edge,end+1,length):band(edge,span-edge,0,length-end-1);
  const pair=walls.every(n=>n>.55);
  const branch=walls.every((n,i)=>n>.55||n>.22&&openings.some(o=>o.side===(i?'max':'min')));
  const interior=end!==undefined&&end>9?(entry==='min'?band(edge,span-edge,4,end-3):band(edge,span-edge,length-end+3,length-4)):null;
  let hypothesis='ambiguous';
  if(branch&&openings.length&&back?.hatch&&sides.every(s=>s.hatch)&&interior&&interior.density<.1&&!interior.hatch&&
    openings.every(o=>entry==='min'?o.interval_px[1]-(vertical?y:x)<end:(vertical?y:x)+length-o.interval_px[0]<end))
    hypothesis='blind_bore';
  else if(pair&&sides.every(s=>s.hatch)&&front.density<.09&&!front.hatch){
    if(end!==undefined&&back?.hatch&&ordered[0]>.18*length)hypothesis='blind_bore';
    else if(!floors.length)hypothesis='open_channel';
  }else if(pair&&core.hatch&&inner.every(s=>s.hatch)&&sides.every(s=>s.density!==null&&s.density<.07&&!s.hatch))hypothesis='solid_projection';
  else if(pair&&inner.some(s=>s.hatch)&&sides.every(s=>s.density!==null&&!s.hatch&&s.density<.09))hypothesis='outer_wall';
  const compatible=expected==='through_bore'?hypothesis==='open_channel':
    expected==='outer_cylinder'?['outer_wall','solid_projection'].includes(hypothesis):expected==='pin'?hypothesis==='solid_projection':expected===hypothesis;
  return {box,axis,entry,walls,openings,interior,core,inner,sides,floors_px:floors.map(t=>t+(vertical?y:x)),hypothesis,
    status:hypothesis==='ambiguous'||!expected?'review':compatible?'consistent_candidate':'conflict',
    caution:'Боковые границы box должны совпадать со стенками. Открытый канал в кадре не доказывает два выхода на внешние грани. Рёбра, местные и ступенчатые разрезы требуют сверки.'};
}
