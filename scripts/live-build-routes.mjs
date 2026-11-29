#!/usr/bin/env node
/** Acceptance for route selection, read-only plan checks, and native CAD geometry. */
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../tests/mcp-client.mjs';
import {launchOwned} from './coverage-runner.mjs';
import {cadProcesses,stopEmptyOwned} from './run-owned-missing-packages.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const [, , output, executable, ...caseIds]=process.argv;
if(!output||!path.isAbsolute(executable||'')||!executable.toLowerCase().endsWith('.exe'))
  throw Error('Usage: node scripts/live-build-routes.mjs <new-report-directory> <absolute-TFlexCad.exe> [case-id ...]');
const folder=path.resolve(output);
assert.equal((await cadProcesses()).length,0,'Close existing CAD instances before this owned-process test');
await mkdir(folder);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const selected=key=>({$step:key});
const face=(surface_type,min_mm,max_mm)=>({kind:'face',target:selected('final'),surface_type,bounds:{min_mm,max_mm,tolerance_mm:.002}});
const cylinder=(diameter_mm,height_mm,center_mm)=>({diameter_mm,height_mm,center_mm,axis:'Z'});
const block=(x_mm,y_mm,z_mm,center_mm)=>({x_mm,y_mm,z_mm,center_mm});
const step=(key,id,args)=>({key,id,args});
const cut=(target_ref,tool_ref)=>({target_ref,tool_ref,type:'Subtract'});
const cases=[
  {
    id:'external_axial_groove',
    stage:{query:'Наружная кольцевая проточка вдоль оси Z',params:{
      stock_diameter_mm:100,groove_diameter_mm:82,axial_start_mm:-4,axial_end_mm:2,transverse_center_mm:[0,0]}},
    base:step('base','create_cylinder',cylinder(100,24,[0,0,0])),
    steps:(base,tools)=>[
      step('outer','create_cylinder',tools.outer),step('core','create_cylinder',tools.core),
      step('ring','boolean',cut(selected('outer'),selected('core'))),
      step('final','boolean',cut(base,selected('ring'))),
    ],
    volume:Math.PI*(2500*24-(2500-1681)*6),min:[-50,-50,-12],max:[50,50,12],
    faces:[face('CylinderSurface',[-41,-41,-4],[41,41,2])],
  },
  {
    id:'internal_axial_groove',
    stage:{query:'Внутренняя кольцевая проточка вдоль оси Z',params:{
      groove_diameter_mm:82,axial_start_mm:-1,axial_end_mm:3,transverse_center_mm:[0,0]}},
    base:step('base','create_cylinder',cylinder(100,24,[0,0,0])),
    prepare:base=>step('bored','hole',{target_ref:base,diameter_mm:40,axis:'Z',mode:'through'}),
    steps:(base,tools)=>[
      step('cutter','create_cylinder',tools.cutter),
      step('final','boolean',cut(base,selected('cutter'))),
    ],
    volume:Math.PI*((2500-400)*24-(1681-400)*4),min:[-50,-50,-12],max:[50,50,12],
    faces:[face('CylinderSurface',[-41,-41,-1],[41,41,3])],
  },
  {
    id:'offset_bore',
    stage:{query:'Смещённое сквозное отверстие Ø2 вдоль оси Z',axis:'Z',params:{diameter_mm:2,height_mm:10,center_mm:[4,0,0]}},
    base:step('base','create_block',block(20,10,8,[0,0,0])),
    steps:base=>[
      step('tool','create_cylinder',cylinder(2,10,[4,0,0])),
      step('final','boolean',cut(base,selected('tool'))),
    ],
    volume:1600-8*Math.PI,min:[-10,-5,-4],max:[10,5,4],
    faces:[face('CylinderSurface',[3,-1,-4],[5,1,4])],
  },
  {
    id:'stepped_bore',
    stage:{query:'Соосная ступенчатая расточка',axis:'Z',params:{diameter_mm:10,counterbore_diameter_mm:20,depth_mm:6}},
    base:step('base','create_cylinder',cylinder(40,20,[0,0,10])),
    steps:base=>[
      step('through','hole',{target_ref:base,diameter_mm:10,axis:'Z',mode:'through'}),
      step('tool','create_cylinder',cylinder(20,7,[0,0,17.5])),
      step('final','boolean',cut(selected('through'),selected('tool'))),
    ],
    volume:(400*20-25*20-(100-25)*6)*Math.PI,min:[-20,-20,0],max:[20,20,20],
    faces:[
      face('CylinderSurface',[-5,-5,0],[5,5,14]),
      face('CylinderSurface',[-10,-10,14],[10,10,20]),
      face('PlaneSurface',[-10,-10,14],[10,10,14]),
    ],
  },
  {
    id:'vertical_triangular_rib',
    stage:{query:'Наклонное треугольное ребро жёсткости',params:{points_mm:[[0,-5],[-24,-5],[0,-17]],thickness_mm:4}},
    base:step('base','create_block',block(40,30,6,[10,0,3])),
    steps:base=>[
      step('profile','create_polygon_profile',{points_mm:[[0,-5],[-24,-5],[0,-17]]}),
      step('prism','extrude',{profile_ref:selected('profile'),depth_mm:4}),
      step('rib','transform_operation',{target_ref:selected('prism'),rotation_deg:[90,0,0],translation_mm:[0,2,0]}),
      step('final','boolean',{target_ref:base,tool_ref:selected('rib'),type:'Unite'}),
    ],
    volume:40*30*6+24*12*4/2-(24+22)*4/2,min:[-10,-15,0],max:[30,15,17],
    faces:[face('PlaneSurface',[0,-2,6],[22,2,17]),face('PlaneSurface',[0,-2,6],[0,2,17])],
  },
];

