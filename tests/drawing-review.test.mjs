import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewDrawing, analyzePassportDrawing, readDrawingRegion, readingAnnotations } from '../mcp/drawing-review.mjs';

test('OCR measurement labels keep contextual words and never mix adjacent groups',()=>{
  const word=(text,x,y,w,angle=0)=>({text,box:[x,y,w,16],angle});
  const one=word('6',90,20,10);
  const two=word('8',245,20,10);
  const rotated=word('72',50,130,10,90);
  const words=[word('X',121,20,12),two,word('Толщина',12,20,64),rotated,
    word('сквозь',183,20,50),one,word('Title',18,70,35)];
  const ids=new Map([[one,'d1'],[two,'d2'],[rotated,'d3']]);
  assert.deepEqual(readingAnnotations(words,ids),[
    {text:'Толщина 6 X',box:[12,20,121,16],candidate_ids:['d1']},
    {text:'сквозь 8',box:[183,20,72,16],candidate_ids:['d2']},
  ]);
});

test('drawing review preserves linked dimensions and reports omissions and ambiguity', () => {
  const features = [{id:'hole', label:'Ступенчатое отверстие', required:['diameter','depth'], parameters:{
    diameter:{value:'Ø15',status:'confirmed',candidate_ids:['d1']},
    position:{value:10,status:'estimated',source_box:[20,40,15,10]}
  }}];
  const report = reviewDrawing(['d1','d2','d3'], features, ['d3']);
  assert.deepEqual(report.features, features);
  assert.deepEqual(report.missing, [{feature_id:'hole',parameter:'depth'}]);
  assert.deepEqual(report.uncertain, [{feature_id:'hole',parameter:'position',status:'estimated'}]);
  assert.deepEqual(report.unassigned_candidate_ids, ['d2']);
  assert.equal(report.needs_review, true);
  assert.throws(() => reviewDrawing(['d2'], features), /Unavailable OCR candidate: d1/);
});

test('derived and authorized assumptions are ready, but ambiguous and unexplained values are not', () => {
  const features=[{id:'base',required:['length','width'],parameters:{
    length:{value:40,status:'derived',unit:'mm',note:'20 + 20'},
    width:{value:30,status:'assumed',unit:'mm',note:'Comparable stock width'}
  }}];
  assert.deepEqual(reviewDrawing([],features).uncertain,[{feature_id:'base',parameter:'width',status:'assumed'}]);
  const report=reviewDrawing([],features,[],undefined,true);
  assert.equal(report.complete_for_listed_features,true);
  assert.equal(report.assumptions[0].value,30);
  features[0].parameters.width.note=' ';
  assert.equal(reviewDrawing([],features,[],undefined,true).complete_for_listed_features,false);
  features[0].parameters.width={value:30,status:'ambiguous',note:'Ambiguous'};
  assert.equal(reviewDrawing([],features,[],undefined,true).complete_for_listed_features,false);
});

test('manual reading with a source box survives OCR returning no candidates', () => {
  const report = reviewDrawing([], [{id:'rib',label:'Ребро',required:['thickness'],parameters:{
    thickness:{value:10,status:'confirmed',source_box:[400,450,35,30]}
  }}]);
  assert.equal(report.no_ocr_candidates, true);
  assert.equal(report.complete_for_listed_features, true);
});

const passportRow=(id,text,box=[1,2,10,6])=>({id,text,box,angle:0,fragment_id:'tile'});
const passportResult=(engine,candidates,extra={})=>({engine,width:100,height:100,candidates,
  fragments:[{id:'tile',box:[0,0,100,100]}],annotations:[],...extra});
const noNumeric=async()=>({candidates:[],truncated:false});

test('external passport always reads sheet then tiles and preserves sheet-only labels',async()=>{
  const calls=[];
  const result=await analyzePassportDrawing('sheet.jpg',async (image,mode,engine)=>{
    calls.push([image,mode,engine]);
    return passportResult('windows',mode==='sheet'?
      ['10','20','30','40'].map((text,i)=>passportRow('d'+i,text,[i*15,2,10,6])):
      [passportRow('d1','70',[1,30,10,6])]);
  },{readNumeric:noNumeric});
  assert.deepEqual(calls,[['sheet.jpg','sheet',undefined],['sheet.jpg','tiles','windows']]);
  assert.deepEqual(result.candidates.map(row=>row.text),['10','20','30','40','70']);
  assert.ok(Number.isSafeInteger(result.elapsed_ms));
  assert.deepEqual(result.warnings,[]);
});

