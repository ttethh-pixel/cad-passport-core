import {sleeveStations144} from '../../mcp/vision/stepped-sleeve144.mjs';

export const sleeveDatum144='Ось Z от нижнего торца втулки к верхнему. Ноль X и Y на оси цилиндрического канала.';
export const sleeveReviewPrompt144='Кадр 1 — продольный разрез. Кадр 2 — торцевой вид. По напечатанным надписям перепиши наружный диаметр нижней ступени, наружный диаметр верхней ступени, диаметр сквозного осевого канала, '+
 'полную длину и длину от размерного торца до уступа. Укажи, от какого торца отложена длина до уступа. Перепиши подпись каждого вида, если она видна. Не вычисляй размеры по пикселям. '+
 'Верни JSON {"lower":число,"upper":число,"through":число,"total":число,"shoulder":число,"from":"bottom|top","one_through_bore":true,"section_label":"текст","end_label":"текст"}.';

export function bindSleeve144(draft,proof,opinion){
 if(!proof||proof.axial_line.axis!=='y'||opinion?.one_through_bore!==true||
    opinion.lower!==proof.lower.value||opinion.upper!==proof.upper.value||opinion.through!==proof.bore_mm||
    opinion.total!==proof.axial_mm||opinion.shoulder!==proof.step_mm||
    opinion.from!==(proof.step_from_bottom?'bottom':'top'))return null;
 const [turn,hole]=draft.ops;
 const ring=turn?.[0]==='ring'&&draft.ops.length===1&&turn[1]===Math.max(proof.lower.value,proof.upper.value)&&
  turn[2]===proof.bore_mm&&turn[3]===proof.axial_mm;
 if((turn?.[0]!=='turn'&&!ring)||draft.ops.length>2||
    hole&&(hole[0]!=='hole'||hole[2]!==0||hole[3]!==0||(hole[4]??'Z')!=='Z'||
      (hole[1]!==proof.bore_mm&&hole[1]!==proof.bore_ref)))return null;
 const views=(draft.views??[]).map(v=>{
  if(v.id===proof.section_id)return {...v,kind:'section',label:opinion.section_label||'AXIAL SECTION',reviewed:true};
  if(v.id===proof.end_id)return {...v,kind:'view',label:opinion.end_label||'END VIEW',reviewed:true};
  return v;
 });
 if(![proof.section_id,proof.end_id].every(id=>views.some(v=>v.id===id)))return null;
 const rows=sleeveStations144(proof);
 const evidence=[];
 const locator=new Map([
  [proof.lower.ref,'Наружный диаметр нижнего участка между двумя стенками разреза'],
  [proof.upper.ref,'Наружный диаметр верхнего участка между двумя стенками разреза'],
  [proof.bore_ref,'Две стенки непрерывного полого канала между обоими торцами'],
  [proof.step_ref,'Расстояние между наружным торцом и ступенью на разрезе'],
  [proof.axial_ref,'Расстояние между обоими наружными торцами по оси']
 ]);
 for(const [i,row] of rows.entries())for(const [j,value] of row.entries()){
  const add=(ref,suffix='')=>evidence.push({ref,op:1,parameter:'point_'+i+'_'+j+suffix,
    view:proof.section_id,locator:locator.get(ref),checked:true});
  if(Array.isArray(value)){add(value[1],'_0');add(value[2],'_1');}
  else if(typeof value==='string')add(value);
 }
 return {...draft,reviewed_sleeve144:true,datum:{origin:sleeveDatum144,axes:'XYZ'},views,
  ops:[['turn',rows]],evidence,pairs:[proof.projection]};
}
