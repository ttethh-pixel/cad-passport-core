import {createHash} from 'node:crypto';
import {labelCrop,valid} from './regions.mjs';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const descriptions={
 READ_CHAIN_CONTEXT:'Сначала подтверди геометрию и подпись этого вида.',
 READ_CHAIN_UNIT:'Укажи рамку общего примечания о единицах и прочитай его дословно.',
 READ_CHAIN_VALUE:'Проверь указанный фрагмент. Без него цепь не подтверждается.'
};
const ask=(code,view_id,extra={})=>({review_only:true,status:code,questions:[{view_id,code,question:descriptions[code],...extra}]});

export function readUnit(literal,confirmation){
 if(typeof literal!=='string'||literal.length>140)return null;
 const text=literal.trim().toUpperCase().replace(/\s+/g,' ').replace(/^[A-Z]\.\s+/,'').replace(/\.$/,'');
 if(/^(?:ALL )?DIMENSIONS (?:ARE )?IN (?:MILLIMETERS|MILLIMETRES|MM)$/.test(text)||
  /^(?:ВСЕ )?РАЗМЕРЫ В (?:ММ|МИЛЛИМЕТРАХ)$/.test(text))return 'mm';
 if(confirmation==='mm'&&/^(?:ALL )?DIMENSIONS (?:ARE )?IN MILLIMITERS$/.test(text))return 'mm';
 if(/^(?:ALL )?DIMENSIONS (?:ARE )?IN (?:INCHES|IN)$/.test(text)||
  /^(?:ВСЕ )?РАЗМЕРЫ В ДЮЙМАХ$/.test(text))return 'in';
 return null;
}

export function issueChain140(src,sheet,context,ref,labels,{chain_view140,unit_box140}){
 const view_id=chain_view140;
 const checks=(sheet.chains139?.checks??[]).filter(c=>c.view_id===view_id&&c.status==='CHAIN_FOR_REVIEW');
 if(checks.length!==1){
  const target=sheet.caption137?.questions.find(q=>q.view_id===view_id);
  return ask('READ_CHAIN_CONTEXT',view_id,{
   stage:sheet.chains139?.checks.find(c=>c.view_id===view_id)?.status??'MISSING_WITNESSES',
   view_box_px:target?.view_region_px??null,detail_box_px:target?.detail_region_px??null
  });
 }
 if(!unit_box140)return ask('READ_CHAIN_UNIT',view_id);
 valid(unit_box140,src);
 if(unit_box140[2]*unit_box140[3]>60000)throw Error('CHAIN_UNIT_BOX_TOO_LARGE');
 const [proof]=checks,chain=proof.chain;
 if(chain.rows.length>12)throw Error('CHAIN_FRAME_LIMIT');
 const geometries=[];
 const images=[];
 for(const row of chain.rows){
  const selected=labels.filter(l=>l.id===row.label_id);
  const box=row.text_box_px??selected[0]?.reading_box120??selected[0]?.box;
  if(selected.length!==1||!box)return ask('READ_CHAIN_VALUE',view_id,{label_id:row.label_id,anchors_px:row.anchors_px});
  valid(box,src);
  if(box[2]*box[3]>20000)throw Error('CHAIN_VALUE_BOX_TOO_LARGE');
  const crop=labelCrop(src,{id:row.label_id,box,reading_box120:box,turn120:chain.direction==='horizontal'?0:90});
  images.push({...crop,purpose:'chain_value140',view_id});
  geometries.push({label_id:row.label_id,anchors_px:row.anchors_px,crop_px:crop.crop});
 }
 const unit=labelCrop(src,{id:'unit-note',box:unit_box140,reading_box120:unit_box140,turn120:0});
 images.push({...unit,purpose:'chain_unit140',view_id});
 const id=digest([ref.drawing_id,ref.revision,view_id,proof,images.map(f=>[f.label_id,f.crop,digest(f.png)])]);
 const fragments=images.map(f=>({...f,frame_id:digest([id,f.label_id,f.crop,f.png])}));
 const {frame_id:unit_frame_id}=fragments.at(-1);
 const frames=geometries.map((g,k)=>({...g,frame_id:fragments[k].frame_id}));
 const receipts=context.chainFrames140??=new Map();
 if(!receipts.has(id)&&receipts.size>=32)receipts.delete(receipts.keys().next().value);
 receipts.set(id,structuredClone({drawing_id:ref.drawing_id,revision:ref.revision,view_id,proof,frames,unit_frame_id,unit_box_px:unit.crop}));
 return {review_only:true,status:'READ_CHAIN_VALUES',chain_id:id,view_id,frames,unit_frame_id,
  unit_box_px:unit.crop,fragments,
  instruction:'Прочитай каждый числовой кадр и отдельно примечание о единицах. Верни буквальные ответы по frame_id. Если надпись отсутствует, передай UNREADABLE. Не восстанавливай число по сумме.'};
}

export function submitChain140(context,ref,args,check){
 const receipt=context.chainFrames140?.get(args.chain_id);
 if(!receipt||receipt.drawing_id!==ref.drawing_id||receipt.revision!==ref.revision)
  throw Error('UNKNOWN_CHAIN_FRAME_SET');
 const unit=args.unit_frame_id===receipt.unit_frame_id?readUnit(args.unit_literal,args.unit_confirmed):null;
 if(!unit||args.unit_confirmed!==undefined&&unit!==args.unit_confirmed)return ask('READ_CHAIN_UNIT',receipt.view_id,{frame_id:receipt.unit_frame_id});
 const checked=check(receipt.proof,receipt.frames,args.answers,unit);
 return {...checked,review_only:true,view_id:receipt.view_id,chain_id:args.chain_id,
  unit_evidence:{literal:args.unit_literal,unit,confirmation:args.unit_confirmed??null,frame_id:receipt.unit_frame_id,crop_px:receipt.unit_box_px},
  instruction:'При конфликте перечитай отмеченную надпись или запроси исходный фрагмент. Проверка относится к одной размерной цепи.'};
}
