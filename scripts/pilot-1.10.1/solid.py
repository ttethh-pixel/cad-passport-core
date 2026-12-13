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
  elif name=='create_cone':
   # T-FLEX puts the larger diameter at base_mm.
   small=a['diameter1_mm'];large=length(a['diameter2_mm'])
   assert 0<=small<large
   r=cq.Solid.makeCone(large/2,small/2,length(a['height_mm']),cq.Vector(*a['base_mm']))
  elif name=='transform_operation':
   if a['rotation_deg']!=[180,0,0]:raise ValueError('unsupported rotation')
   r=ref('target').rotate((0,0,0),(1,0,0),180).translate(tuple(a['translation_mm']))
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
