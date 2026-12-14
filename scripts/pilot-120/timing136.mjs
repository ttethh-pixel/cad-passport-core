import fs from 'node:fs';
import assert from 'node:assert/strict';

const groups=['baseline136','clean136','repeat136','reduced136','jpeg136'];
const jobs=run=>fs.readFileSync(run+'/jobs.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse);
const fmt=v=>v.toFixed(3).replace('.',',');
const mean=a=>a.reduce((sum,value)=>sum+value,0)/a.length;
const lines=['# 136 · Длительность разбора в секундах','',
 'Время вызовов MCP на лист без загрузки модели. Среднее для отдельных этапов и всего разбора по 11 листам. Медиана и максимум приведены для всего разбора. Базу и новый режим запускали отдельными процессами с чередованием порядка. Повтор и ухудшенные растры запускали по одному процессу на серию.','',
 '| Серия | Подготовка | Надписи | Анализ | Интерпретация | Фрагменты | Всего | Медиана | Макс. |',
 '|---|---:|---:|---:|---:|---:|---:|---:|---:|'];
for(const group of groups){
 const data=jobs(group);
 assert.equal(data.length,11);
 const stages=['prepare_drawing_passport','detect_labels','start_analysis','interpret_sheet','crops'];
 const total=data.map(job=>job.total_s).sort((a,b)=>a-b);
 const values=[...stages.map(stage=>mean(data.map(job=>job.seconds[stage]))),mean(total),total[5],total.at(-1)];
 assert(values.every(Number.isFinite));
 lines.push('| '+[group,...values.map(fmt)].join(' | ')+' |');
}
const details=new URL('../../docs/results/detail-pdf136.csv',import.meta.url);
const pdf=fs.readFileSync(details,'utf8').trim().split(/\r?\n/).slice(1).map(line=>line.split(','));
const times=kind=>pdf.filter(r=>r[3]===kind).map(r=>Number(r[8]));
lines.push('','Семь запросов кадра PDF заняли в среднем '+fmt(mean(times('request')))+' с на окно. Приём одного ответа занял в среднем '+fmt(mean(times('submission')))+' с. Время чтения надписи сюда не входит.');
fs.writeFileSync(new URL('../../docs/results/136-time.md',import.meta.url),lines.join('\n')+'\n');
