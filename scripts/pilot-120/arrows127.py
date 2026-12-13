"""Offline oracle only. Sample actual endpoints and displaced controls, never feed to MCP."""
import json
import csv
import sys
import hashlib
from pathlib import Path
from PIL import Image

here = Path(__file__).resolve().parent
truth = json.loads((here / 'bindings.json').read_text(encoding='utf8'))
panel = json.loads((here.parent / 'pilot-1.10.8/regions.json').read_text(encoding='utf8'))
directory = Path(sys.argv[1])
out = csv.writer(sys.stdout, lineterminator='\n')
out.writerow(['id','n','span_px','outside','shift_minus','shift_plus','unresolved_px'])

def opposing(im, ends, shift):
    (x,y),(xx,yy) = ends
    vertical = abs(xx-x)<abs(yy-y)
    a,b = sorted([y,yy] if vertical else [x,xx])
    line = round((x+xx if vertical else y+yy)/2)+shift
    def black(u,v):
        p,q = (v,u) if vertical else (u,v)
        return 0<=p<im.width and 0<=q<im.height and im.getpixel((p,q))<192
    def taper(u,step,v):
        def thickness(t):
            return sum(black(u+t*step,v+h) for h in range(-5,6))
        for length in (6,9,12,15,18,21):
            if not all(black(u+k*step,v) for k in range(2,length)): continue
            head = thickness(length-1)
            if head>=4 and head>=thickness(2)+2 and head>=thickness(length+2)+2:
                return True
        return False
    return int(any(taper(a,-1,v) and taper(b,1,v) for v in range(line-2,line+3)))

for line in (directory/'jobs.jsonl').read_text(encoding='utf8').splitlines():
    job=json.loads(line)
    file,=(directory/str(job['index'])).glob('source.*')
    assert hashlib.sha256(file.read_bytes()).hexdigest()==job['sha']
    ref=next(r for r in panel if r['sha256']==job['sha'])
    key=str(ref['id'])
    im=Image.open(file).convert('L')
    for item in truth[key]:
        if item.get('diameter'): continue
        ends=item['ends']
        span=max(abs(a-b) for a,b in zip(*ends))
        if span>32: continue
        out.writerow([key,item['n'],span,*(opposing(im,ends,t) for t in (0,-12,12)),int(span<=2)])
