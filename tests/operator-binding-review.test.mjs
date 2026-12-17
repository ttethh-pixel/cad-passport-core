import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evidenceKey,operatorBindingReviews} from '../mcp/vision/human-review.mjs';

const support={
 ref:'offset',view_id:'V1',axis:'y',datum_endpoint_px:[10,92],centre_endpoint_px:[10,20],
 extensions:['datum','center'],scale_sources:['height','width'],px_per_mm:6,source_box:[10,40,20,18],
};
const mark={ref:'offset',kind:'linear',field:'value',unit:'mm',value:17,box:support.source_box};
function setup(){
 const q={id:'q',parameter:'draft.offset.offset',view_id:'V1',unit:'mm',box:[0,0,100,100],
  operator_review:support,options:[],decisions:[{scope:'source_observation',ref:'offset',value:12,unit:'mm'}]};
 const record={revision:3,source:{sha256:'synthetic'},body:{features:[],passport:{views:[]}},
  ocr:{candidates:[],managed_reading:{questions:[q]}}};
 q.evidence_key=evidenceKey(record,q);
 return {record,q};
}

test('operator observation produces only a proposal with the original verified support pair',()=>{
 const {record}=setup();
 const original=structuredClone(record);
 const [review]=operatorBindingReviews(record,[support],[mark]);
 assert.equal(review.status,'SOURCE_READING_CONFLICT');
 assert.equal(review.review_only,true);
 assert.equal(review.catalogue_value,17);
 assert.equal(review.observed_value,12);
 assert.deepEqual(review.proposed_source.datum_endpoint_px,[10,92]);
 assert.deepEqual(review.proposed_source.centre_endpoint_px,[10,20]);
 assert.deepEqual(record,original);
});

test('operator observation leaves missing or changed supports, wrong references and unread sizes unresolved',()=>{
 const {record,q}=setup();
 for(const conflicts of [[],[{...support,datum_endpoint_px:[10,84]}],[{...support,view_id:'V2'}]]){
  const [review]=operatorBindingReviews(record,conflicts,[mark]);
  assert.equal(review.status,'SUPPORT_REVIEW_REQUIRED');
  assert.equal(review.proposed_source,undefined);
 }
 q.decisions[0].ref='same-value-but-other-datum';
 assert.equal(operatorBindingReviews(record,[support],[mark])[0].status,'SUPPORT_REVIEW_REQUIRED');
 q.decisions[0].ref=mark.ref;
 q.decisions[0].value=4;
 assert.equal(operatorBindingReviews(record,[support],[mark])[0].status,'OBSERVATION_SUPPORT_MISMATCH');
 delete q.decisions[0].value;
 assert.equal(operatorBindingReviews(record,[support],[mark])[0].status,'OPERATOR_VALUE_REQUIRED');
 q.decisions[0].scope='unknown';
 assert.equal(operatorBindingReviews(record,[support],[mark])[0].status,'OPERATOR_UNDETERMINED');
});
