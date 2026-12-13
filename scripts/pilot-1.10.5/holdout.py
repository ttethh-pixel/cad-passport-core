"""Combine independently scored primary and withheld runs only for audit."""
import json, csv, shutil, statistics
from pathlib import Path

out=Path('results')
folder=Path('holdout/results')
base='1.10.5'
def read(tag):
    with (folder/(base+tag+'.csv')).open(encoding='utf8') as f:
        return list(csv.DictReader(f))
def table(*cells):
    return '| '+' | '.join(str(c) for c in cells)+' |'
def fmt(v):
    return f'{float(v):.3f}'.replace('.',',') if v!='' else '—'
def load(p):
    return json.loads(p.read_text(encoding='utf8'))
def verify():
    docs=set()
    replies=set()
    models=set()
    hashes={}
    for root,expected in [(Path('runs'),72),(Path('holdout/runs'),8)]:
        files=list(root.glob('*/*/result.json'))
        assert len(files)==expected
        for f in files:
            job=load(f)
            prep=load(f.with_name('prepare.json'))
            assert prep['package_lookup']=='SKIPPED_BY_REQUEST' and not prep.get('cad_package')
            assert prep['drawing_id'] not in docs
            docs.add(prep['drawing_id'])
            models.add(job['model'])
            assert job['sha256']==hashes.setdefault(job['id'],job['sha256'])
            for p in f.parent.glob('*-response.json'):
                obj=load(p)
                if obj.get('id'):
                    assert obj['id'] not in replies
                    replies.add(obj['id'])
    assert len(docs)==80 and len(models)==1 and len(set(hashes.values()))==len(hashes)==10
    print(len(docs),'documents',len(replies),'response ids',len(hashes),'images')
verify()
data=read('')
times=read('-time')
assert len(data)==len(times)==8
pairs=set()
for a,b in zip(data,times):
    k=a['scenario'],a['id']
    assert k==(b['scenario'],b['id']) and k not in pairs
    pairs.add(k)
    assert a['id'] in ['1053','2006']
    assert a['version']==('1.10.4' if a['scenario'].startswith('control') else base)
    assert len({r['reference_sha256'] for r in data if r['id']==a['id']})==1
for f in folder.glob(base+'*'):
    shutil.copyfile(f,out/f.name.replace(base,base+'-holdout'))
lines=['# Независимая проверка 1.10.5','',
'Два дополнительных листа выбраны по [протоколу](../plan-1.10.5.md) до испытаний. Их разобрали после фиксации сборки. Два прохода каждой версии выполнены с нуля. Эти наблюдения исключены из метрик основной восьмёрки. При отсутствии оцениваемых элементов дробь 0/0 не означает успех.','',
table('Версия','Проход','Лист','Строго','Близко','Лишние','Тело','Габариты','ΔV, %','Причина отказа','MCP, с','Модель, с','Цикл, с'),'|---|---|---|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|']
for a,t in zip(data,times):
    n=int(a['tp'])+int(a['fn'])
    lines.append(table(a['version'],'Б' if a['scenario'].endswith('2') else 'А',a['id'],a['tp']+'/'+str(n),a['near_tp']+'/'+str(n),a['fp'],a['body'],a['bbox'],fmt(a['delta_pct']),a['reason'] or '—',*(fmt(t[k]) for k in ['mcp_s','model_s','total_s'])))
lines+=['','## Время на дополнительных листах','','Секунды на лист, включая нули для пропущенных этапов. В каждой версии четыре наблюдения.','',table('Этап','1.10.4','1.10.5'),'|---|---:|---:|']
for name,keys in [('Подготовка',['prepare_s']),('Поиск надписей',['labels_s']),('Обзор',['overview_s']),('Анализ',['sheet_s']),('Черновик',['model_initial_s']),('Исправление',['model_repair_s']),('Реконструкция',['reconstruct_s']),('Выбор',['model_review_s']),('MCP',['mcp_s']),('Модель',['model_s']),('Цикл',['total_s'])]:
    lines.append(table(name,*(fmt(statistics.mean(sum(float(t.get(k) or 0) for k in keys) for t in times if t['version']==v)) for v in ['1.10.4',base])))
lines+=['','[Основная серия](1.10.5.md) · [Данные](1.10.5-holdout.csv) · [Время всех этапов](1.10.5-holdout-time.csv) · [Сопоставления](1.10.5-holdout-features.json)']
(out/(base+'-holdout.md')).write_text('\n'.join(lines)+'\n',encoding='utf8')
