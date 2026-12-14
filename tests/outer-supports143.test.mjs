import assert from 'node:assert/strict';
import test from 'node:test';
import {outerSupports143} from '../mcp/vision/outer-supports143.mjs';

function canvas() {
  const width = 400, height = 240;
  const data = new Uint8Array(width * height * 4).fill(255);
  const draw = (x0,y0,x1,y1) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = (y * width + x) * 4;
      data.fill(0, i, i + 3);
    }
  };
  return {src:{width,height,data},draw};
}

const edge = (id, axis, coordinate_px, interval_px) =>
  ({id, axis, coordinate_px, interval_px, layer:'outer'});
const unknown = point_px => ({kind:'unknown', source:'unverified_support', point_px});

function datum(link, evidence) {
  return {label_id:link.label_id, view_id:link.view_id, axis:link.axis, status:'review',
    from:evidence[0].kind, to:evidence[1].kind,evidence};
}

function remoteFixture() {
  const {src, draw} = canvas();
  const make = (id, axis, x) => {
    draw(x,45,x + 1,105);
    draw(x,45,x + 90,46);
    draw(x,104,x + 90,105);
    draw(x,138,x,150);
    const view = {id, box:[x-1,30,120,100], boundaries:[
      edge(id+'wall','y',x,[45,105]), edge(id+'top','x',45,[x,x+90]),
      edge(id+'bottom','x',105,[x,x+90])
    ]};
    const a = [x,150], b = [x+60,150];
    const link = {label_id:'label-'+id, view_id:id, axis, kind:'step', anchors:[a,b],
      span_px:60, arrow_evidence:[true,true], nominal_mm:null};
    return {view, link, datum:datum(link,[unknown(a),{kind:'axis', point_px:b,
      source:'projected_center',projections:[{view_id:'plan',centers_px:[[180,215]],radius_px:25}]}])};
  };
  const items = [make('main','X',30),make('side','Y',190)];
  const sheet = {material:{views:[...items.map(x=>x.view),{id:'plan',box:[90,180,180,55]}]},
    roles:{layout:{status:'candidate',front:'main',side:'side',plan:'plan'},
      views:[{id:'main',axes:['X','Z']},{id:'side',axes:['Y','Z']}]},
    dimensions:{links:items.map(x=>x.link),datums123:items.map(x=>x.datum),ambiguous:[]}};
  return {src,draw,sheet};
}

function hiddenFixture() {
  const {src,draw} = canvas();
  const view = {id:'side',box:[40,25,110,60],boundaries:[
    edge('base','x',83,[44,145]), edge('left','y',44,[30,83]), edge('right','y',145,[30,83])
  ]};
  draw(44,82,145,83);
  draw(44,30,45,83);
  draw(144,30,145,83);
  const links = ['left','right'].map((label_id,k) => ({
    label_id,view_id:view.id,axis:'Z',kind:'step',arrow_evidence:[true,true],nominal_mm:null,
    anchors:[[k?170:20,66],[k?170:20,83]],
  }));
  const datums123 = links.map((link,k) => datum(link,[
    {kind:'edge',source:'hidden_tee',segment:'concealed-wall',point_px:link.anchors[0],
      path:{opposite:links[1-k].label_id}},unknown(link.anchors[1])
  ]));
  return {src,sheet:{material:{views:[view]},dimensions:{links,datums123,ambiguous:[]}}};
}

test('projects a recessed exterior wall only with reciprocal independent-view corroboration', () => {
  const {src,sheet} = remoteFixture();
  const links = structuredClone(sheet.dimensions.links);
  assert.equal(outerSupports143(src,sheet),2);
  assert.deepEqual(sheet.dimensions.datums123.map(d=>d.evidence[0].support_px),[[30,105],[190,105]]);
  assert.ok(sheet.dimensions.datums123.every(d=>d.status==='review' && d.to==='axis'));
  assert.deepEqual(sheet.dimensions.links,links);
  assert.equal(outerSupports143(src,sheet),0);
});

test('preserves uncertainty for a conflicting source circle or an interrupted contour', () => {
  const moved = remoteFixture();
  moved.sheet.dimensions.datums123[0].evidence[1].projections[0].centers_px[0][0] += 40;
  assert.equal(outerSupports143(moved.src,moved.sheet),0);
  const broken = remoteFixture();
  for (let y = 60; y < 90; y++) for (let x = 30; x <= 31; x++) {
    const i = (y * broken.src.width + x) * 4;
    broken.src.data.fill(255,i,i+3);
  }
  assert.equal(outerSupports143(broken.src,broken.sheet),0);
});

test('recognizes opposite ends of one visible base with a reciprocal hidden support', () => {
  const {src,sheet} = hiddenFixture();
  assert.equal(outerSupports143(src,sheet),2);
  assert.deepEqual(sheet.dimensions.datums123.map(d=>d.evidence[1].support_px),[[44,83],[145,83]]);
  assert.ok(sheet.dimensions.datums123.every(d=>d.from==='edge' && d.to==='outer'));
});

test('rejects separate hidden walls and conflicting invisible geometry', () => {
  const mismatch = hiddenFixture();
  mismatch.sheet.dimensions.datums123[1].evidence[0].segment = 'another-hidden-wall';
  assert.equal(outerSupports143(mismatch.src,mismatch.sheet),0);
  const hatch = hiddenFixture();
  hatch.sheet.material.views[0].boundaries.push({...edge('hatch','x',83,[45,145]),layer:'hatch'});
  assert.equal(outerSupports143(hatch.src,hatch.sheet),0);
});
