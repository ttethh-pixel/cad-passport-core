import {contains} from './regions.mjs';

const near=(a,b)=>Math.abs(a-b)<=5;
const phase=(p,min,max)=>p>min+5&&p<max-5;
const usable=edge=>edge.line?.extensions.every(Boolean)&&edge.mm>0&&edge.kind==='linear'&&
 !edge.flags.some(f=>['SCALE_OUTLIER','CHECK_ALTERNATE_LINE'].includes(f));

function bindAxis(edges,axis,size,view,point){
 const same=edges.filter(e=>e.view_id===view&&e.line?.axis===axis&&usable(e));
 const outer=same.filter(e=>e.mm===size);
 if(outer.length!==1)return null;
 const [span]=outer;
 const [min,max]=span.line.span;
 if(!phase(point,min,max))return null;
 const scale=span.line.length/size;
 const options=[];
 for(const part of same){
  if(part.mm>=size||Math.abs(part.line.length/part.mm-scale)>.06*scale)continue;
  for(const side of [0,1]){
   const inner=1-side;
   if(part.line.extensions[side]!==span.line.extensions[side]||
      !near(part.line.span[side],span.line.span[side])||!near(part.line.span[inner],point))continue;
   // Drawing x increases to the right, drawing y increases upward.
   const fromMinimum=axis==='x'?side===0:side===1;
   const half=['half',span.id];
   options.push({axis,offset_ref:part.id,overall_ref:span.id,from:fromMinimum?'min':'max',
    expression:fromMinimum?['sub',part.id,half]:['sub',half,part.id],
    value_mm:(fromMinimum?1:-1)*(part.mm-size/2),scale,
    supports:{overall:span.line.anchors,offset:part.line.anchors}});
  }
 }
 return options.length===1?options[0]:null;
}

function distanceToBox([x,y],[left,top,w,h]){
 return Math.hypot(Math.max(0,left-x,x-left-w),Math.max(0,top-y,y-top-h));
}

function radialLeader(geometry,view,mark,circle){
 const tolerance=Math.max(4,.065*circle.radius),boxGap=Math.max(5,Math.min(14,mark.box[3]*.45));
 const hits=[];
 for(const line of geometry.segments??[]){
  if(line.axis!=='oblique'||line.length<16||line.length<.5*circle.radius)continue;
  for(const [tip,end] of [[line.a,line.b],[line.b,line.a]]){
   if(!contains(view.box,tip)||!contains(view.box,end)||distanceToBox(end,mark.box)>boxGap)continue;
   const [rx,ry]=tip.map((v,i)=>v-circle.center[i]),radius=Math.hypot(rx,ry);
   if(Math.abs(radius-circle.radius)>tolerance)continue;
   const [dx,dy]=end.map((v,i)=>v-tip[i]);
   if((rx*dx+ry*dy)/(radius*Math.hypot(dx,dy))<.65)continue;
   if(hits.every(h=>Math.hypot(h.tip_px[0]-tip[0],h.tip_px[1]-tip[1])>tolerance)){
    hits.push({segment_id:line.id,tip_px:tip,end_px:end,source_box:mark.box});
   }
  }
 }
 return hits.length===1?hits[0]:null;
}

export function holeDatum144(draft,graph,geometry,labels,views){
 const [stock,hole]=draft.ops;
 if(stock?.[0]!=='block'||hole?.[0]!=='hole'||draft.ops.length!==2||(hole[4]??'Z')!=='Z')return null;
 const through=labels.filter(l=>l.through&&l.field==='value');
 if(through.length!==1)return null;
 const [callout]=through,[width,height]=draft.size_mm;
 const candidates=views.filter(v=>v.kind==='view'&&v.reviewed&&contains(v.box,
  [callout.box[0]+callout.box[2]/2,callout.box[1]+callout.box[3]/2]));
 if(candidates.length!==1)return null;
 const [view]=candidates;
 const circles=geometry.circles.filter(c=>contains(view.box,c.center)&&c.support>=.8);
 if(circles.length!==1)return null;
 const [circle]=circles;
 const x=bindAxis(graph.edges,'x',width,view.id,circle.center[0]);
 const y=bindAxis(graph.edges,'y',height,view.id,circle.center[1]);
 if(!x||!y||Math.abs(x.scale-y.scale)>.06*Math.max(x.scale,y.scale))return null;
 const expected=callout.value*(x.scale+y.scale)/2;
 if(Math.abs(circle.radius*2-expected)>Math.max(5,.06*expected))return null;
 return {review_only:true,view_id:view.id,callout_ref:callout.ref,circle_px:circle,
  basis:'X вправо, Y вверх, ноль в центре наружного прямоугольника. Сверь направление выноски и ось отверстия.',
  coordinates:[x,y],leader:radialLeader(geometry,view,callout,circle)};
}
