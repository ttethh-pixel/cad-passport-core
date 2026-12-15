import assert from 'node:assert/strict';
import {cp, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';
import {pilotEnvironment144} from './settings.mjs';

const [inputs, output]=process.argv.slice(2);
assert(inputs&&output,'Usage: node replay-bindings.mjs <saved pilot root> <new output directory>');
const root=path.resolve(output);
await mkdir(root);
const server=fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url));
const families={
 plate:['continuous-title','8ba3bc27-c6f3-4aaf-9111-026465f9d741',16],
 flange:['ring-continuous','8d938d50-bdba-40b8-bbce-5c81f9f86f8d',21],
 sleeve:['sleeve-continuous-e','b15c48d2-6edb-4404-bcf9-fbe0f2373ee8',18],
};

function bind(body,record,change){
 const [featureId,key]=change.parameter.split('.');
 const param=body.features.find(f=>f.id===featureId).parameters[key];
 const before=structuredClone(param);
 const candidate=record.ocr.candidates.find(c=>c.id===change.id);
 Object.assign(param,{candidate_ids:[candidate.id],source_box:candidate.box,note:candidate.text,value:change.mm});
 if(change.ambiguous)param.candidate_ids.push(change.ambiguous);
 if(change.missing){
  delete param.candidate_ids;
  delete param.source_box;
  delete param.locator;
  param.status='estimated';
 }
 for(const req of body.passport.source_requirements.filter(r=>param.requirement_ids.includes(r.id)))req.box=candidate.box;
 const step=body.passport.steps.find(s=>s.feature_ids.includes(featureId));
 const op=JSON.parse(step.operation);
 let slot=op;
 for(const idx of change.slot.slice(0,-1))slot=slot[idx];
 slot[change.slot.at(-1)]=candidate.id;
 step.operation=JSON.stringify(op);
 return {original:{candidate_ids:before.candidate_ids,mm:before.value},given:{candidate_ids:param.candidate_ids??[],mm:param.value}};
}

const cases=[
 ...Object.keys(families).map(family=>({name:family+'-control',family,ready:true})),
 {name:'shoulder-as-total',family:'sleeve',parameter:'f1.point_3_0',id:'m5',mm:9,slot:[1,3,0],reason:'AXIAL_STATION_SUPPORT_MISMATCH'},
 {name:'y-span-as-x',family:'plate',parameter:'f2.cx_1_0',id:'m6',mm:54,slot:[2,2,1],reason:'CENTRE_AXIS_OR_DATUM_MISMATCH'},
 {name:'other-hole-diameter',family:'flange',parameter:'f1.inner',id:'m30',mm:8,slot:[2],reason:'RING_OR_PATTERN_SUPPORT_MISMATCH'},
 {name:'equal-value-other-support',family:'plate',parameter:'f2.cx_1_0',id:'m_equal_probe',mm:84,slot:[2,2,1],reason:'CENTRE_AXIS_OR_DATUM_MISMATCH',
  // The original plate has no second 84 mm label. Inject a competing
  // saved reading with 84 mm and the other-axis anchor frame into this copy.
  simulated:{nominal:'m1',otherSupport:'m6'}},
 {name:'ambiguous-source',family:'plate',parameter:'f2.cx_1_0',id:'m1',mm:84,slot:[2,2,1],ambiguous:'m6',reason:'AMBIGUOUS_SOURCE'},
 {name:'missing-source',family:'plate',parameter:'f2.cx_1_0',id:'m1',mm:84,slot:[2,2,1],missing:true,reason:'CENTRE_AXIS_OR_DATUM_MISMATCH'},
];
const results=[];
for(const task of cases){
 const [run,drawing_id,originalRevision]=families[task.family];
 const data=path.join(root,task.name,'data');
 await cp(path.join(inputs,'passport144-'+run,'data'),data,{recursive:true,errorOnExist:true,force:false});
 const file=path.join(data,'drawing-passports',drawing_id,'revision-'+originalRevision+'.json');
 const record=JSON.parse(await readFile(file,'utf8'));
 let revision=originalRevision;
 if(task.simulated){
  const nominal=record.ocr.candidates.find(c=>c.id===task.simulated.nominal);
  const support=record.ocr.candidates.find(c=>c.id===task.simulated.otherSupport);
  record.ocr.candidates.push({...nominal,id:task.id,box:support.box});
  record.body.candidate_ids.push(task.id);
  await writeFile(file,JSON.stringify(record,null,2)+'\n');
 }
 const c=new McpClient(server,{args:['--dsh-vision'],env:pilotEnvironment144(data)});
 const summary={name:task.name,source_sha256:record.source.sha256,drawing_id,expected_ready:task.ready===true,
  ...(task.simulated&&{simulated_source:task.simulated})};
 try{
  await c.initialize();
  if(task.parameter){
   summary.change={parameter:task.parameter,...bind(record.body,record,task)};
   const saved=await c.tool('tflex_save_drawing_passport',{...record.body,drawing_id,expected_revision:revision});
   assert.equal(saved.revision,revision+1);
   revision=saved.revision;
  }
  const verify=await c.tool('tflex_verify_passport',{drawing_id,revision});
  const next=await c.tool('tflex_next_analysis_step',{drawing_id,revision});
  Object.assign(summary,{revision,ready:verify.ready_for_construction,compilation_accepted:verify.compilation?.accepted,
   next:next.next,next_ready:next.ready_for_construction,issues:verify.issues,
   cutter_centers_mm:verify.compilation?.steps?.filter(step=>step.id==='create_cylinder').map(step=>step.args.center_mm)});
  await writeFile(path.join(root,task.name,'result.json'),JSON.stringify(summary,null,2)+'\n');
  assert.equal(summary.ready,summary.expected_ready,task.name);
  assert.equal(summary.next_ready,summary.expected_ready,task.name);
  if(task.reason)assert(summary.issues.some(i=>i.code==='DIMENSION_BINDING'&&i.parameter===task.parameter&&i.reason===task.reason),task.name);
  results.push(summary);
  console.log(task.name,summary.ready,summary.next);
 }finally{c.close();}
}
await writeFile(path.join(root,'summary.json'),JSON.stringify(results,null,2)+'\n');
