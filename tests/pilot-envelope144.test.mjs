import assert from 'node:assert/strict';
import test from 'node:test';
import {envelopeEvidence144,reviewEnvelope144} from '../scripts/pilot-144/envelope.mjs';

const frame=(label_id,kind='overall',bases=['outer','outer'])=>({label_id,kind,bases,
  view_id:'P1',axis:'z',anchors_px:[[10,20],[10,90]]});

test('envelope review keeps local depths and dimensions outside an outer-span comparison',()=>{
  const evidence=envelopeEvidence144([{evidence:[frame('L1'),frame('L2','step'),frame('L3','overall',['outer','axis'])],
    accepted:[],waiting_unit:[{label_id:'L1',value:10,literal:'10'},{label_id:'L2',value:4,literal:'4'},
      {label_id:'L3',value:17,literal:'17'}]}]);
  assert.deepEqual(evidence[0].rows.map(r=>r.label_id),['L1']);
  const wrong=reviewEnvelope144(evidence,{size_mm:[80,80,4],ops:[['cylinder',80,4],['hole',3,0,0]]});
  assert.deepEqual(wrong,[{axis:'Z',code:'CHECK_OUTER_HYPOTHESIS',draft_mm:4,stock_mm:4,printed_value:10,label_ids:['L1']}]);
  const headingOnly=reviewEnvelope144(evidence,{size_mm:[80,80,10],ops:[['cylinder',80,4]]});
  assert.equal(headingOnly[0].stock_mm,4);
  assert.deepEqual(reviewEnvelope144(evidence,{size_mm:[80,80,10],ops:[['cylinder',80,10]]}),[]);
});

test('confirmed lengths use measured units and contradictory outer spans stay open',()=>{
  const page={evidence:[frame('L1'),frame('L2')],waiting_unit:[],accepted:[
    {label_id:'L1',value:1,unit:'cm',literal_evidence:{literal:'1 cm'}},
    {label_id:'L2',value:10,unit:'mm',literal_evidence:{literal:'10 mm'}}]};
  assert.equal(reviewEnvelope144(envelopeEvidence144([page]),{size_mm:[1,1,4]})[0].expected_mm,10);
  page.accepted[1].value=8;
  assert.deepEqual(reviewEnvelope144(envelopeEvidence144([page]),{size_mm:[1,1,4]}),
    [{axis:'Z',code:'OUTER_READING_DISAGREEMENT',label_ids:['L1','L2']}]);
});
