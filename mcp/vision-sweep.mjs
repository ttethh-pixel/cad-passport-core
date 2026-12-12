// A deterministic sampling plan. Coverage means reported inspection, never recognition accuracy.
export function tiles({width,height}) {
  const axis=n=>{
    const size=Math.min(1152,n), count=1+Math.ceil((n-size)/960);
    return Array.from({length:count},(_,i)=>[Math.round(i*(n-size)/Math.max(1,count-1)),size]);
  };
  return axis(height).flatMap(([y,h])=>axis(width).map(([x,w])=>[x,y,w,h]));
}

export function project([x,y,w,h],box) {
  if(!Array.isArray(box)||box.length!==4||!box.every(n=>Number.isInteger(n)&&n>=0&&n<=1000)
    ||box[0]>=box[2]||box[1]>=box[3]) throw Error('bbox_1000 requires x1,y1,x2,y2 in 0..1000');
  const l=Math.floor(w*box[0]/1000), t=Math.floor(h*box[1]/1000);
  return [x+l,y+t,Math.ceil(w*box[2]/1000)-l,Math.ceil(h*box[3]/1000)-t];
}

function overlaps([x,y,w,h],[u,v,a,b]){
  return Math.max(0,Math.min(x+w,u+a)-Math.max(x,u))*
    Math.max(0,Math.min(y+h,v+b)-Math.max(y,v))>=0.55*Math.min(w*h,a*b);
}

export function review(record) {
  const {features,passport:p,ignored_ids=[]}=record.body;
  const {sweep={},candidates=[]}=record.ocr;
  const plan=tiles(record.source), pending=[], questions=[], issues=[];
  plan.forEach((box,i)=>{
    const row=sweep[i+1];
    if(!row||row.more)pending.push(i+1);
    if(row?.question)questions.push({tile:i+1,box,question:row.question});
  });
  if(!record.ocr.datum)issues.push({code:'DATUM'});
  const active=candidates.filter(c=>!ignored_ids.includes(c.id));
  const sorted=[...active].sort((a,b)=>a.box[0]-b.box[0]);
  for(const [i,a] of sorted.entries()){
    for(let j=i+1;j<sorted.length&&sorted[j].box[0]<a.box[0]+a.box[2];j++){
      const b=sorted[j];
      if(overlaps(a.box,b.box)&&(a.text!==b.text||a.role!==b.role||a.kind!==b.kind))
        issues.push({code:'READING_CONFLICT',ids:[a.id,b.id],box:a.box});
    }
  }
  const bound=new Set(), rows=[];
  for(const f of features){
    if(!f.view_ids?.some(id=>p.views.some(v=>v.id===id&&v.reviewed)))issues.push({code:'VIEW',id:f.id});
    if(!p.steps.some(step=>step.feature_ids.includes(f.id)))issues.push({code:'STEP',id:f.id});
    for(const [key,v] of Object.entries(f.parameters)){
      const id=f.id+'.'+key;
      for(const ref of v.candidate_ids??[])bound.add(ref);
      if(v.status==='confirmed'&&(!v.locator?.trim()||(!v.candidate_ids?.length&&!v.source_box)))
        issues.push({code:'ANCHOR',id});
      if(v.status==='derived'&&!/[=+−*/-]/u.test(v.note??''))issues.push({code:'FORMULA',id});
      if(!v.requirement_ids?.some(r=>p.source_requirements?.some(s=>s.id===r&&s.feature_id===f.id)))
        issues.push({code:'REQUIREMENT',id});
      rows.push({id,views:f.view_ids,value:v.value,unit:v.unit,status:v.status,source:v.candidate_ids,
        box:v.source_box,anchors:v.locator,reason:v.note});
    }
  }
  return {datum:record.ocr.datum,total:plan.length,pending,questions,issues,
    unbound:active.filter(c=>['size','location'].includes(c.role)&&!bound.has(c.id)).map(c=>c.id),
    observations:Object.entries(sweep).map(([tile,r])=>({tile:Number(tile),...r})),
    readings:active.map(({id,text,box,kind,role})=>({id,text,box,kind,role})),
    passport:{views:p.views,features:features.map(({id,label})=>({id,label})),rows,steps:p.steps,gaps:p.gaps},
    instruction:'Составь паспорт: база и оси, виды, таблица элементов с размерами и источниками, расчёты, порядок операций с проверками, досверка. Проверь незадействованные чтения и конфликты по широкому фрагменту. Заполни features и passport.source_requirements, затем tflex_check_drawing_requirements. Обход не подтверждает полноту или допуск к CAD.'};
}

