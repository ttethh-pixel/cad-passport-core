import {provenanceIssues,invalidateDependentFacts} from './vision/passport-core/geometry.mjs';
import {nominal} from './dimension-text.mjs';
import {mkdir, readdir, readFile, writeFile, link, unlink, copyFile, lstat, open, stat} from 'node:fs/promises';
import {createHash, randomUUID} from 'node:crypto';
import path from 'node:path';
import {planAxialSection} from './axial-section-plan.mjs';
import {initialPassportStage} from './passport-initial-stage.mjs';
import {inspectC2cadPassport} from './c2cad-passport-rules.mjs';
import {analyzePassportDrawing, drawingFragment, readDrawingDimensionCandidates, readDrawingRegion, readDrawingStrokes, readDrawingRadialTraces, reviewDrawing, runDrawingWorker} from './drawing-review.mjs';

import {effectiveReadings,numericGraphicsDispositions} from './reading-source.mjs';
import {review as inspectSweep} from './vision-sweep.mjs';
import {normalizeReading,observationFor} from './vision/passport-core/observations.mjs';

const revisionFile = revision => `revision-${revision}.json`;
const json = async file => JSON.parse(await readFile(file,'utf8'));
const SHA256 = /^[a-f0-9]{64}$/u;
const MAX_SOURCE_BYTES = 32*1024*1024;
const SOURCE_FILES = new Set(['source.jpg','source.jpeg','source.png','source.bmp']);
const validSha256 = value => typeof value==='string' && value.length===64 && SHA256.test(value);

async function hashDrawingSource(file, entry) {
  const handle=await open(file,'r');
  try {
    const matches=info=>info.isFile() && info.dev===entry.dev && info.ino===entry.ino &&
      info.size===entry.size && info.mtimeMs===entry.mtimeMs && info.ctimeMs===entry.ctimeMs;
    if (!matches(await handle.stat())) throw Error('Cached drawing source changed before hashing.');
    const hash=createHash('sha256');
    const buffer=Buffer.allocUnsafe(64*1024);
    let offset=0;
    while (offset<entry.size) {
      const {bytesRead}=await handle.read(buffer,0,Math.min(buffer.length,entry.size-offset),offset);
      if (!bytesRead) throw Error('Cached drawing source ended before hashing completed.');
      hash.update(buffer.subarray(0,bytesRead));
      offset+=bytesRead;
    }
    if (!matches(await handle.stat())) throw Error('Cached drawing source changed during hashing.');
    return hash.digest('hex');
  } finally {
    await handle.close();
  }
}

function validBox(box, {width,height}) {
  return Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) &&
    box[0]>=0 && box[1]>=0 && box[2]>0 && box[3]>0 && box[0]+box[2]<=width && box[1]+box[3]<=height;
}

function measuredSectionView(record, views, sheet) {
  const source=record.source;
  const section=record.section_evidence;
  const role=section?.role_review;
  const preliminary=record.preliminary_draft;
  if(role?.geometry_role!=='axial_section'||typeof role.view_id!=='string'||!validSha256(source?.sha256)||
     ![role.source_sha256,section.source_sha256,preliminary?.source_sha256].every(hash=>hash===source.sha256)||
     !validBox(role.box,sheet)||JSON.stringify(role.box)!==JSON.stringify(section.section_box))
    return null;
  const exact=view=>view?.kind==='section'&&JSON.stringify(view.box)===JSON.stringify(role.box);
  const own=items=>items.filter(view=>view?.id===role.view_id);
  const prior=own(preliminary.draft?.passport?.views??[]);
  const matching=own(views);
  if(prior.length!==1||matching.length!==1||!exact(prior[0])||!exact(matching[0])||
     views.filter(exact).length!==1||matching[0].label!==prior[0].label)
    return null;
  return matching[0];
}

export function unclassifiedRegions(sheet, boxes) {
  const cells = new Map();
  for (const point of sheet.points) {
    const [x,y] = point;
    const key = `${Math.floor(x*6/sheet.width)},${Math.floor(y*6/sheet.height)}`;
    if (!cells.has(key)) cells.set(key,[]);
    cells.get(key).push(point);
  }
  const regions = [];
  for (const points of cells.values()) {
    const outside = points.filter(([x,y]) => !boxes.some(([a,b,w,h]) =>
      x>=a-4 && x<=a+w+4 && y>=b-4 && y<=b+h+4));
    if (outside.length < 12 || outside.length < points.length*.12) continue;
    const xs=outside.map(p=>p[0]), ys=outside.map(p=>p[1]);
    const left=Math.max(0,Math.min(...xs)-12), top=Math.max(0,Math.min(...ys)-12);
    const right=Math.min(sheet.width,Math.max(...xs)+12), bottom=Math.min(sheet.height,Math.max(...ys)+12);
    regions.push({box:[left,top,right-left,bottom-top],ink_samples:outside.length});
  }
  return regions.sort((a,b)=>b.ink_samples-a.ink_samples);
}

const standaloneDimension = /^\s*[Ø⌀ФΦR]?\s*([+\-−]?\d+(?:[.,]\d+)?)\s*(?:mm|мм|°)?\s*$/iu;

function ocrValueIssues(features, candidates) {
  const byId=new Map(candidates.map(candidate=>[candidate.id,candidate]));
  const issues=[];
  for (const feature of features) for (const [parameter,entry] of Object.entries(feature.parameters)) {
    if (entry?.status!=='confirmed'||!Number.isFinite(entry.value)||entry.candidate_ids?.length!==1) continue;
    const candidate=byId.get(entry.candidate_ids[0]);
    if (candidate?.role && candidate.role!=='size') {
      issues.push({code:'DIM_ROLE_NOT_SIZE',feature_id:feature.id,parameter,candidate_id:candidate.id,
        role:candidate.role,box:candidate.box,
        note:'Чтение помечено как '+candidate.role+', а не конечный размер; не связывай числовым номиналом.'});
      continue;
    }
    const group=nominal(candidate?.text);
      const count=['count','pcs','шт','1'].includes(entry.unit);
      const value=standaloneDimension.exec(group?.count?(count?String(group.count):'Ø'+group.mm):candidate?.text??'');
    if (!value) continue;
    const recognized=Number(value[1].replace('−','-').replace(',','.'));
    const label=group?.count?(count?'':group.kind==='radius'?'R':'Ø'):candidate.text.trim();
    const suffix=label.endsWith('°');
    const observedKind=suffix?'angle':/^[Ø⌀ФΦ]/iu.test(label)?'diameter':/^R/iu.test(label)?'radius':null;
    const expectedKind=entry.unit==='deg'?'angle':
      /(?:^|_)(diameter|radius|angle)(?:_|$)/u.exec(parameter)?.[1]??
      (/^(?:length|width|height|depth|thickness|spacing|distance)(?:_|$)/u.test(parameter)?'length':null);
    if(observedKind&&expectedKind&&observedKind!==expectedKind){
      issues.push({code:'OCR_DIMENSION_KIND_MISMATCH',feature_id:feature.id,parameter,candidate_id:candidate.id,
        expected_kind:expectedKind,observed_kind:observedKind,box:candidate.box});
      continue;
    }
    if (Math.abs(recognized-entry.value)<=1e-9*Math.max(1,Math.abs(recognized))) continue;
    issues.push({code:'OCR_VALUE_MISMATCH',feature_id:feature.id,parameter,candidate_id:candidate.id,
      recognized,observed_value:entry.value,box:candidate.box});
  }
  return issues;
}

