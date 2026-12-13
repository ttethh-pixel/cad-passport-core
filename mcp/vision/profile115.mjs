import {PNG} from 'pngjs';
import {clip} from './regions.mjs';
import {turnReview} from './turn112.mjs';

const study=process.env.TFLEX_STUDY_115;
export const enabled115=key=>!['groups','depth','relief','bands','calibrate'].includes(study)||study===key;
const positive=v=>Number.isFinite(v)&&v>0&&v<=1e6;
const near=(a,b)=>Math.abs(a-b)<=Math.max(.02,Math.abs(b)*.0001);
const list=a=>Array.isArray(a)?a:[];
export function rail115(sheet){
 const choices=[];
 for(const h of list(sheet?.axial?.hypotheses)){
  if(h?.operation!=='turn')continue;
  for(const e of [h,...list(h.evidence)]){
   const rows=list(e?.intervals);
   if(rows.length<2||rows.length>18||!['top','left'].includes(e.from))continue;
   const vertical=e.from==='top',box=list(sheet?.material?.views).find(x=>x.id===e.view)?.box;
   const offset=e===h?0:box?.[vertical?1:0];
   const axis=e===h?e.axis_px:box?.[vertical?0:1]+box?.[vertical?2:3]/2;
   if(!Number.isFinite(offset)||!Number.isFinite(axis)||!rows.every((x,i)=>x&&Number.isFinite(x.start_px)&&
    positive(x.end_px-x.start_px)&&positive(x.outer_diameter_px)&&(!i||Math.abs(x.start_px-rows[i-1].end_px)<=24)))continue;
   const length=rows.at(-1).end_px-rows[0].start_px,diameter=Math.max(...rows.map(x=>x.outer_diameter_px));
   if(length<diameter*1.25||diameter<10)continue;
   choices.push({rows,axis,vertical,offset,length,diameter});
  }
 }
 return choices.sort((a,b)=>b.length-a.length)[0];
}

