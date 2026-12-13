import {ink} from './graphics.mjs';

// Raster-only recovery when an orthographic layout is unavailable. Opposing
// uninterrupted rails must agree at both ends. Dimensions extending a single
// rail and text strokes therefore cannot complete an axial band on their own.
function bands(hit,w,h){
 const rails=[],pairs=[],minimum=Math.max(12,Math.round(Math.min(w,h)*.009));
 for(let y=0;y<h;y++){
  let start=-1;
  for(let x=0;x<=w;x++){
   if(x<w&&hit(x,y)){
    if(start<0)start=x;
   }else if(start>=0){
    if(x-start>=minimum&&x-start<w*.8)rails.push({a:start,b:x-1,y});
    start=-1;
   }
  }
  if(rails.length>12000)return [];
 }
 rails.sort((a,b)=>a.a-b.a);
 for(const [i,p] of rails.entries()){
  for(let j=i+1;j<Math.min(i+96,rails.length);j++){
   const q=rails[j];
   if(q.a>p.a+4)break;
   const d=Math.abs(q.y-p.y);
   if(Math.abs(q.b-p.b)>4||d<minimum||d>h*.66)continue;
   const c=(p.y+q.y)/2,a=Math.round((p.a+q.a)/2),b=Math.round((p.b+q.b)/2);
   if(pairs.slice(-24).some(t=>Math.abs(t.c-c)<=2&&Math.abs(t.d-d)<=3&&Math.abs(t.a-a)<=3&&Math.abs(t.b-b)<=3))continue;
   pairs.push({a,b,c,d});
   if(pairs.length>6000)return [];
  }
 }
 return pairs.sort((p,q)=>p.a-q.a);
}

function find(hit,w,h){
 const items=bands(hit,w,h);
 function cap(p,x){
  for(let j=x-4;j<=x+4;j++){
   let count=0;
   for(let y=p.c-p.d/2;y<=p.c+p.d/2;y++)if(hit(j,y))count++;
   if(count>=.76*p.d)return true;
  }
  return false;
 }
 function join(a,b){
  const delta=Math.abs(a.d-b.d)/2;
  if(delta<5||Math.abs(a.c-b.c)>2.5||b.a-a.b>Math.min(24,delta+5))return false;
  // Allow chamfers between adjacent rails, but require both shoulders.
  for(const s of [-1,1]){
   const p=a.c+s*a.d/2,q=b.c+s*b.d/2;
   let count=0;
   for(let y=Math.min(p,q);y<=Math.max(p,q);y++){
    for(let x=Math.min(a.b,b.a)-3;x<=Math.max(a.b,b.a)+3;x++){
     if(hit(x,y)){count++;break;}
    }
   }
   if(count<.8*Math.abs(p-q))return false;
  }
  return true;
 }
 let best,visited=0;
 function visit(seq,i){
  if(++visited>12000)return;
  const start=seq[0],p=items[i],span=p.b-start.a;
  if(seq.length>=3&&span>1.3*Math.max(...seq.map(t=>t.d))&&cap(p,p.b)){
   if(!best||span>best.span)best={seq,span};
  }
  if(seq.length>=12)return;
  for(let j=i+1;j<items.length&&items[j].a<=p.b+24;j++){
   const q=items[j];
   if(q.a<p.b-4||Math.abs(start.c-q.c)>2.5||!join(p,q))continue;
   visit([...seq,q],j);
  }
 }
 for(const [i,p] of items.entries()){
  if(visited>12000)break;
  if(cap(p,p.a))visit([p],i);
 }
 return best;
}

export function axialFallback(src){
 const empty={hypotheses:[],text:''};
 if(!src?.data||!(src.width>0&&src.height>0)||src.width*src.height>24000000)return empty;
 const matches=[];
 for(const vertical of [false,true]){
  // Anti-aliased thin CAD strokes often straddle two rows.
  const hit=vertical?(x,y)=>ink(src,y,x,205):(x,y)=>ink(src,x,y,205);
  const result=find(hit,vertical?src.height:src.width,vertical?src.width:src.height);
  if(result)matches.push({...result,vertical});
 }
 if(!matches.length)return empty;
 const hypotheses=matches.sort((a,b)=>b.span-a.span).map(({seq,span,vertical})=>({
  kind:'possible_stepped_rotation',operation:'turn',normal:null,inner_diameter_px:null,units:'source_px',
  from:vertical?'top':'left',axis_px:seq[0].c,span_px:span,
  intervals:seq.map(({a,b,c,d})=>({start_px:a,end_px:b,outer_diameter_px:d,rails_px:[c-d/2,c+d/2]})),
  evidence:['paired_rails','symmetric_shoulders','closed_ends'],review_only:true
 }));
 const h=hypotheses[0];
 // Never give the model [start,end,diameter] triples. That happens to
 // have exactly the arity of [z,outer,inner] in the turn command.
 const steps=h.intervals.slice(1).map((t,i)=>
  t.outer_diameter_px>h.intervals[i].outer_diameter_px?'шире':'уже');
 return {hypotheses,text:'Возможный ступенчатый вал turn, '+(h.from==='top'?'сверху вниз':'слева направо')+
  '. Диаметр по участкам: начальный → '+steps.join(' → ')+
  '. Контуры в пикселях не задают размеры. Прочитай общую длину, диаметры и положения уступов с надписей. '+
  'Для turn укажи станции [z,D,d] в мм. На уступе повтори z со следующим D. '+
  'Малые сверления по окружности не образуют осевой канал. Проверь торец, пазы и дно. Неизвестное оставь в unresolved.'};
}
