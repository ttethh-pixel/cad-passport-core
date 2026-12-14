import {createHash} from 'node:crypto';
import {labelCrop, valid} from './regions.mjs';
import {readUnit} from './chain-frames140.mjs';

const aliases = new Map([['mm','mm'], ['мм','mm'], ['cm','cm'], ['см','cm'], ['in','in'], ['дюйм','in']]);
const normalizeUnit = value => typeof value === 'string' ? aliases.get(value.trim().toLowerCase()) : undefined;
const key = ref => JSON.stringify([ref.drawing_id, ref.revision]);

const frameId=(ref,crop,imageHash)=>createHash('sha256').update(JSON.stringify([key(ref),crop,imageHash])).digest('hex');

export function restoreUnit143(context,ref,src,receipt){
  if(!receipt)return;
  const {evidence,revision}=receipt;
  if(!evidence||!/^[0-9a-f]{64}$/u.test(evidence.image_sha256)||
     !['mm','in'].includes(evidence.unit)||readUnit(evidence.literal,evidence.unit)!==evidence.unit||
     evidence.frame_id!==frameId({...ref,revision},valid(evidence.crop,src),evidence.image_sha256)){
    throw Error('UNIT_CHECKPOINT_MISMATCH');
  }
  context.units143={key:key(ref),confirmed:evidence};
}

export function unit143(context, ref, src, args, readFirst=false) {
  if (context.units143?.key !== key(ref)) context.units143 = {key:key(ref)};
  const state = context.units143;
  if (args.box !== undefined) {
    if (args.frame_id !== undefined || args.literal !== undefined || args.unit_confirmed !== undefined) {
      throw Error('Request unit frame before submitting a literal');
    }
    if (state.confirmed) return {status:'SHEET_UNIT_FOR_REVIEW', evidence:state.confirmed};
    const box = valid(args.box,src);
    if (box[2]*box[3] > 60000) throw Error('Select only the drawing unit note');
    const fragment = labelCrop(src,{id:'sheet-unit',box,reading_box120:box,turn120:0});
    const image_sha256 = createHash('sha256').update(Buffer.from(fragment.png,'base64')).digest('hex');
    const frame_id = frameId(ref,fragment.crop,image_sha256);
    state.frame = {frame_id,image_sha256,crop:fragment.crop};
    return {status:'READ_SHEET_UNIT',frame_id,fragments:[{...fragment,frame_id,purpose:'sheet_unit143'}],
      instruction:'Перепиши общее примечание о единицах дословно и верни frame_id. Укажи UNREADABLE при сомнении.'};
  }
  if (readFirst&&args.frame_id===undefined&&args.literal===undefined&&args.unit_confirmed===undefined) {
    if (state.confirmed) return {status:'SHEET_UNIT_FOR_REVIEW',evidence:state.confirmed};
    return {status:'SHEET_UNIT_UNCONFIRMED',instruction:'Сохрани буквальные чтения через tflex_dimension_page с unit=unknown. Если есть видимое общее примечание, передай его рамку в box. При отсутствии источника задай один вопрос пользователю.'};
  }
  const frame = state.frame;
  if (!frame || args.frame_id !== frame.frame_id) throw Error('WRONG_UNIT_FRAME');
  const unit = readUnit(args.literal,args.unit_confirmed);
  if (!unit || (args.unit_confirmed !== undefined && args.unit_confirmed !== unit)) {
    return {status:'READ_SHEET_UNIT',frame_id:frame.frame_id};
  }
  if (state.confirmed && state.confirmed.literal !== args.literal) throw Error('UNIT_NOTE_ALREADY_REVIEWED');
  state.confirmed = {...frame,unit,literal:args.literal};
  return {status:'SHEET_UNIT_FOR_REVIEW',evidence:state.confirmed};
}

export function verifiedUnit143(context, ref) {
  return context.units143?.key === key(ref) ? context.units143.confirmed : undefined;
}

export function verifyLiteral143(answer, sheetUnit, retainPending=false, readFirst=false) {
  const hasLiteralWithoutUnit=readFirst&&retainPending&&!sheetUnit&&answer.value===null&&
    ['unknown','unconfirmed'].includes(answer.unit)&&typeof answer.literal==='string'&&!!answer.literal.trim();
  if (answer.value===null&&!hasLiteralWithoutUnit) return {error:'UNREADABLE'};
  if (typeof answer.literal !== 'string' || answer.literal.length > 80) return {error:'READ_LITERAL'};
  const literal=answer.literal.trim();
  const plain=/^(\d{1,7}(?:[.,]\d{1,6})?)(?:\s*([\p{L}]+))?$/u.exec(literal);
  const symmetric=retainPending&&/^(\d{1,7}(?:[.,]\d{1,6})?)\s*±\s*(\d{1,7}(?:[.,]\d{1,6})?)(?:\s*([\p{L}]+))?$/u.exec(literal);
  if(!plain&&!symmetric)return {error:'CHECK_LITERAL'};
  const parsed=Number((plain??symmetric)[1].replace(',','.'));
  const suffix=plain?plain[2]:symmetric[3];
  const tolerance=symmetric?Number(symmetric[2].replace(',','.')):null;
  if(tolerance!==null&&tolerance>parsed)return {error:'CHECK_LITERAL_TOLERANCE'};
  const reported = typeof answer.value === 'string' && /^\d+(?:[.,]\d+)?$/.test(answer.value.trim()) ?
    Number(answer.value.trim().replace(',','.')) : answer.value;
  if (!(parsed > 0) || parsed > 1e6 || (!hasLiteralWithoutUnit&&parsed!==reported)) return {error:'CHECK_LITERAL_VALUE'};
  const explicit = normalizeUnit(suffix);
  if (hasLiteralWithoutUnit&&suffix) return {error:'CHECK_LITERAL_VALUE'};
  if (suffix && !explicit) return {error:'CHECK_LITERAL_UNIT'};
  const unit = explicit ?? sheetUnit?.unit;
  const evidence={literal:answer.literal,...(tolerance===null?{}:{symmetric_tolerance:tolerance})};
  if (!unit) return {error:'READ_SHEET_UNIT',...(retainPending?{pending:{value:parsed,...evidence}}:{})};
  if (normalizeUnit(answer.unit) !== unit) return {error:'CHECK_LITERAL_UNIT'};
  return {...evidence,unit_source:explicit?'dimension':'sheet_note',unit_frame_id:explicit?null:sheetUnit.frame_id};
}
