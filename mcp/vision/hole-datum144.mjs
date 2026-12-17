import {contains} from './regions.mjs';
import {ink} from './graphics.mjs';
import {regularDashStroke127} from './hidden127.mjs';

const near=(a,b)=>Math.abs(a-b)<=5;
const phase=(p,min,max)=>p>min+5&&p<max-5;
const usable=edge=>edge.line?.extensions.every(Boolean)&&edge.mm>0&&edge.kind==='linear'&&
 !edge.flags.some(f=>['SCALE_OUTLIER','CHECK_ALTERNATE_LINE'].includes(f));

function bindAxis(edges,axis,size,view,point){
 const same=edges.filter(e=>e.view_id===view&&e.line?.axis===axis&&usable(e));
 const outer=same.filter(e=>e.role!=='location'&&e.mm===size);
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

export function projectedStock144(geometry,views,graph,view,x,width,thickness){
 const sides=[];
 for(const other of views){
  if(other.id===view.id||other.kind!=='view'||!other.reviewed)continue;
  const dims=graph.edges.filter(e=>e.role!=='location'&&e.view_id===other.id&&e.mm===thickness&&e.line?.axis==='y'&&usable(e));
  if(dims.length!==1)continue;
  const [dimension]=dims,[top,bottom]=dimension.line.span;
  const inView=t=>contains(other.box,t.a)&&contains(other.box,t.b);
  const edges=geometry.segments.filter(inView);
  const vertical=edges.filter(t=>t.axis==='y'&&near(t.a[0],t.b[0])&&near(t.a[1],top)&&near(t.b[1],bottom))
   .sort((a,b)=>a.a[0]-b.a[0]);
  const groups=[];
  for(const p of vertical){
   const group=groups.at(-1);
   if(group&&near(p.a[0],group[0].a[0]))group.push(p);
   else groups.push([p]);
  }
  const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
  const bounds=groups.map(group=>({x:median(group.map(t=>t.a[0])),
    height:median(group.map(t=>t.b[1]-t.a[1]))}));
  for(const a of bounds)for(const b of bounds){
   const left=a.x,right=b.x;
   const k=(a.height+b.height)/2/thickness;
   if(!near(a.height,b.height)||Math.abs(k-x.scale)>.06*x.scale||right<=left||
      Math.abs(right-left-k*width)>Math.max(5,.03*k*width))continue;
   const landed=coord=>edges.some(t=>t.axis==='x'&&near(t.a[1],coord)&&near(t.b[1],coord)&&
     t.a[0]<=left+5&&t.b[0]>=right-5);
   if(!landed(top)||!landed(bottom))continue;
   const first={view_id:view.id,origin:x.supports.overall[0],target:x.supports.overall[1],direction:'x',px_per_mm:x.scale};
   const second={view_id:other.id,origin:[left,top],target:[right,top],direction:'x',px_per_mm:k};
   sides.push({thickness_ref:dimension.id,pair:{feature_id:'f1',axis:'X',first,second},front_y_px:[top,bottom]});
  }
 }
 return sides.length===1?sides[0]:null;
}

function projectedBore(src,stock,circle,callout){
 if(!src||!stock)return null;
 const {first,second}=stock.pair,[top,bottom]=stock.front_y_px;
 if(![top,bottom].every(Number.isSafeInteger)||bottom-top<28||bottom-top>1000)return null;
 const [left]=second.origin,[right]=second.target;
 const topWidth=first.target[0]-first.origin[0],frontWidth=right-left;
 const center=left+(circle.center[0]-first.origin[0])*frontWidth/topWidth;
 const radius=callout.value*second.px_per_mm/2;
 if(center-radius<=left+5||center+radius>=right-5)return null;
 const walls=[];
 for(const expected of [center-radius,center+radius]){
  const candidates=[];
  for(let x=Math.round(expected)-4;x<=Math.round(expected)+4;x++){
   const lower=top+4,upper=bottom-5;
   const bits=Array.from({length:upper-lower+1},(_,i)=>ink(src,x,lower+i,220));
   const firstInk=bits.indexOf(true),lastInk=bits.lastIndexOf(true);
   if(!regularDashStroke127(bits)||firstInk<0||firstInk>10||bits.length-1-lastInk>10)continue;
   const crowded=[-4,4].some(dx=>{
    let n=0;
    for(let y=lower;y<=upper;y++)if(ink(src,x+dx,y,220))n++;
    return n>.25*bits.length;
   });
   if(!crowded)candidates.push(x);
  }
  if(!candidates.length||candidates.at(-1)-candidates[0]>4)return null;
  walls.push(candidates[Math.floor(candidates.length/2)]);
 }
 if(Math.abs(walls[1]-walls[0]-2*radius)>Math.max(4,.05*radius*2))return null;
 return {view_id:second.view_id,wall_x_px:walls,front_y_px:[top,bottom],review_only:true};
}

export function holeDatum144(draft,graph,geometry,labels,views,src){
 const [stock,hole]=draft.ops;
 if(stock?.[0]!=='block'||hole?.[0]!=='hole'||draft.ops.length!==2||(hole[4]??'Z')!=='Z')return null;
 const through=labels.filter(l=>l.through&&l.field==='value');
 if(through.length!==1)return null;
 const [callout]=through,[width,height,thickness]=draft.size_mm;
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
 const projection=projectedStock144({...geometry,segments:geometry.segments??[]},views,graph,view,x,width,thickness);
 return {review_only:true,view_id:view.id,callout_ref:callout.ref,diameter_mm:callout.value,circle_px:circle,
  basis:'X вправо, Y вверх, ноль в центре наружного прямоугольника. Сверь направление выноски и ось отверстия.',
  coordinates:[x,y],leader:radialLeader(geometry,view,callout,circle),
  stock_projection:projection,bore_projection:projectedBore(src,projection,circle,callout)};
}
