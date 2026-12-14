import test from 'node:test';
import assert from 'node:assert/strict';
import {roleGeometry137} from '../mcp/vision/role-geometry137.mjs';

function profile(id,left,top,stops,{width=240,height=80}={}){
 const box=[left,top,width,height];
 const boundaries=stops.flatMap((x,k)=>{
  const interval_px=[left+x,left+x+12];
  return [top+18,top+height-18].map((coordinate_px,side)=>({
   id:`${id}-${k}-${side}`,axis:'x',layer:'outer',coordinate_px,interval_px
  }));
 });
 return {id,box,boundaries};
}

const positions=[20,63,102];
const a=()=>profile('a',7,11,positions);
const b=()=>profile('b',7,121,positions);
const sheet=(...views)=>({material:{views},roles:{views:views.map(({id})=>({id,role:'unknown'}))}});
const check=s=>roleGeometry137(s,'a','horizontal');

test('finds a unique peer using independent stations and leaves the view direction unsigned',()=>{
 const result=check(sheet(a(),b()));
 assert.equal(result.peer_view_id,'b');
 assert.equal(result.orientation,'unresolved');
 assert.deepEqual(result.view_extent_px,[7,246]);
 assert(result.stations.length>=3&&result.stations.every(p=>p.view_boundary_ids.length>=2&&p.peer_boundary_ids.length>=2));
 assert.deepEqual(check(sheet(a(),b(),profile('c',7,231,[130,167,203]))),result);
});

test('rejects coincident bounding boxes with unrelated inner geometry',()=>{
 assert.equal(check(sheet(a(),profile('b',7,121,[128,146,169]))),null);
 assert.equal(check(sheet(a(),profile('b',16,121,positions))),null);
});

test('rejects a second indistinguishable peer and symmetric mirrored profiles',()=>{
 assert.equal(check(sheet(a(),b(),profile('c',7,231,positions))),null);
 const symmetric=[20,61,166,207];
 assert.equal(check(sheet(profile('a',7,11,symmetric),profile('b',7,121,symmetric))),null);
});

test('does not rely on hidden lines, unilateral fragments, rotated axis or section',()=>{
 const hidden=b();
 hidden.boundaries.forEach(e=>{e.layer='hidden'});
 assert.equal(check(sheet(a(),hidden)),null);
 const unilateral=b();
 unilateral.boundaries=unilateral.boundaries.filter((_,i)=>i%2);
 assert.equal(check(sheet(a(),unilateral)),null);
 assert.equal(roleGeometry137(sheet(a(),b()),'a','vertical'),null);
 const section=sheet(a(),b());
 section.roles.views[1].section=true;
 assert.equal(check(section),null);
});

test('registration is unchanged by an unverified caption becoming front or back',()=>{
 const s=sheet(a(),b());
 const baseline=check(s);
 assert(baseline);
 for(const role of ['front','back','plan']){
  s.roles.views[0].role=role;
  assert.deepEqual(check(s),baseline);
 }
});
