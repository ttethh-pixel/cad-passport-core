"""Fixed offline evaluation panel. Keep the order in sync with run.mjs."""
ids=[1003,1022,1038,1007,1029,1055,2004,2011,1053,2006]
solo=['grid','local','contour','coverage','patch']
cases=['control','control2',*solo,'combined','combined2']

import os,json
from pathlib import Path
independent=os.environ.get('PILOT_INDEPENDENT')=='1'
if independent:
 panel=json.loads(Path(__file__).with_name('independent-panel.json').read_text(encoding='utf8'))['samples']
 ids=[int(x['id']) for x in panel]
 assert len(set(ids))==len(ids)>=10
 cases=['combined','combined2']
