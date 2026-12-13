"""Measure actual interventions separately from changes in generative output."""
import csv,json
from pathlib import Path

dest=Path('results')
rows=[]
for row in csv.DictReader((dest/'1.10.6.csv').open(encoding='utf8')):
    scenario=row['scenario']
    d=Path('runs')/scenario/row['id']
    def load(name):
        p=d/(name+'.json')
        return json.loads(p.read_text(encoding='utf8')) if p.is_file() else {}
    bind=load('bind')
    rec=load('reconstruct')
    features=[load(t) for t in ('features','revised')]
    sheet=load('sheet')
    result=load('result')
    cmp=rec.get('comparison',{})
    log=cmp.get('audit113',[])
    timings=rec.get('timings_ms',{})
    def seconds(k):
        return round(timings[k]/1000,7) if k in timings else ''
    def codes(values):
        return '|'.join(sorted(set(values)))
    hits=[(v.get('pattern') or {}).get('code') for v in features if v.get('proposed') and v.get('pattern')]
    wall=[w for v in features for w in (v.get('wall') or {}).get('issues',[])]
    proposed=load('assess').get('feature_review',{})
    variants=cmp.get('view_checks',[])
    steps=[s for f in features for s in f.get('steps114',[])]
    new=[s for s in steps if s['key'] in ['grid','local','contour']]
    rows.append(dict(new_eval=codes(x['key'] for x in new),new_changes=codes(x['key'] for x in new if x['changed']),
        coverage=int(bool((sheet.get('coverage116') or {}).get('advice'))),
        grid_brief=int(bool(sheet.get('grid_brief116'))),
        patch_task=int(bool(features[0].get('repair_task116'))),
        patch_attempt=int('model_patch' in result['time']),patched=int(bool(result.get('patched'))),
        bands=len(load('bands').get('tasks',[])),join=load('join').get('code',''),anchors=int('model_anchors115' in result['time']),
        changed=codes(x['key'] for x in steps if x['changed']),
        evaluated=codes(x['key'] for x in steps),evidence=codes(x['evidence']['code'] for x in steps if x['evidence']),
        compact=int(any(d.glob('expand_*.json'))),rescue=int(bool(rec.get('recovery114'))),
        rescue_chosen=int(bool(rec.get('recovery114')) and result['stage']=='review'),
        scenario=scenario,id=row['id'],accepted=len(bind.get('accepted',[])),
        linked=len(bind.get('links',[])),pending=len(bind.get('review',[])),
        link_ids=codes(x['label_id'] for x in bind.get('links',[])),
        patterns=codes(hits),wall_checks=sum(len((x.get('wall') or {}).get('checks',[])) for x in features),
        wall_issues=codes(x['code'] for x in wall),final_blocks=codes(proposed.get('blockers',[])),
        preserved=sum(x['reason']=='SUPPORTED_FEATURE_LOST' for x in log)+sum('SUPPORTED_FEATURE_LOST' in v.get('blockers',[]) for v in features),
        compared=len(variants) if len(variants)>1 else 0,
        dominated=sum(x['reason']=='MULTIVIEW_DOMINATED' for x in log),
        reprojection_s=seconds('reproject_all'),guard_s=seconds('guard'),selection113_s=seconds('selection113')))
with (dest/'1.10.6-events.csv').open('w',newline='',encoding='utf8') as f:
    w=csv.DictWriter(f,fieldnames=rows[0],lineterminator='\n')
    w.writeheader()
    w.writerows(rows)
for name in dict.fromkeys(x['scenario'] for x in rows):
    part=[x for x in rows if x['scenario']==name]
    print(name,*(sum(int(bool(x[k])) for x in part) for k in ('new_eval','new_changes','coverage','grid_brief','patch_task','patch_attempt','patched')))
