import path from 'node:path';
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {analyzeDrawing, drawingFragment} from '../mcp/drawing-review.mjs';
import {DrawingPassports} from '../mcp/drawing-passport.mjs';

const fixtures = {
  flange:{file:'pic3180202.jpg',marks:[
    ['recess','Диаметр проточки в разрезе','Ø82',192,455],
    ['transition','Угол перехода в разрезе','15°',479,389],
    ['outer_thread','Резьбовое обозначение внешней группы отверстий','M10-7H',1423,233],
    ['outer_pitch','Диаметр окружности расположения внешней группы','Ø101,6',1080,278],
    ['inner_bore','Диаметр малого отверстия внутренней группы','Ø9',969,670],
    ['inner_cbore','Диаметр большой ступени отверстия внутренней группы','Ø15',1249,793],
    ['inner_radius','Радиус по отдельной выноске рядом с внутренней группой','R8',1062,764]
  ]},
  housing:{file:'pic41232152.jpg',marks:[
    ['neck','Обозначение резьбы верхней шейки','M45×1,5',809,36],
    ['upper_bore','Диаметр верхней осевой расточки на Г–Г','Ø38',1777,57],
    ['bottom_pitch','Диаметр окружности крепёжных отверстий на виде А','Ø38',2020,1097],
    ['axial_bore','Диаметр узкого осевого отверстия на Г–Г','Ø15',1768,99],
    ['upper_thread','Резьба верхнего яруса радиальных отверстий','M10×1',2040,327],
    ['lower_thread','Резьба нижнего яруса радиальных отверстий','M10×1',2019,451],
    ['boss_radius','Радиус внешнего контура боковой бобышки','R12',1090,549]
  ]},
  support:{file:'pic12431215.jpg',marks:[
    ['base_length','Полная длина основания','120',250,345],
    ['base_width','Полная ширина основания','70',57,472],
    ['base_height','Толщина основания на правом виде','30',499,254],
    ['rib','Толщина наклонного ребра на виде сверху','10',427,472],
    ['slot','Ширина верхнего паза','20',250,45],
    ['slot_depth','Глубина верхнего паза','30',147,105],
    ['upper_bore','Диаметр большей ступени осевого отверстия','Ø30',234,195],
    ['lower_bore','Диаметр меньшей ступени осевого отверстия','Ø15',232,309]
  ]}
};
const [action,directory,output,key] = process.argv.slice(2);
const fixture=fixtures[key];
const input=fixture && path.resolve(directory,fixture.file);
const dir=path.resolve(output);
const metadata=path.join(dir,`${key}-metadata.json`);
const outputJson=(name,value)=>writeFile(path.join(dir,name),JSON.stringify(value,null,2)+'\n');
const instruction = `Прочитай технический чертёж. Никаких инструментов, файлов или CAD. Первое изображение — целый лист. Для каждого указанного ниже элемента верни его ID, точную надпись размера и приблизительную рамку НАДПИСИ на целом исходном листе [x,y,ширина,высота] в шкале 0..1000. Объясни привязку к геометрии по выноске или виду. Если размер или его принадлежность неясны, верни пустой text и box=[0,0,0,0]. Верни также views с прямоугольниками видов, разрезов и примечаний, в той же шкале. Каждая проверяемая надпись имеет собственную строку, даже если значение повторяется. Не добавляй другие измерения.\n`;
const boxSchema={type:'array',items:{type:'integer'},minItems:4,maxItems:4};
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const text={type:'string'};
const schema=object({views:{type:'array',items:object({label:text,
  kind:{type:'string',enum:['view','section','detail','isometry','notes','title','frame']},box:boxSchema})},
  dimensions:{type:'array',items:object({id:text,text,box:boxSchema,evidence:text})}});
const normalize=value=>value.toUpperCase().replace(/\d+\s*ОТВ\.?/gu,'')
  .replace(/[⌀∅]/gu,'Ø').replace(/М/gu,'M').replace(/Н/gu,'H')
  .replace(/[ХX×]/gu,'×').replace(/[–−]/gu,'-').replace(/\./gu,',').replace(/\s/gu,'');

