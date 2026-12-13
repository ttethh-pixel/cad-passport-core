import test from 'node:test';
import assert from 'node:assert/strict';
import {compareSheet} from '../mcp/vision/interpret110.mjs';

const make=(origin,ops,frame)=>({origin,ops,frame,variant_id:origin,
 preview:{status:'review',score:.8},guard:{blocked:false,warnings:[]}});
const block=['block',75,30,8],hole=['hole',4,2,0];
const sheet=make('sheet_outline_side',[block],'side');
const result=(...choices)=>({summary:{},candidates:[...choices,sheet]});
test('a surviving machined alternative keeps a bare extrusion out of the first comparison',()=>{
 const r=result(make('possible_bore',[block,hole]));
 assert.deepEqual(compareSheet(r).variant_ids,['possible_bore']);
 assert.deepEqual(compareSheet(r).deferred,[{variant_id:sheet.variant_id,reasons:['VERIFY_MACHINING_BEFORE_REPLACEMENT']}]);
 assert.equal(compareSheet(r,['hypotheses'],false).variant_ids.length,2);
 assert.equal(r.candidates.length,2);
});
test('an unverified draft or rejected machining alternative does not suppress the sheet',()=>{
 const rejected=make('possible_bore',[block,hole]);
 rejected.guard.blocked=true;
 assert.ok(compareSheet(result(make('draft',[block,hole]),rejected)).variant_ids.includes(sheet.variant_id));
 assert.ok(!compareSheet(result(make('stock',[['ring',30,20,4]]))).variant_ids.includes(sheet.variant_id));
});