function preserveParameterEvidence(sheet,body,previous) {
  if(!previous)return [];
  const restored=[];
  const priorFeatures=new Map(previous.body.features.map(feature=>[feature.id,feature.parameters]));
  const requirements=new Map((body.passport.source_requirements??[]).map(item=>[item.id,item]));
  const previousRequirements=new Map((previous.body.passport.source_requirements??[]).map(item=>[item.id,item]));
  const known=new Set(body.candidate_ids);
  for(const ignored of body.ignored_ids??[])known.delete(ignored);
  const sameFact=(a,b)=>b?.status==='confirmed'&&['value','unit','quantity'].every(key=>a[key]===b[key]);
  const sameBox=(a,b)=>validBox(a,sheet)&&a.every((value,i)=>value===b?.[i]);
  const hasConflict=(issues,featureId,parameter)=>issues.some(issue=>
    issue.feature_id===featureId&&issue.parameter===parameter);
  const priorIssues=previous.audit?.issues??[];
  const currentConflicts=ocrValueIssues(body.features,previous.ocr?.candidates??[]);
  body.features=body.features.map(feature=>{
    const prior=priorFeatures.get(feature.id)??{};
    const parameters={...feature.parameters};
    for(const [key,current] of Object.entries(feature.parameters)){
      const original=prior[key];
      const confirmationId=feature.id+'.'+key+'.clarification';
      const confirmation=requirements.get(confirmationId);
      const previousConfirmation=previousRequirements.get(confirmationId);
      if(original?.source==='user_instruction'&&original.status==='derived'&&original.note?.trim()&&
         original.requirement_ids?.includes(confirmationId)&&Number.isFinite(original.value)&&confirmation&&
         previousConfirmation&&confirmation.description===previousConfirmation.description&&
         confirmation.feature_id===feature.id&&previousConfirmation.feature_id===feature.id&&
         confirmation.expected_value===original.value&&previousConfirmation.expected_value===original.value&&
         current?.value===original.value&&current.unit===original.unit&&!hasConflict(priorIssues,feature.id,key)){
        const links=[...new Set([...(current.requirement_ids??[]),confirmationId])];
        if(current.status!==original.status||current.source!==original.source||current.note!==original.note||
           current.locator!==original.locator||!current.requirement_ids?.includes(confirmationId)){
          parameters[key]={...current,status:'derived',source:'user_instruction',note:original.note,
            ...(original.locator&&{locator:original.locator}),requirement_ids:links};
          restored.push({feature_id:feature.id,parameter:key,source:'user_confirmation'});
        }
        continue;
      }
      if(current?.status!=='confirmed'||Object.hasOwn(current,'source_box')||current.candidate_ids?.length)continue;
      if(sameFact(current,original)&&!hasConflict(priorIssues,feature.id,key)){
        const box=validBox(original.source_box,sheet)?original.source_box:null;
        const priorIds=original.candidate_ids??[];
        const ids=priorIds.every(id=>known.has(id))?priorIds:[];
        if(box||ids.length){
          parameters[key]={...current,...(box&&{source_box:box}),...(ids.length&&{candidate_ids:ids})};
          restored.push({feature_id:feature.id,parameter:key,source:'previous_revision'});
          continue;
        }
      }
      // An explicit link can reuse a label already attached to the same measured fact.
      // A box on a source requirement by itself is not proof of a parameter.
      if(!Number.isFinite(current.value)||!current.requirement_ids?.length)continue;
      const links=current.requirement_ids.map(id=>requirements.get(id));
      if(links.some(item=>item?.feature_id!==feature.id||item.expected_value!==current.value||
         !validBox(item.box,sheet)||!sameBox(item.box,links[0].box)))continue;
      const witnesses=links.every(item=>Object.entries(feature.parameters).some(([name,other])=>
        sameFact(current,other)&&other.requirement_ids?.includes(item.id)&&sameBox(other.source_box,item.box)&&
        !hasConflict(currentConflicts,feature.id,name)));
      if(!witnesses)continue;
      parameters[key]={...current,source_box:links[0].box};
      restored.push({feature_id:feature.id,parameter:key,source:'already_linked_label'});
    }
    return {...feature,parameters};
  });
  return restored;
}

export function auditPassport(sheet, {candidate_ids, features, ignored_ids, passport, allow_assumptions}, ocr, drawing_id) {
  if (!passport) throw Error('Provide views, steps and gaps for the passport.');
  const evidenceRecord={drawing_id,source:sheet,ocr,body:{features,passport,candidate_ids,ignored_ids}};
  const readings=effectiveReadings(evidenceRecord);
  const superseded=new Set(readings.filter(c=>c.supersedes).map(c=>c.supersedes));
  for(const q of numericGraphicsDispositions(evidenceRecord).values())superseded.add(q.candidate_id);
  const activeIds=superseded.size?candidate_ids.filter(id=>!superseded.has(id)):candidate_ids;
  const audit = reviewDrawing(activeIds,features,ignored_ids,passport,allow_assumptions);
  const mismatches=ocrValueIssues(features,readings);
  const provenance=provenanceIssues({features},{confirmedRefs:new Set(readings.filter(r=>r.source_readback?.actor==='human').map(r=>r.id))});
  if(provenance.length){audit.issues.push(...provenance);audit.needs_review=true;audit.complete_for_listed_features=false;}
  if (mismatches.length) {
    audit.issues.push(...mismatches);
    audit.needs_review=true;
  }
  const c2cad=inspectC2cadPassport(features,{blockedFacts:[...audit.issues,...audit.uncertain]});
  const derivedByFeature=new Map(c2cad.features.filter(rule=>!rule.issues.length)
    .map(rule=>[rule.feature_id,rule.derived]));
  audit.missing=audit.missing.filter(({feature_id,parameter})=>
    !Number.isFinite(derivedByFeature.get(feature_id)?.[parameter]));
  for(const rule of c2cad.features){
    for(const parameter of rule.missing_inputs){
      if(![...audit.missing,...audit.uncertain].some(row=>row.feature_id===rule.feature_id&&row.parameter===parameter))
        audit.missing.push({feature_id:rule.feature_id,parameter});
    }
    audit.issues.push(...rule.issues);
  }
  if(c2cad.features.length){
    audit.c2cad_rules=c2cad.features;
    audit.complete_for_listed_features=features.length>0&&!audit.missing.length&&!audit.uncertain.length;
    if(audit.missing.length||audit.issues.length) audit.needs_review=true;
  }
  const evidence=features.flatMap(feature=>Object.entries(feature.parameters)
    .filter(([,value])=>Object.hasOwn(value,'source_box'))
    .map(([key,value])=>({field:['features',feature.id,'parameters',key,'source_box'],box:value.source_box})));
  const boxes=[
    ...passport.views.map(view=>({field:['views',view.id,'box'],box:view.box})),
    ...evidence,
    ...passport.gaps.map((gap,index)=>({field:['gaps',index,'box'],box:gap.box})),
    ...(passport.source_requirements ?? []).filter(item=>Object.hasOwn(item,'box'))
      .map(item=>({field:['source_requirements',item.id,'box'],box:item.box})),
  ];
  const invalid=boxes.filter(({box})=>!validBox(box,sheet));
  if (invalid.length) {
    const fields=invalid.slice(0,6).map(({field,box})=>JSON.stringify({
      field, box:Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)?box:null,
    }));
    const remaining=invalid.length>fields.length?' Ещё полей: '+(invalid.length-fields.length)+'.':'';
    throw Error('A passport box is outside the source drawing. Лист '+sheet.width+' × '+sheet.height+
      ' пикселей. Исправь поля '+fields.join(', ')+'. Используй [x,y,ширина,высота] в пикселях исходного листа.'+
      ' Размеры детали и координаты отверстий в мм указывай только в параметрах.'+remaining);
  }
  if(ocr?.sweep){
    const report=inspectSweep(evidenceRecord);
    if(report.pending.length)audit.issues.push({code:'UNREAD_TILES',tiles:report.pending});
    if(report.questions.length)audit.issues.push({code:'OPEN_TILE_QUESTIONS',questions:report.questions});
    audit.issues.push(...report.issues.filter(item=>item.code==='READING_CONFLICT'));
    if(audit.issues.length){audit.needs_review=true;audit.complete_for_listed_features=false;}
  }
  const coverage = passport.views.filter(view=>view.reviewed && view.kind!=='frame').map(view=>view.box);
  const regions = unclassifiedRegions(sheet,[...coverage,...evidence.map(item=>item.box)]);
  return {...audit,unclassified_regions:regions.slice(0,12),unclassified_count:regions.length,
    automatic_review:planReview(sheet,audit,regions)};
}

