import cadquery as cq
def make(steps,noops=None):
 assert 0<len(steps)<=64
 obj={}
 for op in steps:
  a=op['args'];name=op['id']
  def ref(k):return obj[a[k+'_ref']['$step']]
  def length(x):
   assert 0.0001<x<50000
   return x
  if name=='create_block':
   r=cq.Workplane().box(*[length(a[x+'_mm']) for x in 'xyz']).val().translate(tuple(a['center_mm']))
  elif name=='create_cylinder':
   h=length(a['height_mm']);v=cq.Vector(*dict(X=(1,0,0),Y=(0,1,0),Z=(0,0,1))[a['axis']])
   r=cq.Solid.makeCylinder(length(a['diameter_mm'])/2,h,cq.Vector(*a['center_mm'])-v.multiply(h/2),v)
  elif name=='boolean':
   x,y=ref('target'),ref('tool')
   if a['type']=='Subtract':r=x.cut(y)
   elif a['type'] in ('Add','Unite','Union'):r=x.fuse(y)
   else:raise ValueError(a['type'])
   if noops is not None and abs(x.Volume()-r.Volume())<1e-7:noops.append(op['key'])
  elif name=='create_polygon_profile':
   assert a['plane']=='Top';r=[tuple(p) for p in a['points_mm']];assert 3<=len(r)<=80
  elif name=='extrude':
   pts=ref('profile')
   r=cq.Workplane('XY',origin=(0,0,a['start_mm'])).polyline(pts).close().extrude(length(a['depth_mm'])).val()
  else:raise ValueError('unsupported '+name)
  obj[op['key']]=r
 assert r.isValid() and len(r.Solids())==1 and r.Volume()>0
 return r.Solids()[0]
