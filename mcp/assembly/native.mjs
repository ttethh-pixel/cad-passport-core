// Read only the bound document through the engineering channel. Never call
// the legacy raw bridge, open files, cache CAD references or execute C# here.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu;
const unavailable=Object.freeze({
  insert:'В инженерном мосте нет проверенной операции вставки Fragment3D с привязкой и фиксацией базы.',
  relink:'Мост не возвращает состояние связи Fragment3D и не поддерживает замену ссылки.',
  verify:'Недоступны пути и состояние ссылок, вложенные вхождения, преобразования, сопряжения и пересечения.',
  reconcile:'Журнал не подтверждает вхождение. Повтор операции запрещён до сверки дерева.'
});

function blocked(code,message,extra={}){
  return {status:'blocked',code,message,cad_changed:false,...extra};
}
function key(name){
  if(typeof name!=='string'||!name||name.length>300||/[\\/:<>\u0000-\u001f]/u.test(name))return '';
  return name.normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase().replace(/\.(grb|grs)$/u,'');
}
function currentRef(row,doc){
  const ref=row?.ref;
  return ref?.kind==='operation'&&Number.isSafeInteger(ref.id)&&ref.id>=0&&
    ref.document_id===doc.document_id&&ref.revision===doc.revision;
}

// A name suggests where to inspect a link. It does not establish the linked
// file, revision, part identity, or pose. Never echo arbitrary document text.
export function compareFragmentNames(context,items){
  const {document:doc,operations}=context;
  const fragments=operations.filter(row=>row?.type==='Fragment3D'&&row.top_level===true);
  const rows=items.map(({row,code,qty})=>({
    row,code,required:qty,actual:null,link_state:'unknown',name_matches:0,
    occurrence_hints:[],verification:'unverified'
  }));
  const byName=new Map();
  function include(name,row,id){
    const k=key(name);
    if(!k)return;
    if(!byName.has(k))byName.set(k,new Map());
    const candidates=byName.get(k);
    if(!candidates.has(row))candidates.set(row,new Set());
    if(id)candidates.get(row).add(id);
  }
  items.forEach((item,i)=>{
    include(item.stem,i);
    for(const occurrence of item.occurrences??[])include(occurrence.label,i,occurrence.id);
  });
  const seen=new Set();
  let unmatched=0,ambiguous=0;
  for(const fragment of fragments){
    if(!currentRef(fragment,doc)||seen.has(fragment.ref.id))throw Error('STALE_REFERENCE');
    seen.add(fragment.ref.id);
    const candidates=byName.get(key(fragment.name));
    if(!candidates){unmatched++;continue;}
    if(candidates.size!==1){ambiguous++;continue;}
    const [[index,ids]]=candidates;
    const row=rows[index];
    row.name_matches++;
    if(ids.size===1)row.occurrence_hints.push([...ids][0]);
  }
  for(const row of rows){
    if(row.name_matches>row.required||row.occurrence_hints.length!==new Set(row.occurrence_hints).size)
      row.verification='possible_duplicate';
    else if(row.name_matches)row.verification='name_only';
  }
  return {
    top_level_fragment_operations:fragments.length,
    unmatched_names:unmatched,ambiguous_names:ambiguous,
    lcs_count:Array.isArray(context.lcss)?context.lcss.length:null,rows
  };
}

export async function inspectAssembly(request,{post,status}={}){
  const {document_id,expected_revision,operation_id,items=[],action='verify'}=request;
  if(!Object.hasOwn(unavailable,action)||!Array.isArray(items))
    return blocked('INVALID_REQUEST','Проверьте действие и ожидаемый состав.');
  if(action==='insert'||action==='relink')
    return blocked('UNSUPPORTED_OPERATION',unavailable[action],{action,next_action:'verify',retry_allowed:false});
  if(typeof document_id!=='string'||!document_id.trim()||!Number.isSafeInteger(expected_revision)||expected_revision<0)
    return blocked('DOCUMENT_REQUIRED','Укажите закреплённый документ и его актуальную ревизию.');
  const unknown=()=>blocked('OUTCOME_UNKNOWN',unavailable.reconcile,{
    status:'outcome_unknown',operation_id,retry_allowed:false,cad_changed:null
  });
  let journal;
  if(action==='reconcile'){
    if(typeof operation_id!=='string'||!uuid.test(operation_id))return blocked('INVALID_OPERATION_ID','Требуется UUID v4 операции.');
    try{
      const record=await status(operation_id);
      const op=record?.operation??record;
      const target=op?.document_id??op?.document_before?.document_id??op?.document_after?.document_id;
      if(op?.operation_id!==operation_id||target!==document_id||
        !['succeeded','failed','partial','verification_failed','committed_unverified'].includes(op.status))
        return unknown();
      journal={operation_id,status:op.status};
    }catch{return unknown();}
  }
  let context;
  try{
    // Never query context while a previous mutation is still running.
    context=await post({action:'context'});
  }catch{
    if(journal)return unknown();
    return blocked('CAD_CONTEXT_UNAVAILABLE','Подключите MCP к экземпляру и закрепите рабочую сборку.');
  }
  const doc=context?.document;
  if(context?.status!=='succeeded'||doc?.active!==true||
     doc.document_id!==document_id||doc.revision!==expected_revision)
    return journal?unknown():blocked('REVISION_MISMATCH','Обновите контекст активного документа до сверки.');
  if(!Array.isArray(context.operations))
    return journal?unknown():blocked('UNSUPPORTED_OPERATION','Контекст не содержит списка операций.');
  let evidence;
  try{evidence=compareFragmentNames(context,items);}
  catch{return journal?unknown():blocked('STALE_REFERENCE','Обновите дерево. Ссылки устарели или повторяются.');}
  return {
    ...(journal?{...unknown(),journal}:{
      status:'partial',code:'LIMITED_ASSEMBLY_CONTEXT',message:unavailable.verify,cad_changed:false
    }),
    document_id,revision:doc.revision,source:'engineering/context',
    verified:false,capabilities:{
      top_level_operations:true,file_links:false,nested_tree:false,transforms:false,
      mates:false,intersections:false,insert:false,relink:false,verified_reopen:false
    },
    evidence,next_action:'manual_tree_review'
  };
}
