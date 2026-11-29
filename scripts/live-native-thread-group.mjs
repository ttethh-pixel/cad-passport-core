#!/usr/bin/env node
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,open,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient,payload} from '../tests/mcp-client.mjs';
import {launchOwned} from './coverage-runner.mjs';
import {stopEmptyOwned} from './run-owned-missing-packages.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const standard='Резьба метрическая ISO 261:1998';
const nominalDiameter=10;
const pitch=1.5;
const wallDiameter=8.5;
const stockDiameter=128;
const stockHeight=12;
const groupCenter=[4,-3];
const pitchCircleDiameter=101.6;
const positionTolerance=0.002;
const volumeTolerance=0.05;
const finalName='native_thread_group_bored_stock';
const centers=Array.from({length:6},(_,index)=>{
  const angle=(30+index*60)*Math.PI/180;
  const radius=pitchCircleDiameter/2;
  return [groupCenter[0]+radius*Math.cos(angle),groupCenter[1]+radius*Math.sin(angle)];
});
const volume=Math.PI*stockHeight*((stockDiameter/2)**2-centers.length*(wallDiameter/2)**2);
const now=()=>new Date().toISOString();
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const near=(actual,expected,tolerance=positionTolerance)=>
  Number.isFinite(actual)&&Math.abs(actual-expected)<=tolerance;
const sameVector=(actual,expected)=>Array.isArray(actual)&&
  actual.length===expected.length&&expected.every((value,index)=>near(actual[index],value));
const vertical=axis=>Array.isArray(axis)&&axis.length===3&&Math.abs(axis[2])>=0.999999;

function assertCurrentRef(ref,document,kind) {
  assert.equal(ref.kind,kind);
  assert.equal(ref.document_id,document.document_id);
  assert.equal(ref.revision,document.revision);
}

function findOperation(context,name) {
  const matches=context.operations.filter(operation=>operation.name===name&&operation.top_level);
  assert.equal(matches.length,1,'Expected one top-level operation named '+name);
  const target=matches[0].ref;
  assertCurrentRef(target,context.document,'operation');
  return target;
}

function threadMatches(thread,center) {
  const wall=thread.walls?.[0];
  return thread.walls?.length===1&&wall?.bounds_valid===true&&
    near(wall.diameter_mm,wallDiameter)&&vertical(wall.axis)&&
    sameVector(wall.center_mm?.slice(0,2),center)&&
    near(wall.min_mm?.[2],0)&&near(wall.max_mm?.[2],stockHeight);
}

function verifyThreads(inspection,document,expectedCenters) {
  assert.equal(inspection.document_id,document.document_id);
  assert.equal(inspection.revision,document.revision);
  const {threads}=inspection;
  assert.equal(threads.length,expectedCenters.length,'Unexpected thread count');
  const ids=new Set();
  for(const center of expectedCenters) {
    const matches=threads.filter(thread=>threadMatches(thread,center));
    assert.equal(matches.length,1,'Expected one native thread at '+center.join(', '));
    const [thread]=matches;
    assert.ok(thread.object_id&&!ids.has(thread.object_id),'Duplicate native thread identity');
    ids.add(thread.object_id);
    assert.equal(thread.standard,standard);
    assert.equal(thread.side,'Inner');
    assert.equal(thread.direction,'RightHand');
    assert.ok(near(thread.diameter_mm,nominalDiameter,0.001),'Wrong nominal diameter');
    assert.ok(near(thread.pitch_mm,pitch,0.001),'Wrong pitch');
    assert.equal(thread.start_limit_type,'FromStart');
    assert.equal(thread.end_limit_type,'FromEnd');
    assert.ok(near(thread.start_limit_value,0)&&near(thread.end_limit_value,0),'Wrong full-wall limits');
  }
  return threads;
}

function verifyMeasurement(reply,document,scope,target) {
  assert.equal(reply.context.document.document_id,document.document_id);
  assert.equal(reply.context.document.revision,document.revision);
  const measurement=reply.measurement;
  assert.equal(measurement.scope,scope);
  if(target)assert.deepEqual(measurement.ref,target);
  assert.equal(measurement.result_kind,'solid');
  assert.equal(measurement.body_count,1);
  assert.equal(measurement.valid,true);
  assert.deepEqual(measurement.geometry_diagnostics,[]);
  assert.ok(near(measurement.volume_mm3,volume,volumeTolerance),'Unexpected solid volume');
  assert.ok(sameVector(measurement.min_mm,[-stockDiameter/2,-stockDiameter/2,0]),'Wrong minimum bounds');
  assert.ok(sameVector(measurement.max_mm,[stockDiameter/2,stockDiameter/2,stockHeight]),'Wrong maximum bounds');
  return measurement;
}

