import {createHash} from 'node:crypto';
import {labelCrop,clip,center,contains} from './regions.mjs';
import {tiles,sweep} from '../vision-sweep.mjs';
import {verticalCaption} from './detail-target.mjs';

export function parseMark(raw){
  const normalized=raw.toUpperCase().replace(/\s+/gu,'').replaceAll(',','.').replace(/[⌀ФΦ]/gu,'Ø').replace(/[XХ×]/gu,'x');
  // A through modifier belongs to the diameter before any pitch-circle clause.
  const opening=/^((?:\d+x)?Ø\d+(?:\.\d+)?(?:±\d+(?:\.\d+)?)?)THR(?:OUGH|U)(?=$|ON|EQUALLYSPACEDON|PCD)/u.exec(normalized);
  const s=opening?opening[1]+normalized.slice(opening[0].length):normalized;
  const through=opening?{through:true}:{};
  // Keep the pattern circle independent of the hole count and diameter.
  const pattern=/^(\d+)xØ(\d+(?:\.\d+)?)(?:±(\d+(?:\.\d+)?))?(?:EQUALLYSPACEDON|ON|ПО|РАВНОМЕРНОПО)?(?:Ø(\d+(?:\.\d+)?)(?:PCD|БЦД)|(?:PCD|БЦД)Ø?(\d+(?:\.\d+)?))$/u.exec(s);
  if(pattern&&Number.isSafeInteger(+pattern[1])&&+pattern[1]>0)return {kind:'diameter',quantity:+pattern[1],
    value_mm:+pattern[2],...(pattern[3]&&{tolerance_mm:+pattern[3]}),pitch_diameter_mm:Number(pattern[4]??pattern[5]),...through};
  const m=/^(?:(\d+)x(?=[ØRCС]))?([ØRCС]?)(\d+(?:\.\d+)?)(?:±(\d+(?:\.\d+)?))?(?:[↧↓](\d+(?:\.\d+)?))?$/u.exec(s);
  if(!m||(m[1]!==undefined&&(!Number.isSafeInteger(+m[1])||+m[1]<1)))return null;
  return {kind:({'Ø':'diameter',R:'radius',C:'chamfer','С':'chamfer'})[m[2]]??'linear',
    value_mm:Number(m[3]),quantity:Number(m[1]??1),...(m[4]&&{tolerance_mm:Number(m[4])}),...(m[5]&&{depth_mm:Number(m[5])}),...through};
}

export function pages(src,found){
  const plan=tiles(src);
  return plan.map((_,i)=>found.filter(l=>plan.findIndex(b=>contains(b,center(l.box)))===i));
}
export function renderBatch(src,items,context=false){
  return items.flatMap(l=>{
    const tight=labelCrop(src,l);
    if(!context)return [tight];
    const [x,y,w,h]=l.box,pad=Math.max(24,Math.min(120,Math.max(w,h)));
    const box=clip(x-pad,y-pad,x+w+pad,y+h+pad,src);
    return [tight,labelCrop(src,{...l,box},0)];
  });
}
export function rotatedReadingFrame(src,map,item,tight){
 if(!map||tight.rotation%180!==0||!verticalCaption(map,item))return [];
 return [{...labelCrop(src,item,90),purpose:'rotated_reading'}];
}
export function compactReading(text,role){
 if(typeof text!=='string')return null;
 return {text,role:role??(text.trim()==='?'?'unknown':parseMark(text)?'size':'note')};
}

