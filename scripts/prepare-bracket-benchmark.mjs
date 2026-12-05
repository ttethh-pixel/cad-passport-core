import {readFile, readdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {planBracket} from '../mcp/bracket-plan.mjs';
import {previewWorkflowCandidate,saveWorkflowCandidate} from '../mcp/workflows.mjs';

async function prepare(directory, bridge) {
  const {dimensions:d}=JSON.parse(await readFile(new URL('../docs/DRAWING-BRACKET-PLAN.json',import.meta.url)));
  const version=2, inputSchema={type:'object',additionalProperties:false,properties:{}};
  const {steps}=planBracket(d);
  const name='reference_bracket',title='Кронштейн по чертежу 117 × 88 × 80 мм';
  const root=path.join(directory,'profile','TflexAssistant','recipes');
  const deps=[bridge,...(await readdir('mcp')).filter(n=>/\.(?:mjs|js)$/.test(n)).sort().map(n=>path.resolve('mcp',n))];
  const candidate=await saveWorkflowCandidate({name,title,version,inputSchema,steps},root,deps);
  const preview=await previewWorkflowCandidate(name,{},root);
  if(JSON.stringify(preview.steps)!==JSON.stringify(steps))throw Error('Unexpected workflow preview');
  await writeFile(path.join(directory,'workflow.json'),JSON.stringify({name,title,steps,source_sha256:candidate.source_sha256,
    dependency_digest:candidate.dependency_digest},null,2),{flag:'wx'});
  console.log(JSON.stringify({name,steps:steps.length,source_sha256:candidate.source_sha256}));
}

const [directory,bridge]=process.argv.slice(2);
try {
  if(!directory||!bridge)throw Error('Expected run directory and absolute installed bridge DLL');
  await prepare(path.resolve(directory),path.resolve(bridge));
} catch(error) {
  console.error(JSON.stringify({status:'failed',message:error.message}));
  process.exitCode=1;
}
