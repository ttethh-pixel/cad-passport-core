import assert from 'node:assert/strict';
import test from 'node:test';
import {createRequire} from 'node:module';
import {confirmMetadata,confirmedMetadata} from '../mcp/vision/sheet-metadata.mjs';
import {semantic} from '../mcp/vision/coverage.mjs';

const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');

function fixture(){
 const src=new PNG({width:220,height:150});src.data.fill(255);
 const draw=(x,y)=>src.data.fill(0,(y*src.width+x)*4,(y*src.width+x)*4+3);
 for(const y of [104,139])for(let x=10;x<=209;x++)draw(x,y);
 for(const x of [10,142,209])for(let y=104;y<=139;y++)draw(x,y);
 const view={id:'V1',kind:'view',reviewed:true,box:[15,15,185,60]};
 const data=[['units',[20,116,112,13],'ALL DIMENSIONS ARE IN MILLIMETERS'],['title',[165,116,30,13],'PLATE'],
  ['caption',[80,78,55,10],'TOP VIEW'],['small',[22,45,6,8],'7'],['external',[184,32,21,11],'Ø13 THRU']];
 const map={sha256:'sheet',complete:true,evidence:[],claims:[],zones:[],
  labels:data.map(([id,box])=>({id,box,zone:'z0'})),
  detail_frames:Object.fromEntries(data.map(([id,box])=>[id,{box,source_sha256:'sheet',revision:4}])),
  responses:Object.fromEntries(data.map(([id,box,text])=>[id,{box,text,role:'note',kind:'note',source_sha256:'sheet',frame_revision:4}]))};
 const r={drawing_id:'drawing',revision:6,source:{sha256:'sheet'},body:{features:[],passport:{views:[view]}},
  ocr:{managed_reading:{coverage:map},candidates:[
   {id:'tiny',text:'7',kind:'linear',role:'size',box:data[3][1]},
   {id:'diam',text:'Ø13 THRU',kind:'diameter',role:'size',box:data[4][1]},
  ]}};
 const confirm=(label_id,metadata_kind,rest)=>confirmMetadata(r,map,src,{
  drawing_id:r.drawing_id,source_sha256:r.source.sha256,revision:r.revision,operator_confirmed:true,
  label_id,metadata_kind,...rest,
 });
 return {r,map,confirm};
}

test('a view caption and framed metadata retain type, literal, scope and confirmation independently of OCR',()=>{
 const {r,map,confirm}=fixture();
 assert.equal(confirm('units','sheet_unit',{operator_confirmed:false}).status,'OPERATOR_CONFIRMATION_REQUIRED');
 assert.equal(confirm('units','sheet_unit',{revision:5}).status,'METADATA_CONTEXT_STALE');
 assert.equal(confirm('caption','view_caption',{view_id:'V2'}).status,'METADATA_VIEW_MISMATCH');
 assert.equal(confirm('caption','view_caption',{view_id:'V1'}).metadata.view_id,'V1');
 const reading=confirm('units','sheet_unit');
 assert.equal(reading.metadata.unit,'mm');
 assert.equal(reading.metadata.literal,map.responses.units.text);
 assert.deepEqual(reading.metadata.cell_box,[10,104,133,36]);
 assert.equal(confirm('title','sheet_title').status,'METADATA_CONFIRMED');
 assert.equal(confirm('units','sheet_unit').cached,true);
 assert.equal(map.metadata_dispositions.length,3);
 assert.equal(confirmedMetadata(r).size,3);
 assert.deepEqual(semantic(r),[]);
 assert.equal(r.ocr.candidates.length,2);
 r.body.passport.views[0].reviewed=false;
 assert.equal(confirmedMetadata(r).size,0);
 assert(semantic(r).some(i=>i.code==='METADATA_PROOF_CHANGED'));
});

test('missing or ambiguous metadata, a copied phrase elsewhere and real dimensions are not excluded',()=>{
 const {map,confirm}=fixture();
 assert.equal(confirm('small','sheet_title').status,'METADATA_READING_REQUIRED');
 assert.equal(confirm('external','sheet_title').status,'METADATA_READING_REQUIRED');
 map.responses.caption.text=map.responses.units.text;
 assert.equal(confirm('caption','sheet_unit').status,'METADATA_CELL_UNPROVED');
 map.responses.units.text='ALL DIMENSIONS IN UNKNOWN UNITS';
 assert.equal(confirm('units','sheet_unit').status,'METADATA_LITERAL_MISMATCH');
 delete map.detail_frames.title;
 assert.equal(confirm('title','sheet_title').status,'METADATA_READING_REQUIRED');
});

test('an explicit unsupported unit cannot authorize millimetre construction',()=>{
 const {r,map,confirm}=fixture();
 map.responses.units.text='ALL DIMENSIONS ARE IN INCHES';
 assert.equal(confirm('units','sheet_unit').metadata.unit,'in');
 assert(semantic(r).some(i=>i.code==='SHEET_UNIT_UNSUPPORTED'&&i.unit==='in'));
});