export function mapRows(items,rows){
  if(!Array.isArray(rows)||rows.length!==items.length)throw Error('BATCH_COUNT: one object per crop, including notes and unknowns');
  return rows.map((row,i)=>{
    const l=items[i];
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!['text','role','kind'].includes(k))||
       typeof row.text!=='string'||!row.text.trim()||row.text.length>120||/[\x00-\x1f]/u.test(row.text)||
       !['size','location','reference','note','unknown'].includes(row.role))throw Error('BATCH_ROW '+(i+1));
    const text=row.text.trim(),mark=parseMark(text);
    // Preserve an explicit dimension even when the reader calls it a note.
    // It still needs anchors and a separate confirmation.
    const hasDepth=/^[0-9]+(?:[.,]\d+)?\s*[xх×]\s*\d+(?:[.,]\d+)?\s*[↧↓]\s*\d+(?:[.,]\d+)?$/iu.test(text);
    const prefix=/^(?:\d+\s*[xх×]\s*)?([Ø⌀ФΦRМMCС])\s*\d/iu.exec(text);
    const explicitKind=/^\d+(?:[.,]\d+)?\s*°$/u.test(text)?'angle':prefix&&(/^[MМ]$/iu.test(prefix[1])?'thread':/^R$/iu.test(prefix[1])?'radius':/^[СC]$/iu.test(prefix[1])?'chamfer':'diameter');
    const misplacedPattern=row.role==='reference'&&mark?.through===true&&Number.isFinite(mark.pitch_diameter_mm);
    const reconsider=misplacedPattern||row.role==='note'&&(explicitKind||hasDepth||mark&&(mark.kind!=='linear'||mark.depth_mm!==undefined||mark.tolerance_mm!==undefined));
    const measurement=reconsider||['size','location'].includes(row.role);
    if(measurement&&(!/^(?:[Ø⌀ФΦRМMCС]\s*)?[+\-−]?\d/iu.test(text)||
      (!reconsider&&!['linear','diameter','radius','angle','chamfer','thread','hole'].includes(row.kind??mark?.kind??explicitKind))))throw Error('BATCH_DIMENSION '+(i+1));
    if(!reconsider&&measurement&&mark&&mark.kind!=='linear'&&row.kind&&row.kind!==mark.kind)throw Error('BATCH_PREFIX '+(i+1));
    return {text:row.role==='unknown'?'?':text,role:reconsider?'size':row.role==='unknown'?'note':row.role,
      kind:reconsider?(mark?.kind??explicitKind??'linear'):measurement?(row.kind??mark?.kind??explicitKind):'note',verifiedBox:l.box,label_id:l.id,...(measurement&&mark&&{mark})};
  });
}

export async function batch(store,r,src,found,a){
  if(a.context!==undefined&&typeof a.context!=='boolean')throw Error('Invalid batch context');
  const list=pages(src,found)[a.tile-1],offset=a.offset??0,limit=a.limit??4;
  if(!Number.isSafeInteger(a.tile)||!list||!Number.isSafeInteger(offset)||offset<0||offset>=Math.max(1,list.length)||
     !Number.isSafeInteger(limit)||limit<1||limit>(a.context?4:8))throw Error('Invalid batch window');
  const items=list.slice(offset,offset+limit),next=offset+limit<list.length?offset+limit:null;
  const id=createHash('sha256').update(JSON.stringify([r.drawing_id,r.revision,a.tile,offset,limit,!!a.context,items])).digest('hex').slice(0,24);
  const base={drawing_id:r.drawing_id,revision:r.revision,tile:a.tile,offset,limit,next_offset:next,total:list.length,batch_id:id};
  if(a.rows===undefined){
    if(a.batch_id!==undefined)throw Error('Missing rows');
    return {...base,status:'needs_model_ocr',fragments:renderBatch(src,items,a.context),
      instruction:'Верни rows по порядку, один объект {text,role,kind?} на '+(a.context?'пару (вырезка, окружение)':'вырезку')+'. Сохрани знаки. Для неразборчивых role=unknown. Повтори batch_id, tile, revision, offset, limit, context с rows и observation. Не назначай ID.'};
  }
  if(a.batch_id!==id)throw Error('BATCH_MISMATCH: request crops again');
  if(Array.isArray(a.rows)&&a.rows.length!==items.length&&items.length>0){
    return {...base,status:'retry_smaller_batch',ready_for_construction:false,fragments:[],
      expected:items.length,received:a.rows.length,retry:{drawing_id:r.drawing_id,revision:r.revision,
        tile:a.tile,offset,limit:Math.max(1,Math.floor(items.length/2)),context:items.length===1||!!a.context},
      instruction:'Ничего не записано. Вызови tflex_read_batch с полями retry. Если единственная надпись не читается, передай одну строку с role=unknown и text="?".'};
  }
  const readings=mapRows(items,a.rows);
  // A single contextual reread must not reopen every following page.
  const covered=new Set([...r.ocr.candidates.map(c=>c.box.join(',')),...items.map(l=>l.box.join(','))]);
  const remaining=list.filter(l=>!covered.has(l.box.join(',')));
  const contextual=process.env.TFLEX_CHECKPOINT_144==='1'&&a.context===true&&items.length===1;
  const recoverUnread=contextual&&readings[0].mark?.value_mm>0;
  const saved=await sweep(store,{drawing_id:r.drawing_id,revision:r.revision,tile:a.tile,action:'record',observation:a.observation,
    datum:a.datum,question:a.question,more:remaining.length>0,readings},{contextual,recoverUnread});
  return {...base,...saved,next_offset:remaining.length?list.indexOf(remaining[0]):null,items:readings.map((v,i)=>({label_id:v.label_id,box:v.verifiedBox,text:v.text,role:v.role,
    kind:v.kind,mark:v.mark,...(v.role!==a.rows[i].role&&{original_role:a.rows[i].role}),candidate_id:saved.outcomes[i].id,status:saved.outcomes[i].status,
    ...(saved.outcomes[i].recovered_unread&&{recovered_unread:true})}))};
}