test('external merge deduplicates only same text at overlapping locations and remaps every link',async()=>{
  const recognize=async (_file,mode)=>{
    const rows=mode==='sheet'?[passportRow('d1','42')]:[
      passportRow('d1','42',[2,2,10,6]),passportRow('d2','47'),
      passportRow('d3','42',[31,2,10,6]),passportRow('d4','042')];
    return passportResult('windows',rows,{annotations:rows.map(row=>({text:'Diameter '+row.text,candidate_ids:[row.id]}))});
  };
  const result=await analyzePassportDrawing('sheet.jpg',recognize,{readNumeric:noNumeric});
  assert.deepEqual(result.candidates.map(row=>[row.id,row.text]),[['d1','42'],['d2','47'],['d3','42'],['d4','042']]);
  assert.deepEqual(result.annotations.map(row=>row.candidate_ids),[['d1'],['d2'],['d3'],['d4']]);
  assert.deepEqual(result.fragments.map(row=>row.id),['windows:sheet:tile','windows:tiles:tile']);
});

test('legacy Tesseract-first falls back only for recoverable primary errors and still reads tiles',async()=>{
  for(const code of ['ocr_unavailable','ocr_timeout']) {
    const calls=[];
    const result=await analyzePassportDrawing('sheet.jpg',async (_file,mode,engine)=>{
      calls.push([mode,engine]);
      if(engine==='tesseract')throw Object.assign(Error('Unavailable'),{code});
      return passportResult(engine,[passportRow('d1','60')]);
    },{tesseractFirst:true,readNumeric:noNumeric});
    assert.deepEqual(calls,[['sheet','tesseract'],['sheet','windows'],['tiles','windows']]);
    assert.equal(result.engine,'windows'); // empty numeric probe adds no evidence or engine label
    assert.equal(result.warnings[0].code,code);
  }
});

test('explicit external primary engine reads both modes without implicit primary fallback',async()=>{
  for(const engine of ['windows','tesseract']) {
    const calls=[];
    await analyzePassportDrawing('sheet.jpg',async (_file,mode,selected)=>{
      calls.push([mode,selected]);return passportResult(selected,[]);
    },{engine,readNumeric:noNumeric});
    assert.deepEqual(calls,[['sheet',engine],['tiles',engine]]);
    await assert.rejects(analyzePassportDrawing('sheet.jpg',async()=>{
      throw Object.assign(Error('primary'),{code:'ocr_timeout'});
    },{engine,readNumeric:noNumeric}),/primary/);
  }
  await assert.rejects(analyzePassportDrawing('sheet.jpg',async()=>assert.fail('recognizer called'),
    {engine:'model',readNumeric:noNumeric}),/Unknown external OCR engine/);
});

test('bounded numeric OCR overlaps tiles, keeps metadata/conflicts and filters low confidence',async()=>{
  const calls=[];
  let releaseTiles;
  const tilesReady=new Promise(resolve=>{releaseTiles=resolve;});
  const result=await analyzePassportDrawing('sheet.jpg',async (_file,mode)=>{
    calls.push(mode);
    if(mode==='tiles')await tilesReady;
    return passportResult('windows',[passportRow('d1','42')]);
  },{readNumeric:async(file,dimensions)=>{
    assert.equal(file,'sheet.jpg');assert.deepEqual(dimensions,{width:100,height:100});
    assert.deepEqual(calls,['sheet','tiles']);
    releaseTiles();
    return {candidates:[
      {text:'47',box:[1,2,10,6],angle:270,confidence:35,source:'numeric_probe'},
      {text:'42',box:[31,2,10,6],angle:90,confidence:91},
      {text:'42',box:[1,2,10,6],angle:90,confidence:55},
      {text:'99',box:[1,22,10,6],angle:0,confidence:34.99},
    ],truncated:true};
  }});
  assert.deepEqual(result.candidates.map(row=>row.text),['42','47','42']);
  const reading=result.candidates[1];
  assert.deepEqual([reading.box,reading.angle,reading.confidence,reading.source],[[1,2,10,6],270,35,'numeric_probe']);
  assert.equal(result.warnings[0].code,'ocr_truncated');
  assert.ok(result.candidates[0].readings.some(row=>row.angle===90&&row.confidence===55&&row.source==='dimension_candidates'));
});

test('numeric probe requires real sheet dimensions and accepts at most four megapixels',async()=>{
  for(const [width,height,expected] of [[2000,2000,1],[2001,2000,0],[undefined,undefined,0],[0,100,0]]) {
    let probes=0;
    const result=await analyzePassportDrawing('sheet.jpg',async()=>passportResult('windows',[],{width,height}),
      {readNumeric:async()=>{probes++;return {candidates:[],truncated:false};}});
    assert.equal(probes,expected);
    assert.deepEqual(result.candidates,[]);
  }
});

