"""Offline audit only. Markup is specific to the fixed series, never sent to MCP."""
import csv,json,hashlib
from pathlib import Path
from panel import cases,ids
def load(p):return json.loads(p.read_text(encoding='utf8'))
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def number(a):
 v=a.get('value')
 if isinstance(v,bool):return
 try:return float(str(v).replace(',','.'))*{'cm':10,'in':25.4,'mm':1,'мм':1,'см':10,'дюйм':25.4}[a.get('unit')]
 except (ValueError,KeyError,TypeError):return
def crop(d,label_id):
 pos=[t['label_id'] for t in load(d/'sheet.json')['reading_tasks']].index(label_id)
 return d/('labels_first'+str(pos or '')+'.png')
out=[]
markup=Path(__file__).with_name('label-review.csv')
if not markup.is_file():raise SystemExit('No label markup available')
for row in csv.DictReader(markup.open(encoding='utf8')):
 assert int(row['id']) in ids[:8]
 i=row['id'];k=row['label_id'];ref=Path('runs/control')/i
 if not (ref/'result.json').exists():continue
 h=digest(crop(ref,k))
 for tag in cases:
  d=Path('runs')/tag/i
  if not (d/'result.json').exists():continue
  present=any(t['label_id']==k for t in load(d/'sheet.json')['reading_tasks'])
  if present:assert h==digest(crop(d,k))
  readings=load(d/'bind.json')['accepted'] if present else []
  chosen=[x for x in readings if isinstance(x,dict) and x.get('label_id')==k]
  value=number(chosen[0]) if len(chosen)==1 else None
  ok=(value is not None and abs(value-float(row['visible_mm']))<.00001) if row['visible_mm'] else None
  out.append(dict(**row,scenario=tag,sha256=h,count=len(chosen),value_mm=value,correct=None if ok is None else int(ok)))
if not out:raise SystemExit('No matching control runs available')
with open('results/1.10.7-labels.csv','w',encoding='utf8',newline='') as f:
 w=csv.DictWriter(f,fieldnames=out[0],lineterminator='\n');w.writeheader();w.writerows(out)
for c in sorted({x['scenario'] for x in out}):
 a=[x for x in out if x['scenario']==c]
 print(c,len(a),sum(x['correct'] or 0 for x in a),'correct',sum(x['count']>1 for x in a),'duplicates')