function planReview(sheet,audit,regions) {
  const {features,passport,issues,missing,uncertain,c2cad_rules=[]}=audit;
  const views=new Map(passport.views.map(view=>[view.id,view]));
  const featureById=new Map(features.map(feature=>[feature.id,feature]));
  const targets=[];
  const add=(reason,box,details={})=>{
    if (!box) return;
    const [x,y,w,h]=box;
    const pad=Math.max(16,Math.ceil(Math.min(sheet.width,sheet.height)*.025));
    const left=Math.max(0,Math.floor(x-pad)), top=Math.max(0,Math.floor(y-pad));
    const right=Math.min(sheet.width,Math.ceil(x+w+pad)), bottom=Math.min(sheet.height,Math.ceil(y+h+pad));
    const existing=targets.find(target=>{
      const [a,b,c,d]=target.box;
      const intersection=Math.max(0,Math.min(right,a+c)-Math.max(left,a))*
        Math.max(0,Math.min(bottom,b+d)-Math.max(top,b));
      return intersection>=.75*Math.max((right-left)*(bottom-top),c*d);
    });
    if (existing) existing.reasons.push({reason,...details});
    else targets.push({box:[left,top,right-left,bottom-top],reasons:[{reason,...details}]});
  };
  for (const gap of passport.gaps) add('declared_gap',gap.box,{question:gap.question});
  const unresolved_without_region=[];
  for (const issue of issues.filter(item=>['OCR_VALUE_MISMATCH','OCR_DIMENSION_KIND_MISMATCH'].includes(item.code))) {
    const {code,box,...details}=issue;
    if (box) add(code.toLowerCase(),box,details);
    else unresolved_without_region.push(issue);
  }
  for (const issue of issues.filter(item=>item.code==='SOURCE_REQUIREMENT_UNACCOUNTED' || item.code==='SOURCE_REQUIREMENT_VALUE_MISMATCH')) {
    if (issue.box) add('source_requirement',issue.box,{requirement_id:issue.id,feature_id:issue.feature_id});
    else unresolved_without_region.push({requirement_id:issue.id,feature_id:issue.feature_id});
  }
  for (const {questions} of c2cad_rules) for (const question of questions) {
    if (question.box) add('parameter',question.box,question);
    else unresolved_without_region.push(question);
  }
  for (const item of [...missing,...uncertain]) {
    const feature=featureById.get(item.feature_id);
    const box=feature.parameters[item.parameter]?.source_box ??
      feature.view_ids?.map(id=>views.get(id)?.box).find(Boolean);
    if (box) add('parameter',box,item);
    else unresolved_without_region.push(item);
  }
  for (const view of passport.views) if (!view.reviewed) add('unreviewed_view',view.box,{view_id:view.id});
  for (const region of regions) add('unclassified_ink',region.box);
  const hasReviewedGeometry=passport.views.some(view=>view.reviewed &&
    ['view','section','detail','isometry'].includes(view.kind));
  const affectedViews=new Set([...missing,...uncertain].flatMap(item=>featureById.get(item.feature_id).view_ids??[]));
  const mode=!hasReviewedGeometry || affectedViews.size>=3 ? 'review_views' :
    targets.length ? 'targeted' : unresolved_without_region.length ? 'clarify' :
      audit.needs_review ? 'review_records' : 'ready';
  return {mode,targets:targets.slice(0,3),remaining_regions:Math.max(0,targets.length-3),
    unresolved_without_region, open_issues:issues.length,
    scope:'Only supplied features and detected marks; ready does not establish completeness of the drawing.',
    independent_requirements_review:'required'};
}

