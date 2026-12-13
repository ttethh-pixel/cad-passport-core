import {ink} from './graphics.mjs';
import {wall113} from './wall113.mjs';

// The combined experiment missed acceptance. Require an explicit study.
const study=process.env.TFLEX_STUDY_116;
export const enabled116=k=>['grid','local','contour','coverage','patch'].includes(k)&&
 (study===k||study==='combined'||study==='combined2');

// Pool uncovered ink into a bounded grid. Look for broad connected clusters
// instead of treating each leader or standalone dimension as a missing view.
export function coverage116(sheet,src){
 const boxes=(sheet.material?.views??[]).map(v=>v.box).filter(b=>b?.length===4);
 const {width:w,height:h}=src,cell=Math.max(8,Math.ceil(Math.max(w,h)/64));
 const columns=Math.ceil(w/cell),rows=Math.ceil(h/cell),active=new Set();
 for(let j=0;j<rows;j++)for(let i=0;i<columns;i++){
  const x=i*cell,y=j*cell;
  if(boxes.some(([a,b,u,v])=>x+cell>a-cell&&x<a+u+cell&&y+cell>b-cell&&y<b+v+cell))continue;
  let hits=0;
  for(let v=y;v<Math.min(y+cell,h)&&hits<cell/2;v++)
   for(let u=x;u<Math.min(x+cell,w);u++)if(ink(src,u,v,135))hits++;
  if(hits>=cell/2)active.add(j*columns+i);
 }
 const areas=[];
 for(const seed of active){
  const queue=[seed];active.delete(seed);
  let left=columns,right=0,top=rows,bottom=0;
  for(const p of queue){
   const x=p%columns,y=Math.floor(p/columns);
   left=Math.min(x,left);right=Math.max(x,right);top=Math.min(y,top);bottom=Math.max(y,bottom);
   for(const q of [p-1,p+1,p-columns,p+columns])
    if(Math.abs(q%columns-x)<=1&&active.delete(q))queue.push(q);
  }
  if(queue.length<18||right-left<4||bottom-top<4)continue;
  if(right-left>columns*.9&&bottom-top>rows*.9)continue;
  areas.push({cells:queue.length,x:Math.round((left+right+1)*cell*50/w),y:Math.round((top+bottom+1)*cell*50/h)});
 }
 const layout=sheet.roles?.layout,ids=new Set((sheet.material?.views??[]).map(v=>v.id));
 const linked=['plan','front','side'].map(k=>layout?.[k]);
 const incomplete=layout?.status!=='candidate'||new Set(linked).size!==3||linked.some(k=>!k||!ids.has(k));
 const check=areas.sort((a,b)=>b.cells-a.cells).slice(0,2);
 const advice=(incomplete?'Связь проекций неполна. Сопоставь виды на целом листе по общей оси, отличи разрез от изометрии. ':'')+
  (check.length?'Вне выделенных видов есть графика около '+check.map(a=>a.x+'% слева и '+a.y+'% сверху').join(', ')+'. Проверь, есть ли там пропущенный вид. Исключи рамку, выноски и штамп.':'');
 return {incomplete,check,advice:advice.trim()};
}

const list=x=>Array.isArray(x)?x:[];
export function repairTask116(plan,audit){
 const ops=list(plan?.ops);
 if(!ops.length||!audit.blocked)return;
 const rows=new Set(list(audit.wall?.issues).map(i=>i.op));
 if(audit.turn?.checks?.some(i=>i.blocking))rows.add(1);
 if(rows.size!==1)return;
 const [op]=rows,row=ops[op-1];
 if(!Array.isArray(row)||(['hole','blind','pattern'].includes(row[0])&&row.length>(row[0]==='hole'?4:6))||!['turn','profile','pocket','boss','hole','blind','pattern'].includes(row[0]))return;
 return {op,prompt:'Перечитай по исходному листу только операцию '+op+' в мм. Заготовка и база '+JSON.stringify([plan.datum,plan.size_mm,ops[0]]).slice(0,1400)+
  '. Ошибка '+audit.advice.slice(0,600)+' Текущая строка '+JSON.stringify(row).slice(0,1000)+
  '. Верни {"op":'+op+',"row":[...]} с одной исправленной строкой в том же формате и того же типа. Обход контура без повтора первой точки. Если данных мало, верни {"row":null}.'};
}

// No arbitrary JSON merge. Only the flagged row can be replaced. The caller
// reruns the complete audit (including previous-feature retention).
export function repair116(plan,task,answer){
 const row=answer?.row,i=task?.op-1;
 if(!task||answer?.op!==task.op||!Array.isArray(row)||row[0]!==plan.ops[i][0])return;
 const [key,a,b,c,d,e]=row;
 const dim=x=>Number.isFinite(x)&&x>0&&x<=1e6;
 const coord=x=>Number.isFinite(x)&&Math.abs(x)<=1e6;
 const side=x=>['min','max'].includes(x);
 const points=(p,n,min)=>Array.isArray(p)&&p.length>=min&&p.length<=128&&p.every(v=>Array.isArray(v)&&v.length===n&&v.every(coord));
 if(key==='turn'){
  if(row.length!==2||!points(a,3,2)||a.some(([z,D,h],j)=>!dim(D)||h<0||h>=D||(j&&a[j-1][0]>z))||a.at(-1)[0]<=a[0][0])return;
 }else if(['pocket','boss','profile'].includes(key)){
  if(!dim(a)||!points(b,2,3)||new Set(b.map(String)).size!==b.length)return;
  if(key==='profile'?row.length!==3:row.length!==4||!side(c))return;
 }else{
  if(!dim(a)||!coord(b)||!coord(c))return;
  if(key==='hole'?row.length!==4:row.length!==6||!dim(d)||(key==='blind'?!side(e):!Number.isInteger(d)||d<2||d>128||!dim(e)))return;
 }
 const ops=plan.ops.slice();ops[i]=row;
 const candidate={...plan,ops};
 if(wall113(candidate).issues.length||JSON.stringify(row)===JSON.stringify(plan.ops[i]))return;
 return candidate;
}
