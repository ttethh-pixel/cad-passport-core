"""Generate paired summaries without changing the per-sheet scoring rules."""
import csv,math,statistics as st
from pathlib import Path
from panel import ids,cases,solo
p=Path('results')
version='1.10.6'
def read(tag):
 with (p/(version+tag+'.csv')).open(encoding='utf8') as f:return list(csv.DictReader(f))
rows,times,kinds,events,labels=map(read,['','-time','-kinds','-events','-labels'])
assert len(rows)==len(times)==len(events)==len(cases)*len(ids)
assert len(set((r['id'],r['scenario']) for r in rows))==len(rows)
def n(g,k):return sum(int(r[k] or 0) for r in g)
def group(data,s):return [x for x in data if x['scenario'] in s]
base=['control','control2']
new=['combined','combined2']
def fr(a,b):return 100*a/b if b else None
def fmt(v):return '—' if v is None else f'{v:.2f}'.replace('.',',')
def scores(g):
 t,f,l=[n(g,k) for k in ('tp','fp','fn')]
 return [t,f,l,fmt(fr(t,t+f)),fmt(fr(t,t+l)),fmt(fr(2*t,2*t+f+l))]
def table(h,body):
 return '\n'.join(['| '+' | '.join(map(str,r))+' |' for r in [h,['---']*len(h),*body]])+'\n'
def stats(a):return st.mean(a),st.median(a),sorted(a)[math.ceil(len(a)*.95)-1]
def stage(k):
 if k in ('mcp_s','model_s','total_s'):return k
 if k=='prepare_s':return 'Подготовка'
 if k in ['labels_s','labels_first_s','labels_review_s']:return 'Метки и фрагменты'
 if k in ['overview_s','sheet_s']:return 'Векторизация и виды'
 if k.startswith(('model_read_','model_anchors')):return 'Чтение фрагментов и опор'
 if k=='model_initial_s':return 'Первый черновик'
 if k=='model_review_s':return 'Выбор моделью'
 if k.startswith('model_'):return 'Повторы, полосы и исправления'
 if k in ('reconstruct_s','selection_s'):return 'Реконструкция и выбор MCP'
 return 'Проверки и остальные вызовы MCP'
def parts(r):
 out={}
 for k,v in r.items():
  if not k.endswith('_s'):continue
  j=stage(k);out[j]=out.get(j,0)+float(v or 0)
 assert abs(sum(v for k,v in out.items() if not k.endswith('_s'))-out['mcp_s']-out['model_s'])<.002
 return out
def seconds(g,k='total_s'):return stats([parts(r)[k] for r in group(times,g)])
def tm(g):return [fmt(seconds(g,k)[0]) for k in ('mcp_s','model_s','total_s')]
def metrics(g):
 a=group(rows,g)
 return scores(a)+[n(a,k) for k in ['near_tp','body','bbox','within5','both','exact']]+tm(g)
stages=[k for k in parts(times[0]) if not k.endswith('_s')]+['mcp_s','model_s','total_s']
b=[]
for k in stages:
 a,c=seconds(base,k),seconds(new,k)
 b.append([{'mcp_s':'Итого MCP','model_s':'Итого модель','total_s':'Полный цикл'}.get(k,k),*map(fmt,a),*map(fmt,c),fmt(c[0]-a[0])])
text=f'# {version} · Время на лист в секундах\n\nДва прохода каждой версии, по {len(ids)} листов. Пропущенный этап даёт 0 с. p95 рассчитан по ближайшему рангу. Длительность цикла включает обмен с сервером и запись журналов. Строки итогов не суммируются с этапами. Контроль STEP и исполнение в T-FLEX в цикл не включены.\n\n'
text+=table(['Этап','База, среднее','Медиана','p95','Кандидат, среднее','Медиана','p95','Δ среднего'],b)
text+='\n'+table(['Вариант','Среднее','Медиана','p95'],[[x,*map(fmt,seconds([x]))] for x in cases])
text+=f'\nИзменение медианы цикла {fmt((seconds(new)[1]/seconds(base)[1]-1)*100)}%. [Точные времена]({version}-time.csv). Вложенные таймеры проверки проекций приведены в [событиях]({version}-events.csv).\n'
(p/(version+'-time.md')).write_text(text,encoding='utf8')
head=['Вариант','TP','FP','FN','P, %','R, %','F1, %','Близко','Тела','Габариты','Объём ±5%','Оба','Все признаки','MCP, с','Модель, с','Цикл, с']
out='## Сопоставление\n\n'+table(head,[[name,*metrics(g)] for name,g in [('База ×2',base),('Совместно ×2',new)]+[(x,[x]) for x in cases]])
out+='\nP отражает точность, R — полноту. «Все признаки» означает взаимно однозначное совпадение извлечённых признаков. Этот показатель не подтверждает правильность всего паспорта. Время дано в среднем за лист.\n\n'
for key in ('tp','body','bbox','within5','both'):
 x,y=[group(rows,g) for g in (base,new)]
 den=lambda a:n(a,'tp')+n(a,'fn') if key=='tp' else len(a)
 a,b=n(x,key),n(y,key)
 out+=f"- {dict(tp='Строгие совпадения',body='Тела',bbox='Габариты',within5='Объём',both='Оба показателя')[key]} {a}/{den(x)} → {b}/{den(y)}, изменение {fmt(fr(b,den(y))-fr(a,den(x)))} п. п., относительно базы {fmt(fr(b-a,a))}%.\n"
out+='\n## Семейства и листы\n\n'
for data,key in [(kinds,'kind'),(rows,'id')]:
 body=[]
 for k in sorted({x[key] for x in data}):
  for title,g in [('База',base),('Вместе',new)]:
   a=[x for x in group(data,g) if x[key]==k]
   body.append([k,title,*scores(a),n(a,'near_tp')]+([n(a,'body'),n(a,'both'),fmt(st.mean(float(t['total_s']) for t in group(times,g) if t['id']==k))] if key=='id' else []))
 out+=table(['Группа','Версия',*head[1:8]]+(['Тела','Оба','Секунды'] if key=='id' else []),body)+'\n'
out+='## Срабатывания\n\n'
out+=table(['Вариант','Ряды в подсказке','Изменён grid','Изменён local','Изменён contour','Охват','Запрос строки','Принято строк','Прочитано чисел'],[
 [x,n(e,'grid_brief'),*[sum(k in r['new_changes'].split('|') for r in e) for k in ('grid','local','contour')],n(e,'coverage'),n(e,'patch_attempt'),n(e,'patched'),str(n(l,'correct'))+'/'+str(sum(bool(v['visible_mm']) for v in l))] for x in cases for e in [group(events,[x])] for l in [group(labels,[x])]])
out+='\nСрабатывания учитывают промежуточные предложения. Привязка номинала не оценена независимой разметкой. Правильность полного паспорта, число ложных разрешений и исполнение в T-FLEX не проверены.\n\n'
out+=' · '.join(f'[{label}]({version}{suffix})' for label,suffix in [('Время','-time.md'),('Листы','.csv'),('Элементы','-features.json'),('Семейства','-kinds.csv'),('Диагностика','-diagnostics.csv'),('События','-events.csv'),('Чтение меток','-labels.csv')])+'\n'
(p/(version+'.md')).write_text(out,encoding='utf8')
print(out.split('## Семейства')[0])