export class DrawingPassports {
  constructor(root, recognizeRegion = readDrawingRegion, recognizeStrokes = readDrawingStrokes,
    recognizeDimensions = readDrawingDimensionCandidates,
    {guided=false, analyze = analyzePassportDrawing, worker = runDrawingWorker, fragment = drawingFragment} = {}) {
    this.root=root;
    this.recognizeRegion=recognizeRegion;
    this.recognizeStrokes=recognizeStrokes;
    this.recognizeDimensions=recognizeDimensions;
    this.regionReads=new Map();
    this.analyzeSource=analyze;
    this.runWorker=worker;
    this.guided=guided;
    this.renderFragment=fragment;
  }
  async prepare(imagePath, includeFragments = true, detailed = false, tesseractFirst = false, ocrEngine, pngAttachment) {
    // Legacy explicit fast/detailed OCR requests remain opt-in. No engine runs by default.
    const engineMode=ocrEngine??((tesseractFirst||detailed)?'auto':'model');
    if (!['model','auto','windows','tesseract'].includes(engineMode)) throw Error('Unknown passport OCR engine.');
    const modelVision=engineMode==='model';
    let warning;
    const readSourceOcr=async source=>{
      if (modelVision) return {engine:'model',reading_mode:'model_vision',...(this.guided&&{sweep:{},geometry_review:true}),candidates:[],annotations:[]};
      try {
        const {engine,candidates,annotations,elapsed_ms,warnings}=await this.analyzeSource(source,undefined,{detailed,tesseractFirst,engine:engineMode});
        return {engine,reading_mode:'external_ocr',candidates,annotations,elapsed_ms,warnings};
      } catch (error) {
        if (!['ocr_unavailable','ocr_timeout'].includes(error.code)) throw error;
        warning='Отдельный OCR недоступен. Прочитай лист и фрагменты моделью; не выдумывай неразборчивые значения.';
        return {engine:'model',reading_mode:'model_vision',...(this.guided&&{sweep:{},geometry_review:true}),candidates:[],annotations:[]};
      }
    };
    const record=await this.save({image_path:imagePath,candidate_ids:[],
      features:[],passport:{views:[],steps:[],gaps:[]}},undefined,{readSourceOcr,pngAttachment});
    const {engine,candidates,annotations}=record.ocr;
    const readingMode=record.ocr.reading_mode??'external_ocr';
    const fragments=[];
    if (includeFragments) {
      // Empty overlay boxes produce a bounded whole-sheet preview without running OCR.
      const directory=this.directory(record.drawing_id);
      const sheet=await json(path.join(directory,'sheet.json'));
      const png=await this.runWorker(path.join(directory,sheet.source_file),'overlay');
      const image=Buffer.from(png,'base64');
      fragments.push({kind:'sheet',box:[0,0,sheet.width,sheet.height],png,
        image_size_px:[image.readUInt32BE(16),image.readUInt32BE(20)]});
      if(!this.guided)fragments.push(...(await this.fragment(record.drawing_id,record.revision)).fragments);
    }
    return {status:'succeeded',drawing_id:record.drawing_id,revision:record.revision,source:record.source,
      engine,candidates,annotations,reading_mode:readingMode,fragments,ocr_warning:warning,
      ocr_elapsed_ms:record.ocr.elapsed_ms??0,ocr_warnings:record.ocr.warnings??[],
      model_task:{
        instruction:'Прочитай исходный лист визуально и составь полный паспорт до построения CAD. '
          +'Изображение sheet — обзор, не источник мелких цифр: запроси увеличенные области через tflex_ocr_with_model. '
          +'Перечисли все виды, разрезы, элементы и независимые passport.source_requirements. '
          +'Связывай полные надписи с элементом по стрелкам и двум опорам, а не по близости числа. '
          +'Для каждого чтения сохраняй box в пикселях оригинала, kind и role '
          +'size|location|equidistant|reference|count|note через tflex_ocr_commit. '
          +'Затем сохрани features и passport через tflex_save_drawing_passport с тем же drawing_id '
          +'и актуальным expected_revision; связывай requirement_ids и точные candidate_ids или source_box. '
          +'Проверь размерные цепи и симметрию; derived требует расчёта, assumed — явного разрешения. '
          +'Нечитаемое оставь ambiguous/gaps. Отдельный OCR только по необходимости как второе мнение. '
          +'Выполни независимую проверку требований; успешная подготовка не разрешает построение.',
        coordinate_format:'[x,y,width,height] in original source pixels; scale preview coordinates using image_size_px and box',
        next_tools:['tflex_ocr_with_model','tflex_ocr_commit','tflex_save_drawing_passport','tflex_check_drawing_requirements'],
      },ready_for_construction:false,unclassified_count:record.audit.unclassified_count};
  }
  directory(id) {
    if (typeof id!=='string' || !/^[a-f0-9-]{36}$/u.test(id)) throw Error('Invalid drawing passport ID.');
    return path.join(this.root,id);
  }
  async get(id,revision) {
    const directory=this.directory(id);
    const versions=(await readdir(directory)).flatMap(file=>{
      const match=/^revision-(\d+)\.json$/u.exec(file);
      return match?[Number(match[1])]:[];
    }).sort((a,b)=>a-b);
    const selected=revision??versions.at(-1);
    if (!versions.includes(selected)) throw Error('Drawing passport revision not found.');
    const record=await json(path.join(directory,revisionFile(selected)));
    const stored=record.source?.sha256;
    if (!validSha256(stored)) {
      const sheet=await json(path.join(directory,'sheet.json'));
      const sha256=await this.sourceHash(directory,sheet);
      if (sha256 || stored!==undefined) record.source={...record.source,sha256};
    }
    return {...record, revisions:versions};
  }
  async sourceHash(directory,sheet) {
    if (validSha256(sheet.sha256)) return sheet.sha256;
    if (sheet.source_file===undefined) return undefined;
    if (!SOURCE_FILES.has(sheet.source_file))
      throw Error('Invalid cached drawing source filename.');
    const file=path.join(directory,sheet.source_file);
    const entry=await lstat(file);
    if (!entry.isFile() || entry.size>MAX_SOURCE_BYTES)
      throw Error('Cached drawing source must be a regular file no larger than 32 MiB.');
    const {value}=await this.cachedRegion(file,['source_sha256',entry.dev,entry.ino,entry.ctimeMs],
      ()=>hashDrawingSource(file,entry));
    return value;
  }
  async saveSectionEvidence({drawing_id:id,expected_revision:expected,section_evidence:evidence,allow_assumptions,...other}) {
    if(Object.keys(other).length||!evidence||!Array.isArray(evidence.dimensions)||
       evidence.dimensions.length<3||evidence.dimensions.length>8||
       !Array.isArray(evidence.paired_diameters)||evidence.paired_diameters.length>4)
      throw Error('Передайте ограниченный набор измерений одного разреза.');
    const record=await this.get(id);
    if(record.revision!==expected||!validSha256(evidence.source_sha256)||record.source.sha256!==evidence.source_sha256)
      throw Error('Источник или редакция паспорта изменились. Измерения не сохранены.');
    const {section_box}=evidence;
    if(!validBox(section_box,record.source))throw Error('Область разреза вне исходного листа.');
    const [x,y,w,h]=section_box;
    const ocr=new Map((record.ocr?.candidates??[]).map(row=>[row.id,row]));
    const read=(candidate_id,nominal,horizontal)=>{
      const candidate=ocr.get(candidate_id);
      const reading=typeof candidate?.text==='string'&&
        /^(?:[Øø⌀ФΦф]\s*)?(\d{1,4}(?:[.,]\d{1,3})?)(?:\s*[A-Za-zА-Яа-яћ]{1,2}\d{1,2})?$/u.exec(candidate.text.trim());
      if(!reading||Number(reading[1].replace(',','.'))!==nominal||!validBox(candidate.box,record.source)||
         (horizontal?candidate.angle!==0:!([90,270].includes(candidate.angle))))
        throw Error('Число не совпадает с надписью OCR исходного листа.');
      return {candidate_id,literal:candidate.text,source_box:candidate.box};
    };
    const dimensions=evidence.dimensions.map(({bar_px,nominal_mm_candidate,candidate_id})=>{
      if(!Array.isArray(bar_px)||bar_px.length!==3||!bar_px.every(Number.isSafeInteger))
        throw Error('Ожидаются три целые координаты размерной линии.');
      const [left,level,right]=bar_px;
      if(left<x-4||right>x+w+4||right-left<45||level<y-5||level>y+.30*h||!(nominal_mm_candidate>0))
        throw Error('Размерная линия вне области обмера.');
      const label=read(candidate_id,nominal_mm_candidate,true);
      const [lx,ly,lw,lh]=label.source_box;
      const above=level-ly-lh/2;
      if(above<8||above>32||Math.abs(lx+lw/2-(left+right)/2)>Math.max(12,.22*(right-left)))
        throw Error('Надпись не расположена над указанной размерной линией.');
      return {bar_px,nominal_mm_candidate,...label};
    });
    const ratios=dimensions.map(({bar_px,nominal_mm_candidate})=>(bar_px[2]-bar_px[0])/nominal_mm_candidate).sort((a,b)=>a-b);
    if(new Set(dimensions.map(row=>row.nominal_mm_candidate)).size<3||
       new Set(dimensions.map(row=>row.candidate_id)).size!==dimensions.length||
       new Set(dimensions.map(row=>row.bar_px.join(','))).size!==dimensions.length||
       ratios[0]<.15||ratios[ratios.length-1]>18||ratios[ratios.length-1]-ratios[0]>ratios[0]*.05)
      throw Error('Размерные линии не дают независимой согласованной шкалы.');
    const mid=Math.floor(ratios.length/2);
    const scale=(ratios[mid]+ratios[Math.floor((ratios.length-1)/2)])/2;
    const paired_diameters=evidence.paired_diameters.map(({bars_px,nominal_mm_candidate,candidate_ids})=>{
      if(!Array.isArray(candidate_ids)||candidate_ids.length!==2||candidate_ids[0]===candidate_ids[1]||
         !Array.isArray(bars_px)||bars_px.length!==2||bars_px.some(line=>!Array.isArray(line)||
         line.length!==3||!line.every(Number.isSafeInteger)))
        throw Error('Для пары нужны две разные линии и надписи.');
      const [[left,low,high],[right,otherLow,otherHigh]]=bars_px;
      if(left<x||right>x+w||right-left<w*.25||low<y||high>y+h||high-low<45||
         Math.abs(low-otherLow)>4||Math.abs(high-otherHigh)>4||
         !bars_px.every(([,a,b])=>Math.abs((b-a)/nominal_mm_candidate-scale)<=.025*scale))
        throw Error('Пара диаметров не согласуется с опорами осевого разреза.');
      const readings=candidate_ids.map((id,index)=>{
        const label=read(id,nominal_mm_candidate,false);
        const [column,lo,hi]=bars_px[index];
        const [lx,ly,lw,lh]=label.source_box;
        const distance=column-lx-lw/2;
        if(distance<8||distance>35||Math.abs(ly+lh/2-(lo+hi)/2)>Math.max(13,.16*(hi-lo)))
          throw Error('Надпись не расположена у указанной линии диаметра.');
        return label;
      });
      if(!readings.some(row=>/^[Øø⌀ФΦф]/u.test(row.literal.trim())))
        throw Error('Для пары требуется хотя бы один исходный знак диаметра.');
      return {nominal_mm_candidate,bars_px,readings};
    });
    const sectionEvidence={section_box,source_sha256:evidence.source_sha256,reviewed:false,dimensions,paired_diameters,
      px_per_mm_estimated:Number(scale.toFixed(4))};
    const saved=await this.save({...record.body,drawing_id:id,expected_revision:expected},undefined,{
      sectionEvidence,axialDraft:record.axial_checkpoint_draft,axialReview:record.axial_checkpoint_review,
      preliminaryDraft:record.preliminary_draft});
    return {status:'succeeded',drawing_id:id,revision:saved.revision,ready_for_construction:false};
  }
  async saveSectionRole({drawing_id:id,expected_revision:expected,section_role:proof,...other}) {
    if(Object.keys(other).length||!proof||proof.walls?.length!==2||proof.boundaries?.length!==2)
      throw Error('Ожидаются две пары стенок и две границы штриховки разреза.');
    const record=await this.get(id);
    const section=record.section_evidence;
    const preliminary=record.preliminary_draft;
    const view=preliminary?.draft?.passport?.views?.find(row=>row.id===proof.view_id&&row.kind==='section');
    if(record.revision!==expected||proof.source_sha256!==record.source.sha256||
       section?.source_sha256!==proof.source_sha256||preliminary?.source_sha256!==proof.source_sha256||
       !validSha256(proof.source_sha256)||!view||
       JSON.stringify(view.box)!==JSON.stringify(section.section_box)||section.paired_diameters?.length!==1)
      throw Error('Вид, источник или редакция не совпадают с сохранённым обмером.');
    const directory=this.directory(id);
    const sheet=await json(path.join(directory,'sheet.json'));
    // Check the actual source bytes. The normal passport reader returns this registered hash.
    if(await this.sourceHash(directory,{...sheet,sha256:undefined})!==proof.source_sha256)
      throw Error('Исходное изображение изменилось после обмера.');
    const [sx,sy,sw,sh]=view.box;
    const contains=box=>validBox(box,record.source)&&box.every(Number.isSafeInteger)&&
      box[0]>=sx&&box[1]>=sy&&box[0]+box[2]<=sx+sw&&box[1]+box[3]<=sy+sh;
    const wallBoxes=proof.walls.map(wall=>wall.box);
    const boundaryBoxes=proof.boundaries.map(item=>item.box);
    if(![...wallBoxes,...boundaryBoxes].every(contains))
      throw Error('Окна стенок и границ выходят за рамку разреза.');
    const walls=await this.readStrokes(id,expected,wallBoxes);
    const bars=section.paired_diameters[0].bars_px;
    for(const [index,{lines}] of proof.walls.entries()) {
      const actual=walls.regions[index].strokes??[];
      const box=wallBoxes[index];
      if(!Array.isArray(lines)||lines.length!==2||lines.some((line,row)=>{
        if(!Array.isArray(line)||line.length!==4||!line.every(Number.isSafeInteger))return true;
        const [x1,y1,x2,y2]=line;
        return x1<box[0]||x2>box[0]+box[2]||y1<box[1]||y1>=box[1]+box[3]||
          y1!==y2||x2<=x1||Math.abs(y1-bars[index][row+1])>4||
          !actual.some(stroke=>stroke.axis==='horizontal'&&stroke.start_px?.[0]===x1&&stroke.start_px?.[1]===y1&&
                                stroke.end_px?.[0]===x2&&stroke.end_px?.[1]===y2);
      })||Math.min(lines[0][2],lines[1][2])-Math.max(lines[0][0],lines[1][0])<Math.max(12,Math.min(35,Math.floor(box[2]/4))))
        throw Error('В исходном изображении не подтверждена пара стенок указанного торца.');
    }
    const boundaries=await this.readStrokes(id,expected,boundaryBoxes);
    for(const [index,{line}] of proof.boundaries.entries()) {
      const box=boundaryBoxes[index];
      if(!Array.isArray(line)||line.length!==4||!line.every(Number.isSafeInteger))
        throw Error('Неполные координаты границы штриховки.');
      const [x,y,x2,y2]=line;
      const midpoint=box[1]+box[3]/2;
      if(x!==x2||x<box[0]||x>=box[0]+box[2]||y<box[1]||y2>box[1]+box[3]||
         y>=midpoint||y2<=midpoint||y2-y<box[3]*.4||
         !(boundaries.regions[index].strokes??[]).some(stroke=>stroke.axis==='vertical'&&
           stroke.start_px?.[0]===x&&stroke.start_px?.[1]===y&&stroke.end_px?.[0]===x2&&stroke.end_px?.[1]===y2))
        throw Error('Вертикальная граница штриховки не найдена в исходном изображении.');
    }
    const [first,second]=proof.boundaries.map(row=>row.line);
    const width=second[0]-first[0]-4;
    const top=Math.max(first[1],second[1]),bottom=Math.min(first[3],second[3]);
    const trim=Math.max(5,Math.floor((bottom-top)/16));
    const hatchBoxes=[first[0]-width-2,first[0]+2,second[0]+2].map(x=>[x,top+trim,width,bottom-top-2*trim]);
    if(width<12||hatchBoxes[0][3]<35||!hatchBoxes.every(contains)||
       wallBoxes[0][0]+wallBoxes[0][2]>hatchBoxes[0][0]||
       hatchBoxes[2][0]+hatchBoxes[2][2]>wallBoxes[1][0])
      throw Error('Окна штриховки не лежат между измеренными торцами.');
    const hatch=await this.readStrokes(id,expected,hatchBoxes,true);
    const counts=hatch.regions.map(region=>region.parallel_diagonal_runs);
    if(counts.some(row=>!Array.isArray(row)||row.length!==2||row.some(n=>!Number.isSafeInteger(n)||n<0)))
      throw Error('Не удалось прочитать штриховку в контрольных окнах.');
    const strongest=Math.max(...counts[1]);
    if(strongest<6||Math.min(...counts[1])>strongest/3||Math.max(...counts[0],...counts[2])>strongest/3)
      throw Error('Штриховка не отличается от двух соседних контрольных областей.');
    const role_review={view_id:view.id,box:view.box,source_sha256:proof.source_sha256,
      walls:proof.walls,boundaries:proof.boundaries,hatch_windows:hatchBoxes,
      diagonal_counts:counts,geometry_role:'axial_section'};
    const receipt=revision=>({status:'succeeded',drawing_id:id,revision,role_review,ready_for_construction:false});
    if(JSON.stringify(section.role_review)===JSON.stringify(role_review))return receipt(expected);
    const saved=await this.save({...record.body,drawing_id:id,expected_revision:expected},undefined,{
      sectionEvidence:{...section,role_review},preliminaryDraft:preliminary,
      axialDraft:record.axial_checkpoint_draft,axialReview:record.axial_checkpoint_review,
    });
    return receipt(saved.revision);
  }

