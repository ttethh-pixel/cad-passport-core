import {readFile, readdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {planBracket} from '../mcp/bracket-plan.mjs';
import {passportRecipes,projectBracketSteps} from '../mcp/passport-recipe-definitions.mjs';
import {bracketPassportModules} from '../mcp/recipes.mjs';
import {previewWorkflowCandidate,saveWorkflowCandidate} from '../mcp/workflows.mjs';

async function prepare(directory, bridge, parameterized) {
  const {dimensions}=JSON.parse(await readFile(new URL('../docs/DRAWING-BRACKET-PLAN.json',import.meta.url)));
  const plan=planBracket(dimensions);
  const definition=parameterized?passportRecipes.bracket:{
    name:'reference_bracket',title:'Кронштейн по чертежу 117 × 88 × 80 мм',
    inputSchema:{type:'object',additionalProperties:false,properties:{}},steps:plan.steps,
  };
  const {name,title}=definition;
  const args=parameterized?projectBracketSteps(plan).args:{};
  const root=path.join(directory,'profile','TflexAssistant','recipes');
  const modules=parameterized?bracketPassportModules:
    (await readdir('mcp')).filter(n=>/\.(?:mjs|js)$/.test(n)).sort();
  const deps=[bridge,...modules.map(n=>path.resolve('mcp',n))];
  const candidate=await saveWorkflowCandidate(definition,root,deps);
  const preview=await previewWorkflowCandidate(name,args,root);
  if(JSON.stringify(preview.steps)!==JSON.stringify(plan.steps))throw Error('Unexpected workflow preview');
  await writeFile(path.join(directory,'workflow.json'),JSON.stringify({name,title,steps:plan.steps,
    ...(parameterized&&{dimensions,args}),source_sha256:candidate.source_sha256,
    dependency_digest:candidate.dependency_digest},null,2),{flag:'wx'});
  console.log(JSON.stringify({name,steps:plan.steps.length,source_sha256:candidate.source_sha256}));
}

const [directory,bridge,variant,...extra]=process.argv.slice(2);
try {
  if(!directory||!bridge||extra.length||(variant&&variant!=='--parameterized'))
    throw Error('Expected run directory, absolute installed bridge DLL and optional --parameterized');
  await prepare(path.resolve(directory),path.resolve(bridge),variant==='--parameterized');
} catch(error) {
  console.error(JSON.stringify({status:'failed',message:error.message}));
  process.exitCode=1;
}
