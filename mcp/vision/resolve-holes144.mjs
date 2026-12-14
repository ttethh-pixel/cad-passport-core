const form={
 centre:{
  terms:[/\b(?:datum|origin|баз[ауы]|начало)\b/iu,/\b(?:cent(?:er|re)|центр[ае]?)\b/iu,/(?:corner|coordinate|conversion|угл|координат|пересч)/iu],
  reject:/(?:second|additional|other feature|blind|pocket|chamfer|tolerance|допуск|карман|глух|фаск|другой)/iu
 },
 walls:{
  terms:[/(?:hidden|dashed|штрих|скрыт)/iu,/(?:through|THRU|сквоз)/iu,/(?:view|projection|вид|проекц)/iu],
  reject:/(?:second|additional|chamfer|pocket|thread|tolerance|blind|not (?:a )?through|несквоз|глух|допуск|карман|фаск|резьб|второе отверстие)/iu
 }
};

function fits(text,kind,values){
 if(typeof text!=='string'||text.length>450)return false;
 const spec=form[kind];
 if(!spec||!spec.terms.every(test=>test.test(text))||spec.reject.test(text))return false;
 const mentioned=[...text.matchAll(/\d+(?:[.,]\d+(?=\D|$))?/gu)].map(([s])=>Number(s.replace(',','.')));
 return mentioned.every(n=>values.has(n));
}

export function closeBoreQuestions144(record,plan,proof,labels,answers){
 const passport=record.body.passport,engineering=passport.engineering;
 if(!engineering||!record.ocr.datum||!proof?.leader||!proof.stock_projection||
    plan.issues.some(issue=>issue.code!=='ASSUMPTIONS'))return null;
 const [stock,bore,cut]=plan.steps??[];
 if(plan.steps?.length!==3||stock.id!=='create_block'||bore.id!=='create_cylinder'||cut.id!=='boolean'||
    cut.args.type!=='Subtract'||stock.args.center_mm.some(n=>n!==0)||bore.args.axis!=='Z'||
    bore.args.diameter_mm!==proof.diameter_mm||proof.coordinates.some((row,i)=>Math.abs(row.value_mm-bore.args.center_mm[i])>.02))return null;
 const questions=passport.gaps??[],unresolved=engineering.unresolved??[];
 if(questions.length!==unresolved.length||questions.some(q=>unresolved.filter(s=>s===q.question).length!==1))return null;
 const confirmed=[];
 const byRef=new Map(labels.map(t=>[t.ref,t.value]));
 const offsets=new Set([0,...proof.coordinates.map(row=>byRef.get(row.offset_ref))]);
 const diameters=new Set([byRef.get(proof.callout_ref)]);
 for(const a of answers){
  const gap=questions[a.gap-1];
  if(!gap||a.confirmed!==true||confirmed.some(done=>done.index===a.gap))continue;
  if(a.kind==='centre'&&fits(gap.question,a.kind,offsets)){
   confirmed.push({index:a.gap,question:gap.question,kind:a.kind,source:proof.coordinates});
  }
  if(a.kind==='walls'&&proof.bore_projection&&fits(gap.question,a.kind,diameters)){
   confirmed.push({index:a.gap,question:gap.question,kind:a.kind,source:proof.bore_projection});
  }
 }
 if(!confirmed.length)return null;
 const removed=new Set(confirmed.map(row=>row.question));
 return {...passport,gaps:questions.filter(row=>!removed.has(row.question)),
  engineering:{...engineering,unresolved:unresolved.filter(q=>!removed.has(q)),
   resolved_hole_questions:[...(engineering.resolved_hole_questions??[]),...confirmed]}};
}