const selectedCases=cases.filter(c=>!caseIds.length||caseIds.includes(c.id));
if(caseIds.some(id=>!selectedCases.some(c=>c.id===id)))throw Error('Unknown case ID.');
const evidence={status:'running',cases:[]};
const reportFile=path.join(folder,'report.json');
const writeReport=()=>writeFile(reportFile,JSON.stringify(evidence,null,2)+'\n');
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<=.002,`${actual} differs from ${expected}`);
const vectorNear=(actual,expected)=>{
  assert.equal(actual.length,expected.length);
  expected.forEach((value,index)=>near(actual[index],value));
};
const server=path.join(root,'mcp','engineer-server.mjs');

try{
  for(const fixture of selectedCases){
    assert.equal((await cadProcesses()).length,0,'Preserve any running CAD instance');
    const row={case:fixture.id,status:'running',steps:[]};
    evidence.cases.push(row);
    await writeReport();
    const reg=await launchOwned({executable,registrationFile:path.join(folder,fixture.id+'-owned.json')});
    const client=new McpClient(server,{env:{TFLEX_RESEARCH_MODE:'1'}});
    let document, ownedId, completed=false;
    async function run(id,args={}){
      const operation_id=randomUUID();
      const request={id,args,operation_id};
      if(document)Object.assign(request,{document_id:document.document_id,expected_revision:document.revision});
      row.steps.push({id,operation_id});
      await writeReport();
      const response=await client.tool('tflex_run',request);
      assert.equal(response.status,'succeeded');
      document=response.context.document;
      if(id==='create_document'||id==='open_document')ownedId=document.document_id;
      else if(id==='close_test_document')ownedId=undefined;
      else assert.equal(document.document_id,ownedId);
      row.steps.at(-1).status=response.status;
      return response;
    }
    async function context(){
      const state=await client.tool('tflex_get_context');
      assert.equal(state.document.document_id,ownedId);
      document=state.document;
      return state;
    }
    async function verify(target_ref){
      const {measurement}=await client.tool('tflex_measure',{target_ref});
      const model=(await client.tool('tflex_measure')).measurement;
      assert.equal(measurement.valid,true);
      assert.equal(model.body_count,1);
      near(measurement.volume_mm3,fixture.volume);
      vectorNear(measurement.min_mm,fixture.min);
      vectorNear(measurement.max_mm,fixture.max);
      const topology=[];
      for(const {surface_type,bounds} of fixture.faces){
        const {matched_count,faces}=await client.tool('tflex_list_faces',{target_ref,surface_type,bounds});
        assert.equal(matched_count,1,`${fixture.id}: expected a unique ${surface_type} at ${JSON.stringify(bounds)}`);
        const [match]=faces;
        topology.push({surface_type:match.surface_type,min_mm:match.min_mm,max_mm:match.max_mm});
      }
      return {volume_mm3:measurement.volume_mm3,model_body_count:model.body_count,min_mm:measurement.min_mm,max_mm:measurement.max_mm,topology};
    }
    try{
      await client.initialize();
      const connection=await client.tool('tflex_connect',{process_id:reg.process_id});
      assert.equal(connection.instance_id,reg.instance_id);
      assert.equal((await client.tool('tflex_list_documents')).documents.length,0);
      row.instance_id=reg.instance_id;
      row.versions=Object.fromEntries(Object.entries(connection.versions||{}).filter(([key])=>
        ['tflex_version','bridge_version','bridge_sha256','api_version','api3d_version'].includes(key)));
      const {stages:[selection]}=await client.tool('tflex_find_build_routes',{stages:[fixture.stage]});
      const chosen=selection.candidates[0];
      assert.equal(chosen.id,fixture.id);
      assert.equal(chosen.direct_run_allowed,false);
      await run('create_document',{prototype:'stock_3d_part'});
      await run('activate_test_document');
      const base=await run(fixture.base.id,fixture.base.args);
      const preparation=fixture.prepare?.(base.created_ref);
      const start=preparation?await run(preparation.id,preparation.args):base;
      const steps=fixture.steps(start.created_ref,chosen.suggested_tool_args);
      assert.deepEqual(chosen.steps,steps.map(s=>s.id));
      const before=await context();
      const checks=[
        {after:'final',scope:'result_body',expected:{volume_mm3:fixture.volume}},
        {after:'final',scope:'model',expected:{body_count:1}},
        ...fixture.faces.map(selector=>({after:'final',scope:'face',selector})),
      ];
      const plan={document_id:document.document_id,expected_revision:document.revision,steps,checks};
      await assert.rejects(client.tool('tflex_check_build_plan',{...plan,expected_revision:plan.expected_revision+1}),
        /BUILD_PLAN_DOCUMENT_OR_REVISION_MISMATCH/);
      const preflight=await client.tool('tflex_check_build_plan',plan);
      assert.equal(preflight.status,'succeeded');
      assert.equal(preflight.direct_run_allowed,false);
      assert.deepEqual((await context()).document,before.document);
      row.route={id:chosen.id,steps:chosen.steps,decision:selection.decision};
      row.preflight={scope:preflight.scope,document_revision_preserved:true,stale_revision_rejected:true,checks:preflight.checks};
      const outputs=new Map([['base',start.created_ref]]);
      for(const {key,id,args} of steps){
        const current=await context();
        function resolve(value){
          if(Array.isArray(value))return value.map(resolve);
          if(!value||typeof value!=='object')return value;
          const old=value.$step?outputs.get(value.$step):value.document_id?value:undefined;
          if(value.$step||old){
            assert.ok(old);
            const fresh=[...current.operations,...current.profiles].find(object=>object.ref.id===old.id&&object.ref.kind===old.kind)?.ref;
            assert.ok(fresh);
            return fresh;
          }
          return Object.fromEntries(Object.entries(value).map(([name,entry])=>[name,resolve(entry)]));
        }
        outputs.set(key,(await run(id,resolve(args))).created_ref);
      }
      row.before_save=await verify(outputs.get('final'));
      const modelFile=path.join(folder,fixture.id+'.grb');
      await run('save_document',{path:modelFile});
      const firstDocument=ownedId;
      await run('close_test_document');
      await run('open_document',{path:modelFile});
      assert.notEqual(ownedId,firstDocument);
      const reopened=await context();
      const finalRef=reopened.operations.find(object=>object.ref.id===outputs.get('final').id)?.ref;
      assert.ok(finalRef);
      row.reopened=await verify(finalRef);
      row.artifact_sha256=hash(await readFile(modelFile));
      await run('close_test_document');
      await client.tool('tflex_disconnect');
      completed=true;
    }finally{
      client.close();
      if(completed){
        await stopEmptyOwned(reg);
        row.status='passed';
        await writeReport();
        console.log(JSON.stringify({case:row.case,status:row.status,volume_mm3:row.reopened.volume_mm3}));
      }
    }
  }
  evidence.status='passed';
}catch(error){
  evidence.status='failed';
  evidence.error=error.message;
  process.exitCode=1;
  console.error(error.message);
}finally{await writeReport();}
