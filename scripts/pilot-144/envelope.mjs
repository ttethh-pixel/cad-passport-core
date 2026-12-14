const axes=['X','Y','Z'];
const factors=new Map([['mm',1],['мм',1],['cm',10],['см',10],['in',25.4],['дюйм',25.4]]);

export function envelopeEvidence144(pages){
  const evidence=new Map(axes.map(axis=>[axis,[]]));
  for(const page of pages){
    const confirmed=new Map(page.accepted.map(r=>[r.label_id,r]));
    const pending=new Map(page.waiting_unit.map(r=>[r.label_id,r]));
    for(const hint of page.evidence){
      const axis=hint.axis?.toUpperCase();
      if(hint.kind!=='overall'||!evidence.has(axis)||hint.bases?.length!==2||
         !hint.bases.every(base=>base==='outer')||hint.anchors_px?.length!==2||
         JSON.stringify(hint.anchors_px[0])===JSON.stringify(hint.anchors_px[1]))continue;
      const verified=confirmed.get(hint.label_id);
      const unit=factors.get(verified?.unit);
      const waiting=pending.get(hint.label_id);
      const entry=unit&&verified?.literal_evidence
        ?{value_mm:verified.value*unit,literal:verified.literal_evidence.literal}
        :waiting&&{literal:waiting.literal,hypothesis:waiting.value};
      if(entry&&Number.isFinite(entry.value_mm??entry.hypothesis)&&(entry.value_mm??entry.hypothesis)>0){
        evidence.get(axis).push({label_id:hint.label_id,view_id:hint.view_id,anchors_px:hint.anchors_px,...entry});
      }
    }
  }
  return [...evidence].flatMap(([axis,rows])=>rows.length?[{axis,rows}]:[]);
}

export function reviewEnvelope144(evidence,draft){
  const dimensions=draft?.size_mm;
  const near=(a,b)=>Math.abs(a-b)<=Math.max(.02,.0001*Math.abs(b));
  return evidence.flatMap(({axis,rows})=>{
    const verified=rows.filter(r=>Number.isFinite(r.value_mm));
    const basis=verified.length?verified:rows;
    const reference=basis[0].value_mm??basis[0].hypothesis;
    if(!basis.every(r=>near(r.value_mm??r.hypothesis,reference))){
      return [{axis,code:'OUTER_READING_DISAGREEMENT',label_ids:basis.map(row=>row.label_id)}];
    }
    const size=Array.isArray(dimensions)?dimensions[axes.indexOf(axis)]:dimensions?.[axis]??dimensions?.[axis.toLowerCase()];
    const operations=Array.isArray(draft?.ops)?draft.ops:[];
    const [stock]=operations;
    const i=axes.indexOf(axis);
    let stockSize;
    if(Array.isArray(stock)&&operations.slice(1).every(op=>['hole','blind','pattern'].includes(op?.[0]))){
      if(stock[0]==='block')stockSize=stock[i+1];
      if(stock[0]==='cylinder'||stock[0]==='ring')stockSize=i===2?stock.at(-1):stock[1];
    }
    const draftConflict=Number.isFinite(size)&&!near(size,reference);
    const stockConflict=Number.isFinite(stockSize)&&!near(stockSize,reference);
    if(!draftConflict&&!stockConflict)return [];
    return [{axis,code:verified.length?'CONFIRMED_OUTER_MISMATCH':'CHECK_OUTER_HYPOTHESIS',
      ...(draftConflict?{draft_mm:size}:{}),...(stockConflict?{stock_mm:stockSize}:{}),
      ...(verified.length?{expected_mm:reference}:{printed_value:reference}),
      label_ids:basis.map(row=>row.label_id)}];
  });
}
