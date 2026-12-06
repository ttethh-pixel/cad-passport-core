import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
const code=await readFile(new URL('../bridge/Engineering.cs',import.meta.url),'utf8');
const plugin=await readFile(new URL('../bridge/BridgePlugin.cs',import.meta.url),'utf8');
const {operations,validateOperation}=await import('../mcp/catalog.mjs');
test('catalog exposes the drawing commands and rejects candidate-only dispatch',()=>{
 for(const id of ['create_flange_drawing','regenerate_flange_drawing']){
  assert.equal(operations.find(operation=>operation.id===id)?.result_kind,'document');
  assert.doesNotThrow(()=>validateOperation(id,{}));
 }
 assert.ok(!operations.some(operation=>operation.id==='mirror_operation'));
 assert.throws(()=>validateOperation('mirror_operation',{}),/UNKNOWN_OPERATION/);
});
test('recovery regeneration requires full mode and a native operation reference',()=>{
 const id='regenerate_document';
 const target_ref={document_id:'fixture',revision:5,kind:'operation',id:7};
 assert.deepEqual(validateOperation(id,{mode:'full',target_ref}),{mode:'full',target_ref});
 assert.throws(()=>validateOperation(id,{mode:'full'}));
 assert.throws(()=>validateOperation(id,{mode:'partial',target_ref}));
});
test('test bore schema requires separate fresh operation references and a bounded diameter',()=>{
 const id='test_resize_through_bore';
 const target_ref={document_id:'test-doc',revision:1,kind:'operation',id:10};
 const tool_ref={...target_ref,id:11};
 const args={target_ref,tool_ref,diameter_mm:24};
 const operation=operations.find(definition=>definition.id===id);
 assert.equal(operation?.status,'experimental_unverified');
 assert.equal(operation.result_kind,'solid');
 assert.deepEqual(validateOperation(id,args),args);
 for(const diameter_mm of [0,40,Infinity])assert.throws(()=>validateOperation(id,{...args,diameter_mm}));
 for(const cutter of [undefined,target_ref,{...tool_ref,kind:'face'},{...tool_ref,face_index:0},
  {...tool_ref,revision:0},{...tool_ref,document_id:'other-doc'}])
  assert.throws(()=>validateOperation(id,{...args,tool_ref:cutter}));
 assert.throws(()=>validateOperation(id,{...args,height_mm:22}));
 assert.doesNotThrow(()=>validateOperation('test_resize_cylinder',{target_ref,diameter_mm:24,height_mm:22}));
});
test('end-view linear dimension requires a typed local segment selector',()=>{
 const id='add_end_linear_dimension';
 const end_linear={mid_x_mm:0,mid_y_mm:20,length_mm:40,offset_mm:-8};
 const operation=operations.find(definition=>definition.id===id);
 assert.equal(operation?.status,'implemented_partially_verified');
 assert.equal(operation.result_kind,'document');
 assert.deepEqual(validateOperation(id,{end_linear}),{end_linear});
 assert.doesNotThrow(()=>validateOperation(id,{end_linear:{mid_x_mm:0,mid_y_mm:20,length_mm:40}}));
 for(const invalid of [{}, {section_linear:end_linear}, {end_linear:{...end_linear,mid_y_mm:undefined}},
  {end_linear:{...end_linear,mid_x_mm:'0'}}, {end_linear:{...end_linear,length_mm:0}},
  {end_linear:{...end_linear,length_mm:Infinity}}, {end_linear:{...end_linear,view_id:1}}])
  assert.throws(()=>validateOperation(id,invalid));
});
test('end-view linear dimension preflights a unique local segment and verifies its binding after commit',()=>{
 const preflight=code.indexOf('endLinearOutline=FindSectionLine(endLinearView,endLinearSettings');
 const duplicate=code.indexOf('dim.DependsOn(endLinearOutline)',preflight);
 const begin=code.indexOf('d.BeginChanges(',duplicate);
 const create=code.indexOf('endLinearDimension=AddSectionLinear(d,endLinearView,endLinearSettings,endLinearOutline)',begin);
 const commit=code.indexOf('d.EndChanges()',create);
 const verify=code.indexOf('dim.ObjectId.Equals(endLinearDimension.ObjectId)',commit);
 assert.ok(preflight>=0&&duplicate>preflight&&begin>duplicate&&create>begin&&commit>create&&verify>commit);
 assert.match(code,/endLinearView=FindDrawingView\(d,args,false\)/);
 assert.match(code,/\(view is ProjectionWithSection\)==sectionByDefault\s*: view.ObjectId.ToString\(\)==selector\|\|view.Name==selector/);
 assert.match(code,/view.ObjectId.Equals\(endLinearView.ObjectId\)&&dimension.DependsOn\(target\)/);
 assert.match(code,/dimension.SetSegment\(target,TFlex.Model.Model2D.DimensionAlignType.Distance\)/);
});
test('both native linear dimension helpers set metric comma units before creation',()=>{
 for(const method of ['AddSectionBetween','AddSectionLinear']){
  const start=code.indexOf(` ${method}(Document document`);
  assert.ok(start>=0);
  const creation=code.indexOf('dimension=dimension.CreateObject()',start);
  assert.ok(creation>start&&creation<code.indexOf('\n    }',start));
  assert.match(code.slice(start,creation),/dimension\.Units=TFlex\.Model\.Model2D\.DimensionLinearUnits\.MetricComma;/);
 }
});
test('test bore measures the existing Boolean and its linked cutter inside the journaled native transaction',()=>{
 const guarded=code.indexOf('if(operation=="test_resize_through_bore")');
 const owner=code.indexOf('if(!ownedDocuments.TryGetValue(d,out creator)||creator!=owner)',guarded);
 const resolved=code.indexOf('targetBefore=Resolve(targetReference)',owner);
 const baseline=code.indexOf('rollbackBefore=CaptureRollbackSnapshot(',resolved);
 const begin=code.indexOf('d.BeginChanges(',baseline);
 const edit=code.indexOf('testBoreTool.Diameter=newTestBoreDiameter',begin);
 const verified=code.indexOf('newTestBoreDiameter,testBoreEvidence,"before_commit"',edit);
 const persisted=code.indexOf('Record(row);',verified);
 const commit=code.indexOf('var end=d.EndChanges()',persisted);
 assert.ok(guarded>=0&&owner>guarded&&resolved>owner&&baseline>resolved&&begin>baseline&&edit>begin&&
  verified>edit&&persisted>verified&&commit>persisted);
 assert.match(code.slice(edit,commit),/d\.ApplyChanges\(true\)[\s\S]*created=testBore;/);
 assert.match(code,/second\.Operation\.ObjectId\.Equals\(cutter\.ObjectId\)/);
 assert.match(code,/"bore_walls"\]=matchingWalls/);
 assert.match(code,/if\(cylinder==null\|\|!cylinder\.TopLevel\)/);
});
test('cancel return alone never publishes legacy completed rollback',()=>{
 assert.ok(!code.includes('row["rollback"]="completed"'));
 assert.match(code,/row\["rollback"\]=proof.Verified\?"verified_against_snapshot":"unverified"/);
 assert.match(code,/native_cancel_returned/);
});
test('geometry guards preserve whole-model health and preflight revision before native changes',()=>{
 assert.match(code,/GeometrySafety.InvalidInput\(measured\)/);
 assert.match(code,/GeometrySafety.OwnerReference\(reference\)/);
 assert.match(code,/GeometrySafety.BuilderHasInvalidModel\(operation,before/);
 assert.match(code,/GeometrySafety.AfterMutationError\(expectedResult,before/);
 assert.match(code,/inputCache.Clear\(\);measureInput=null/);
 assert.match(code,/REVISION_MISMATCH_AFTER_PREFLIGHT/);
});
test('drawing creation validates the template and duplicate sheet before native changes',()=>{
 const mutation=code.slice(code.indexOf('Dictionary<string,object> Mutate('));
 const begin=mutation.indexOf('d.BeginChanges(');
 assert.ok(begin>=0);
 const preflight=mutation.slice(0,begin);
 assert.match(preflight,/pageName=isShaft\?ShaftSheetName:FlangeSheetName/);
 assert.match(preflight,/drawingFramePath=DrawingFrameTemplate\.ValidateCreation\(S\(args,"frame_template_path"\),\s*d\.GetPages\(\)\.Any\(page=>page\.Name==pageName\)\)/);
 const build=mutation.slice(begin,mutation.indexOf('d.EndChanges()',begin));
 assert.match(build,/ShaftDrawing\([^;]+,drawingSheetFormat,drawingFramePath,row\)/);
 assert.match(build,/FlangeDrawing\([^;]+,drawingFramePath,row\)/);
});
test('ambiguous standalone section dimensions are rejected before opening a native change block',()=>{
 const mutation=code.slice(code.indexOf('Dictionary<string,object> Mutate('));
 const begin=mutation.indexOf('d.BeginChanges(');
 assert.ok(begin>=0);
 const preflight=mutation.slice(0,begin);
 assert.match(preflight,/sectionLinearOutline=FindSectionLine\(sectionLinearView,Obj\(args,"section_linear"\)\)/);
 assert.match(preflight,/firstSectionOutline=FindSectionLine\(sectionPairView,Obj\(sectionPairSettings,"first"\)\)/);
 assert.match(preflight,/secondSectionOutline=FindSectionLine\(sectionPairView,Obj\(sectionPairSettings,"second"\)\)/);
 assert.match(preflight,/if\(firstSectionOutline\.ID==secondSectionOutline\.ID\)throw/);
 const build=mutation.slice(begin,mutation.indexOf('d.EndChanges()',begin));
 assert.match(build,/AddSectionBetween\(d,sectionPairView,sectionPairSettings,firstSectionOutline,secondSectionOutline\)/);
 assert.match(build,/var first=firstSectionOutline;var second=secondSectionOutline/);
});
test('durable baseline precedes native transaction and rebind uses stored baseline only',()=>{
 const bind=code.indexOf('Object=Resolve(reference),Measure=true'),baseline=code.indexOf('rollbackBefore=CaptureRollbackSnapshot('),persist=code.indexOf('Record(row); // The actual restoration baseline',baseline),begin=code.indexOf('d.BeginChanges("Tflex Assistant:',persist);
 assert.ok(bind>=0&&baseline>bind&&persist>baseline&&begin>persist);
 assert.match(code,/rollbackAfter=CaptureRollbackSnapshot\(d,transaction,rollbackBindings,true,row,"rollback_after"\)/);
 assert.match(code,/RollbackProof.Rebind\(binding.Reference,transaction,revisions\[d\]\)/);
 assert.match(code,/var selected=Resolve\(reference\);\s+RollbackProof.RequireSameObject\(binding.Object,selected\)/);
 assert.match(code,/N\(r,"revision",-1\)!=revisions\[d\]/); // Ordinary external refs still require current revision.
});
test('real capture helper encloses actual pinned native measurements with stable-read ownership guard',()=>{
 const start=code.indexOf('RollbackProof.Snapshot CaptureRollbackSnapshot('),section=code.slice(start,code.indexOf('static void Place(',start));
 assert.match(section,/Object.ReferenceEquals\(Require\(\),d\)/);
 assert.match(section,/transaction.Validate\(d,Instance,owner,S\(row,"operation_id"\),Register\(d\)\)/);
 assert.match(section,/RollbackProof.Capture\(transaction,readRevision,/);
 assert.match(section,/var model=Measure\(d,null\)/);assert.match(section,/"context",Context\(\)/);
 assert.match(section,/revision_read_start/);assert.match(section,/revision_read_end/);
 assert.ok(!section.includes('ActiveDocument'));
});
test('normal native cancel return precedes actual fresh snapshot and proof; failure blocks mutation',()=>{
 const cancel=code.indexOf('d.CancelChanges();nativeCancelReturned=true'),fresh=code.indexOf('rollbackAfter=CaptureRollbackSnapshot(',cancel),proof=code.indexOf('RollbackProof.Evaluate(',fresh),end=code.indexOf('rollbackTransaction=null; // Proof interval ends',proof),touch=code.indexOf('Touch(d);row["document_after"]',proof);
 assert.ok(cancel>=0&&fresh>cancel&&proof>fresh&&end>proof&&touch>end);
 assert.match(code,/if\(!proof.Verified\)\{row\["status"\]="outcome_unknown"/);
 assert.match(code,/journal.Values.Any\(r=>RollbackProof.BlocksMutation/);
 assert.match(code,/finally \{if\(Object.ReferenceEquals\(rollbackTransaction,transaction\)\)rollbackTransaction=null;/);
 assert.match(code,/if\(rollbackTransaction!=null\)throw new InvalidOperationException\("NATIVE_TRANSACTION_REENTRANT_CALL"\)/);
});
test('mutations with 2D effects require separate proof and leave unconfirmed native end unknown',()=>{
 assert.match(code,/requires2DEvidence=RollbackProof.Requires2DEvidence\(operation,\(bool\)rollbackBefore.Facts\["has_pages_or_projections"\]\)/);
 assert.match(code,/d.GetPages\(\).Any\(\)\|\|Document3D.GetProjections\(d\).Any\(\)/);
 assert.match(code,/RollbackProof.Evaluate\(nativeCancelReturned,rollbackBefore,rollbackAfter,\s+requires2DEvidence\|\|\(rollbackAfter!=null&&\(bool\)rollbackAfter.Facts\["has_pages_or_projections"\]\)\)/);
 assert.match(code,/2D state is outside this snapshot/);
 // EndChanges must return before started clears, so an exception still enters the cancel branch.
 assert.match(code,/var end=d.EndChanges\(\);started=false;endChangesUnconfirmed=true;\s+if\(end.ToString\(\)!="OK"\)throw/);
 assert.match(code,/if\(started\)\{\s+bool nativeCancelReturned=false;[\s\S]*?d.CancelChanges\(\)/);
 assert.match(code,/else if\(requires2DEvidence&&endChangesUnconfirmed\)\{\s+row\["status"\]="outcome_unknown";row\["partial_changes_possible"\]=true;\s+row\["rollback"\]="unverified";row\["rollback_proof"\]=D\("verified",false,"reason","native_end_changes_not_confirmed"\)/);
});
test('all existing native revision event sources are explicitly retained and labelled',()=>{
 for(const event of ['ObjectCreated','ObjectChanged','DeletingObject','AfterUndoAction','DocumentRegenerated']){
  assert.ok(plugin.includes(`engineering.Touch(a.${['ObjectCreated','ObjectChanged','DeletingObject'].includes(event)?'Object.Document':'Document'},"${event}")`));
 }
 assert.match(code,/rollbackTransaction.Observe\(d,previous,revisions\[d\],source\)/);
 assert.match(code,/else if\(selected is Node3D\)contextPoints.Add/);
 assert.match(code,/Preserve object identity even for unselected context entries/);
});

test('plate bore is explicit and retains identity, geometric oracle and transaction checks',()=>{
 const ref={document_id:'d',revision:1,kind:'operation',id:1};
 const args={target_ref:ref,tool_ref:{...ref,id:2},diameter_mm:24};
 assert.deepEqual(validateOperation('test_resize_through_bore',{...args,stock_shape:'plate'}),{...args,stock_shape:'plate'});
 assert.throws(()=>validateOperation('test_resize_through_bore',{...args,stock_shape:'other'}));
 assert.match(code,/RequireTestPlateStock[\s\S]*?first.Operation as Block/);
 assert.match(code,/1600-Math.PI\*boreDiameter\*boreDiameter\/4/);
 assert.match(code,/stock_"\+phase/);
 assert.match(code,/test_resize_plate_bore_candidate",true/);
});
