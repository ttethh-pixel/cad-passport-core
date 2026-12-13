import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wall113} from '../mcp/vision/wall113.mjs';

const shaft=['turn',[[-7,14,0],[5,14,0],[5,8,0],[9,8,0],[9,20,0],[16,20,0]]];
const block=['block',40,20,10];
const square=[[-3,-3],[3,-3],[3,3],[-3,3]];
const run=(...ops)=>wall113({ops});
const codes=(...ops)=>run(...ops).issues.map(x=>x.code);

test('internal neck, end trim, thin wall and complete removal are distinct',()=>{
 const r=run(shaft,['hole',8,0,0]);
 assert.equal(r.issues[0].op,2);
 assert.equal(r.issues[0].code,'WALL_SPLIT');
 assert.equal(r.checks[1].z_mm,5);
 assert.deepEqual(codes(shaft,['hole',14,0,0]),[]);
 assert.deepEqual(codes(shaft,['hole',20,0,0]),['WALL_EMPTY']);
 const thin=run(shaft,['hole',7.999,0,0]);
 assert.deepEqual(thin.issues,[]);
 assert.ok(Math.abs(thin.checks[1].wall_mm-.0005)<1e-9);
});
test('blind depth is measured from the specific entry face',()=>{
 assert.deepEqual(codes(shaft,['blind',10,0,0,8,'min']),[]);
 assert.deepEqual(codes(shaft,['blind',10,0,0,8,'max']),['WALL_SPLIT']);
 assert.deepEqual(codes(shaft,['blind',10,0,0,7,'max']),[]);
 assert.deepEqual(codes(block,['blind',3,0,0,10,'max']),['WALL_DEPTH']);
 assert.equal(run(block,['blind',3,0,0,10,'max','X']).checks[1].floor_limit_mm,30);
});
test('taper cut and previously drilled channel',()=>{
 const cone=['turn',[[0,20,2],[10,10,2],[25,16,0]]];
 assert.deepEqual(codes(cone,['hole',12,0,0]),['WALL_SPLIT']);
 assert.deepEqual(codes(cone,['hole',9,0,0]),[]);
 assert.deepEqual(codes(['ring',20,6,10],['hole',6,0,0]),['WALL_NO_CUT']);
 assert.deepEqual(codes(['ring',20,6,10],['hole',7,0,0]),[]);
 assert.deepEqual(codes(block,['hole',8,0,0],['blind',6,0,0,3,'min']),['WALL_NO_CUT']);
});
test('web thickness and remaining floor are advisory for interacting bores',()=>{
 const r=run(block,['blind',4,0,0,4,'min'],['blind',4,0,0,5,'max'],['hole',4,6,0]);
 assert.equal(r.checks[2].axial_gap_mm,1);
 assert.equal(r.checks[3].parallel_web_mm,2);
 assert.deepEqual(r.issues,[]);
 const p=run(block,['pattern',4,0,0,4,12]);
 assert.ok(Math.abs(p.checks[1].pitch_web_mm-(Math.sqrt(72)-4))<1e-8);
 assert.equal(p.checks[1].edge_limit_mm,2);
 assert.deepEqual(codes(block,['pattern',4,0,0,4,24]),[]);
});
test('pockets and added material use local bounds conservatively',()=>{
 assert.deepEqual(codes(block,['pocket',3,square.slice(0,2),'max']),['WALL_CONTOUR']);
 assert.deepEqual(codes(block,['pocket',10,square,'max']),['WALL_DEPTH']);
 const r=run(block,['boss',5,square,'min'],['pocket',12,square,'max']);
 assert.equal(r.checks[2].floor_limit_mm,3);
 assert.deepEqual(r.issues,[]);
 assert.deepEqual(codes(['profile',4,square],['hole',1,10,5]),['WALL_NO_CUT']);
});
test('unresolved dimensions, invalid stocks and shifted axes never trigger an axial proof',()=>{
 assert.deepEqual(codes(shaft,['hole','D1',0,0],['hole',10,0,0]),[]);
 assert.deepEqual(codes(shaft,['hole',9,1,0]),[]);
 assert.deepEqual(codes(shaft,['hole',8,0,9,'Y']),[]);
 assert.deepEqual(codes(['turn',[[0,2,2],[3,2,2]]],['hole',4,0,0]),[]);
 for(const plan of [null,{}, {ops:[null]}, {ops:[block,{},null]}, {ops:[['turn',{}]]}]){
  assert.deepEqual(wall113(plan).issues,[]);
 }
});
