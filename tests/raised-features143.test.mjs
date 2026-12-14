import {test} from 'node:test';
import assert from 'node:assert/strict';
import {associateRaisedFeatures143} from '../mcp/vision/raised-features143.mjs';

function sample({shape='box', width=40, offset=20, other=false, support=true, secondHeight=25, side='top'}={}){
  const src={width:365,height:255,data:Buffer.alloc(365*255*4,255)};
  let next=0;
  function pixel(x,y){
    const index=(Math.round(y)*src.width+Math.round(x))*4;
    src.data.fill(0,index,index+3);
  }
  function line(axis,u,a,b){
    for(let v=a;v<=b;v++)axis==='x'?pixel(v,u):pixel(u,v);
  }
  function edge(view,axis,coordinate_px,a,b,layer='outer'){
    view.boundaries.push({id:'E'+(++next),axis,coordinate_px,interval_px:[a,b],layer});
    line(axis,coordinate_px,a,b);
  }
  function view(id,x,y,w,h){return {id,box:[x,y,w,h],boundaries:[]};}
  const front=view('facade',100,10,100,80),sideView=view('end',230,10,100,80),plan=view('plan',100,125,100,100);
  const footprintX=150-width/2;
  function elevation(v,start,depth){
    const x=v.box[0], cap=side==='top'?10:90, shoulder=side==='top'?cap+depth:cap-depth;
    const otherEnd=side==='top'?90:10;
    const interval=(a,b)=>a<b?[a,b]:[b,a];
    edge(v,'x',cap,x+start,x+start+width);
    edge(v,'x',shoulder,x,x+100,'inner');
    edge(v,'y',x+start,...interval(cap,shoulder));
    edge(v,'y',x+start+width,...interval(cap,shoulder));
    edge(v,'y',x,...interval(shoulder,otherEnd));
    edge(v,'y',x+100,...interval(shoulder,otherEnd));
  }
  elevation(front,footprintX-front.box[0],25);
  elevation(sideView,offset,secondHeight);
  function footprint(y){
    if(shape==='box'){
      edge(plan,'x',y,footprintX,footprintX+width,'inner');
      edge(plan,'x',y+width,footprintX,footprintX+width,'inner');
      edge(plan,'y',footprintX,y,y+width,'inner');
      edge(plan,'y',footprintX+width,y,y+width,'inner');
    }else{
      const radius=width/2;
      for(let i=0;i<720;i++){
        if(shape==='dashed'&&i%40>=25||shape==='partial'&&i>=430)continue;
        const a=i*Math.PI/360;
        pixel(150+radius*Math.cos(a),y+radius+radius*Math.sin(a));
      }
    }
  }
  if(support)footprint(125+offset);
  if(other)footprint(225-offset-width);
  const sheet={roles:{layout:{status:'candidate',plan:plan.id,front:front.id,side:sideView.id},views:[]},
    material:{views:[front,sideView,plan]}};
  return {src,sheet};
}

function verify(options){
  const {src,sheet}=sample(options);
  return associateRaisedFeatures143(src,sheet);
}

test('combines a stepped silhouette and one planar footprint as one review-only item',()=>{
  const result=verify();
  assert.equal(result.status,'CHECK_NOMINALS');
  assert.equal(result.ready_for_construction,false);
  assert.equal(result.units,'source_px');
  assert.equal(result.items.length,1);
  const [item]=result.items;
  assert.deepEqual(item.footprint_box_px,[130,145,40,40]);
  assert.deepEqual(item.height_px,[25,25]);
  assert.equal(item.footprint,'straight_sides');
  assert.deepEqual(item.observations.map(r=>r.view_id),['plan','facade','end']);
  assert.deepEqual(item.requires,['READ_HEIGHT','READ_FOOTPRINT','VERIFY_DATUM']);
});

test('recognizes a centered circular footprint without counting the two conventions twice',()=>{
  const result=verify({shape:'circle',offset:30});
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].footprint,'circular_outline');
  assert.deepEqual(result.items[0].footprint_box_px,[130,155,40,40]);
});

test('interrupted circumference needs repeated short gaps and support in all quadrants',()=>{
  const dashed=verify({shape:'dashed',width:72,offset:14});
  assert.equal(dashed.items.length,1);
  assert.equal(dashed.items[0].footprint_visibility,'interrupted_trace');
  const partial=verify({shape:'partial',width:72,offset:14});
  assert.equal(partial.items.length,0);
  assert.equal(partial.requests[0].code,'CHECK_UNTRACED_FOOTPRINT');
});

test('retains bottom projection orientation without supplying the datum',()=>{
  const result=verify({side:'bottom'});
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].projection_end,'bottom');
  assert.ok(result.items[0].requires.includes('VERIFY_DATUM'));
});

test('requires a definite footprint and keeps reflected alternatives for review',()=>{
  for(const [options,code] of [[{support:false},'CHECK_UNTRACED_FOOTPRINT'],
    [{other:true},'CHECK_COMPETING_FOOTPRINTS']]){
    const result=verify(options);
    assert.equal(result.status,'CHECK_FOOTPRINT');
    assert.equal(result.items.length,0);
    assert.equal(result.ready_for_construction,false);
    assert.equal(result.requests[0].code,code);
    assert.equal(result.requests[0].candidate_boxes_px.length,2);
  }
});

test('does not associate a feature from a single elevation or competing heights',()=>{
  const {src,sheet}=sample();
  sheet.material.views[1].boundaries=sheet.material.views[1].boundaries.filter(e=>e.axis!=='y');
  assert.equal(associateRaisedFeatures143(src,sheet).items.length,0);
  assert.equal(verify({secondHeight:40}).items.length,0);
});

test('suggests only height labels whose two angular endpoints align with this raised feature',()=>{
  const {src,sheet}=sample();
  sheet.roles.views=[{id:'facade',axes:['X','Z']},{id:'end',axes:['Y','Z']},{id:'plan',axes:['X','Y']}];
  const sameView={view_id:'facade',axis:'Z',kind:'step',box:[201,15,20,15],arrow_evidence:[true,true]};
  sheet.dimensions={links:[
    {...sameView,label_id:'height',anchors:[[208,35],[208,10]]},
    {...sameView,label_id:'base',anchors:[[208,35],[208,90]]},
    {...sameView,label_id:'nearby',anchors:[[208,40],[208,15]]},
    {...sameView,label_id:'badArrow',anchors:[[209,10],[209,35]],arrow_evidence:[true,false]},
    {...sameView,label_id:'inPlan',view_id:'plan',anchors:[[208,10],[208,35]]},
  ]};
  const result=associateRaisedFeatures143(src,sheet);
  assert.deepEqual(result.items[0].height_reading_candidates.map(x=>x.label_id),['height']);
  assert.equal(result.ready_for_construction,false);
});
