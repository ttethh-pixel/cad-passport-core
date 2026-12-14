// Review prompts only. Literal uncertainty must never supply a projection or nominal.

const options=[
 {roles:['front','back'],axes:['X','Z']},
 {roles:['left','right'],axes:['Y','Z']},
 {roles:['top','bottom'],axes:['X','Y']},
 {roles:['section','isometric','unknown'],axes:null}
];

export function caption135(extra,scope,answers,local){
 if(!['full','partial'].includes(scope))throw Error('INVALID_REVIEW_SCOPE');
 if(scope==='partial'&&(!Array.isArray(answers)||!answers.length))throw Error('MISSING_REVIEW_VIEWS');
 const views=new Set((answers??[]).map(a=>a.view_id));
 if(scope==='partial'&&local?.some(a=>!views.has(a.view_id)))throw Error('OUTSIDE_REVIEW_SCOPE');
 const evidence=extra.caption_evidence124;
 if(!evidence)return;
 const requests=evidence.pending.filter(p=>p.reason!=='UNREAD'||scope==='full')
  .filter(p=>scope==='full'||views.has(p.view_id))
  .map(({caption_id,view_id,reason,text})=>{
    const frame=extra.fragments?.find(f=>f.label_id===caption_id&&f.view_id===view_id&&f.purpose==='view_caption');
    return {caption_id,view_id,reason,literal:text??null,
     fragment:frame?{label_id:frame.label_id,crop:frame.crop,rotation:frame.rotation}:null,
     alternatives:options};
  });
 extra.confirm135={review_only:true,scope,requests,
  instruction:'Сверь исходный фрагмент подписи по label_id. Оси указаны как варианты. Не угадывай вид по опечатке. Для повторной проверки одного вида верни review_scope=partial, его caption_answers и все зависимые local_answers. Для пересмотра всего листа используй full.'};
 return scope==='partial'?views:undefined;
}

// A competing observation must be retained even when the first conflict is already present.
export function reject135(old,row){
 const history=old.rejected135??=[];
 if(history.length===8){history.shift();old.omitted135=(old.omitted135??0)+1}
 history.push(structuredClone(row));
}
