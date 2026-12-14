import test from 'node:test';
import assert from 'node:assert/strict';
import {geometry} from '../mcp/vision/checks.mjs';
import {solve} from '../mcp/vision/solver.mjs';
import {captionAnswers124} from '../mcp/vision/caption124.mjs';
import {corner124} from '../mcp/vision/corner124.mjs';

test('compare explicit angle readings without replacing one or assuming units',async()=>{
 const rules=[{kind:'angle_equal',refs:['A.front','A.right']}];
 for(const [value,unit,status] of [[35,'°','consistent_candidate'],[55,'deg','conflict'],[35,'mm','review'],[361,'°','conflict']]){
  const parameters={front:{status:'confirmed',unit:'deg',value:35},right:{status:'confirmed',unit,value}};
  const record={audit:{},body:{features:[{id:'A',parameters}]}};
  const before=structuredClone(record);
  assert.equal(geometry(record,rules).checks[0].status,status);
  assert.equal((await solve(record,rules)).status,status);
  assert.deepEqual(record,before);
 }
});

test('local readings stay separate from the section direction and unknown captions',()=>{
 const q=[{view_id:'P',caption_id:'C',local_ids:['L']}];
 const read=(text)=>({view_id:'P',caption_id:'C',text});
 for(const text of ['SECTION A-A','Разрез Б–Б','ISOMETRIC']){
   const r=captionAnswers124(q,[read(text)]);
   assert.equal(r.accepted[0].axes,null);assert(r.review_only);
 }
 assert.equal(captionAnswers124(q,[read('SECTION A-B')]).pending.length,1);
 assert.equal(captionAnswers124(q,[read('TOP'),read('BOTTOM')]).accepted.length,0);
 assert.equal(captionAnswers124(q,[]).pending.length,1);
 assert.throws(()=>captionAnswers124(q,[{...read('BOTTOM'),view_id:'other'}]));
 assert.deepEqual(captionAnswers124(q,[read('Вид спереди')]).accepted[0].axes,['X','Z']);
});
test('a wall requires a visible return, not a crossing',()=>{
 const view={box:[0,0,120,80],boundaries:[
   {axis:'y',layer:'outer',coordinate_px:36,interval_px:[10,50],id:'S'},
   {axis:'x',layer:'outer',coordinate_px:10,interval_px:[10,100],id:'T'}]};
 assert(!corner124(view,0,36));
 view.boundaries[1].interval_px[0]=36;
 assert.equal(corner124(view,0,36).wall,'S');
 view.boundaries[1].layer='hidden';
 assert(!corner124(view,0,36));
});
