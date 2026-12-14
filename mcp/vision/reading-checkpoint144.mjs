import {randomUUID} from 'node:crypto';
import {renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';

const schema=1;
const revisionPrefix=ref=>`reading-144-${ref.revision}-`;
const receiptId=/^[0-9a-f-]{36}$/u;

export function saveReadingCheckpoint144(directory,ref,result){
  if(!receiptId.test(result.page_id)||!Array.isArray(result.evidence))throw Error('INVALID_READING_RECEIPT');
  const labels=new Set(result.evidence.map(row=>row.label_id));
  const rows=result.observations133.items.filter(row=>labels.has(row.label_id)&&
    (row.status==='WAITING_SHEET_UNIT'||row.status==='CONFLICT'||row.literal_evidence));
  if(!rows.length)return null;
  const name=revisionPrefix(ref)+result.page_id+'.json';
  const file=path.join(directory,name),temporary=file+'.'+randomUUID()+'.pending';
  const page={schema,drawing_id:ref.drawing_id,revision:ref.revision,source_sha256:ref.source.sha256,
    page_id:result.page_id,recorded_at:new Date().toISOString(),rows};
  try{
    writeFileSync(temporary,JSON.stringify(page,null,2)+'\n',{flag:'wx',flush:true});
    renameSync(temporary,file);
  }finally{
    try{unlinkSync(temporary);}catch(error){if(error.code!=='ENOENT')throw error;}
  }
  return {receipt_id:result.page_id,saved_labels:rows.map(row=>row.label_id)};
}

export async function readReadingCheckpoints144(directory,ref){
  const prefix=revisionPrefix(ref);
  const names=(await readdir(directory)).filter(name=>name.startsWith(prefix)&&name.endsWith('.json')&&
    receiptId.test(name.slice(prefix.length,-5)));
  const pages=await Promise.all(names.map(async name=>{
    const page=JSON.parse(await readFile(path.join(directory,name),'utf8'));
    if(page.schema!==schema||page.drawing_id!==ref.drawing_id||page.revision!==ref.revision||
       page.source_sha256!==ref.source.sha256||page.page_id!==name.slice(prefix.length,-5)||!Array.isArray(page.rows)){
      throw Error('READING_CHECKPOINT_MISMATCH');
    }
    return page;
  }));
  pages.sort((a,b)=>a.recorded_at.localeCompare(b.recorded_at)||a.page_id.localeCompare(b.page_id));
  return {status:pages.length?'READING_CHECKPOINT':'NO_READING_CHECKPOINT',review_only:true,
    source_sha256:ref.source.sha256,pages,
    instruction:'Сохранённые чтения текущей ревизии доступны для сверки. Файлы не восстанавливают допуск CAD.'};
}
