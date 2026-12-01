import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {describeOperation,validateOperation} from '../mcp/catalog.mjs';

const id='scale_drawing_view';
const input={view_id:'0x77000001',scale:0.5,scale_linked_section:true};

test('existing view scale is gated to native view ID and the 1:2 candidate',()=>{
  const operation=describeOperation(id);
  assert.equal(operation.status,'experimental_unverified');
  assert.equal(operation.result_kind,'document');
  assert(operation.sources.some(source=>source.member==='TFlex.Model.Model3D.Projection.Scale'));
  assert.deepEqual(validateOperation(id,input),input);
  for(const scale of [undefined,'0.5',0,1,2,Infinity])assert.throws(()=>validateOperation(id,{...input,scale}));
  for(const view_id of [undefined,'base-view',12])assert.throws(()=>validateOperation(id,{...input,view_id}));
  for(const scale_linked_section of [undefined,false,'true'])assert.throws(()=>validateOperation(id,{...input,scale_linked_section}));
});

test('scale transaction writes only the native projection scale and checks associations before and after commit',async()=>{
  const read=path=>readFile(new URL(path,import.meta.url),'utf8');
  const [engine,scale,mcp]=await Promise.all([
    read('../bridge/Engineering.cs'),read('../bridge/Engineering.DrawingViewScale.cs'),read('../mcp/engineer-server.mjs')
  ]);
  const preflight=engine.indexOf('PrepareDrawingViewScale(d,args,row)');
  const begin=engine.indexOf('d.BeginChanges(',preflight);
  const apply=engine.indexOf('ApplyDrawingViewScale(viewScale,row)',begin);
  const end=engine.indexOf('d.EndChanges()',apply);
  const verify=engine.indexOf('VerifyDrawingViewScale(viewScale,row,true)',end);
  assert(preflight>0&&begin>preflight&&apply>begin&&end>apply&&verify>end);
  assert.match(scale,/BaseView\.Scale = new Parameter\(BushingDrawingScale\)[\s\S]*VerifyDrawingViewScale\(baseline,row,false\)/);
  assert.doesNotMatch(scale,/\.SetTiePoint\(|\.Nodes?\[[^\]]+\]\.[XY]\s*=/);
  assert.match(scale,/dimension\.ValueType == DimensionValueType\.Manual/);
  assert.match(scale,/scale_label_verified",false/);
  assert.match(mcp,/args\.id==='scale_drawing_view'&&!\(connection\?\.drawingAnnotationsVersion>=45\)/);
});

test('scaled sheet reflow requires its exact view identifier and keeps research status',()=>{
  const command='reflow_scaled_drawing';
  const schema=describeOperation(command);
  assert.equal(schema.status,'experimental_unverified');
  assert.equal(schema.result_kind,'document');
  const args={view_id:'0x77000001'};
  assert.deepEqual(validateOperation(command,args),args);
  assert.throws(()=>validateOperation(command,{view_id:'Конец'}));
});
