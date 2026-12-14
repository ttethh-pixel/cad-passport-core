import assert from 'node:assert/strict';
import test from 'node:test';
import {views136} from '../mcp/vision/views136.mjs';

function example(){
 const width=132,height=100,data=Buffer.alloc(width*height*4,255);
 const labels=[
  {id:'D',box:[40,63,10,6],reading_box120:[38,62,14,8],turn120:0},
  {id:'A',box:[27,55,8,6],turn120:0},
  {id:'B',box:[59,55,8,6],turn120:0},
  {id:'X',box:[25,18,10,6],turn120:0}
 ];
 const local_links=[['D',[[20,68],[80,68]]],['A',[[20,56],[48,56]]],['B',[[48,56],[80,56]]]]
  .map(([label_id,anchors])=>({label_id,view_id:'v',anchors,status:'review'}));
 const chain={view_id:'v',direction:'horizontal',total_id:'D',part_ids:['A','B'],code:'READ_CAPTION'};
 const traces=['s1','s2','s3'].map(id=>({code:'CONTINUOUS',boundary_ids:[id]}));
 const sheet={material:{views:[{id:'v',box:[20,10,61,36]}]},roles:{views:[{id:'v',role:'unknown'}]},
  dimensions:{local122:{local_links},links:[],ambiguous:[]},
  caption_review123:{requests:[{view_id:'v',caption_id:'C',local_ids:['D','A','B']}]},
  fragments:[{label_id:'C',view_id:'v',purpose:'view_caption',png:'caption'}],
  local131:{chains:[chain]},views132:{chains:[{...chain,traces}]}};
 return [{width,height,data},sheet,labels];
}

test('expose a closed local chain and frames while keeping the view and drawing intact',()=>{
 const [src,sheet,labels]=example();
 const snapshot=structuredClone(sheet);
 const {local136,fragments}=views136(src,sheet,labels);
 assert.equal(fragments,undefined);
 assert.equal(local136.views[0].chains.length,1);
 assert(local136.views[0].items.every(i=>i.status==='CONTINUOUS_WITNESSES'&&!i.axis));
 const page=views136(src,sheet,labels,{view_id:'v'});
 assert.deepEqual(page.fragments.map(f=>f.label_id),['view-v','C','D','A','B']);
 const context=page.fragments[0];
 assert.equal(context.context_scope,'view_and_dimensions');
 assert.deepEqual(context.source_from_image,[[1,0,context.crop[0]],[0,1,context.crop[1]]]);
 assert.deepEqual(page.local136.page,{view_id:'v',offset:0,next_offset:null,label_ids:['D','A','B']});
 assert.deepEqual(sheet,snapshot);
});

test('broken witnesses and locally disputed readings cannot look confirmed',()=>{
 const [src,sheet,labels]=example();
 sheet.views132.chains[0].traces[1].code='CHECK_STROKE';
 let view=views136(src,sheet,labels).local136.views[0];
 assert.equal(view.chains.length,0);
 assert(view.items.every(i=>i.status==='CHECK_LOCAL_ASSOCIATION'));
 sheet.dimensions.ambiguous=['D'];
 sheet.dimensions.links=[{label_id:'A'}];
 view=views136(src,sheet,labels).local136.views[0];
 assert.deepEqual(view.items.map(i=>i.label_id),['B']);
 sheet.roles.views[0].section=true;
 assert.deepEqual(views136(src,sheet,labels),{});
});

test('known sectional caption and multiple caption requests cannot assign a role',()=>{
 const [src,sheet,labels]=example();
 sheet.caption_evidence124={accepted:[{view_id:'v',role:'section',axes:null}],pending:[]};
 assert.deepEqual(views136(src,sheet,labels),{});
 sheet.caption_evidence124={accepted:[],pending:[{view_id:'v',reason:'UNKNOWN_CAPTION'}]};
 assert.equal(views136(src,sheet,labels).local136.views.length,1);
 sheet.caption_review123.requests.push({view_id:'v',caption_id:'another',local_ids:['D']});
 assert.deepEqual(views136(src,sheet,labels),{});
 assert.throws(()=>views136(src,sheet,labels,{view_id:'v'}),/UNKNOWN_LOCAL_VIEW/);
});

test('several pages serve each label once with no request for other view IDs',()=>{
 const [src,sheet,labels]=example();
 for(const id of ['A2','B2']){
  sheet.dimensions.local122.local_links.push({...sheet.dimensions.local122.local_links[1],label_id:id});
  labels.push({...labels[1],id});
  sheet.caption_review123.requests[0].local_ids.push(id);
 }
 const f=(view_id,offset)=>views136(src,sheet,labels,{view_id,offset}).local136.page;
 assert.deepEqual(f('v',0).label_ids,['D','A','B','A2']);
 assert.equal(f('v',0).next_offset,4);
 assert.deepEqual(f('v',4).label_ids,['B2']);
 assert.equal(f('v',4).next_offset,null);
 assert.throws(()=>f('w',0),/UNKNOWN_LOCAL_VIEW/);
 for(const value of [-1,1,8])assert.throws(()=>f('v',value),/INVALID_LOCAL_OFFSET/);
});

test('preserve conflicts when an orthogonal candidate crosses an ink row',()=>{
 const [src,sheet,labels]=example();
 const t={label_id:'X',box:labels[3].box,code:'CHECK_DIRECTION',candidates:[
  {view_id:'v',axis:'X',anchors:[[14,21],[53,21]]},
  {view_id:'v',axis:'Z',anchors:[[32,8],[32,43]]}
 ]};
 for(let x=14;x<=53;x++)src.data.fill(0,4*(21*src.width+x),4*(21*src.width+x)+3);
 sheet.dimensions.held133={items:[t]};
 sheet.dimensions.ambiguous=['X'];
 const conflict=()=>views136(src,sheet,labels).local136.direction_checks[0].candidates;
 const candidates=conflict();
 assert.equal(candidates.length,2);
 assert.equal(candidates[0].rotation_matches,true);
 assert.equal(candidates[1].rotation_matches,false);
 const a=candidates[0].tip_samples.map(x=>x.inward.hits);
 assert(a.every(x=>x>0));
 t.candidates[0].anchors.reverse();
 assert.deepEqual(conflict()[0].tip_samples.map(x=>x.inward.hits),a.reverse());
 labels[3].turn120=90;
 assert.equal(conflict()[1].rotation_matches,true);
 assert.deepEqual(sheet.dimensions.ambiguous,['X']);
 assert.equal(sheet.dimensions.held133.items.length,1);
});
