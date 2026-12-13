import {planAxialSection} from '../axial-section-plan.mjs';

// Only pass qualitative evidence into the model prompt. In particular, a
// raster triplet [start, end, diameter] has the same arity as a turn station.
function traces(sheet){
 const hypotheses=sheet?.axial?.hypotheses;
 if(!Array.isArray(hypotheses))return [];
 const result=[];
 for(const h of hypotheses.slice(0,16)){
  if(h?.operation!=='turn')continue;
  const views=Array.isArray(h.evidence)?h.evidence.slice(0,3):[];
  for(const e of [h,...views]){
   const rows=e?.intervals;
   if(Array.isArray(rows)&&rows.length>=2&&rows.length<=40&&rows.every(r=>
    r&&Number.isFinite(r.start_px)&&Number.isFinite(r.end_px)&&Number.isFinite(r.outer_diameter_px)&&
    r.end_px>r.start_px&&r.outer_diameter_px>0))result.push({rows,from:e.from});
  }
 }
 return result;
}

const schema='В ops первая заготовка ["turn",[[z,D,d],…]]. z — положение от общей базы, D — наружный диаметр, d — диаметр осевого канала. Везде D > d ≥ 0. При сплошном сечении d = 0. Сверление вне оси задавай отдельно.';
export function turnBrief(sheet){
 const [trace]=traces(sheet);
 if(!trace)return '';
 const {rows,from}=trace;
 const changes=rows.slice(1).map((r,i)=>r.outer_diameter_px>rows[i].outer_diameter_px?'шире':'уже');
 const dir={left:'слева направо',top:'сверху вниз',bottom:'снизу вверх',right:'справа налево'};
 const direction=Object.hasOwn(dir,from)?dir[from]:'по ходу профиля';
 return 'Возможный вал '+direction+' — начало → '+changes.join(' → ')+'. Проверь торец. '+
  'Сначала прочитай с листа общую длину, длины ступеней и диаметры в мм. Не переноси пиксели в размеры. '+
  schema+' Для цилиндрической ступени нужны начало и конец с одинаковыми диаметрами. На уступе повтори z с изменённым диаметром. '+
  'По Z укажи полную длину, по X и Y — наибольший диаметр. Неизвестное оставь в unresolved.';
}

const messages={
 TURN_SCHEMA:'Нужна одна заготовка turn в начале ops. Не используй названия revolve, revolved или объект вместо массива.',
 TURN_ROWS:'Нужно от 2 до 40 троек [z,D,d] чисел в мм, включая оба торца.',
 TURN_DIAMETERS:'Наружный диаметр больше внутреннего. При D = d материала не остаётся. Проверь отверстия по торцу.',
 TURN_ORDER:'Координаты z должны идти по возрастанию от одной базы. Не путай длину участка с координатой.',
 TURN_SHOULDER:'На уступе допустимы две разные станции с общим z внутри профиля. Их кольца должны перекрываться по толщине.',
 TURN_VOLUME:'Сверь длину и толщину стенок. Профиль должен иметь положительный конечный объём.',
 TURN_PIXELS:'Скопированы интервалы растра. Перечитай размерные надписи в мм. Начало и конец участка не являются диаметрами.',
 TURN_ENVELOPE:'Сверь size_mm в локальных XYZ. X и Y равны максимальному D, Z равна разности последнего и первого z.',
 TURN_REFERENCES:'Проверь числовые значения ссылок по каталогу перед компиляцией.',
 TURN_STEPS:'Сопоставь цилиндрические участки и уступы на продольном виде. Изменение D между разными z задаёт конус.'
};
const errors={
 AXIAL_SECTION_INVALID_OR_DISCONNECTED_SHOULDER:'TURN_SHOULDER',
 AXIAL_SECTION_STATIONS_OUT_OF_ORDER:'TURN_ORDER',
 AXIAL_SECTION_INVALID_INTERVAL:'TURN_VOLUME'
};
const same=(a,b)=>Math.abs(a-b)<1e-6;
function copied(rows,stations){
 if(rows.length!==stations.length)return false;
 // Reject the complete raster signature, never a single coincident number.
 return [0,rows[0].start_px].some(origin=>rows.every((r,i)=>{
  const [z,D,d]=stations[i];
  return same(z,r.start_px-origin)&&same(D,r.end_px-origin)&&same(d,r.outer_diameter_px);
 }));
}