  async savePreliminaryDraft({drawing_id:id,expected_revision:expected,preliminary_draft:proposal,allow_assumptions=false,...other}) {
    if(Object.keys(other).length||!proposal||!Array.isArray(proposal.features)||!proposal.features.length||
       !Array.isArray(proposal.passport?.views)||JSON.stringify(proposal).length>180000)
      throw Error('Передайте ограниченный черновик паспорта без других изменений.');
    const record=await this.get(id);
    if(record.revision!==expected||!validSha256(proposal.source_sha256)||record.source.sha256!==proposal.source_sha256)
      throw Error('Источник или редакция паспорта изменились. Черновик не сохранён.');
    if(record.body.features.length||record.body.passport.views.length||record.body.passport.steps.length)
      throw Error('Черновик не может заменить ранее записанные данные паспорта.');
    const passport={...proposal.passport,views:proposal.passport.views.map(view=>({...view,reviewed:false}))};
    const draft={features:proposal.features,passport};
    const checked=await this.checkUpdate({...record.body,...draft,drawing_id:id,expected_revision:expected,allow_assumptions});
    const reviewCodes=new Set(['VIEW_UNREVIEWED','GAP','FEATURE_VIEW_MISSING',
      'FEATURE_UNPLANNED','STEP_FEATURE_UNKNOWN','STEP_INCOMPLETE','SOURCE_REQUIREMENT_UNACCOUNTED']);
    if(checked.ready_for_construction||!checked.issues.length||checked.issues.some(issue=>!reviewCodes.has(issue.code)))
      throw Error('Этот черновик нельзя сохранить для сверки. Проверьте источники и связи элементов.');
    const gap=passport.gaps.find(item=>typeof item.question==='string'&&item.question.trim());
    const unknownViews=new Set(checked.issues.filter(issue=>issue.code==='VIEW_UNREVIEWED').map(issue=>issue.id));
    const unknownLabels=passport.views.filter(view=>unknownViews.has(view.id)).map(view=>view.label);
    const question=gap?gap.question.trim().slice(0,400):unknownLabels.length?
      ('Подтвердите назначение областей листа и укажите недостающие размеры. Области — '+unknownLabels.join(', ')+'.').slice(0,400):
      'Уточните недостающие размеры или их привязку к исходным отметкам.';
    const receipt=revision=>({status:'succeeded',drawing_id:id,revision,question,ready_for_construction:false});
    if(JSON.stringify(record.preliminary_draft?.draft)===JSON.stringify(draft))return receipt(expected);
    const saved=await this.save({...record.body,drawing_id:id,expected_revision:expected},undefined,{
      preliminaryDraft:{source_sha256:proposal.source_sha256,based_on_revision:expected,draft,question},
    });
    return receipt(saved.revision);
  }

