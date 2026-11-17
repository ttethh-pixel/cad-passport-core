import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
const code=await readFile(new URL('../bridge/Engineering.cs',import.meta.url),'utf8');
const plugin=await readFile(new URL('../bridge/BridgePlugin.cs',import.meta.url),'utf8');
const {operations,validateOperation}=await import('../mcp/catalog.mjs');
test('catalog exposes the drawing commands and rejects candidate-only dispatch',()=>{
 for(const id of ['create_flange_drawing','regenerate_flange_drawing']){
  assert.equal(operations.find(operation=>operation.id===id)?.result_kind,'document');
  assert.doesNotThrow(()=>validateOperation(id,{}));
 }
 for(const id of ['linear_array','mirror_operation','regenerate_document']){
  assert.ok(!operations.some(operation=>operation.id===id));
  assert.throws(()=>validateOperation(id,{}),/UNKNOWN_OPERATION/);
 }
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
