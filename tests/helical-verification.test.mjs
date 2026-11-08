import test from 'node:test';import assert from 'node:assert/strict';
import {verifyPhysicalHelix,nominalHelixVolumeMm3} from '../mcp/helical-verification.mjs';
import {helicalSpec,helicalFixture} from './helical-fixture.mjs';
test('independent WORLD helix oracle verifies pitch, hand, radius, endpoints and explicit threshold',()=>{
 for(const axis of ['Z','X','Y'])for(const handedness of ['right','left']){const s={...helicalSpec(),axis,handedness,origin_mm:[10,-20,30]};const p=verifyPhysicalHelix(s,helicalFixture(s));assert.equal(p.status,'sampled_verified');assert.equal(p.global_error_bound_mm,null);assert.equal(p.metric_thread_verified,false);}
 assert.ok(Math.abs(nominalHelixVolumeMm3(helicalSpec())-22.0539804282)<1e-9);
});
test('aggregates and matching volume cannot disguise rings, wrong WORLD placement, pitch or profile',()=>{
 const s=helicalSpec();const mutate=[
 d=>{delete d.helix_evidence;},d=>{d.body_check_diagnostics.push({state:1});},d=>{d.helix_evidence.global_error_bound_mm=.001;},
 d=>{d.helix_evidence.edge_samples.forEach(e=>e.samples.forEach(p=>p.point_mm[2]=0));},
 d=>{d.helix_evidence.edge_samples.forEach(e=>e.samples.forEach(p=>p.point_mm[2]*=2));},
 d=>{d.helix_evidence.edge_samples.forEach(e=>e.samples.forEach(p=>p.point_mm[1]*=-1));},
 d=>{d.helix_evidence.edge_samples.forEach(e=>e.samples.forEach(p=>p.point_mm[0]+=1));},
 d=>{d.helix_evidence.edge_samples[0].samples[20].point_mm[0]+=.1;},
 d=>{d.helix_evidence.edge_samples[1]=structuredClone(d.helix_evidence.edge_samples[0]);},
 d=>{d.helix_evidence.edge_samples[0].samples=d.helix_evidence.edge_samples[0].samples.filter((_,i)=>i%128===0);},
 d=>{d.helix_evidence.edge_samples[0].samples.pop();},
 d=>{d.helix_evidence.face_type_counts={PlaneSurface:5};}
 ];for(const bad of mutate){const d=helicalFixture();d.sampled_verified=true;bad(d);assert.equal(verifyPhysicalHelix(s,d).status,'unverified');}
 assert.equal(verifyPhysicalHelix({...s,max_sampled_deviation_mm:undefined},helicalFixture()).status,'unverified');
});
