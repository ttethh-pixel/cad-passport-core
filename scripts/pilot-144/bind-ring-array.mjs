export const ringDatum144='Общая ось кольца и массива. Начало в центре кольца по толщине. X вправо, Y вверх на торцевом виде, ось Z перпендикулярна торцу.';

export const ringReviewPrompt144='Даны торцевой и соседний ортогональный виды. Проверь по кадрам соосность наружной окружности и основного отверстия, его сквозность, '+
 'круговой массив вокруг той же оси. Дословно перепиши число отверстий из выноски на первом кадре и вертикальный размер толщины на втором кадре. '+
 'Верни JSON {"coaxial":true,"bore_through":true,"pattern_through":true,"thickness":число,"count":число}. При сомнении ставь false.';

export function bindRingArray144(draft,proof,opinion){
 if(!proof?.stock_projection||opinion?.coaxial!==true||opinion.bore_through!==true||
    opinion.pattern_through!==true||opinion.thickness!==proof.height_mm||opinion.count!==proof.centres_px.length||
    !Array.isArray(draft.datum?.center)||draft.datum.center.length!==3||draft.datum.center.some(n=>n!==0))return null;
 const {pair,thickness_ref:height}=proof.stock_projection,top=proof.view_id,side=pair.second.view_id;
 const refs=[
  [1,proof.outer_ref,'outer',top,'Противоположные кромки наружной окружности'],
  [1,proof.bore_ref,'inner',top,'Противоположные кромки центрального сквозного отверстия'],
  [1,height,'height',side,'Наружные торцы кольца на соседнем виде'],
  [2,proof.holes_ref,'diameter',top,'Кромка отверстия массива и общая сквозная выноска'],
  [2,proof.count_ref,'count',top,'Кратность в выноске и количество центров на окружности'],
  [2,proof.pcd_ref,'pcd',top,'Делительная окружность, проходящая через центры отверстий']
 ];
 const old=draft.evidence??[];
 if(refs.some(([op,ref,parameter,view])=>parameter!=='count'&&!old.some(e=>e.op===op&&e.ref===ref&&e.view===view&&e.checked===true))||
    pair.first.view_id!==top||side===top)return null;
 const [stock,array]=draft.ops;
 if(draft.ops.length!==2||stock[0]!=='ring'||array[0]!=='pattern'||array[2]!==0||array[3]!==0||
    (array[6]??'Z')!=='Z'||(array[4]!==opinion.count&&array[4]!==proof.count_ref))return null;
 const pairs=draft.pairs??[];
 if(!Array.isArray(pairs)||pairs.some(p=>p.feature_id==='f1'&&p.axis==='X'))return null;
 return {...draft,
  ops:[['ring',proof.outer_ref,proof.bore_ref,height],
   ['pattern',proof.holes_ref,0,0,proof.count_ref,proof.pcd_ref,...array.slice(6)]],
  evidence:refs.map(([op,ref,parameter,view,locator])=>({op,ref,parameter,view,locator,checked:true})),
  constraints:[...(draft.constraints??[]),
   {kind:'enclosed',refs:['f2.pcd','f2.diameter','f1.outer']},
   {kind:'enclosed',refs:['f1.inner','f2.diameter','f2.pcd']}],
  pairs:[...pairs,pair]};
}