export async function sweep(store,a){
  const {drawing_id:id,revision,action,tile,observation,question,readings=[]}=a;
  const r=await store.get(id);
  if(r.revision!==revision)throw Error('Passport revision changed. Current revision: '+r.revision);
  if(r.ocr?.reading_mode!=='model_vision')throw Error('Use ocr_engine=model');
  const plan=tiles(r.source), seen=r.ocr.sweep??{};
  const base={drawing_id:id,revision,fragments:[],ready_for_construction:false};
  const next=plan.findIndex((_,i)=>!seen[i+1]||seen[i+1].more)+1;
  if(action==='review'||(action==='next'&&!next&&tile===undefined))
    return {...base,status:'succeeded',...review(r)};
  const index=tile??(action==='next'?next:undefined);
  if(!Number.isSafeInteger(index)||index<1||index>plan.length)throw Error('Invalid tile');
  const box=plan[index-1];
  if(action==='next'){
    const {fragments}=await store.requestModelOcr(id,revision,[box]);
    return {...base,status:'needs_model_ocr',tile:index,total:plan.length,fragments,
      instruction:'Определи элементы и опоры. Вызови tflex_detect_labels для этого tile с include_images=true. Используй label_id вместо bbox_1000 для найденных подписей. Укажи datum (базу, оси, направление глубины) когда они установлены. Вызови tflex_vision_sweep action=record для этого tile и revision. observation: вид, элементы, опоры стрелок. readings: до 8 надписей за вызов. Если есть ещё, укажи more=true и продолжай record с тем же tile и новой revision, в последней порции more=false. Для надписей укажи, bbox_1000=[лево,верх,право,низ] в шкале 0..1000 этого кадра, text, kind, role. Для пустой зоны readings=[] и объяснение. Сомнения в question. Не подставляй ожидаемые значения. Затем next.'};
  }
  if(action!=='record'||typeof observation!=='string'||!observation.trim()||observation.length>1000||
    (question!==undefined&&(typeof question!=='string'||question.length>500))||!Array.isArray(readings)||readings.length>64)
    throw Error('Invalid record: provide observation and up to 64 readings');
  const normalized=readings.map(({bbox_1000,text,kind,role,verifiedBox})=>{
    if(!kind)throw Error('Specify kind');
    if(kind==='note'&&!['note','reference'].includes(role))throw Error('Text labels require note or reference role');
    return {text,kind,role,box:verifiedBox??project(box,bbox_1000)};
  });
  if(a.datum!==undefined&&(typeof a.datum!=='string'||!a.datum.trim()||a.datum.length>600))throw Error('Invalid datum');
  const prior=seen[index]?.more?seen[index]:undefined;
  const row={observation:[...new Set([prior?.observation,observation.trim()].filter(Boolean))].join(' / ').slice(-2000),
    question:[...new Set([prior?.question,question?.trim()].filter(Boolean))].join(' / ').slice(-1000)||undefined,
    rejected:prior?.rejected??[],more:a.more===true};
  const saved=await store.addModelReadings(id,revision,normalized,{index,row,datum:a.datum?.trim()});
  return {...base,status:'succeeded',revision:saved.revision,added:saved.added_candidate_ids,
    rejected:row.rejected,more:row.more,
    remaining:plan.filter((_,i)=>i+1===index?row.more:(!seen[i+1]||seen[i+1].more)).length,
    instruction:row.more?'Продолжи record с тем же tile, новой revision и оставшимися надписями. В конце more=false.':'Вызови next с новой revision. Повторное чтение сохраняет старые кандидаты. Конфликты разбери при review.'};
}