  async saveAxialCheckpoint({drawing_id:id,expected_revision:expected,axial_checkpoint:checkpoint,allow_assumptions=false,...other}) {
    if(Object.keys(other).length||!checkpoint||!Array.isArray(checkpoint.stations_mm))
      throw Error('Для черновика передайте только axial_checkpoint, drawing_id и expected_revision.');
    const record=await this.get(id);
    if(record.revision!==expected)throw Error('Паспорт обновился. Прочитайте текущую редакцию перед записью.');
    if(record.body.features.length)
      throw Error('Основа уже записана. Продолжите обычным обновлением паспорта, сохраняя прежние параметры.');
    const {box,stations_mm:stations}=checkpoint;
    if(!validBox(box,record.source))throw Error('Область осевого разреза вне исходного листа.');
    planAxialSection(stations);
    const viewId='axial_checkpoint_section';
    const featureId='axial_body';
    const evidence=(value,unit)=>({status:'estimated',value,source_box:box,...(unit&&{unit})});
    const parameters={shape:evidence('axial_section'),axis:evidence('Z')};
    for(const [index,row] of stations.entries()){
      for(const [column,key] of ['z','outer','inner'].entries())parameters[key+'_'+(index+1)]=evidence(row[column],'mm');
    }
    const prior=record.body.passport;
    const saved=await this.save({
      ...record.body,drawing_id:id,expected_revision:expected,allow_assumptions,
      features:[{id:featureId,label:'Осевой профиль',view_ids:[viewId],required:Object.keys(parameters),parameters}],
      passport:{...prior,views:[...prior.views,{id:viewId,kind:'section',label:'Осевой разрез',box,reviewed:false}],
        gaps:[...prior.gaps,{question:'Сверьте черновые осевые станции и остальные признаки по исходному листу.',box}]},
    },undefined,{axialDraft:{featureId,viewId}});
    return {status:'succeeded',drawing_id:id,revision:saved.revision,feature_id:featureId,ready_for_construction:false};
  }
  async saveAxialReview({drawing_id:id,expected_revision:expected,axial_review:review,allow_assumptions=false,...other}) {
    if(Object.keys(other).length||!review||!Array.isArray(review.rows))
      throw Error('Для сверки передайте только axial_review, drawing_id и expected_revision.');
    const record=await this.get(id);
    if(record.revision!==expected)throw Error('Паспорт обновился. Прочитайте текущую редакцию перед записью.');
    const draft=record.axial_checkpoint_draft;
    const feature=record.body.features.find(item=>item.id===draft?.featureId);
    const view=record.body.passport.views.find(item=>item.id===draft?.viewId);
    if(!feature||!view)throw Error('Сначала сохраните осевой черновик.');
    const stations=review.rows.map(row=>row.station_mm);
    planAxialSection(stations,{primitives:true});
    const parameters={
      shape:{status:'confirmed',value:'axial_section',source_box:view.box},
      axis:{status:'confirmed',value:'Z',source_box:view.box},
    };
    for(const [index,row] of review.rows.entries()){
      const evidence={status:row.status,unit:'mm'};
      if(row.status==='confirmed'){
        if(!validBox(row.box,record.source))throw Error('Укажите читаемую область источника для станции '+(index+1)+'.');
        evidence.source_box=row.box;
      }else if((row.status==='derived'||row.status==='assumed'&&allow_assumptions)&&typeof row.note==='string'&&row.note.trim()){
        evidence.note=row.note.trim();
      }else{
        throw Error('Для станции '+(index+1)+' нужен читаемый источник, расчёт или допустимое допущение.');
      }
      for(const [column,key] of ['z','outer','inner'].entries())parameters[key+'_'+(index+1)]={...evidence,value:stations[index][column]};
    }
    const prior=record.body.passport;
    const gap={question:'Остальные признаки и их связи с исходным листом требуют проверки.',box:view.box};
    const saved=await this.save({
      ...record.body,drawing_id:id,expected_revision:expected,allow_assumptions,
      features:record.body.features.map(item=>item===feature?{...item,required:Object.keys(parameters),parameters}:item),
      passport:{...prior,views:prior.views.map(item=>item===view?{...item,reviewed:true}:item),
        steps:[...prior.steps,{id:'build_axial_body',operation:'Построение осевого профиля',
          feature_ids:[feature.id],check:'Осевые отметки, грани и объём'}],
        gaps:[gap]},
    },undefined,{axialReview:{featureId:feature.id}});
    return {status:'succeeded',drawing_id:id,revision:saved.revision,feature_id:feature.id,
      profile_reviewed:true,ready_for_construction:false};
  }
  async checkUpdate(args) {
    return this.save(args,undefined,{checkOnly:true});
  }
  async save({drawing_id:id, expected_revision:expected, image_path:imagePath, ...body},ocr,
             {checkOnly=false,axialDraft,axialReview,readSourceOcr,sectionEvidence,preliminaryDraft,readingSession,pngAttachment}={}) {
    if (checkOnly && id === undefined) throw Error('Укажите ID существующего паспорта. Предварительная проверка не создаёт паспорт.');
    if(!Array.isArray(body.candidate_ids)||!Array.isArray(body.features)||
       !['views','steps','gaps'].every(key=>Array.isArray(body.passport?.[key])))
      throw Error('Для полной записи нужны candidate_ids, features и паспорт с массивами views, steps, gaps.');
    let directory, sheet, previous, revision;
    if (id === undefined) {
      if (expected!==undefined || typeof imagePath!=='string' || !path.isAbsolute(imagePath) ||
          imagePath.startsWith('\\\\') || !pngAttachment&&!/\.(?:jpe?g|png|bmp)$/iu.test(imagePath)) throw Error('Supply the absolute local path to the first drawing.');
      const info=await stat(imagePath);
      if (!info.isFile() || info.size>MAX_SOURCE_BYTES) throw Error('Drawing must be a file no larger than 32 MiB.');
      id=randomUUID();
      directory=this.directory(id);
      revision=1;
      await mkdir(directory,{recursive:true});
      const sourceFile='source'+(pngAttachment?'.png':path.extname(imagePath).toLowerCase());
      const source=path.join(directory,sourceFile);
      if(pngAttachment)await writeFile(source,pngAttachment,{flag:'wx'});
      else await copyFile(imagePath,source);
      const sha256=await this.sourceHash(directory,{source_file:sourceFile});
      if (readSourceOcr) {
        ocr=await readSourceOcr(source);
        body.candidate_ids=ocr.candidates.map(item=>item.id);
      }
      const ink=JSON.parse(await this.runWorker(source,'ink'));
      sheet={...ink,source_file:sourceFile,name:path.basename(imagePath),sha256};
    } else {
      if (imagePath!==undefined) throw Error('An existing passport already has a source image.');
      directory=this.directory(id);
      previous=await this.get(id);
      if (expected!==previous.revision) {
        throw Object.assign(Error('Passport revision changed. Current revision is '+previous.revision+
          '; received expected_revision='+expected+'. Read the latest passport, merge any changes and pass its current revision as expected_revision.'),
          {code:'PASSPORT_REVISION_MISMATCH',current_revision:previous.revision});
      }
      revision=previous.revision+1;
      sheet=await json(path.join(directory,'sheet.json'));
      const views=new Set((body.passport?.views??[]).map(view=>view.id));
      const features=new Map(body.features.map(feature=>[feature.id,feature]));
      if (Array.isArray(body.candidate_ids)) {
        body.candidate_ids=[...new Set([...previous.body.candidate_ids,...body.candidate_ids])];
      }
      const sourceRequirements=new Set((body.passport?.source_requirements??[]).map(item=>item.id));
      const provisional=previous.axial_checkpoint_draft;
      if (previous.body.passport.views.some(view=>view.id!==provisional?.viewId&&!views.has(view.id)) ||
          (previous.body.passport.source_requirements??[]).some(item=>!sourceRequirements.has(item.id)) ||
          previous.body.features.some(feature=>{
            if(feature.id===provisional?.featureId&&Object.values(feature.parameters).every(p=>p.status==='estimated'))
              return false;
            const updated=features.get(feature.id);
            if (!updated) return true;
            const keys=new Set([...updated.required,...Object.keys(updated.parameters)]);
            return [...feature.required,...Object.keys(feature.parameters)].some(key=>!keys.has(key));
          })) throw Error('Preserve previously recorded views, features, parameters and source requirements.');
    }
    const measured=previous&&measuredSectionView(previous,body.passport.views,sheet);
    let reviewedSection;
    if(measured&&await this.sourceHash(directory,{...sheet,sha256:undefined})===previous.source.sha256){
      body.passport={...body.passport,views:body.passport.views.map(view=>
        view===measured?{...view,reviewed:true}:view)};
      reviewedSection=measured.id;
    }
    const sourceOcr=readingSession?{...(previous?.ocr??ocr),managed_reading:readingSession}:previous?.ocr??ocr;
    const restored=preserveParameterEvidence(sheet,body,previous);
    const dependencyReview=previous&&invalidateDependentFacts(previous.body,body,{oldReadings:effectiveReadings(previous),
      readings:effectiveReadings({drawing_id:id,source:sheet,body,ocr:sourceOcr}),revision});
    const audit=auditPassport(sheet,body,sourceOcr,id);
    if(restored.length)audit.restored_evidence=restored;
    if(dependencyReview?.invalidated.length||dependencyReview?.features.length&&dependencyReview?.changed?.length){const {body:_,...report}=dependencyReview;audit.dependency_review=report;}
    if(reviewedSection)audit.reviewed_section_view=reviewedSection;
    if (checkOnly) {
      const covered=new Set((body.passport.source_requirements??[]).map(item=>item.feature_id));
      const uncovered=body.features.filter(feature=>!covered.has(feature.id)).map(feature=>feature.id);
      return {status:'succeeded',drawing_id:id,revision:previous.revision,
        ready_for_construction:!sourceOcr?.geometry_review && audit.complete_for_listed_features && !audit.issues.length && !uncovered.length,
        missing:audit.missing,uncertain:audit.uncertain,issues:audit.issues,uncovered_features:uncovered,
        ...(audit.dependency_review&&{dependency_review:audit.dependency_review}),
        next_stage:initialPassportStage({drawing_id:id,revision,body,audit}),
        automatic_review:audit.automatic_review,...(audit.c2cad_rules?.length&&{c2cad_rules:audit.c2cad_rules}),
        ...(restored.length&&{restored_evidence:restored}),
        ...(reviewedSection&&{reviewed_section_view:reviewedSection})};
    }
    if (revision===1) await writeFile(path.join(directory,'sheet.json'),JSON.stringify(sheet),{flag:'wx'});
    const sha256=previous?previous.source?.sha256:sheet.sha256;
    const record={schema_version:1,drawing_id:id,revision,created_at:new Date().toISOString(),
      source:{name:sheet.name,width:sheet.width,height:sheet.height,
        ...(sha256 && {sha256}),
        ...(sheet.layout_candidates?.length && {layout_candidates:sheet.layout_candidates})},body,audit,
      ...(preliminaryDraft&&{preliminary_draft:preliminaryDraft}),
      ...(axialDraft&&{axial_checkpoint_draft:axialDraft}),...(axialReview&&{axial_checkpoint_review:axialReview}),
      ...((sectionEvidence??previous?.section_evidence)&&{section_evidence:sectionEvidence??previous.section_evidence}),ocr:sourceOcr};
    const pending=path.join(directory,`pending-${randomUUID()}.json`);
    try {
      await writeFile(pending,JSON.stringify(record,null,2),{flag:'wx'});
      // A hard link publishes the complete revision atomically without replacing a concurrent write.
      try { await link(pending,path.join(directory,revisionFile(revision))); }
      catch (error) {
        if (error.code==='EEXIST') throw Error('Passport revision changed. Read the latest revision and retry.');
        throw error;
      }
    } finally { await unlink(pending).catch(error=>{if(error.code!=='ENOENT') throw error;}); }
    return record;
  }
  // The DSH MCP client advertises no sampling capability, so the plugin cannot
  // call the model directly. Instead the plugin asks the model through a tool
  // round trip: requestModelOcr returns crops + the px anchors, the model reads
  // them, addModelReadings validates, anchors and stores them as candidates.
  async requestModelOcr(id,revision,boxes,hint) {
    const record=await this.get(id,revision);
    const directory=this.directory(id);
    const sheet=await json(path.join(directory,'sheet.json'));
    if (!Array.isArray(boxes)||!boxes.length||boxes.length>8)
      throw Error('Нужен список из 1–8 прямоугольников [x,y,w,h].');
    boxes=boxes.map(item=>item&&typeof item==='object'&&!Array.isArray(item)&&
      Object.keys(item).length===1&&Object.hasOwn(item,'box')?item.box:item);
    let area=0;
    for (const box of boxes) {
      if (!validBox(box,sheet)||!box.every(Number.isSafeInteger)) throw Error('INVALID_OCR_BOX: передай [x,y,w,h] целыми пикселями исходника '+sheet.width+'×'+sheet.height+'.');
      area+=box[2]*box[3];
    }
    if (area>4000000) throw Error('Суммарная область кропов превышает 4 000 000 пикселей.');
    const source=path.join(directory,sheet.source_file);
    const fragments=[];
    for (const box of boxes) {
      const {png}=await this.renderFragment(source,box);
      fragments.push({box,png});
    }
    return {status:'needs_model_ocr',drawing_id:id,revision:record.revision,
      source:{width:sheet.width,height:sheet.height},
      ...(hint&&{hint}),
      instruction:'Прочитай полные обозначения и их графические опоры на кропе. '
        +'Для каждой надписи вызови tflex_ocr_commit с {box,text,kind,role}; box ограничивает надпись в пикселях оригинала. '
        +'role обязателен: size — конечный размер, location — положение от базы, equidistant — симметрия, '
        +'reference — справочный, count — количество, note — текст. Не превращай симметрию и количество в размер. '
        +'Проверь стрелки и опоры. Не догадывайся: нечитаемое оставь в gaps, для пустого кропа не добавляй чтение.',
      expected_result_shape:{readings:[{box:'label [x,y,w,h] in original source pixels',text:'as printed, e.g. "Ø60"',kind:'diameter',role:'size'}]},
      fragments,coordinate_format:'[x,y,w,h] in source pixels'};
  }
  async addModelReadings(id,expected,readings,inspection,{partial=false}={}) {
    if (!Array.isArray(readings)||(!inspection&&!readings.length)||readings.length>64)
      throw Error('Нужен список readings из 1–64 записей {box, text}.');
    const directory=this.directory(id);
    const previous=await this.get(id);
    if (expected!==previous.revision)
      throw Object.assign(Error('Passport revision changed. Current revision is '+previous.revision+
        '; received expected_revision='+expected+'.'),{code:'PASSPORT_REVISION_MISMATCH',current_revision:previous.revision});
    const sheet=await json(path.join(directory,'sheet.json'));
    const ocr=previous.ocr??{engine:'model',candidates:[]};
    const candidates=[...(ocr.candidates??[])];
    const ROLES=new Set(['size','location','equidistant','reference','count','note']);
    const KINDS=new Set(['linear','diameter','radius','angle','chamfer','thread','hole']);
    const pattern=/^\s*[Ø⌀ФΦR]?\s*[+\-−]?\d+(?:[.,]\d+)?\s*(?:×|x|mm|мм|°)?\s*$/iu;
    const added=[],outcomes=[],errors=[];
    for (const [index,input] of readings.entries()) {
      const reading=partial?normalizeReading(input):input;
      const box=reading?.box, text=typeof reading?.text==='string'?reading.text.trim():'';
      const role=reading?.role;
      const reject=(field,message)=>{
        if(!partial)throw Error(message);
        errors.push({row:index+1,field,message});
        outcomes.push({status:'rejected',id:null});
      };
      if (!validBox(box,sheet)){reject('box','Некорректный box чтения: '+JSON.stringify(box));continue;}
      if (!ROLES.has(role)){reject('role','Чтению нужен role из size|location|equidistant|reference|count|note.');continue;}
      if (reading.kind!==undefined && !KINDS.has(reading.kind) && !(inspection&&reading.kind==='note'&&['note','reference'].includes(role))){
        reject('kind','Неизвестный kind: '+reading.kind);continue;
      }
      if (role==='size'||role==='location'){
        // Preserve compound printed labels (M10×1,5, 2×45°, Ø20 H7), not just bare numbers.
        // They remain candidates; this is not a parser or approval of their nominal geometry.
        const compound=reading.kind!==undefined && text.length<=120 &&
          !/[\u0000-\u001f\u007f]/u.test(text) && /^(?:[Ø⌀ФΦRМMCС]\s*)?[+\-−]?\d/iu.test(text);
        if(inspection&&!pattern.test(text)&&!compound){
          outcomes.push({status:"rejected",id:null});
          inspection.row.rejected.push({box,text:text.slice(0,120),role,kind:reading.kind});
          inspection.row.question ||= 'Перечитать спорные обозначения из rejected по отдельности.';
          continue;
        }
        if (!pattern.test(text)&&!compound){reject('text','Для role '+role+' нужно числовое обозначение: '+JSON.stringify(text));continue;}
      } else if (!text || text.length>120){
        reject('text','Пустое или слишком длинное чтение для role '+role+'.');continue;
      }
      const [x,y,w,h]=box;
      const duplicate=candidates.find(existing=>{
        if ((existing.text??'').trim()!==text||existing.role!==role||existing.kind!==reading.kind) return false;
        const [a,b,c,d]=existing.box;
        // Distinct detector regions can be nested. Never collapse them by area alone.
        if(reading.detected)return a===x&&b===y&&c===w&&d===h;
        const overlap=Math.max(0,Math.min(x+w,a+c)-Math.max(x,a))*Math.max(0,Math.min(y+h,b+d)-Math.max(y,b));
        return overlap>=0.55*Math.min(w*h,c*d);
      });
      if (duplicate) {outcomes.push({id:duplicate.id,status:"duplicate"});continue;}
      const candidate={id:'m'+(candidates.length+1),text,angle:0,box,role,engine:'model',source:'model_vision',
        ...(reading.kind!==undefined&&{kind:reading.kind}),
        ...(Array.isArray(reading.targets)&&reading.targets.length&&{targets:reading.targets.filter(t=>typeof t==='string')}),
        ...(Number.isFinite(reading.confidence)?{confidence:reading.confidence}:{})};
      const observation=(partial||inspection?.readingSession&&reading.detected)&&observationFor({...reading,text});
      if(observation)candidate.observation=observation;
      if(inspection?.recoverUnread&&reading.detected&&['size','location'].includes(role)){
        const matches=candidates.filter(old=>old.box.every((n,i)=>n===box[i]));
        if(matches.length===1&&matches[0].text==='?'&&matches[0].kind==='note'&&
           matches[0].source==='model_vision'&&!previous.body.ignored_ids?.includes(matches[0].id)){
          const old=matches[0];
          candidates[candidates.indexOf(old)]={...candidate,id:old.id,recovered_unread_revision:previous.revision};
          outcomes.push({id:old.id,status:'read',recovered_unread:true});
          continue;
        }
      }
      candidates.push(candidate); added.push(candidate.id);outcomes.push({id:candidate.id,status:"read"});
    }
    const partialResult=errors.length?{errors,stage:'reading',state:added.length?'partial':'technical_error'}:{};
    if(partial&&!inspection&&!added.length)return {status:errors.length?'READING_ROWS_REJECTED':'READING_ALREADY_SAVED',
      drawing_id:id,revision:previous.revision,added_candidate_ids:added,outcomes,...partialResult};
    const reviews=inspection?.serviceReviews??[];
    for(const {id,evidence} of reviews){
      const index=candidates.findIndex(c=>c.id===id);
      if(index<0)throw Error('Unknown service label');
      const candidate=candidates[index];
      candidates[index]={...candidate,...(evidence.kind==='sheet_title'&&candidate.role==='reference'&&{role:'note'}),
        text:evidence.literal??'Элемент размерной графики',service144:evidence};
    }
    const sweep=ocr.sweep?{...ocr.sweep}:undefined;
    for(const index of inspection?.closedServiceQuestions??[]){
      sweep[index]={...sweep[index],question:undefined};
    }
    const mergedOcr={...ocr,engine:'model',candidates,...(sweep&&{sweep})};
    if(inspection?.datum)mergedOcr.datum=inspection.datum;
    if(inspection?.readingSession)mergedOcr.managed_reading=inspection.readingSession;
    if(inspection?.index!==undefined)mergedOcr.sweep={...ocr.sweep,[inspection.index]:inspection.row};
    const body={...structuredClone(previous.body),
      candidate_ids:[...new Set([...(previous.body.candidate_ids??[]),...added,
        ...(previous.body.candidate_ids??[])])]};
    if(reviews.length)body.ignored_ids=[...new Set([...(body.ignored_ids??[]),...reviews.map(row=>row.id)])];
    const dependencyReview=invalidateDependentFacts(previous.body,body,{oldReadings:effectiveReadings(previous),
      readings:effectiveReadings({drawing_id:id,source:sheet,body,ocr:mergedOcr}),revision:previous.revision+1});
    const audit=auditPassport(sheet,body,mergedOcr,id);
    if(dependencyReview.invalidated.length||dependencyReview.features.length&&dependencyReview.changed?.length){const {body:_,...report}=dependencyReview;audit.dependency_review=report;}
    const revision=previous.revision+1;
    const record={schema_version:1,drawing_id:id,revision,created_at:new Date().toISOString(),
      source:{...previous.source,...(previous.source?.layout_candidates?.length&&{layout_candidates:previous.source.layout_candidates})},
      body,audit,
      ...(previous.preliminary_draft&&{preliminary_draft:previous.preliminary_draft}),
      ...(previous.axial_checkpoint_draft&&{axial_checkpoint_draft:previous.axial_checkpoint_draft}),
      ...(previous.axial_checkpoint_review&&{axial_checkpoint_review:previous.axial_checkpoint_review}),
      ...(previous.section_evidence&&{section_evidence:previous.section_evidence}),ocr:mergedOcr};
    const pending=path.join(directory,`pending-${randomUUID()}.json`);
    try {
      await writeFile(pending,JSON.stringify(record,null,2),{flag:'wx'});
      try { await link(pending,path.join(directory,revisionFile(revision))); }
      catch (error) { if (error.code==='EEXIST') throw Error('Passport revision changed. Read the latest revision and retry.'); throw error; }
    } finally { await unlink(pending).catch(error=>{if(error.code!=='ENOENT') throw error;}); }
    return {status:'succeeded',drawing_id:id,revision,added_candidate_ids:added,outcomes,...partialResult,
      candidates:candidates.map(({cid,...rest})=>rest),
      audit:{issues:audit.issues,uncertain:audit.uncertain,automatic_review:audit.automatic_review}};
  }
  async overlay(id,revision) {
    const record=await this.get(id,revision);
    const directory=this.directory(id);
    const sheet=await json(path.join(directory,'sheet.json'));
    const regions=record.audit.unclassified_regions;
    const boxes=regions.map(region=>region.box.join(',')).join(';');
    return {drawing_id:id,revision:record.revision,regions,
      png:await this.runWorker(path.join(directory,sheet.source_file),'overlay',{box:boxes})};
  }
  async readRegion(id,revision,box,engine,reading,rotation) {
    const record=await this.get(id,revision);
    const directory=this.directory(id);
    const sheet=await json(path.join(directory,'sheet.json'));
    if (!validBox(box,sheet) || box[2]*box[3]>4000000) {
      throw Error('Choose a box inside the source drawing, up to 4,000,000 square pixels.');
    }
    const source=path.join(directory,sheet.source_file);
    const mode=reading??'text';
    const oriented=rotation!==undefined;
    if (oriented && (!Number.isInteger(rotation) || Math.abs(rotation)>180 || Math.max(box[2],box[3])>256)) {
      throw Error('Use a rotation from -180 to 180 degrees and a crop up to 256 pixels per side.');
    }
    const requestedEngine=mode==='digits'||oriented?'tesseract':engine??'auto';
    const {value:ocr,cached}=await this.cachedRegion(source,['ocr',box,requestedEngine,mode,rotation],
      ()=>this.recognizeRegion(source,box,requestedEngine,mode,rotation));
    return {status:'succeeded',drawing_id:id,revision:record.revision,box,ocr,
      ...((oriented||mode==='digits')&&record.source?.sha256&&{source_sha256:record.source.sha256}),
      ...(cached&&{cached:true})};
  }
  async cachedRegion(source,keyParts,recognize) {
    const file=await stat(source);
    const key=JSON.stringify([source,file.mtimeMs,file.size,...keyParts]);
    let pending=this.regionReads.get(key);
    const cached=Boolean(pending);
    if (!pending) {
      pending=recognize();
      if (this.regionReads.size>=64) this.regionReads.delete(this.regionReads.keys().next().value);
      this.regionReads.set(key,pending);
    }
    try { return {value:await pending,cached}; }
    catch (error) {
      if (this.regionReads.get(key)===pending) this.regionReads.delete(key);
      throw error;
    }
  }
  async readDimensionCandidates(id,revision) {
    const record=await this.get(id,revision);
    const directory=this.directory(id);
    const sheet=await json(path.join(directory,'sheet.json'));
    if (sheet.width*sheet.height>4000000) throw Error('Numeric candidates require up to 4,000,000 source pixels.');
    const source=path.join(directory,sheet.source_file);
    const {value,cached}=await this.cachedRegion(source,['dimension_candidates'],
      ()=>this.recognizeDimensions(source,{width:sheet.width,height:sheet.height}));
    return {status:'succeeded',drawing_id:id,revision:record.revision,...value,
      verification_required:true,...(cached&&{cached:true})};
  }
  async readStrokes(id,revision,boxes,includeCircles=false) {
    const record=await this.get(id,revision);
    const directory=this.directory(id);
    const sheet=await json(path.join(directory,'sheet.json'));
    if (!Array.isArray(boxes) || boxes.length<1 || boxes.length>3 ||
        boxes.some(box=>!validBox(box,sheet)||!box.every(Number.isSafeInteger)) ||
        boxes.reduce((area,box)=>area+box[2]*box[3],0)>4000000) {
      throw Error('Choose one to three integer boxes inside the source drawing, up to 4,000,000 square pixels in total.');
    }
    const source=path.join(directory,sheet.source_file);
    const regions=[];
    for (const box of boxes) {
      const key=includeCircles?['strokes_with_circles',box]:['strokes',box];
      const {value,cached}=await this.cachedRegion(source,key,()=>this.recognizeStrokes(source,box,includeCircles));
      regions.push({box,...value,...(cached&&{cached:true})});
    }
    return {status:'succeeded',drawing_id:id,revision:record.revision,regions,
      coordinate_format:'Original source pixels. Raster candidates may include dimensions, hatching and frame lines.'};
  }
  async readRadialTraces(id,revision,traces) {
    const record=await this.get(id,revision);
    const directory=this.directory(id);
    const sheet=await json(path.join(directory,'sheet.json'));
    const pair=value=>Array.isArray(value)&&value.length===2&&value.every(Number.isSafeInteger);
    const point=value=>pair(value)&&value[0]>=0&&value[0]<sheet.width&&value[1]>=0&&value[1]<sheet.height;
    if(!Array.isArray(traces)||traces.length<1||traces.length>4||traces.some(trace=>{
      if(!trace||Object.keys(trace).length!==3||!point(trace.center_px)||!point(trace.toward_px)||
        !pair(trace.radius_range_px))return true;
      const [start,end]=trace.radius_range_px;
      const [x,y]=trace.center_px;
      const [tx,ty]=trace.toward_px;
      return start<12||end<=start||end-start>200||end>Math.hypot(tx-x,ty-y);
    }))throw Error('Choose one to four radial strips inside the source image, each at most 200 pixels long.');
    const sourceSha=await this.sourceHash(directory,{...sheet,sha256:undefined});
    if(!sourceSha||sourceSha!==record.source?.sha256)throw Error('The source image no longer matches the passport revision.');
    const source=path.join(directory,sheet.source_file);
    const {value,cached}=await this.cachedRegion(source,['radial_traces',sourceSha,traces],
      ()=>readDrawingRadialTraces(source,traces));
    return {status:'succeeded',drawing_id:id,revision:record.revision,source_sha256:sourceSha,
      sample_columns:['radius_px','connected_ink_width_px','total_ink_samples'],
      traces:value,...(cached&&{cached:true})};
  }
  async fragment(id,revision,box) {
    const record=await this.get(id,revision);
    const directory=this.directory(id);
    const sheet=await json(path.join(directory,'sheet.json'));
    const source=path.join(directory,sheet.source_file);
    const targets=box?[{box,reasons:[]}]:record.audit.automatic_review?.targets??[];
    const fragments=await Promise.all(targets.map(async target=>{
      const [x,y,w,h]=target.box;
      if (w*h>4000000) return {...target,requires_smaller_box:true};
      const image=await this.renderFragment(source,[x,y,w,h]);
      if (!box || record.ocr?.reading_mode==='model_vision') return {...target,png:image.png};
      const ocr=await this.recognizeRegion(source,target.box).catch(error=>{
        // An older or unavailable OCR module must not suppress an otherwise valid crop.
        if (!['ocr_unavailable','ocr_timeout','invalid_mode','drawing_worker_failed'].includes(error.code)) throw error;
        return {verification_required:true,candidates:[],warning:error.message};
      });
      return {...target,png:image.png,ocr};
    }));
    return {drawing_id:id,revision:record.revision,fragments};
  }
}
