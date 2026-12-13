from pathlib import Path
import csv,json,hashlib,sys,os
from panel import ids,cases,independent
from solid import make,cq
from features import features,compare
from functools import lru_cache
root=Path('runs')
packages=Path(os.environ.get('CAD_PACKAGES','CAD-Packages'))
dest=Path('results');dest.mkdir(exist_ok=True)
expected={root/case/str(i)/'result.json' for case in cases for i in ids}
found=set(root.glob('*/*/result.json'))
assert found and found<=expected, ('Unexpected or empty series',found-expected)
if found!=expected and '--partial' not in sys.argv:
 raise SystemExit(f'Missing {len(expected-found)} of {len(expected)} jobs. Use --partial only for diagnostics.')
def read(f):return json.loads(f.read_text(encoding='utf8'))
def digest(f):return hashlib.sha256(f.read_bytes()).hexdigest()
def write(tag,rows):
 with (dest/('1.10.6'+tag+'.csv')).open('w',newline='',encoding='utf8') as f:
  w=csv.DictWriter(f,fieldnames=list(dict.fromkeys(k for row in rows for k in row)),lineterminator='\n')
  w.writeheader();w.writerows(rows)
def bbox(s):
 b=s.BoundingBox()
 return sorted([b.xlen,b.ylen,b.zlen])
@lru_cache(None)
def ref(i):
 f=packages/str(i)/'reference.step'
 s=cq.importers.importStep(str(f)).val()
 assert len(s.Solids())==1 and s.isValid() and s.Volume()>0,i
 return bbox(s),s.Volume(),digest(f),features(s)
def metric(i,p):
 dims,vol,_,_=ref(i)
 z=dict(body=0,bbox=0,within5=0,both=0,volume=0,delta_pct='',noops=0,size_mm='',reason='')
 if not p or not p['steps'] or any(a['code'] in ('COMPILATION','PLAN_SCHEMA') for a in p['issues']):
  z['reason']='no_plan'
  for a in (p or {}).get('issues',[]):
   if a['code']=='COMPILATION':
    z['reason']='axis' if 'AXIAL_SECTION' in str(a['detail']) else 'compile'
  return z
 noops=[]
 try:s=make(p['steps'],noops)
 except Exception as e:
  z['reason']='unsupported' if str(e).startswith('unsupported') else 'invalid'
  print(i,'occ',type(e).__name__,str(e)[:80])
  return z
 v=s.Volume();q=bbox(s);z['elements']=features(s)
 z.update(body=1,bbox=int(all(abs(x-y)<=max(.02,y*.0001) for x,y in zip(q,dims))),within5=int(abs(v-vol)<=.05*vol),volume=int(abs(v-vol)<=max(.01,vol*.0001)),delta_pct=round((v/vol-1)*100,4),noops=len(noops),size_mm='x'.join(str(round(x,4)) for x in q))
 z['both']=z['bbox']*z['within5']
 return z
rows=[];times=[];diag=[];answers=set();jobs=set();models=set();details=[];sources={}
def audit(i,row):
 elements=row.pop('elements',[])
 check=compare(ref(i)[3],elements)
 for k in ('tp','fp','fn','precision','recall','f1','exact'):
  row[k]=int(check[k]) if k=='exact' else round(check[k],6)
 relaxed=compare(ref(i)[3],elements,near=True)
 row['near_tp']=relaxed['tp']
 return dict(elements=elements,**check,near=relaxed)
for case in cases:
 for i in ids:
  d=root/case/str(i)
  if d/'result.json' not in found:continue
  r=read(d/'result.json');t=r['time'];prep=read(d/'prepare.json');s=read(d/'sheet.json')
  assert r['id']==i and r['tag']==case and prep['package_lookup']=='SKIPPED_BY_REQUEST' and not prep.get('cad_package')
  assert r['version']==('1.10.5' if case.startswith('control') else '1.10.6')
  assert r['sha256']==digest(d/'source.png')==digest(packages/str(i)/'source/input.png')==prep['source']['sha256']
  assert sources.setdefault(i,r['sha256'])==r['sha256']
  assert prep['drawing_id'] not in jobs
  jobs.add(prep['drawing_id']);models.add(r['model'])
  fails=0
  for k in [key[6:] for key in t if key.startswith('model_')]:
   if 'model_'+k in t:
    raw=read(d/(k+'-response.json'))
    if 'error' in raw:
     fails+=1;continue
    assert raw['id'] not in answers and raw['model']==r['model'],(i,case,k)
    answers.add(raw['id'])
  group='independent' if independent else 'basic' if i in ids[:3] else 'medium' if i in ids[3:6] else 'challenge' if i in ids[6:8] else 'extension'
  info=dict(scenario=case,version=r['version'],id=i,group=group)
  times.append(dict(**info,**{k+'_s':round(v,5) for k,v in t.items()},mcp_s=round(sum(v for k,v in t.items() if not k.startswith('model_')),5),model_s=round(sum(v for k,v in t.items() if k.startswith('model_')),5),total_s=round(r['total'],5)))
  initial=read(d/'assess.json');sel=read(d/'selection.json') if r['stage']=='review' else initial
  rec=read(d/'reconstruct.json') if (d/'reconstruct.json').exists() else {}
  if sel!=initial:assert not sel['guard']['blocked'] and sel['variant_id'] in rec['comparison']['variant_ids'] and sel['ready_for_construction']==False
  cmp=rec.get('comparison',{})
  summary=r.get('readings',{})
  diag.append(dict(**info,links=len(s['dimensions']['links']),labels=len(s.get('anchors',{}).get('label_ids',[])) if 'labels_first' in t else 0,readings=summary.get('total',0),matched=summary.get('matched',0),conflicts=summary.get('conflicts',0),review=summary.get('review',0),axial=len(s.get('axial',{}).get('hypotheses',[])),proposals=r.get('options',0),retention=len(cmp.get('retention',[])),lost=sum('VERIFY_LOST_MACHINING' in c.get('reasons',[c.get('reason')]) for c in cmp.get('deferred',[])),chosen=r['stage'],origin=r.get('origin','initial')))
  a=metric(i,initial.get('plan'));b=metric(i,sel.get('plan')) if sel!=initial else a
  if r.get('error'):a['reason']=b['reason']=r['error']
  elif initial.get('feature_review',{}).get('blocked'):a['reason']='blocked'
  first=audit(i,a);last=audit(i,b) if a is not b else first
  details.append(dict(**info,reference=ref(i)[3],initial=first,final=last))
  diag[-1].update(server_errors=fails,recovered=r.get('recovered',0),correction=int('model_repair' in t),
   accepted=len(read(d/'bind.json')['accepted']) if 'bind' in t else 0,
   vetoes=sum(c['guard']['blocked'] and bool(c.get('feature_review',{}).get('blocked')) for c in rec.get('candidates',[])))
  rows.append(dict(**info,sha256=r['sha256'],reference_sha256=ref(i)[2],**{'initial_'+k:v for k,v in a.items()},**b))
 assert len(models)<=1
 rr=[r for r in rows if r['scenario']==case]
 if rr:
  print(case,len(rr),[sum(r[k] for r in rr) for k in ['tp','fp','fn','near_tp','exact','body','bbox','within5','both']],[r['tp'] for r in rr])
assert len(jobs)==len(found) and len(set(sources.values()))==len(sources)
print(len(answers),'responses',len(jobs),'jobs')
write('',rows);write('-time',times);write('-diagnostics',diag)
(dest/'1.10.6-features.json').write_text(json.dumps(details,ensure_ascii=False,allow_nan=False,indent=1)+'\n',encoding='utf8')
