import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {dimensionArrowEvidence} from './service-review144.mjs';
import {dimensionGraph} from './graph.mjs';
import {dimensionBindingEvidence} from './dimension-bindings.mjs';
import {dimensionSource} from './claim-repair.mjs';
import {catalogue} from './shape.mjs';
import {readingsBeforeGraphics} from '../reading-source.mjs';
import {numericGraphicsContext} from '../numeric-graphics-source.mjs';
import {clip} from './regions.mjs';

const replies=new Map([['надпись','text'],['элемент размерной линии','graphics'],['по чертежу не определить','unknown']]);

export function numericArrowProof(record,map,label,src,geometry){
 const readings=readingsBeforeGraphics(record);
 if(!readings.some(c=>isDeepStrictEqual(c.box,label.box)&&['size','location'].includes(c.role)))return;
 const graph=dimensionGraph(record,src,geometry,{includeLocations:true});
 const arrow=dimensionArrowEvidence(src,label.box,graph.edges);
 if(!arrow)return;
 const analysis=dimensionGraph(record,src,geometry),marks=catalogue(record);
 const verified=dimensionBindingEvidence(record,analysis,geometry,marks,src);
 const geometrySource=dimensionSource(arrow.source_ref,{...verified,analysis});
 const edge=graph.edges.find(e=>e.id===arrow.source_ref);
 if(!geometrySource||!edge||!isDeepStrictEqual(edge.line.anchors,geometrySource.supports)||edge.line.extensions.length!==2)return;
 const context=numericGraphicsContext(record,map,label,readings,arrow.source_ref,geometrySource.view_id);
 if(!context)return;
 const sourceLabels=map.labels.filter(l=>isDeepStrictEqual(l.box,context.source.box));
 if(sourceLabels.length!==1||sourceLabels[0].id===label.id)return;
 const points=[...geometrySource.supports,arrow.base_px,[label.box[0],label.box[1]],
  [label.box[0]+label.box[2],label.box[1]+label.box[3]],[context.source.box[0],context.source.box[1]],
  [context.source.box[0]+context.source.box[2],context.source.box[1]+context.source.box[3]]];
 return {evidence_key:context.key,candidate_id:context.candidate.id,reading:context.candidate.text,
  label_id:label.id,box:label.box,source_ref:arrow.source_ref,source_label_id:sourceLabels[0].id,
  source_box:context.source.box,tip_px:arrow.tip_px,base_px:arrow.base_px,view_id:geometrySource.view_id,
  supports_px:edge.line.anchors,extensions:edge.line.extensions,
  crop:clip(Math.min(...points.map(p=>p[0]))-45,Math.min(...points.map(p=>p[1]))-45,
   Math.max(...points.map(p=>p[0]))+45,Math.max(...points.map(p=>p[1]))+45,src)};
}

export function numericGraphicsQuestion(map,proof,r){
 const existing=map.numeric_graphics_questions?.find(q=>q.label_id===proof.label_id&&q.evidence_key===proof.evidence_key);
 if(existing)return {question:existing,cached:true};
 const question={id:randomUUID(),...proof,drawing_id:r.drawing_id,source_sha256:r.source.sha256,issued_revision:r.revision+1};
 (map.numeric_graphics_questions??=[]).push(question);
 return {question,cached:false};
}

export function classifyNumericGraphics(map,proof,record,input){
 if(input.drawing_id!==record.drawing_id||input.source_sha256!==record.source.sha256||input.revision!==record.revision)
  return {status:'GRAPHICS_QUESTION_STALE'};
 const question=map.numeric_graphics_questions?.find(q=>q.id===input.question_id);
 if(!question||!proof||question.evidence_key!==proof.evidence_key||question.source_ref!==input.ref)
  return {status:'GRAPHICS_QUESTION_STALE'};
 if(input.operator_confirmed!==true)return {status:'OPERATOR_CONFIRMATION_REQUIRED'};
 const choice=replies.get(input.choice?.trim().toLowerCase());
 if(!choice)return {status:'GRAPHICS_CHOICE_REQUIRED'};
 if(question.decision?.choice===choice)return {status:'GRAPHICS_DECISION_RECORDED',question,cached:true};
 if(question.decision&&question.decision.choice!=='unknown')return {status:'GRAPHICS_ALREADY_ANSWERED'};
 if(question.decision)(question.decision_history??=[]).push(question.decision);
 question.decision={choice,operator_confirmed:true,revision:record.revision+1,source_ref:proof.source_ref};
 return {status:'GRAPHICS_DECISION_RECORDED',question,cached:false};
}
