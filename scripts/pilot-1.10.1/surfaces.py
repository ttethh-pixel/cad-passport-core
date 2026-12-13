"""Count internal cylindrical surfaces. This is not a feature or through-hole count."""
from pathlib import Path
import csv,json,os
from solid import make,cq
from OCP.BRepAdaptor import BRepAdaptor_Surface
def read(path):return json.loads(path.read_text())
def inside(shape):
 items={}
 for f in shape.Faces():
  if f.geomType()!='CYLINDER':continue
  surf=BRepAdaptor_Surface(f.wrapped)
  u=(surf.FirstUParameter()+surf.LastUParameter())/2
  v=(surf.FirstVParameter()+surf.LastVParameter())/2
  c=surf.Cylinder()
  p=cq.Vector(surf.Value(u,v));direction=cq.Vector(c.Axis().Direction())
  d=p-cq.Vector(c.Location())
  if (d-direction.multiply(d.dot(direction))).dot(f.normalAt(p))<0:
   # STEP may split a cylinder at its seam. Collapse pieces lying on
   # the same infinite cylinder, including disjoint spans on one axis.
   axis=direction.toTuple()
   if next(x for x in axis if abs(x)>1e-6)<0:direction=direction.multiply(-1)
   o=cq.Vector(c.Location())
   closest=o-direction.multiply(o.dot(direction))
   key=tuple(round(x,5) for x in (*direction.toTuple(),*closest.toTuple(),c.Radius()))
   items[key]=round(c.Radius()*2,3)
 return sorted(items.values())
path=Path(os.environ.get('CAD_PACKAGES','CAD-Packages'))
rows=[]
for r in csv.DictReader(open('results/1.10.1.csv')):
 i=r['id'];d=Path('runs')/r['scenario']/i
 target=cq.importers.importStep(str(path/i/'reference.step')).val()
 ref=inside(target)
 use=read(d/'result.json')['stage']=='review'
 counts={'reference':len(ref),'reference_diameters':ref}
 for k,key in [('initial','assess'),('final','selection' if use else 'assess')]:
  if int(r['initial_body' if k=='initial' else 'body']):
   z=inside(make(read(d/(key+'.json'))['plan']['steps']))
   counts[k]=len(z);counts[k+'_diameters']=z
  else:counts[k]=counts[k+'_diameters']=''
 rows.append(dict(scenario=r['scenario'],id=i,**counts))
with open('results/1.10.1-surfaces.csv','w',newline='') as f:
 w=csv.DictWriter(f,fieldnames=rows[0],lineterminator='\n');w.writeheader();w.writerows(rows)
