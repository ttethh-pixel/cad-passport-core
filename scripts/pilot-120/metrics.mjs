// Produce the comparable metrics and per-sheet change list from the audited CSV files.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {changes} from './select-panel.mjs';

const [version,prior]=process.argv.slice(2);
assert([version,prior].every(s=>/^\d+$/.test(s)));
const dir=name=>new URL('../../docs/results/'+name,import.meta.url);
const read=name=>{
 const [header,...rows]=fs.readFileSync(dir(name+'.csv'),'utf8').trim().split(/\r?\n/);
 const fields=header.split(',');
 return rows.map(r=>{
  const values=r.split(',');
  assert.equal(values.length,fields.length);
  return Object.fromEntries(fields.map((k,i)=>[k,values[i]]));
 });
};
const scores=read('bindings'+version),ends=read('ends'+version);
const current=read('delivery'+version),previous=read('delivery'+prior);
const fmt=n=>n.toFixed(2).replace('.',',');
const sum=(rows,key)=>rows.reduce((n,r)=>{assert(Number.isFinite(+r[key]));return n+Number(r[key])},0);
const views=['clean','repeat','reduced','jpeg'];
const lines=['# '+version+' · Метрики автоматических прогонов','',
 '[Сводка](bindings'+version+'.md) · [Этапы в секундах]('+version+'-time.md)','',
 'Знаменатели взяты из контрольной разметки. Доступность чтения означает выдачу фрагмента. Значение моделью не проверялось. Время отдельного листа включает пять вызовов MCP.',''];
const details=[];
for(const name of views){
 const previousRun=(name==='repeat'?'clean':name)+prior;
 const series=(run,delivery)=>{
  const group=rows=>rows.filter(r=>r.run===run);
  const s=group(scores),d=group(delivery),e=group(ends);
  assert(s.length>0);
  const identifiers=rows=>rows.map(r=>r.id).sort();
  assert.deepEqual(identifiers(s),identifiers(d));
  assert.equal(new Set(identifiers(s)).size,s.length);
  assert.equal(sum(s,'known_ends'),e.length);
  const values=[['Связи',sum(s,'correct'),sum(s,'expected')],
   ['Доступны для чтения',sum(d,'first')+sum(d,'next'),sum(s,'expected')],
   ['Обе опоры',sum(s,'correct_pairs'),sum(s,'known_pairs')],
   ['Все опоры',sum(s,'correct_ends'),e.length]];
  for(const [type,title] of [['axis','Оси'],['edge','Внутренние кромки'],['outer','Наружные пределы']]){
   const a=e.filter(r=>r.expected===type);
   values.push([title,a.filter(r=>r.actual===type).length,a.length]);
  }
  return {s,d,e,values};
 };
 const a=series(previousRun,previous),b=series(name+version,current);
 const delta=changes(a.e,b.e,b.s.map(r=>r.id));
 for(const row of delta.changes)details.push({run:name+version,...row});
 lines.push('## '+previousRun+' → '+name+version,'','| Показатель | Было | Стало | Было, % | Стало, % | Разница, п.п. | Прирост, % |',
  '|---|---:|---:|---:|---:|---:|---:|');
 for(const [i,[metric,n,d]] of b.values.entries()){
  const [name0,m,z]=a.values[i];assert.equal(metric,name0);assert(d>0&&d===z);
  lines.push('| '+[metric,m+'/'+d,n+'/'+d,fmt(100*m/d),fmt(100*n/d),fmt(100*(n-m)/d),m?fmt(100*(n-m)/m):'—'].join(' | ')+' |');
 }
 lines.push('','Приобретено опор '+delta.gain+', потеряно '+delta.loss+'. Ложных связей '+sum(b.s,'fp')+', ошибочных опор '+sum(b.s,'wrong_ends')+'.','',
  '| Лист | Связи | Опоры до → после | Пары | Доступны до → после | Спорные | Время, с |',
  '|---|---:|---:|---:|---:|---:|---:|');
 for(const r of b.s){
  const get=rows=>rows.find(x=>x.id===r.id);
  const count=x=>Number(get(x.d).first)+Number(get(x.d).next);
  lines.push('| '+[r.id,r.correct+'/'+r.expected,get(a.s).correct_ends+' → '+r.correct_ends+'/'+r.known_ends,
   r.correct_pairs+'/'+r.known_pairs,count(a)+' → '+count(b),get(b.d).held,fmt(+r.total_s)].join(' | ')+' |');
 }
 lines.push('');
}
fs.writeFileSync(dir('metrics'+version+'.md'),lines.join('\n')+'\n[Изменившиеся опоры](changes'+version+'.json)\n');
fs.writeFileSync(dir('changes'+version+'.json'),JSON.stringify(details,null,2)+'\n');
