import test from 'node:test';
import assert from 'node:assert/strict';
import {shapeDraft} from '../mcp/vision/shape.mjs';
import {auditMaterial} from '../mcp/vision/material-audit.mjs';
import {compile} from '../mcp/vision/compiler.mjs';

const record={audit:{},source:{width:300,height:300},body:{passport:{views:[]}},
 ocr:{candidates:['60','40','8','Ø16','5','Ø6'].map((text,i)=>
  ({text,id:'m'+(i+1),role:'size',box:[25*i,30,12,10]}))}};
const graphics={views:[{id:'A',box:[0,0,300,300]}]};
const plate=['block',60,40,8],top=['pad',16,0,0,5,'max'];
const build=(ops,size_mm=[60,40,13],extra={})=>shapeDraft(record,graphics,
 {description:'Плита с цилиндрической бобышкой',datum:'центр плиты',views:[{id:'A',kind:'view',reviewed:true}],
  ops,size_mm,...extra});
const bad=(ops,reason)=>assert.ok(build(ops).plan.issues.some(x=>x.code==='COMPILATION'&&x.detail===reason),reason);
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8, a+' vs '+b);
const previous=process.env.TFLEX_STUDY_117;
test.beforeEach(()=>{process.env.TFLEX_STUDY_117='pad';});
test.afterEach(()=>{
 if(previous===undefined)delete process.env.TFLEX_STUDY_117;
 else process.env.TFLEX_STUDY_117=previous;
});

test('a bound pad compiles into a real overlapping cylinder union then a drilled channel',()=>{
 const ops=[['block','m1','m2','m3'],['pad','m4',0,0,'m5','max'],['hole','m6',0,0]];
 const evidence=[1,1,1,2,2,3].map((op,i)=>({op,ref:'m'+(i+1),checked:true,view:'A',locator:'Габарит и оси на разрезе'}));
 const {body,plan,operation_audit}=build(ops,undefined,{evidence});
 assert.deepEqual(plan.issues,[]);
 assert.ok(plan.accepted);
 assert.deepEqual(body.passport.engineering.construction[1],{
  feature_id:'f2',type:'pad',diameter:'f2.diameter',center:[0,0],height:'f2.height',entry:'max'});
 assert.deepEqual(plan.steps.map(v=>v.id),['create_block','create_cylinder','boolean','create_cylinder','boolean']);
 assert.equal(plan.steps[2].args.type,'Unite');
 assert.equal(plan.steps[4].args.type,'Subtract');
 assert.equal(plan.steps[4].args.target_ref.$step,plan.steps[2].key);
 const tool=plan.steps[1].args;
 assert.ok(tool.center_mm[2]-tool.height_mm/2<4);
 close(tool.center_mm[2]+tool.height_mm/2,9);
 close(plan.pad_checks[0].added_volume_mm3,Math.PI*8*8*5);
 assert.deepEqual(operation_audit.no_effect,[]);
 const audit=auditMaterial(plan.steps,[60,40,13]);
 assert.ok(audit.accepted);
 assert.ok(audit.history.filter(h=>h.operation).every(h=>h.overlap_samples>0));
});

test('multiple pads use the original support and the larger height on each side',()=>{
 const ops=[plate,['pad',10,-12,4,5,'max'],['pad',10,12,4,3,'max'],['pad',10,-12,4,2,'min']];
 const {plan}=build(ops,[60,40,15]);
 assert.equal(plan.accepted,false); // unsigned numeric guesses remain unverified
 assert.deepEqual(plan.pad_checks.map(p=>[p.support_z_mm,p.end_z_mm]),[[4,9],[4,7],[-4,-6]]);
 assert.deepEqual(plan.bounds,[[-30,30],[-20,20],[-6,9]]);
 assert.ok(auditMaterial(plan.steps,[60,40,15]).accepted);
 assert.ok(build(ops).plan.issues.some(i=>i.code==='BOUNDS_MISMATCH'));
});

test('full disk support is required on re-entrant profiles and cylinders',()=>{
 const stock=['profile',8,[[0,0],[60,0],[60,14],[20,14],[20,40],[0,40]]];
 const {plan}=build([stock,['pad',10,10,25,5,'min']]);
 assert.deepEqual(plan.bounds,[[0,60],[0,40],[-5,8]]);
 assert.ok(auditMaterial(plan.steps,[60,40,13]).accepted);
 bad([stock,['pad',10,40,25,5,'min']],'PAD_OUTSIDE');
 bad([stock,['pad',10,18,12,5,'max']],'PAD_OUTSIDE');
 bad([['cylinder',40,8],['pad',8,12,12,5,'max']],'PAD_OUTSIDE');
 const circular=build([['cylinder',40,8],top],[40,40,13]);
 assert.ok(auditMaterial(circular.plan.steps,[40,40,13]).accepted);
});

test('invalid order, unsupported stock, tangencies and invalid geometries are rejected',()=>{
 assert.throws(()=>build([plate,['pad',16,0,0,5]]),/ARITY pad/);
 bad([top],'BASE_REQUIRED');
 bad([plate,['pad',16,0,0,0,'max']],'PAD_SPEC');
 bad([plate,['pad',-16,0,0,5,'max']],'PAD_SPEC');
 bad([plate,['pad',16,0,0,5,'side']],'PAD_SPEC');
 bad([plate,['pad',16,22,0,5,'max']],'PAD_OUTSIDE');
 bad([plate,top,['pad',8,12,0,5,'max']],'PAD_COLLISION');
 bad([plate,['hole',6,0,0],top],'PAD_ORDER');
 bad([plate,['pocket',2,[[-3,-3],[3,-3],[3,3],[-3,3]],'max'],top],'PAD_ORDER');
 bad([plate,top,['boss',2,[[-3,-3],[3,-3],[3,3],[-3,3]],'max']],'PAD_ORDER');
 bad([['turn',[[0,40,0],[8,40,0]]],top],'PAD_BASE');
});

test('subsequent drills check both the rim and the local floor in global tool coordinates',()=>{
 bad([plate,top,['hole',6,5,0]],'PAD_CUT_RIM');
 bad([plate,top,['hole',6,0,0,'X']],'PAD_CUT_AXIS');
 bad([plate,top,['blind',6,14,0,5,'max']],'PAD_BLIND_FLOOR');
 bad([plate,top,['blind',6,14,0,8,'min']],'PAD_BLIND_FLOOR');
 const p=build([plate,top,['blind',6,14,0,7,'max'],['blind',6,0,0,9,'min']]).plan;
 assert.equal(p.hole_count,2);
 assert.ok(auditMaterial(p.steps,[60,40,13]).accepted);
});

test('explicitly isolated experiments reject both DSL and direct IR when pad is disabled',()=>{
 const {body}=build([plate,top]),ir=body.passport.engineering;
 const raw=structuredClone(ir);
 raw.construction[1].axis='Y';
 assert.ok(compile({...record,body},raw).issues.some(i=>i.detail==='PAD_SPEC'));
 process.env.TFLEX_STUDY_117='schema';
 assert.throws(()=>build([plate,top]),/UNKNOWN_COMMAND/);
 assert.ok(compile({...record,body},ir).issues.some(i=>i.detail==='UNSUPPORTED_FEATURE pad'));
 assert.equal(build([plate],[60,40,8]).plan.steps.length,1);
});
