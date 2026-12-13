"""Measure actual interventions separately from changes in generative output."""
import csv,json
from pathlib import Path
from collections import Counter

dest=Path('results')
rows=[]
for row in csv.DictReader((dest/'1.10.3.csv').open()):
    scenario=row['scenario']
    d=Path('runs')/scenario/row['id']
    def load(name):
        p=d/(name+'.json')
        return json.loads(p.read_text(encoding='utf8')) if p.is_file() else {}
    bind=load('bind')
    rec=load('reconstruct')
    features=[load(t) for t in ('features','revised')]
    cmp=rec.get('comparison',{})
    log=cmp.get('audit113',[])
    timings=rec.get('timings_ms',{})
    def seconds(k):
        return round(timings[k]/1000,7) if k in timings else ''
    def codes(values):
        return '|'.join(sorted(set(values)))
    hits=[(v.get('pattern') or {}).get('code') for v in features if v.get('proposed')]
    wall=[w for v in features for w in (v.get('wall') or {}).get('issues',[])]
    proposed=load('assess').get('feature_review',{})
    variants=cmp.get('view_checks',[])
    rows.append(dict(scenario=scenario,id=row['id'],accepted=len(bind.get('accepted',[])),
        linked=len(bind.get('links',[])),pending=len(bind.get('review',[])),
        link_ids=codes(x['label_id'] for x in bind.get('links',[])),
        patterns=codes(hits),wall_checks=sum(len((x.get('wall') or {}).get('checks',[])) for x in features),
        wall_issues=codes(x['code'] for x in wall),final_blocks=codes(proposed.get('blockers',[])),
        preserved=sum(x['reason']=='SUPPORTED_FEATURE_LOST' for x in log)+sum('SUPPORTED_FEATURE_LOST' in v.get('blockers',[]) for v in features),
        compared=len(variants) if len(variants)>1 else 0,
        dominated=sum(x['reason']=='MULTIVIEW_DOMINATED' for x in log),
        reprojection_s=seconds('reproject_all'),guard_s=seconds('guard'),selection113_s=seconds('selection113')))
with (dest/'1.10.3-events.csv').open('w',newline='',encoding='utf8') as f:
    w=csv.DictWriter(f,fieldnames=rows[0],lineterminator='\n')
    w.writeheader()
    w.writerows(rows)
for name in dict.fromkeys(x['scenario'] for x in rows):
    part=[x for x in rows if x['scenario']==name]
    print(name,*(sum(int(bool(x[k])) for x in part) for k in ('linked','patterns','wall_issues','preserved','compared','dominated')))
