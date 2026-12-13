// Read-only check of the compact draft format. Preserve the previous draft on
// malformed replacements. This does not validate the actual B-Rep.
const lengths={block:[4],cylinder:[3],ring:[4],profile:[3,4],turn:[2],
 hole:[4,5],blind:[6,7],pattern:[6,7],boss:[4],pocket:[4],pad:[6]};
const stock=new Set(['block','profile','ring','turn','cylinder']);
export function structural117(draft){
 const ops=draft?.ops;
 const problem=(code,advice)=>({code,advice});
 if(!Array.isArray(ops)||!ops.length||ops.length>32||ops.some(row=>!Array.isArray(row)))
  return problem('OP_LIST','Верни ops как список строк [[...],[...]], включая исходную заготовку.');
 for(const [i,row] of ops.entries()){
  const [k,a,b,c,d,e]=row;
  if(typeof k!=='string'||!Object.hasOwn(lengths,k)||!lengths[k].includes(row.length))
   return problem('OP_FORMAT','Проверь тип и количество полей операции '+(i+1)+'.');
  if(stock.has(k)!==(i===0))return problem('STOCK_ORDER',
   'Нужна одна заготовка в начале. Остальные операции добавляют или удаляют материал. Не подменяй основание телом вращения.');
  if(k==='pattern'&&(!Number.isSafeInteger(d)||d<2||d>100||!Number.isFinite(e)||e<=0))
   return problem('PATTERN_FORMAT','pattern применим только к окружности положительного диаметра. Для прямоугольного расположения перечисли отдельные hole с координатами от общей базы.');
  if(['boss','profile','pocket'].includes(k)&&(!Array.isArray(b)||b.length<3||
     b.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))))
   return problem('POLYGON_FORMAT','Проверь вершины замкнутого контура операции '+(i+1)+'. Нужны минимум три числовые пары.');
 }
}
export function checkReplacement117(draft,previous){
 const error=structural117(draft);
 if(error)return error;
 const before=previous?.ops;
 if(!Array.isArray(before)||!Array.isArray(before[0])||!stock.has(before[0][0]))return;
 const k=before[0][0];
 if(draft.ops[0][0]!==k&&before.slice(1).some(r=>Array.isArray(r)&&stock.has(r[0])))
  return {code:'BASE_REMOVED',advice:'Повторное чтение заменило исходную заготовку при конфликте двух тел. Сначала подтверди основание.'};
}
