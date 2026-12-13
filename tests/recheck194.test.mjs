import test from 'node:test';
import assert from 'node:assert/strict';
import {recheckView} from '../mcp/vision/recheck194.mjs';
const src={width:100,height:100,data:Buffer.alloc(100*100*4,255)};
const layout={status:'candidate',plan:'a',front:'b',side:'c'};
const views=[{id:'a',box:[0,0,36,45],axes:['X','Y']},{id:'b',box:[5,80,40,20],axes:['X','Z']}];
const report={layout_candidates:[layout],views};
test('crop preserves source resolution, includes margins and selects the axis',()=>{
 const {fragments:[f]}=recheckView(src,report,'Z');
 assert.equal(f.view_id,'b');
 assert.deepEqual(f.box,[0,71,54,29]);
 const png=Buffer.from(f.png,'base64');
 assert.equal(png.readUInt32BE(16),54);
 assert.equal(png.readUInt32BE(20),29);
 assert.equal(recheckView(src,report,'Z','a').fragments.length,0);
});
test('ambiguous layout requires explicit view and huge crops are bounded',()=>{
 const ambiguous={views,layout_candidates:[layout,layout]};
 assert.deepEqual(recheckView(src,ambiguous,'X').fragments,[]);
 assert.equal(recheckView(src,ambiguous,'X','a').fragments[0].view_id,'a');
 const large={views:[{id:'a',box:[1,1,2500,2500]}],layout_candidates:[]};
 assert.equal(recheckView({width:3000,height:3000},large,undefined,'a').warnings[0],'SELECT_SMALLER_FRAGMENT');
});
