import test from 'node:test';
import assert from 'node:assert/strict';
import {short122} from '../mcp/vision/short122.mjs';

function fixture({vertical=false, witness=false, offset=false, flat=false, one=false,
                  colour=false, crossing=false, overall=false, tails=true}={}) {
  const width=220,height=220,data=new Uint8Array(width*height*4).fill(255);
  const dot=(u,v)=>data.fill(0,4*(vertical?u*width+v:v*width+u),
    4*(vertical?u*width+v:v*width+u)+(colour?2:3));
  for (const d of [-1,1]) {
    if (one && d===1) continue;
    const tip=100+d*9;
    if (witness) for (let v=20;v<=67;v++) dot(tip,v);
    if (tails) for (let k=16;k<=31;k++) dot(tip+k*d,40);
    if (crossing) for (let v=22;v<60;v++) dot(tip+17*d,v);
    for (let k=0;k<=15;k++) {
      const half=flat?5:Math.floor(k/3);
      for (let v=-half;v<=half;v++) dot(tip+d*k,40+v);
    }
  }
  const rect=(a,b,w,h)=>vertical?[b,a,h,w]:[a,b,w,h];
  const box=offset?rect(150,30,42,21):rect(94,30,13,21);
  const views=[{id:'v',axes:['X','Y'],box:overall?rect(91,67,18,100):rect(50,67,100,100)}];
  return [{width,height,data},[{id:'l',box,rotation:0}],{roles:{views},material:{views},dimensions:{links:[]}}];
}

test('external tips bracket text in either axis even without a witness',()=>{
  for (const vertical of [true,false]) {
    const inputs=fixture({vertical,crossing:true}),before=structuredClone(inputs);
    const [l]=short122(...inputs);
    assert.deepEqual(inputs,before);
    assert.deepEqual(l.anchors,vertical?[[40,91],[40,109]]:[[91,40],[109,40]]);
    assert.equal(l.axis,vertical?'Y':'X');
    assert.equal(l.kind,'step');
    assert.equal(l.origin,'short_external');
    assert.equal(l.status,'review');
    assert.equal(l.nominal_mm,null);
    assert.equal(l.outside_text,false);
  }
});

test('a caption beyond both arrows requires two witnesses',()=>{
  assert.deepEqual(short122(...fixture({offset:true})),[]);
  const [l]=short122(...fixture({offset:true,witness:true,overall:true}));
  assert.equal(l.kind,'overall');
  assert.equal(l.outside_text,true);
  assert.equal(l.span_px,18);
});

test('reject leaders, bars, missing tails, coloured strokes and ambiguous views',()=>{
  for (const opts of [{one:true},{flat:true},{tails:false},{colour:true}])
    assert.deepEqual(short122(...fixture(opts)),[]);
  const args=fixture(),views=args[2].material.views;
  views.push({...views[0],id:'b'});
  assert.deepEqual(short122(...args),[]);
});

test('protect frame labels and established nominals',()=>{
  const args=fixture();
  args[2].dimensions.links.push({label_id:'l',nominal_mm:3});
  assert.deepEqual(short122(...args),[]);
  args[2].dimensions.links=[];
  args[1][0].review120='frame_context';
  assert.deepEqual(short122(...args),[]);
});
