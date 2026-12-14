// Start a clean MCP-only run on any image list. No panel, previous answers
// or evaluation data are loaded. The output directory must be new.
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
const [mode,out,...images]=process.argv.slice(2);
if(!['baseline','pdf','arrows','edge','review','combined'].includes(mode)||!out||!images.length)
 throw Error('node run135.mjs baseline|pdf|arrows|edge|review|combined new_directory image ...');
const kit=fileURLToPath(new URL('../../',import.meta.url));
const env={...process.env,TFLEX_PILOT_CROPS:'1',TFLEX_STAMP_135:'1'};
for(const k of Object.keys(env))if(/^TFLEX_(STUDY_\d+|OFFLINE_.*)$/i.test(k))delete env[k];
const modes=['','combined','combined','conflict','joint','combined','combined','guarded','combined',
 'combined','combined','guarded','combined','combined','combined','combined','combined','combined',mode==='baseline'?'':mode];
modes.forEach((value,i)=>{env['TFLEX_STUDY_'+(i+117)]=value});
const child=spawnSync(process.execPath,[path.join(kit,'scripts/mcp-only.mjs'),kit,out,...images],
 {env,stdio:'inherit',windowsHide:true});
if(child.error)throw child.error;
process.exitCode=child.status??1;