async function main([output,executable]) {
  assert.ok(output&&path.isAbsolute(executable||'')&&/\.exe$/i.test(executable),
    'Usage: node scripts/live-native-thread-group.mjs <new-report-directory> <absolute-TFlexCad.exe>');
  const folder=path.resolve(output);
  await mkdir(folder);
  const report={
    status:'running',
    started_utc:now(),
    fixture:{
      centers_mm:centers,
      pitch_circle_center_mm:groupCenter,
      pitch_circle_diameter_mm:pitchCircleDiameter,
      wall_diameter_mm:wallDiameter,
      wall_axial_span_mm:[0,stockHeight],
      standard,
      nominal_diameter_mm:nominalDiameter,
      pitch_mm:pitch,
      side:'Inner',
      direction:'RightHand',
      expected_solid_volume_mm3:volume,
      native_tolerance_class_verified:false
    },
    thread_steps:[]
  };
  const reportPath=path.join(folder,'result.json');
  const persist=()=>writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
  let client,registration,journal,document,connected=false,possiblyOpen=false;

  async function log(row) {
    await journal.appendFile(JSON.stringify({time:now(),...row})+'\n');
    await journal.sync();
  }

  async function read(name,args={}) {
    const response=await client.request('tools/call',{name,arguments:args});
    const result=payload(response);
    if(response.isError||result?.status!=='succeeded')throw Error(name+' failed: '+(result?.error_code||result?.status||'invalid response'));
    return result;
  }

  async function mutate(id,args={}) {
    const request={
      id,
      args,
      operation_id:randomUUID(),
      ...(document&&{document_id:document.document_id,expected_revision:document.revision})
    };
    await log({phase:'intent',request});
    report.pending_operation_id=request.operation_id;
    if(id==='create_document'||id==='open_document')possiblyOpen=true;
    try {
      const response=await client.request('tools/call',{name:'tflex_run',arguments:request});
      const result=payload(response);
      await log({phase:'outcome',operation_id:request.operation_id,id,
        status:result?.status,error_code:result?.error_code,error:result?.error?.message,
        instance_id:result?.instance_id,document_before:result?.document_before,document_after:result?.document_after,
        result_evidence:result?.result_evidence,created_ref:result?.created_ref,
        native_thread_id:result?.native_thread_id,native_thread_requested_standard:result?.native_thread_requested_standard,
        native_thread_standard_before_apply:result?.native_thread_standard_before_apply,
        native_thread_standard_after_commit:result?.native_thread_standard_after_commit,
        native_thread_fixture_standard_id_adjustment:result?.native_thread_fixture_standard_id_adjustment});
      assert.equal(result?.operation_id,request.operation_id,
        id+' operation identity mismatch: '+(result?.error_code||result?.error?.message||'unknown response'));
      assert.equal(result.instance_id,registration.instance_id,'CAD process lifetime mismatch');
      if(!['running','outcome_unknown'].includes(result.status))delete report.pending_operation_id;
      assert.ok(!response.isError&&result.status==='succeeded',id+' failed: '+(result.error_code||result.status));
      const nextDocument=result.context?.document;
      if(id==='close_test_document') {
        assert.equal(nextDocument,null,'Owned document close was not confirmed');
        possiblyOpen=false;
      } else {
        assert.ok(nextDocument?.document_id,'No bound document after '+id);
        if(document)assert.equal(nextDocument.document_id,document.document_id,'Bound document changed');
      }
      document=nextDocument;
      return result;
    } catch(error) {
      if(report.pending_operation_id===request.operation_id) {
        // Status reads the original UUID. The native mutation is never reissued.
        try {
          const response=await client.request('tools/call',{
            name:'tflex_operation_status',arguments:{operation_id:request.operation_id}
          });
          const status=payload(response);
          await log({phase:'status_check',operation_id:request.operation_id,status:status?.status,
            error_code:status?.error_code,document_after:status?.document_after});
        } catch(statusError) {
          await log({phase:'status_check_failed',operation_id:request.operation_id,error:statusError.message});
        }
      }
      throw error;
    }
  }

  async function context() {
    const observed=await read('tflex_get_context');
    assert.equal(observed.instance_id,registration.instance_id);
    assert.equal(observed.document.document_id,document.document_id);
    assert.equal(observed.document.revision,document.revision);
    assert.equal(observed.document.active,true);
    return observed;
  }

  async function selectWalls() {
    const current=await context();
    const topLevel=current.operations.filter(o=>o.top_level);
    assert.equal(topLevel.length,1,'Expected a single top-level solid');
    const target=topLevel[0].ref;
    assertCurrentRef(target,document,'operation');
    const {faces}=await read('tflex_list_faces',{target_ref:target,include_bore_evidence:true});
    const walls=faces.filter(face=>near(face.cylinder_diameter_mm,wallDiameter));
    assert.equal(walls.length,centers.length,'Wrong number of Ø8.5 wall faces');
    const indexes=new Set();
    const selected=centers.map(center=>{
      const matches=walls.filter(face=>sameVector(face.cylinder_axis_origin_mm?.slice(0,2),center));
      assert.equal(matches.length,1,'Expected one Ø8.5 wall face at '+center.join(', '));
      const [face]=matches;
      assertCurrentRef(face.ref,document,'face');
      assert.equal(face.ref.id,target.id);
      assert.equal(face.ref.body_index,0);
      assert.ok(Number.isInteger(face.ref.face_index)&&!indexes.has(face.ref.face_index),'Duplicate wall face reference');
      indexes.add(face.ref.face_index);
      assert.equal(face.bounds_valid,true);
      assert.ok(vertical(face.cylinder_axis),'Expected Z bore axis');
      assert.ok(sameVector(face.bore_axial_span_mm,[0,stockHeight]),'Unexpected bore depth');
      assert.equal(face.bore_axis_void_below,true);
      assert.equal(face.bore_axis_void_above,true);
      return face;
    });
    return {target,selected};
  }

  async function snapshot() {
    const {target,selected}=await selectWalls();
    const targetMeasurement=verifyMeasurement(await read('tflex_measure',{target_ref:target}),document,'target',target);
    const modelMeasurement=verifyMeasurement(await read('tflex_measure'),document,'model');
    const inspection=await read('tflex_inspect_model_threads');
    const threads=verifyThreads(inspection,document,centers.slice(0,report.thread_steps.length));
    return {document_id:document.document_id,revision:document.revision,target_measurement:targetMeasurement,
      model_measurement:modelMeasurement,wall_faces:selected,threads};
  }

  try {
    journal=await open(path.join(folder,'journal.jsonl'),'ax');
    await persist();
    registration=await launchOwned({executable,registrationFile:path.join(folder,'owned.json')});
    report.instance_id=registration.instance_id;
    client=new McpClient(path.join(root,'mcp/engineer-server.mjs'),{
      env:{TFLEX_RESEARCH_MODE:'1',TFLEX_TIMEOUT_MS:'120000'},timeout:125000
    });
    await client.initialize();
    const connection=await read('tflex_connect',{process_id:registration.process_id});
    connected=true;
    assert.equal(connection.instance_id,registration.instance_id);
    assert.ok(connection.drawing_annotations_version>=38,'Native thread fixture requires bridge annotations version 38');
    const {tflex_version,bridge_version,bridge_sha256,api3d_version}=connection.versions;
    report.versions={tflex_version,bridge_version,bridge_sha256,api3d_version};
    if(process.env.TFLEX_EXPECTED_BRIDGE_SHA256) {
      assert.equal(bridge_sha256.toLowerCase(),process.env.TFLEX_EXPECTED_BRIDGE_SHA256.toLowerCase());
    }
    assert.equal((await read('tflex_list_documents')).documents.length,0,'Registered CAD is not empty');

    const {stages:[planned]}=await read('tflex_find_build_routes',{stages:[{
      query:'Группа условных резьб M10',feature:'native_metric_thread_group',axis:'Z',params:{
        count:centers.length,diameter_mm:nominalDiameter,pitch_mm:pitch,bore_diameter_mm:wallDiameter,standard}
    }]});
    const plan=planned.candidates[0];
    assert.equal(plan?.id,'native_metric_thread_group');
    assert.equal(plan.research_only,true);
    assert.equal(plan.direct_run_allowed,false);
    assert.deepEqual(plan.steps,Array(centers.length).fill('test_add_native_metric_thread'));
    report.route=plan.id;

    await mutate('create_document',{prototype:'stock_3d_part'});
    await mutate('activate_test_document');
    assert.equal(document.active,true);
    const stockName='native_thread_group_stock';
    await mutate('create_cylinder',{name:stockName,diameter_mm:stockDiameter,
      height_mm:stockHeight,center_mm:[0,0,stockHeight/2],axis:'Z'});
    const cutterNames=[];
    for(const [index,[x,y]] of centers.entries()) {
      const name='native_thread_group_cutter_'+(index+1);
      cutterNames.push(name);
      await mutate('create_cylinder',{name,diameter_mm:wallDiameter,
        height_mm:stockHeight+4,center_mm:[x,y,stockHeight/2],axis:'Z'});
    }
    const cuttingContext=await context();
    const bored=await mutate('boolean',{
      name:finalName,
      target_ref:findOperation(cuttingContext,stockName),
      tool_refs:cutterNames.map(name=>findOperation(cuttingContext,name)),
      type:'Subtract'
    });
    report.bored_operation_id=bored.created_ref.id;
    report.before_threads=await snapshot();
    await persist();

    for(const [index,center] of centers.entries()) {
      const {target,selected}=await selectWalls();
      const result=await mutate('test_add_native_metric_thread',{
        target_ref:target,face_ref:selected[index].ref,...plan.suggested_tool_args
      });
      const observed=await read('tflex_inspect_model_threads');
      const threads=verifyThreads(observed,document,centers.slice(0,index+1));
      const added=threads.find(thread=>threadMatches(thread,center));
      assert.equal(added.object_id,result.native_thread_id,'Created native thread bound to another wall');
      report.thread_steps.push({center_mm:center,operation_id:result.operation_id,thread_object_id:added.object_id,
        document_id:document.document_id,revision:document.revision});
      await persist();
    }

    report.before_save=await snapshot();
    assert.ok(near(report.before_save.target_measurement.volume_mm3,
      report.before_threads.target_measurement.volume_mm3,0.001),'Conditional threads changed solid volume');
    const modelPath=path.join(folder,'native-thread-group.grb');
    await mutate('save_document',{path:modelPath});
    const artifact=await readFile(modelPath);
    assert.ok(artifact.length>0,'Saved GRB is empty');
    report.artifact={path:modelPath,sha256:sha256(artifact),size_bytes:artifact.length};
    const originalDocumentId=document.document_id;
    await mutate('close_test_document');
    assert.equal((await read('tflex_list_documents')).documents.length,0);
    await mutate('open_document',{path:modelPath});
    assert.notEqual(document.document_id,originalDocumentId,'No distinct document lifetime after reopen');
    // Activation is an explicit owner-checked action. It also produces a fresh revision.
    await mutate('activate_test_document');
    report.reopened=await snapshot();
    assert.ok(near(report.reopened.target_measurement.volume_mm3,
      report.before_save.target_measurement.volume_mm3,0.001),'Reopened solid volume changed');
    assert.equal(sha256(await readFile(modelPath)),report.artifact.sha256,'GRB changed after reopening');
    await mutate('close_test_document');
    assert.equal((await read('tflex_list_documents')).documents.length,0);
    report.acceptance='passed';
  } catch(error) {
    report.status='failed';
    report.error=error.message;
  } finally {
    if(connected&&!report.pending_operation_id) {
      try {
        await read('tflex_disconnect');
      } catch(error) {
        report.disconnect_error=error.message;
      }
    }
    client?.close();
    if(registration&&!possiblyOpen&&!report.pending_operation_id) {
      try {
        await stopEmptyOwned(registration);
        report.cleanup='closed_empty_owned_process';
      } catch(error) {
        report.cleanup='owned_process_preserved';
        report.cleanup_error=error.message;
        report.status='failed';
      }
    } else if(registration) {
      report.cleanup='owned_process_preserved_for_reconciliation';
    }
    await journal?.close();
    if(report.acceptance==='passed'&&report.cleanup==='closed_empty_owned_process')report.status='passed';
    report.finished_utc=now();
    await persist();
  }

  if(report.status!=='passed')throw Error(report.error||report.cleanup_error||'Acceptance stopped; see '+reportPath);
  console.log(JSON.stringify({status:report.status,threads:report.reopened.threads.length,
    native_tolerance_class_verified:false,report:reportPath}));
}

main(process.argv.slice(2)).catch(error=>{
  console.error(error.message);
  process.exitCode=1;
});