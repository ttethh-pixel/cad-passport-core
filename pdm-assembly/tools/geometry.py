"""Generate STEP measurements into a fresh directory outside the search roots."""
import argparse
import math
import json
from pathlib import Path
from pdm import build, scan, digest
from OCP.STEPControl import STEPControl_Reader
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepBndLib import BRepBndLib
from OCP.Bnd import Bnd_Box
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_FACE,TopAbs_SOLID
from OCP.TopoDS import TopoDS
from OCP.BRepAdaptor import BRepAdaptor_Surface
from collections import Counter
def rnd(v):return [round(n,7)+0 for n in v]
def box(s):
 b=Bnd_Box()
 BRepBndLib.AddOptimal_s(s,b,False,False)
 return rnd([*b.CornerMin().Coord(),*b.CornerMax().Coord()])
def objects(s,typ):
 it=TopExp_Explorer(s,typ)
 while it.More():
  yield it.Current()
  it.Next()
def mass(s):
 g=GProp_GProps()
 BRepGProp.VolumeProperties_s(s,g,1e-10)
 return g.Mass(),rnd(g.CentreOfMass().Coord())
def stats(s):
 vol,center=mass(s)
 bounds=box(s)
 data=dict(solids=len(list(objects(s,TopAbs_SOLID))),valid=BRepCheck_Analyzer(s).IsValid(),bounds=bounds,size_mm=rnd(v-u for u,v in zip(bounds,bounds[3:])),volume_mm3=round(vol,7),center_mm=center,surfaces=Counter(),cylinders=[],cones=[])
 for i,f in enumerate(objects(s,TopAbs_FACE),1):
  surf=BRepAdaptor_Surface(TopoDS.Face(f))
  typ=surf.GetType().name.split('_')[-1]
  data['surfaces'][typ]+=1
  if typ not in ['Cylinder','Cone']:continue
  item=getattr(surf,typ)()
  record=dict(face=i,axis=rnd(item.Axis().Direction().Coord()),origin=rnd(item.Location().Coord()),bounds=box(f))
  if typ=='Cylinder':data['cylinders'].append(dict(**record,diameter=2*item.Radius()))
  else:data['cones'].append(dict(**record,reference_diameter_mm=2*item.RefRadius(),semi_angle_deg=round(math.degrees(item.SemiAngle()),8)))
 return data

def cards(root, output):
    if output.resolve().is_relative_to((root / "Проекты").resolve()) or output.resolve().is_relative_to((root / "Архив").resolve()):
        raise ValueError(output)
    snapshot = build(scan(root))
    output.mkdir(parents=True, exist_ok=False)
    for product in snapshot['products']:
        for row in product['items']:
            if len(row['step']) != 1:
                continue
            step = row['step'][0]
            r = STEPControl_Reader()
            r.ReadFile(str(root / step))
            if not r.TransferRoots():
                raise ValueError(step)
            geom = stats(r.OneShape())
            if digest(root / step) != snapshot['files'][step]:
                raise ValueError('Changed STEP: '+step)
            geom['step_sha256'] = snapshot['files'][step]
            source = row['native'] + row['step'] + row['sheets']
            record = dict(lib='PDM', product=product['product'], code=row['code'],
                          source=row['stem'], step=step, status='measurements_only',
                          sources={p:snapshot['files'][p] for p in source}, geometry=geom)
            folder = output / row['code']
            folder.mkdir()
            (folder/'passport.json').write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding='utf8')
            print(row['code'], geom['valid'], geom['solids'], flush=True)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--root', type=Path, default=Path('D:/PDM'))
    cli.add_argument('--out', type=Path, required=True)
    options = cli.parse_args()
    cards(options.root, options.out)
