export const plateDatum144='Центр прямоугольной заготовки. X вправо, Y вверх на основном виде. Z вдоль оси сквозного отверстия.';

export const holeReviewPrompt144='Кадры в порядке верхнего и соседнего ортогонального вида. Проверь один сквозной цилиндрический канал в прямоугольной заготовке. '+
 'По изображению укажи сторону начала каждой размерной линии положения отверстия. При X вправо и Y вверх левая и нижняя наружные стороны имеют код min, правая и верхняя max. '+
 'Проверь, что выноска касается кромки, а горизонтальная протяжённость заготовки принадлежит одной физической оси на обоих видах. '+
 'Верни JSON {"from_x":"min|max|unknown","from_y":"min|max|unknown","through":true,"common_width":true}. Ставь true только после сверки, при сомнении false.';

export function bindHole144(draft,proof,review){
 const zero=draft.datum?.center;
 if(!proof?.leader||!proof.stock_projection||review?.through!==true||review.common_width!==true||
    draft.ops.length!==2||!Array.isArray(zero)||zero.length!==3||zero.some(v=>v!==0))return null;
 const [stock,hole]=draft.ops,[x,y]=proof.coordinates;
 if(stock[0]!=='block'||hole[0]!=='hole'||(hole[4]??'Z')!=='Z'||
    x.axis!=='x'||y.axis!=='y'||review.from_x!==x.from||review.from_y!==y.from)return null;
 const {pair,thickness_ref:thickness}=proof.stock_projection;
 const oldEvidence=draft.evidence??[];
 const view=proof.view_id,front=pair.second.view_id;
 const known=(ref,op,v)=>oldEvidence.some(e=>e.ref===ref&&e.op===op&&e.view===v&&e.checked===true);
 if(!known(x.overall_ref,1,view)||!known(y.overall_ref,1,view)||!known(thickness,1,front)||
    !known(x.offset_ref,2,view)||!known(y.offset_ref,2,view)||!known(proof.callout_ref,2,view))return null;
 const all=[x.overall_ref,y.overall_ref,thickness,proof.callout_ref,x.offset_ref,y.offset_ref];
 if(new Set(all).size!==all.length||pair.first.view_id!==view||front===view||
    !draft.size_mm.every((value,i)=>stock[i+1]===value||stock[i+1]===all[i])||
    (hole[1]!==proof.diameter_mm&&hole[1]!==proof.callout_ref))return null;
 const tagged=(op,ref,parameter,view,locator)=>({op,ref,parameter,view,locator,checked:true});
 const bound=[
  tagged(1,x.overall_ref,'x',view,'Противоположные наружные боковые грани на основном виде'),
  tagged(1,y.overall_ref,'y',view,'Противоположные наружные горизонтальные грани на основном виде'),
  tagged(1,thickness,'z',front,'Верхняя и нижняя грани заготовки на соседней проекции'),
  tagged(2,proof.callout_ref,'diameter',view,'Конец выноски на кромке окружности и надпись сквозного отверстия')
 ];
 const constraints=[...(draft.constraints??[])];
 for(const [axis,parameter] of [[x,'cx'],[y,'cy']]){
  const fromMinimum=axis.from==='min';
  const offset=parameter+(fromMinimum?'_0':'_1');
  bound.push(tagged(2,axis.offset_ref,offset,view,
    'Общая наружная выносная и ось отверстия по вложенному размеру'));
  bound.push(tagged(2,axis.overall_ref,parameter+(fromMinimum?'_1_0':'_0_0'),view,
    'Обе наружные грани для вычисления половины габарита'));
  if(!constraints.some(rule=>rule.kind==='inside'&&rule.refs?.[0]==='f2.'+offset)){
   constraints.push({kind:'inside',refs:['f2.'+offset,'f2.diameter','f1.'+axis.axis]});
  }
 }
 const pairs=draft.pairs??[];
 if(!Array.isArray(pairs))return null;
 const sameStockAxis=p=>p.feature_id===pair.feature_id&&p.axis===pair.axis;
 return {...draft,
  datum:{origin:'Центр прямоугольной заготовки',axes:{x:'вправо на основном виде',y:'вверх на основном виде',z:'по оси цилиндрического отверстия'}},
  ops:[['block',x.overall_ref,y.overall_ref,thickness],['hole',proof.callout_ref,x.expression,y.expression,...hole.slice(4)]],
  evidence:[...oldEvidence.filter(e=>!all.includes(e.ref)),...bound],
  constraints,pairs:pairs.some(sameStockAxis)?pairs:[...pairs,pair]};
}
