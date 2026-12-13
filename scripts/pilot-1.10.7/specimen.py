"""Offline audit of an additional drawing without a reference solid. Never used by run.mjs."""
import csv,json,hashlib,statistics
from pathlib import Path
from solid import make,cq
from features import features
from panel import cases
root=Path('specimen/runs')
out=Path('results')
out.mkdir(exist_ok=True)
def read(f):return json.loads(f.read_bytes())
def eq(x,y):return abs(x-y)<=max(.02,.0001*y)
seen=set()
answer_ids=set()
sha='b9c7d885ea709b26ec53b1c468b922029a2067a667cb1a883d8fd2ba1c125e2f'
rows=[]
for scenario in cases:
 d=root/scenario/'3001'
 result=read(d/'result.json')
 prep=read(d/'prepare.json')
 assert result['id']==3001 and result['tag']==scenario and result['version']==('1.10.6' if scenario.startswith('control') else '1.10.7')
 assert sha==result['sha256']==prep['source']['sha256']==hashlib.sha256((d/'source.jpg').read_bytes()).hexdigest()
 assert prep['package_lookup']=='SKIPPED_BY_REQUEST' and not prep.get('cad_package') and prep['drawing_id'] not in seen
 seen.add(prep['drawing_id'])
 for f in d.glob('*-response.json'):
  ans=read(f)
  if 'id' in ans:
   assert ans['id'] not in answer_ids
   answer_ids.add(ans['id'])
 t=result['time']
 draft=read(d/'draft.json') if (d/'draft.json').exists() else {}
 pick=read(d/('selection.json' if result['stage']=='review' else 'assess.json'))
 assert not pick.get('ready_for_construction') and not pick.get('guard',{}).get('blocked')
 plan=pick.get('plan') or {}
 row=dict(scenario=scenario,version=result['version'],id=3001,views=len(read(d/'sheet.json')['material']['views']),
  draft_size=json.dumps(draft.get('size_mm'),ensure_ascii=False),body=0,bbox='',bbox_match=0,hole_count=0,axis12=0,reason='no_plan',
  mcp_s=round(sum(v for k,v in t.items() if not k.startswith('model_')),3),model_s=round(sum(v for k,v in t.items() if k.startswith('model_')),3),total_s=round(result['total'],3),
  **{k+'_s':round(v,4) for k,v in t.items()})
 if plan.get('steps') and not any(i['code'] in ('COMPILATION','PLAN_SCHEMA') for i in plan['issues']):
  try:
   body=make(plan['steps'])
   b=body.BoundingBox()
   size=[b.xlen,b.ylen,b.zlen]
   row.update(body=1,bbox=' × '.join(str(round(z,3)) for z in size),bbox_match=int(all(eq(a,b) for a,b in zip(sorted(size),[60,70,120]))),reason='')
   # Both planar orientations, one common basis for all four holes.
   options=[]
   for j,k in ((0,1),(1,0)):
    hits=set()
    axis=False
    for f in features(body):
     if f['kind']!='through' or f['axis']!='Z':continue
     p=f['center_mm']
     x,y=p[j],p[k]
     if eq(f['diameter_mm'],10) and eq(abs(x),50) and eq(abs(y),20) and eq(f['depth_mm'],20):hits.add((x>0,y>0))
     if eq(f['diameter_mm'],12) and eq(x,0) and eq(y,0):axis=True
    options.append((len(hits),int(axis)))
   row['hole_count'],row['axis12']=max(options)
  except Exception as e:row['reason']=type(e).__name__
 elif result.get('error'):row['reason']=result['error']
 elif isinstance(pick.get('error'),dict):row['reason']=pick['error'].get('code','failed')
 rows.append(row)
with (out/'1.10.7-3001.csv').open('w',encoding='utf8',newline='') as f:
 w=csv.DictWriter(f,fieldnames=list(dict.fromkeys(k for r in rows for k in r)),lineterminator='\n')
 w.writeheader();w.writerows(rows)
print(len(seen),'jobs',len(answer_ids),'response ids')
for r in rows:print(*list(r.values())[:13])
