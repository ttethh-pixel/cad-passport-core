from collections import Counter
from pathlib import Path
import json,csv
p=Path('results')
a=json.loads((p/'1.10.6-features.json').read_text(encoding='utf8'))
stats=[]
for row in a:
 d=row['final']
 ref=row['reference'];pred=d['elements']
 nr=Counter(x['kind'] for x in ref)
 np=Counter(x['kind'] for x in pred)
 hits=Counter(ref[i]['kind'] for i,j in d['matches'])
 close=Counter(ref[i]['kind'] for i,j in d['near']['matches'])
 assert d['tp']==sum(hits.values()) and sum(nr.values())==d['fn']+d['tp']
 assert d['near']['tp']>=d['tp']
 for k in sorted(nr.keys()|np.keys()):
  stats.append(dict(id=row['id'],scenario=row['scenario'],kind=k,reference=nr[k],proposed=np[k],tp=hits[k],fp=np[k]-hits[k],fn=nr[k]-hits[k],near_tp=close[k]))
with (p/'1.10.6-kinds.csv').open('w',newline='',encoding='utf8') as f:
 w=csv.DictWriter(f,fieldnames=stats[0],lineterminator='\n');w.writeheader();w.writerows(stats)
for kind in sorted({x['kind'] for x in stats}):
 print(kind,[(c,*[sum(v[k] for v in stats if v['kind']==kind and v['scenario'] in [c,c+'2']) for k in ['reference','tp','near_tp']]) for c in ['control','combined']])
