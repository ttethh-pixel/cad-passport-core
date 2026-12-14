import {createHash} from 'node:crypto';
import {labelCrop, valid} from './regions.mjs';
import {readUnit} from './chain-frames140.mjs';

const aliases = new Map([['mm','mm'], ['мм','mm'], ['cm','cm'], ['см','cm'], ['in','in'], ['дюйм','in']]);
const normalizeUnit = value => typeof value === 'string' ? aliases.get(value.trim().toLowerCase()) : undefined;
const key = ref => JSON.stringify([ref.drawing_id, ref.revision]);

export function unit143(context, ref, src, args) {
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
    const frame_id = createHash('sha256').update(JSON.stringify([state.key,fragment.crop,image_sha256])).digest('hex');
    state.frame = {frame_id,image_sha256,crop:fragment.crop};
    return {status:'READ_SHEET_UNIT',frame_id,fragments:[{...fragment,frame_id,purpose:'sheet_unit143'}],
      instruction:'Перепиши общее примечание о единицах дословно и верни frame_id. Укажи UNREADABLE при сомнении.'};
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

export function verifyLiteral143(answer, sheetUnit, retainPending=false) {
  if (answer.value === null) return {error:'UNREADABLE'};
  if (typeof answer.literal !== 'string' || answer.literal.length > 80) return {error:'READ_LITERAL'};
  const match = /^(\d{1,7}(?:[.,]\d{1,6})?)(?:\s*([\p{L}]+))?$/u.exec(answer.literal.trim());
  if (!match) return {error:'CHECK_LITERAL'};
  const parsed = Number(match[1].replace(',','.'));
  const reported = typeof answer.value === 'string' && /^\d+(?:[.,]\d+)?$/.test(answer.value.trim()) ?
    Number(answer.value.trim().replace(',','.')) : answer.value;
  if (!(parsed > 0) || parsed > 1e6 || parsed !== reported) return {error:'CHECK_LITERAL_VALUE'};
  const explicit = normalizeUnit(match[2]);
  if (match[2] && !explicit) return {error:'CHECK_LITERAL_UNIT'};
  const unit = explicit ?? sheetUnit?.unit;
  if (!unit) return {error:'READ_SHEET_UNIT',...(retainPending?{pending:{value:parsed,literal:answer.literal}}:{})};
  if (normalizeUnit(answer.unit) !== unit) return {error:'CHECK_LITERAL_UNIT'};
  return {literal:answer.literal,unit_source:explicit?'dimension':'sheet_note',unit_frame_id:explicit?null:sheetUnit.frame_id};
}
