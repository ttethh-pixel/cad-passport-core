"""Independent raster check, without reference geometry or OCR.
Fit a circle to the ends of horizontal and vertical chords, excluding
central axes and tangent neighbourhoods. Inspect the two predicted extrema.
"""
import csv
import hashlib
import json
import sys
from pathlib import Path
from PIL import Image
import numpy as np

root=Path(sys.argv[1])
ids=Path(sys.argv[2]).read_text(encoding='ascii').splitlines()
jobs=list(map(json.loads,(root/'jobs.jsonl').read_text(encoding='utf8').splitlines()))
assert len(jobs)==len(ids)==len({j['sha'] for j in jobs})
assert len(set(ids))==len(ids)
panel=json.loads((Path(__file__).parent.parent/'pilot-1.10.8/regions.json').read_text(encoding='utf8'))
assert not {j['sha'] for j in jobs}.intersection(r['sha256'] for r in panel)
out=csv.writer(sys.stdout,lineterminator='\n')
out.writerow('id sha256 total_s label kind axis diameter_px chords inliers p90_px endpoint_error_px status'.split())

def fit(box,im,link):
    x,y,w,h=box
    img=im[y:y+h,x:x+w]
    pts=[]
    for vertical,a in enumerate([img,img.T]):
        for k in range(a.shape[0]):
            # Exclude the box rim, the four extremes and both centre lines.
            if not .10<abs((k+.5)/a.shape[0]-.5)<.40:
                continue
            if '--thick' in sys.argv:
                ink=a[k]<96
                line=np.flatnonzero(ink & (np.r_[ink[1:],False] | np.r_[False,ink[:-1]]))
            else:
                line=np.flatnonzero(a[k]<158)
            if len(line)<2:
                continue
            for c in (line[0],line[-1]):
                pts.append((x+k,y+c) if vertical else (x+c,y+k))
    if len(pts)<60:
        return ['']*5+['INSUFFICIENT']
    xy=np.array(pts,dtype=float)
    use=np.ones(len(pts),dtype=bool)
    for _ in range(4):
        m=xy[use]
        matrix=np.c_[2*m,np.ones(len(m))]
        a,b,c=np.linalg.lstsq(matrix,(m*m).sum(axis=1),rcond=None)[0]
        r=np.sqrt(c+a*a+b*b)
        residual=np.abs(np.linalg.norm(xy-[a,b],axis=1)-r)
        use=residual<=max(2.,3*np.median(residual))
    i=np.argmax(np.ptp(link['anchors'],axis=0))
    predicted=np.sort(np.array(link['anchors'])[:,i])
    errors=np.abs(predicted-([a,b][i]+np.array([-r,r])))
    p90=np.percentile(residual,90)
    good=use.mean()>=.90 and p90<=2 and max(errors)<=4
    return [round(2*r,2),len(pts),int(use.sum()),round(float(p90),3),
            round(float(max(errors)),3),'GEOMETRIC_AGREEMENT' if good else 'REVIEW']

seen=set()
for job in jobs:
    index=job['index']
    p=root/str(index)
    orig,=p.glob('source.*')
    assert hashlib.sha256(orig.read_bytes()).hexdigest()==job['sha']
    pre=json.loads((p/'prepare_drawing_passport.json').read_text(encoding='utf8'))
    s=json.loads((p/'interpret_sheet.json').read_text(encoding='utf8'))
    assert pre['drawing_id']==s['drawing_id'] and pre['drawing_id'] not in seen
    assert pre['package_lookup']=='SKIPPED_BY_REQUEST' and not pre.get('cad_package')
    seen.add(pre['drawing_id'])
    v={view['id']:view for view in s['material']['views']}
    selected=[l for l in s['dimensions']['links'] if l.get('ring129') or l.get('apex129')]
    key=[ids[index-1],job['sha'],job['total_s']]
    if not selected:
        out.writerow(key+['']*8+['NO_TRIGGER'])
        continue
    im=np.asarray(Image.open(orig).convert('L'))
    for l in selected:
        if 'ring129' in l:
            out.writerow(key+[l['label_id'],'tangents',l['axis']]+fit(v[l['view_id']]['box'],im,l))
        else:
            out.writerow(key+[l['label_id'],'apex',l['axis']]+['']*5+['NO_INDEPENDENT_REFERENCE'])
