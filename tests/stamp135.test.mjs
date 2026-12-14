import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {verify,inputKey} from '../scripts/pilot-120/stamp135.mjs';

test('reject changes to observations, source identity, runtime or upstream settings before replay',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pilot-input-'));
 const files=['interpret_sheet.json','detect_labels.json'].map(f=>path.join(dir,f));
 t.after(()=>{for(const f of files)fs.unlinkSync(f);fs.rmdirSync(dir)});
 for(const f of files)fs.writeFileSync(f,'{}');
 const stamp={node:'v1',mcp:'releaseA',schema:1};
 const job={sha:'image',study:'',study133:'combined',study134:'combined',study135:'',version:'version'};
 job.input135=inputKey(stamp,job,dir);
 verify(stamp,job,dir,'');
 for(const patch of [{study135:'edge'},{study133:'other'},{sha:'other'},{version:'next'},{input135:null}])
  assert.throws(()=>verify(stamp,{...job,...patch},dir,''));
 for(const patch of [{node:'v2'},{mcp:'releaseB'},{schema:2}])
  assert.throws(()=>verify({...stamp,...patch},job,dir,''));
 for(const f of files){
  fs.writeFileSync(f,'[]');
  assert.throws(()=>verify(stamp,job,dir,''));
  fs.writeFileSync(f,'{}');
 }
});
