from pathlib import Path
import json, hashlib
import numpy as np

from OCP.gp import gp_Ax2,gp_Ax1,gp_Dir,gp_Pnt,gp_Vec,gp_Trsf
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.TopAbs import TopAbs_FACE,TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
def save(name,d):
 p=out/name
 p.write_text(json.dumps(d,indent=2,ensure_ascii=False,allow_nan=False)+'\n',encoding='utf8')
 return hashlib.sha256(p.read_bytes()).hexdigest()
def count(s,typ):
 i=TopExp_Explorer(s,typ)
 while i.More():
  yield i.Current();i.Next()
def vol(s):
 g=GProp_GProps();BRepGProp.VolumeProperties_s(s,g,1e-9)
 return g.Mass()
from OCP.GeomAPI import GeomAPI_Interpolate
from OCP.collections import HArray1_gp_Pnt as TColgp_HArray1OfPnt
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge,BRepBuilderAPI_MakeWire,BRepBuilderAPI_MakeFace
from OCP.BRepOffsetAPI import BRepOffsetAPI_MakePipeShell
from OCP.gp import gp_Circ,gp_Pln
from OCP.BRepPrimAPI import BRepPrimAPI_MakeHalfSpace
from OCP.BRepAlgoAPI import BRepAlgoAPI_Common
from OCP.BRepBndLib import BRepBndLib
from OCP.Bnd import Bnd_Box
out=Path(__file__).resolve().parents[1]/'passports/spring'
doc=json.loads((out/'passport.json').read_text('utf8'))
assert hashlib.sha256((out/'centerline.csv').read_bytes()).hexdigest()==doc['centerline']['sha256']
p=np.loadtxt(out/'centerline.csv',delimiter=',',skiprows=1)[:,1:]
arr=TColgp_HArray1OfPnt(1,len(p))
for i,x in enumerate(p):arr.SetValue(i+1,gp_Pnt(*x))
fit=GeomAPI_Interpolate(arr,False,1e-7);fit.Perform();c=fit.Curve()
def wire(v):return BRepBuilderAPI_MakeWire(BRepBuilderAPI_MakeEdge(v).Edge()).Wire()
circ=gp_Circ(gp_Ax2(gp_Pnt(*p[0]),gp_Dir(c.DN(c.FirstParameter(),1))),3)
pipe=BRepOffsetAPI_MakePipeShell(wire(c))
pipe.SetMaxSegments(1000);pipe.SetTolerance(.0001,.0001,.0001)
pipe.Add(wire(circ));pipe.Build();assert pipe.MakeSolid()
sh=pipe.Shape()
for q in doc['centerline']['trim_planes']:
 face=BRepBuilderAPI_MakeFace(gp_Pln(gp_Pnt(*q['point_mm']),gp_Dir(*q['normal']))).Face()
 half=BRepPrimAPI_MakeHalfSpace(face,gp_Pnt(*q['keep_point_mm'])).Solid()
 sh=BRepAlgoAPI_Common(sh,half).Shape()
box=Bnd_Box();BRepBndLib.AddOptimal_s(sh,box,False,False)
v=vol(sh)
print(BRepCheck_Analyzer(sh).IsValid(),len(list(count(sh,TopAbs_SOLID))),v,box.CornerMin().Coord(),box.CornerMax().Coord())

assert BRepCheck_Analyzer(sh).IsValid() and len(list(count(sh,TopAbs_SOLID))) == 1
assert abs(v-doc["checks"]["independent_replay"]["volume_mm3"]) < 0.01