if (action==='prepare' && fixture) {
  await mkdir(dir,{recursive:true});
  const map=await analyzeDrawing(input);
  const {width,height}=map;
  const base=instruction+fixture.marks.map(([id,label])=>`${id} — ${label}`).join('\n');
  await outputJson('schema.json',schema);
  await writeFile(path.join(dir,`${key}-sheet.txt`),base);
  const regions=[];
  for (const [x,y] of [[0,0],[.42,0],[0,.42],[.42,.42]]) {
    const box=[Math.floor(x*width),Math.floor(y*height),Math.floor(.58*width),Math.floor(.58*height)];
    const image=await drawingFragment(input,box);
    const filename=`${key}-crop-${regions.length+1}.png`;
    await writeFile(path.join(dir,filename),Buffer.from(image.png,'base64'));
    regions.push({filename,box});
  }
  const store=new DrawingPassports(path.join(dir,'passports'));
  const draft=await store.save({image_path:input,candidate_ids:map.candidates.map(c=>c.id),features:[],
    passport:{views:[],steps:[],gaps:[]}});
  const overlay=await store.overlay(draft.drawing_id);
  await writeFile(path.join(dir,`${key}-overlay.png`),Buffer.from(overlay.png,'base64'));
  const pixelHint=map.candidates.map(({id,text,box})=>[id,text,...box.map(Math.round)]);
  await writeFile(path.join(dir,`${key}-passport.txt`),base+
    `\nСледом четыре фрагмента оригинала (пиксельные рамки: ${JSON.stringify(regions.map(r=>r.box))}) и обзор с оранжевыми областями начальной неразмеченной ревизии. Проверь мелкие детали по фрагментам. Исходник ${width}×${height}. Кандидаты OCR [id,текст,x,y,w,h], возможны ошибки: ${JSON.stringify(pixelHint)}`);
  await writeFile(metadata,JSON.stringify({width,height,drawing_id:draft.drawing_id,candidate_ids:draft.body.candidate_ids}));
} else if (action==='score') {
  const report=[];
  const store=new DrawingPassports(path.join(dir,'passports'));
  for (const [name,item] of Object.entries(fixtures)) {
    const meta=JSON.parse(await readFile(path.join(dir,`${name}-metadata.json`),'utf8'));
    for (const mode of ['sheet','passport']) {
      const answer=JSON.parse(await readFile(path.join(dir,`${name}-${mode}.json`),'utf8'));
      const pixelBox=box=>box.map((n,i)=>n*(i%2===0?meta.width:meta.height)/1000);
      const sourceBox=box=>{
        const [x,y,w,h]=pixelBox(box).map(Math.floor);
        return [x,y,Math.max(1,w),Math.max(1,h)];
      };
      const rows=item.marks.map(([id,label,value,x,y])=>{
        const found=answer.dimensions.find(row=>row.id===id);
        const [left,top,w,h]=pixelBox(found?.box??[0,0,0,0]);
        const hasReading=Boolean(found?.text.trim());
        const exact=hasReading&&normalize(found.text)===normalize(value);
        const bound=hasReading&&w>0&&h>0&&w<=meta.width*.14&&h<=meta.height*.19&&
          Math.hypot(left+w/2-x,top+h/2-y)<=Math.max(25,meta.width*.025);
        return {id,label,expected:value,reference_center_px:[x,y],found,exact,bound,pass:exact&&bound};
      });
      let revision;
      if (mode==='passport') {
        const valid=([x,y,w,h])=>x>=0&&y>=0&&w>0&&h>0&&x+w<=1000&&y+h<=1000;
        const views=answer.views.filter(view=>valid(view.box)).map((view,index)=>({...view,id:`v${index+1}`,box:sourceBox(view.box),reviewed:true}));
        const features=rows.map(({id,label,found})=>{
          const [x,y,w,h]=found?.box??[0,0,0,0];
          const center=pixelBox([x+w/2,y+h/2,0,0]);
          const view_ids=views.filter(({kind,box:[a,b,c,d]})=>['view','section','detail','isometry'].includes(kind)&&
            center[0]>=a&&center[0]<=a+c&&center[1]>=b&&center[1]<=b+d).map(view=>view.id);
          return {id,label,view_ids,required:['dimension'],parameters:found?.text&&valid(found.box)?{
            dimension:{status:'ambiguous',value:found.text,source_box:sourceBox(found.box),note:found.evidence}
          }:{}};
        });
        const record=await store.save({drawing_id:meta.drawing_id,expected_revision:1,
          candidate_ids:meta.candidate_ids,features,passport:{views,steps:[],gaps:[]}});
        const overlay=await store.overlay(meta.drawing_id,record.revision);
        await writeFile(path.join(dir,`${name}-overlay-revision-2.png`),Buffer.from(overlay.png,'base64'));
        revision={drawing_id:record.drawing_id,revision:record.revision,unclassified_count:record.audit.unclassified_count};
      }
      report.push({file:item.file,mode,revision,total:rows.length,exact:rows.filter(r=>r.exact).length,
        correct:rows.filter(r=>r.pass).length,missing:rows.filter(r=>!r.found?.text).length,rows});
    }
  }
  await outputJson('comparison.json',report);
  console.table(report.map(({file,mode,total,exact,correct,missing})=>({file,mode,total,exact,correct,missing})));
} else throw Error('Use prepare <drawings> <output> <flange|housing|support> or score <drawings> <output>.');
