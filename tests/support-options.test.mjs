import test from 'node:test';
import assert from 'node:assert/strict';
import {supportViews,supportOptions,validateSupportSelections} from '../mcp/vision/support-options.mjs';
import {shapeDraft} from '../mcp/vision/shape.mjs';

test('Support IDs are scoped by revision, source, view and verified line evidence',()=>{
 const record={drawing_id:'sheet',revision:5};
 const views=new Map([['V1','V1'],['V2','V2']]);
 const common={status:'candidate',axis:'X',kind:'overall',nominal_mm:20,anchors:[[10,4],[30,4]]};
 const analysis={dimensions:{ambiguous:['L3'],links:[
  {...common,label_id:'L1',ref:'m1',view_id:'V1'},
  {...common,label_id:'L2',ref:'m2',view_id:'V2'},
  {...common,label_id:'L3',ref:'m3',view_id:'V1'}
 ]}};
 const options=supportOptions(record,analysis,views);
 const row={support_id:options[0].id,ref:'m1',view:'V1',parameter:'f1.x'};
 assert.doesNotThrow(()=>validateSupportSelections([row],options));
 for(const wrong of [{...row,ref:'m2'},{...row,view:'V2'},{...row,parameter:'f1.y'},
  {support_id:options[2].id,ref:'m3',view:'V1'}])
  assert.throws(()=>validateSupportSelections([wrong],options),/SUPPORT_SELECTION_MISMATCH/);
 assert.throws(()=>validateSupportSelections([row],supportOptions({...record,revision:6},analysis,views)),
  /SUPPORT_SELECTION_MISMATCH/);
});
test('Projection and catalogue view IDs join only on a unique overlapping region',()=>{
 const views=[{id:'V1',box:[0,0,120,70]},{id:'V2',box:[140,0,100,80]}];
 const front={id:'P8',box:[2,3,110,55]},side={id:'P4',box:[143,2,96,70]};
 assert.deepEqual([...supportViews([front,side],views)],[['P8','V1'],['P4','V2']]);
 assert.deepEqual([...supportViews([front,{...front,id:'P9'},side],views)],[['P4','V2']]);
});

test('catalogue evidence writes the exact stock parameter without a supplied locator',()=>{
 const drawing={views:[{id:'V1',box:[0,0,200,160]}]};
 const record={drawing_id:'sheet',revision:4,source:{width:200,height:160,sha256:'source'},
  body:{ignored_ids:[],features:[],passport:{views:[]}},
  ocr:{candidates:[{id:'m1',box:[158,60,30,15],text:'18',role:'size',kind:'linear'}]}};
 const proof={id:'z-proof',ref:'m1',view_id:'V1',axis:'Z',kind:'overall',status:'candidate',
  anchors_px:[[165,20],[165,110]],extension_ids:['upper','lower']};
 const draft={ops:[['block',50,40,'m1']],size_mm:[50,40,18],description:'Заготовка',
  datum:{origin:'Центр заготовки',axes:'XYZ'},views:[{id:'V1',kind:'view',label:'Боковой',reviewed:true}],
  evidence:[{op:1,parameter:'z',ref:'m1',view:'V1',support_id:proof.id}]};
 const result=shapeDraft(record,drawing,draft,undefined,[proof]);
 assert.equal(result.body.features[0].parameters.z.status,'confirmed');
 assert.equal(result.body.features[0].parameters.z.source_ref,'m1');
 assert.match(result.body.features[0].parameters.z.locator,/upper и lower/);
 assert.equal(result.selected_supports[0].parameter,'f1.z');
 assert.equal(draft.evidence[0].locator,undefined);
 for(const change of [
  x=>{x.evidence[0].parameter='x';},x=>{x.evidence[0].support_id='stale';},
  x=>{x.evidence[0].view='V2';},x=>{x.views[0].reviewed=false;},
 ]){
  const bad=structuredClone(draft);change(bad);
  assert.throws(()=>shapeDraft(record,drawing,bad,undefined,[proof]),/SUPPORT_PARAMETER/);
 }
});