test('supplemental unavailability/timeouts preserve primary evidence and expose warnings',async()=>{
  for(const code of ['ocr_unavailable','ocr_timeout']) {
    const fail=()=>{throw Object.assign(Error('Supplement unavailable'),{code});};
    const result=await analyzePassportDrawing('sheet.jpg',async (_file,mode)=>{
      if(mode==='tiles')return fail();
      return passportResult('windows',[passportRow('d1','42')]);
    },{readNumeric:fail});
    assert.deepEqual(result.candidates.map(row=>row.text),['42']);
    assert.deepEqual(result.warnings.map(row=>row.stage),['tiles:windows','dimension_candidates']);
    assert.ok(result.warnings.every(row=>row.code===code));
  }
});

test('elapsed_ms covers sheet and slow supplemental OCR, not just the primary result',async()=>{
  const result=await analyzePassportDrawing('sheet.jpg',async (_file,mode)=>{
    if(mode==='tiles')await new Promise(resolve=>setTimeout(resolve,20));
    return passportResult('windows',[],{elapsed_ms:0});
  },{readNumeric:async()=>{
    await new Promise(resolve=>setTimeout(resolve,25));
    return {candidates:[],truncated:false};
  }});
  assert.ok(result.elapsed_ms>=15);
});

test('unexpected supplemental and primary errors remain fatal',async()=>{
  const fatal=()=>{throw Object.assign(Error('Bad input'),{code:'invalid_input'});};
  await assert.rejects(analyzePassportDrawing('sheet.jpg',fatal,{readNumeric:noNumeric}),/Bad input/);
  await assert.rejects(analyzePassportDrawing('sheet.jpg',async (_file,mode)=>{
    if(mode==='tiles')return fatal();return passportResult('windows',[]);
  },{readNumeric:noNumeric}),/Bad input/);
  await assert.rejects(analyzePassportDrawing('sheet.jpg',async()=>passportResult('windows',[]),
    {readNumeric:fatal}),/Bad input/);
});

test('detailed legacy combines both engines sheet-first and preserves conflicts and links',async()=>{
  const calls=[];
  const recognize=async (_file,mode,engine)=>{
    calls.push([mode,engine]);
    const candidates=engine==='windows'?[passportRow('d1','42')]:[
      passportRow('d1','42',[2,2,10,6]),passportRow('d2','47'),passportRow('d3','42',[31,2,10,6])];
    return passportResult(engine,candidates,{annotations:candidates.map(row=>({text:row.text,candidate_ids:[row.id]}))});
  };
  const result=await analyzePassportDrawing('sheet.jpg',recognize,{detailed:true,readNumeric:noNumeric});
  assert.deepEqual(calls,[['sheet','windows'],['sheet','tesseract'],['tiles','windows'],['tiles','tesseract']]);
  assert.deepEqual(result.candidates.map(row=>[row.id,row.text]),[['d1','42'],['d2','47'],['d3','42']]);
  assert.deepEqual(result.annotations.map(row=>row.candidate_ids),[['d1'],['d2'],['d3']]);
  const single=await analyzePassportDrawing('sheet.jpg',async (file,mode,engine)=>{
    if(engine==='tesseract')throw Object.assign(Error('timeout'),{code:'ocr_timeout'});
    return recognize(file,mode,engine);
  },{detailed:true,readNumeric:async()=>{throw Object.assign(Error('missing'),{code:'ocr_unavailable'});}});
  assert.equal(single.engine,'windows');assert.equal(single.candidates.length,1);
  await assert.rejects(analyzePassportDrawing('sheet.jpg',async()=>{
    throw Object.assign(Error('No engines'),{code:'ocr_unavailable'});
  },{detailed:true,readNumeric:noNumeric}),/No engines/);
});

test('numeric OCR uses Tesseract when the caller also names Windows',async()=>{
  const result=await readDrawingRegion('sheet.jpg',[10,20,30,40],'windows','digits',undefined,async (file,mode,engine,box)=>{
    assert.equal(file,'sheet.jpg');
    assert.equal(mode,'region_digits');
    assert.equal(engine,'tesseract');
    assert.deepEqual(box,[10,20,30,40]);
    return {engine,elapsed_ms:1,candidates:[{text:'42',box:[1,2,5,6],angle:0}]};
  });
  assert.deepEqual(result.candidates,[{text:'42',box:[11,22,5,6],angle:0}]);
});


test('oriented OCR uses the pinned source and returns clipped original-pixel boxes',async()=>{
  const result=await readDrawingRegion('sheet.jpg',[125,453,37,31],'auto','text',-45,
    async (file,mode,engine,box,rotation)=>{
      assert.deepEqual([file,mode,engine,box,rotation],['sheet.jpg','region_oriented','tesseract',[125,453,37,31],-45]);
      return {engine,elapsed_ms:1,candidates:[
        {text:'R21',box:[-1,2,38,29],angle:-45},
        {text:'1',box:[-4,-4,2,2],angle:-45},
      ]};
    });
  assert.equal(result.rotation_deg,-45);
  assert.equal(result.verification_required,true);
  assert.deepEqual(result.candidates,[{text:'R21',box:[125,455,37,29],angle:-45}]);
});
