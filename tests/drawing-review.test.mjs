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

test('sparse whole-sheet OCR retries with tiles and keeps the better evidence',async()=>{
  const sheet={engine:'tesseract',candidates:[{text:'4'},{text:'2'},{text:'2'}]};
  const tiles={candidates:[{text:'4'},{text:'70'},{text:'68'}]};
  const modes=[];
  const recognized=await analyzePassportDrawing('sheet.jpg',async (image,mode,engine)=>{
    assert.equal(image,'sheet.jpg');
    if(mode==='tiles')assert.equal(engine,'tesseract');
    modes.push(mode);
    return mode==='sheet'?sheet:tiles;
  });
  assert.equal(recognized,tiles);
  assert.deepEqual(modes,['sheet','tiles']);

  const stable=await analyzePassportDrawing('sheet.jpg',async (_image,mode)=>{
    assert.equal(mode,'sheet');
    return tiles;
  });
  assert.equal(stable,tiles);

  const fallback=await analyzePassportDrawing('sheet.jpg',async (_image,mode)=>{
    if(mode==='sheet')return sheet;
    throw Object.assign(new Error('test OCR limit'),{code:'ocr_timeout'});
  });
  assert.equal(fallback,sheet);
});

test('fast passport prefers Tesseract and uses its tiles even when the whole sheet is sparse',async()=>{
  const calls=[];
  const result=await analyzePassportDrawing('sheet.jpg',async (_file,mode,engine)=>{
    calls.push([mode,engine]);
    return {engine,candidates:(mode==='sheet'?['60']:['60','35','Ø12']).map(text=>({text}))};
  },{tesseractFirst:true});
  assert.equal(result.engine,'tesseract');
  assert.deepEqual(calls,[['sheet','tesseract'],['tiles','tesseract']]);
});

test('fast passport retries tiles after the three noisy readings in the reported drawing',async()=>{
  const modes=[];
  const result=await analyzePassportDrawing('sheet.jpg',async(_file,mode,engine)=>{
    modes.push(mode);
    const values=mode==='sheet'?['2','#5','960']:['15','70','7','429'];
    return {engine,candidates:values.map(text=>({text}))};
  },{tesseractFirst:true});
  assert.deepEqual(modes,['sheet','tiles']);
  assert.equal(result.candidates.some(({text})=>text==='70'),true);
});

test('fast passport uses Windows on Tesseract unavailability or timeout',async()=>{
  for(const code of ['ocr_unavailable','ocr_timeout']){
    const calls=[];
    const result=await analyzePassportDrawing('sheet.jpg',async (_file,mode,engine)=>{
      calls.push([mode,engine]);
      if(engine==='tesseract')throw Object.assign(new Error('Tesseract unavailable'),{code});
      return {engine,candidates:['60','35','Ø12'].map(text=>({text}))};
    },{tesseractFirst:true});
    assert.equal(result.engine,'windows');
    assert.deepEqual(calls,[['sheet','tesseract'],['sheet','windows']]);
  }
});

test('detailed passport preserves conflicting OCR readings and remaps annotation links',async()=>{
  const modes=[];
  const row=(id,text,box)=>({id,text,box,fragment_id:'tile'});
  const recognize=async (_path,mode,engine)=>{
    modes.push([mode,engine]);
    const candidates=engine==='windows'?[row('d1','42',[1,2,10,6])]:
      [row('d1','42',[2,2,10,6]),row('d2','47',[1,2,10,6]),row('d3','42',[31,2,10,6])];
    return {engine,candidates,fragments:[{id:'tile',box:[0,0,40,15]}],
      annotations:candidates.map(value=>({text:value.text,candidate_ids:[value.id]}))};
  };
  const result=await analyzePassportDrawing('sheet.jpg',recognize,{detailed:true});
  assert.deepEqual(modes,[['tiles','windows'],['tiles','tesseract']]);
  assert.deepEqual(result.candidates.map(({id,text,fragment_id})=>[id,text,fragment_id]),
    [['d1','42','windows:tile'],['d2','47','tesseract:tile'],['d3','42','tesseract:tile']]);
  assert.deepEqual(result.annotations.map(item=>item.candidate_ids),[['d1'],['d2'],['d3']]);
  const single=await analyzePassportDrawing('sheet.jpg',async (path,mode,engine)=>{
    if(engine==='tesseract')throw Object.assign(new Error('OCR timeout'),{code:'ocr_timeout'});
    return recognize(path,mode,engine);
  },{detailed:true});
  assert.equal(single.engine,'windows');
  assert.equal(single.candidates.length,1);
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
