import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {describeOperation,validateOperation} from '../mcp/catalog.mjs';

const operationId='move_drawing_view';
const args={view_id:'0x27000001',delta_mm:[15,-10]};

test('view move requires a native ID and an explicit nonzero two-coordinate delta',()=>{
  const operation=describeOperation(operationId);
  assert.equal(operation.status,'experimental_unverified');
  assert.equal(operation.result_kind,'document');
  assert(operation.sources.some(source=>source.member.includes('Projection.SetTiePoint')));
  assert.deepEqual(validateOperation(operationId,args),args);
  for(const delta_mm of [[0,0],[0.0005,-0.001],[15],[15,-10,0],[Infinity,0],[100.01,0],['15',-10]]){
    assert.throws(()=>validateOperation(operationId,{...args,delta_mm}));
  }
  for(const view_id of [undefined,'base-view',32]){
    assert.throws(()=>validateOperation(operationId,{...args,view_id}));
  }
  assert.throws(()=>validateOperation(operationId,{...args,view_scale:0.5}));
});

test('preflight and both native readbacks surround the journaled in-place edit',async()=>{
  const read=path=>readFile(new URL(path,import.meta.url),'utf8');
  const [engine,move,mcp]=await Promise.all([
    read('../bridge/Engineering.cs'),read('../bridge/Engineering.DrawingViewMove.cs'),read('../mcp/engineer-server.mjs')
  ]);
  const preflight=engine.indexOf('PrepareDrawingViewMove(d,args,row)');
  const baseline=engine.indexOf('Record(row); // The actual restoration baseline',preflight);
  const begin=engine.indexOf('d.BeginChanges(',baseline);
  const apply=engine.indexOf('ApplyDrawingViewMove(viewMove,row)',begin);
  const end=engine.indexOf('d.EndChanges()',apply);
  const verify=engine.indexOf('VerifyDrawingViewMove(viewMove,row,true)',end);
  assert(preflight>0&&baseline>preflight&&begin>baseline&&apply>begin&&end>apply&&verify>end);
  assert.match(move,/ownedDocuments\.TryGetValue\(document, out creator\)/);
  assert.equal([...move.matchAll(/view\.GetType\(\) == typeof\(SimpleDrawingProjection\)/g)].length,2);
  assert.match(move,/section\.Projection\.ObjectId\.Equals\(source\.ObjectId\)/);
  assert.match(move,/CheckDrawingViewPlacement\(document,source\.Page[\s\S]*move\.BaseView\.SetTiePoint/);
  assert.match(move,/move\.BaseView\.SetTiePoint[\s\S]*move\.Nodes\[i\]\.X =[\s\S]*VerifyDrawingViewMove\(move,row,false\)/);
  assert.match(move,/MoveViewBindings\(move,new Projection\[\]\{source,cut\},row\) == move\.BeforeBindings/);
  assert.match(mcp,/args\.id==='move_drawing_view'&&!\(connection\?\.drawingAnnotationsVersion>=44\)/);
});
