import {mkdir, readdir, readFile, writeFile, link, unlink, copyFile, stat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {analyzePassportDrawing, drawingFragment, readDrawingRegion, reviewDrawing, runDrawingWorker} from './drawing-review.mjs';

const revisionFile = revision => `revision-${revision}.json`;
const json = async file => JSON.parse(await readFile(file,'utf8'));

function validBox(box, {width,height}) {
  return Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) &&
    box[0]>=0 && box[1]>=0 && box[2]>0 && box[3]>0 && box[0]+box[2]<=width && box[1]+box[3]<=height;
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
    const value=standaloneDimension.exec(candidate?.text??'');
    if (!value) continue;
    const recognized=Number(value[1].replace('−','-').replace(',','.'));
    if (Math.abs(recognized-entry.value)<=1e-9*Math.max(1,Math.abs(recognized))) continue;
    issues.push({code:'OCR_VALUE_MISMATCH',feature_id:feature.id,parameter,candidate_id:candidate.id,
      recognized,observed_value:entry.value,box:candidate.box});
  }
  return issues;
}

export function auditPassport(sheet, {candidate_ids, features, ignored_ids, passport, allow_assumptions}, ocr) {
  if (!passport) throw Error('Provide views, steps and gaps for the passport.');
  const audit = reviewDrawing(candidate_ids,features,ignored_ids,passport,allow_assumptions);
  const mismatches=ocrValueIssues(features,ocr?.candidates??[]);
  if (mismatches.length) {
    audit.issues.push(...mismatches);
    audit.needs_review=true;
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
  const coverage = passport.views.filter(view=>view.reviewed && view.kind!=='frame').map(view=>view.box);
  const regions = unclassifiedRegions(sheet,[...coverage,...evidence.map(item=>item.box)]);
  return {...audit,unclassified_regions:regions.slice(0,12),unclassified_count:regions.length,
    automatic_review:planReview(sheet,audit,regions)};
}

function planReview(sheet,audit,regions) {
  const {features,passport,issues,missing,uncertain}=audit;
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
  for (const issue of issues.filter(item=>item.code==='OCR_VALUE_MISMATCH')) {
    if (issue.box) add('ocr_value_mismatch',issue.box,{candidate_id:issue.candidate_id,feature_id:issue.feature_id,
      parameter:issue.parameter,recognized:issue.recognized,observed_value:issue.observed_value});
    else unresolved_without_region.push(issue);
  }
  for (const issue of issues.filter(item=>item.code==='SOURCE_REQUIREMENT_UNACCOUNTED' || item.code==='SOURCE_REQUIREMENT_VALUE_MISMATCH')) {
    if (issue.box) add('source_requirement',issue.box,{requirement_id:issue.id,feature_id:issue.feature_id});
    else unresolved_without_region.push({requirement_id:issue.id,feature_id:issue.feature_id});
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
  constructor(root) { this.root=root; }
  async prepare(imagePath, includeFragments = true) {
    let engine, candidates=[], annotations=[], warning;
    try { ({engine,candidates,annotations}=await analyzePassportDrawing(imagePath)); }
    catch (error) {
      if (!['ocr_unavailable','ocr_timeout'].includes(error.code)) throw error;
      warning='OCR недоступен. Проверьте надписи по изображению или запросите размеры у пользователя.';
    }
    const record=await this.save({image_path:imagePath,candidate_ids:candidates.map(item=>item.id),
      features:[],passport:{views:[],steps:[],gaps:[]}},{engine,candidates,annotations});
    const fragments=includeFragments ? (await this.fragment(record.drawing_id,record.revision)).fragments : [];
    return {status:'succeeded',drawing_id:record.drawing_id,revision:record.revision,source:record.source,
      engine,candidates,annotations,fragments,ocr_warning:warning,unclassified_count:record.audit.unclassified_count};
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
    return {...record, revisions:versions};
  }
  async checkUpdate(args) {
    return this.save(args,undefined,{checkOnly:true});
  }
  async save({drawing_id:id, expected_revision:expected, image_path:imagePath, ...body},ocr,{checkOnly=false}={}) {
    if (checkOnly && id === undefined) throw Error('Укажите ID существующего паспорта. Предварительная проверка не создаёт паспорт.');
    let directory, sheet, previous, revision;
    if (id === undefined) {
      if (expected!==undefined || typeof imagePath!=='string' || !path.isAbsolute(imagePath) ||
          imagePath.startsWith('\\\\') || !/\.(?:jpe?g|png|bmp)$/iu.test(imagePath)) throw Error('Supply the absolute local path to the first drawing.');
      const info=await stat(imagePath);
      if (!info.isFile() || info.size>32*1024*1024) throw Error('Drawing must be a file no larger than 32 MiB.');
      id=randomUUID();
      directory=this.directory(id);
      revision=1;
      await mkdir(directory,{recursive:true});
      const sourceFile='source'+path.extname(imagePath).toLowerCase();
      await copyFile(imagePath,path.join(directory,sourceFile));
      const ink=JSON.parse(await runDrawingWorker(path.join(directory,sourceFile),'ink'));
      sheet={...ink,source_file:sourceFile,name:path.basename(imagePath)};
    } else {
      if (imagePath!==undefined) throw Error('An existing passport already has a source image.');
      directory=this.directory(id);
      previous=await this.get(id);
      if (expected!==previous.revision) {
        throw Error('Passport revision changed. Current revision is '+previous.revision+
          '; received expected_revision='+expected+'. Read the latest passport, merge any changes and pass its current revision as expected_revision.');
      }
      revision=previous.revision+1;
      sheet=await json(path.join(directory,'sheet.json'));
      const views=new Set((body.passport?.views??[]).map(view=>view.id));
      const features=new Map(body.features.map(feature=>[feature.id,feature]));
      if (Array.isArray(body.candidate_ids)) {
        body.candidate_ids=[...new Set([...previous.body.candidate_ids,...body.candidate_ids])];
      }
      const sourceRequirements=new Set((body.passport?.source_requirements??[]).map(item=>item.id));
      if (previous.body.passport.views.some(view=>!views.has(view.id)) ||
          (previous.body.passport.source_requirements??[]).some(item=>!sourceRequirements.has(item.id)) ||
          previous.body.features.some(feature=>{
            const updated=features.get(feature.id);
            if (!updated) return true;
            const keys=new Set([...updated.required,...Object.keys(updated.parameters)]);
            return [...feature.required,...Object.keys(feature.parameters)].some(key=>!keys.has(key));
          })) throw Error('Preserve previously recorded views, features, parameters and source requirements.');
    }
    const sourceOcr=previous?.ocr??ocr;
    const audit=auditPassport(sheet,body,sourceOcr);
    if (checkOnly) {
      const covered=new Set((body.passport.source_requirements??[]).map(item=>item.feature_id));
      const uncovered=body.features.filter(feature=>!covered.has(feature.id)).map(feature=>feature.id);
      return {status:'succeeded',drawing_id:id,revision:previous.revision,
        ready_for_construction:audit.complete_for_listed_features && !audit.issues.length && !uncovered.length,
        missing:audit.missing,uncertain:audit.uncertain,issues:audit.issues,uncovered_features:uncovered,
        automatic_review:audit.automatic_review};
    }
    if (revision===1) await writeFile(path.join(directory,'sheet.json'),JSON.stringify(sheet),{flag:'wx'});
    const record={schema_version:1,drawing_id:id,revision,created_at:new Date().toISOString(),
      source:{name:sheet.name,width:sheet.width,height:sheet.height,
        ...(sheet.layout_candidates?.length && {layout_candidates:sheet.layout_candidates})},body,audit,
      ocr:sourceOcr};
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
  async overlay(id,revision) {
    const record=await this.get(id,revision);
    const directory=this.directory(id);
    const sheet=await json(path.join(directory,'sheet.json'));
    const regions=record.audit.unclassified_regions;
    const boxes=regions.map(region=>region.box.join(',')).join(';');
    return {drawing_id:id,revision:record.revision,regions,
      png:await runDrawingWorker(path.join(directory,sheet.source_file),'overlay',{box:boxes})};
  }
  async readRegion(id,revision,box,engine,reading) {
    const record=await this.get(id,revision);
    const directory=this.directory(id);
    const sheet=await json(path.join(directory,'sheet.json'));
    if (!validBox(box,sheet) || box[2]*box[3]>4000000) {
      throw Error('Choose a box inside the source drawing, up to 4,000,000 square pixels.');
    }
    const ocr=await readDrawingRegion(path.join(directory,sheet.source_file),box,engine,reading);
    return {status:'succeeded',drawing_id:id,revision:record.revision,box,ocr};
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
      const image=await drawingFragment(source,[x,y,w,h]);
      if (!box) return {...target,png:image.png};
      const ocr=await readDrawingRegion(source,target.box).catch(error=>{
        // An older or unavailable OCR module must not suppress an otherwise valid crop.
        if (!['ocr_unavailable','ocr_timeout','invalid_mode','drawing_worker_failed'].includes(error.code)) throw error;
        return {verification_required:true,candidates:[],warning:error.message};
      });
      return {...target,png:image.png,ocr};
    }));
    return {drawing_id:id,revision:record.revision,fragments};
  }
}