export function bands115(sheet,src,images=false){
 const t=rail115(sheet);
 if(!t||!enabled115('bands')||t.rows.length<3)return {tasks:[],fragments:[]};
 const tasks=[],fragments=[];
 const stride=Math.min(3,t.rows.length-2);
 for(let i=0;i<t.rows.length-1;i+=stride){
  const last=Math.min(t.rows.length-1,i+stride),margin=Math.max(35,t.diameter*.55);
  const a=t.offset+t.rows[i].start_px-margin,b=t.offset+t.rows[last].end_px+margin;
  const c=t.axis-t.diameter*1.8,d=t.axis+t.diameter*1.8;
  const box=t.vertical?clip(c,a,d,b,src):clip(a,c,b,d,src);
  const [x,y,width,height]=box;
  if(width<=0||height<=0||width*height>4000000)return {tasks:[],fragments:[]};
  const ids=Array.from({length:last-i+1},(_,j)=>i+j+1);
  const order=t.vertical?'сверху вниз':'слева направо';
  tasks.push({ids,box,prompt:'Фрагмент продольного вида. Читай '+order+' только участки '+ids.join(', ')+' из '+t.rows.length+
   '. Верни {"rows":[[номер,длина,наружный_диаметр,диаметр_канала]]} в мм по одной строке на участок. Длина участка, не координата. Для сплошного сечения канал 0. Неизвестное null. Не считай фаски ступенями.'});
  if(images){
   const out=new PNG({width,height});
   PNG.bitblt(src,out,x,y,width,height,0,0);
   fragments.push({box,png:PNG.sync.write(out).toString('base64')});
  }
 }
 return {tasks,fragments};
}
export function join115(sheet,tasks,answers){
 const fail=code=>({code,review_only:true});
 const t=rail115(sheet);
 if(!t||!tasks.length||!Array.isArray(answers)||answers.length!==tasks.length)return fail('BAND_COUNT');
 const found=new Map();
 for(const [j,task] of tasks.entries()){
  const rows=answers[j]?.rows;
  if(!Array.isArray(rows)||rows.length!==task.ids.length)return fail('BAND_ROWS');
  for(const [i,row] of rows.entries()){
   if(!Array.isArray(row)||row.length!==4||row[0]!==task.ids[i])return fail('BAND_ORDER');
   const [idx,l,d,h]=row;
   if(!positive(l)||!positive(d)||!Number.isFinite(h)||h<0||h>=d)return fail('BAND_DIMENSION');
   const prev=found.get(idx);
   if(prev&&!prev.every((n,k)=>near(n,row[k])))return fail('BAND_DISAGREEMENT');
   if(!prev)found.set(idx,row);
  }
 }
 if(found.size!==t.rows.length)return fail('INCOMPLETE_PROFILE');
 const D=Math.max(...Array.from(found.values(),x=>x[2])),ppm=t.diameter/D;
 const stations=[];
 let z=0;
 for(const [i,r] of t.rows.entries()){
  const [,l,d,h]=found.get(i+1);
  if(Math.abs((r.end_px-r.start_px)-l*ppm)>Math.max(7,.08*l*ppm)||
     Math.abs(r.outer_diameter_px-d*ppm)>Math.max(5,.06*d*ppm))return fail('BAND_PROJECTION');
  stations.push([z,d,h]);z=Number((z+l).toPrecision(13));stations.push([z,d,h]);
 }
 const proposed={description:'Ступенчатый профиль',datum:'Начало Z у первого участка, проверить торец',size_mm:[D,D,z],
  ops:[['turn',stations]],unresolved:['Проверить масштаб, направление оси, полости и внеосевые операции по полному листу.']};
 if(turnReview(sheet,proposed).blocked)return fail('BAND_GEOMETRY');
 return {...fail('BAND_PROFILE'),proposed};
}
export const anchorPrompt115='Прочитай только два независимых размера вала на продольном виде. Верни JSON {"length":общая длина в мм,"diameter":наибольший наружный диаметр в мм,"broken":есть разрыв вида}. Не подставляй длину одной ступени. Если размер не подписан, укажи null.';
export function calibrate115(sheet,draft,anchors){
 const t=rail115(sheet),ops=list(draft?.ops),op=ops[0];
 if(!t||!Array.isArray(op)||!['turn','cylinder','ring'].includes(op[0])||ops.some(x=>['boss','pad'].includes(x?.[0])))return;
 const rows=list(op[1]);
 if(op[0]==='turn'&&(!rows.length||rows.some(r=>!Array.isArray(r)||!Number.isFinite(r[0])||!positive(r[1]))))return;
 const D=op[0]==='turn'?Math.max(...rows.map(r=>r[1])):op[1];
 const L=op[0]==='turn'?rows.at(-1)[0]-rows[0][0]:op[op[0]==='ring'?3:2];
 if(!positive(D)||!positive(L))return;
 const aspect=t.length/t.diameter,ratio=L/D/aspect;
 const valid=positive(anchors?.diameter)&&positive(anchors?.length)&&anchors.broken===false&&
  Math.abs(anchors.length/anchors.diameter/aspect-1)<.07;
 const conflict=valid&&(!near(L,anchors.length)||!near(D,anchors.diameter));
 const severe=ratio>2||ratio<.5;
 const advice=conflict?'Сверь общую длину '+anchors.length+' и наружный Ø '+anchors.diameter+' по исходнику, исправь длины участков.':
  severe?'Проверь пропорции, разрыв вида, единицы и направление Z. Нужны общая длина и максимальный диаметр.':'';
 return {code:conflict?'PROFILE_NOMINAL_CONFLICT':severe?'PROFILE_ASPECT_REVIEW':'PROFILE_RATIO_OK',
  aspect_ratio:ratio,valid_anchors:valid,review_only:true,blocked:conflict,advice};
}