export function turnReview(sheet,draft){
 const checks=[];
 function flag(code,blocking=true,station){
  if(!checks.some(c=>c.code===code))checks.push({code,blocking,...(station===undefined?{}:{station})});
 }
 function done(){
  const blocked=checks.some(c=>c.blocking);
  const advice=checks.length?checks.map(c=>(c.station?'Станция '+c.station+'. ':'')+messages[c.code]).join(' ')+
    (blocked?' '+schema+' Исправь только по исходнику. Верни целый JSON черновика. Не выдумывай значения.':''):'';
  return {blocked,checks,advice};
 }
 const ops=draft?.ops;
 const axial=o=>{
  const name=Array.isArray(o)?o[0]:o?.type??o?.op??o;
  return typeof name==='string'&&/^(turn|revolved?|revolution|axial_section|lathe|shaft)$/i.test(name.trim());
 };
 if(!Array.isArray(ops)){
  if(axial(ops))flag('TURN_SCHEMA');
  return done();
 }
 const i=ops.findIndex(axial);
 if(i<0)return done();
 if(i!==0||!Array.isArray(ops[0])||ops[0].length!==2||ops[0][0]!=='turn'||ops.slice(1).some(axial)){
  flag('TURN_SCHEMA');return done();
 }
 const stations=ops[0][1];
 if(!Array.isArray(stations)||stations.length<2||stations.length>40){
  flag('TURN_ROWS');return done();
 }
 const number=v=>Number.isFinite(v)&&Math.abs(v)<=1e6;
 for(const [j,row] of stations.entries()){
  if(!Array.isArray(row)||row.length!==3){flag('TURN_ROWS',true,j+1);continue;}
  for(const v of row){
   if(number(v))continue;
   if(typeof v==='string'&&/^[A-Za-z]\d+(?:\.(?:value|depth|pcd))?$/.test(v))flag('TURN_REFERENCES',false);
   else flag('TURN_ROWS',true,j+1);
  }
  if(number(row[1])&&number(row[2])&&(row[2]<0||row[1]<=row[2]))flag('TURN_DIAMETERS',true,j+1);
 }
 if(checks.some(c=>['TURN_ROWS','TURN_REFERENCES'].includes(c.code)))return done();
 const evidence=traces(sheet);
 if(evidence.some(e=>copied(e.rows,stations)))flag('TURN_PIXELS');
 if(checks.length)return done();
 // Same shoulder, connectivity and volume rules used by the actual compiler.
 try{
  const plan=planAxialSection(stations);
  if(!(plan.expected_volume_mm3>0))flag('TURN_VOLUME');
 }catch(e){
  flag(errors[e.message]??'TURN_ROWS');return done();
 }
 const D=Math.max(...stations.map(p=>p[1])),length=stations.at(-1)[0]-stations[0][0];
 const size=draft.size_mm;
 const xyz=Array.isArray(size)?size:['x','y','z'].map(k=>size?.[k]??size?.[k.toUpperCase()]);
 if(!ops.some(op=>['boss','pad'].includes(op?.[0]))&&(xyz.length!==3||[D,D,length].some((n,j)=>
   !number(xyz[j])||xyz[j]<=0||Math.abs(n-xyz[j])>Math.max(.02,n*.0001))))flag('TURN_ENVELOPE');
 // Silhouette evidence may reflect a different projection or another feature.
 // A discrepancy asks for review, but cannot invalidate valid stations alone.
 if(evidence.length&&!stations.some((p,j)=>j&&p[0]===stations[j-1][0]&&p[1]!==stations[j-1][1]))
  flag('TURN_STEPS',false);
 return done();
}
