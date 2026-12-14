// Separate switches allow isolating one change before the combined candidate.
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const [mode,out,...images]=process.argv.slice(2);
if(!['supports','bores','features','reading','combined'].includes(mode)||!out||!images.length) {
  throw Error('node run143.mjs supports|bores|features|reading|combined new_directory image ...');
}
const kit=fileURLToPath(new URL('../../',import.meta.url));
const env={...process.env,TFLEX_PILOT_CROPS:'1'};
for(const key of Object.keys(env))if(/^TFLEX_(STUDY_\d+|OFFLINE_.*)$/i.test(key))delete env[key];
for(let n=118;n<=141;n++)env['TFLEX_STUDY_'+n]=({120:'conflict',121:'joint',124:'guarded',128:'guarded'})[n]??'combined';
env.TFLEX_STUDY_143=mode;
const child=spawnSync(process.execPath,[path.join(kit,'scripts/mcp-only.mjs'),kit,out,...images],
  {env,stdio:'inherit',windowsHide:true});
if(child.error)throw child.error;
process.exitCode=child.status??1;
