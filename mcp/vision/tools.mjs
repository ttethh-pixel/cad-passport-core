import {effectiveReadings} from '../reading-source.mjs';
import {threadSources} from './scenario-trace.mjs';
import {threadGeometryChecks} from './thread-geometry.mjs';
import {catalogueOffsetConflicts} from './offset-reading-review.mjs';
import {semantic,coverageWindow} from './coverage.mjs';
import {inventoryStatuses,inventoryLimits} from './feature-inventory.mjs';
import {draftTicket,nextGeometryStep,readingRequest} from './passport-next.mjs';
import {calloutDispositions} from './callout-dispositions.mjs';
import {confirmedMetadata} from './sheet-metadata.mjs';
import {plateCrossCheck} from './plate-cross.mjs';
import {unitRegions144} from './unit-regions144.mjs';
import {saveReadingCheckpoint144,readReadingCheckpoints144,saveUnitCheckpoint144,readUnitCheckpoint144} from './reading-checkpoint144.mjs';
import {leaderReading143} from './leader-reading143.mjs';
import {unit143,verifiedUnit143,verifyLiteral143,restoreUnit143} from './readings143.mjs';
import {outerSupports143} from './outer-supports143.mjs';
import {steppedBores143} from './bores143.mjs';
import {associateRaisedFeatures143} from './raised-features143.mjs';
const enabled143=mode=>enabled136('combined')&&[mode,'combined'].includes(process.env.TFLEX_STUDY_143);
const reading143=()=>enabled143('reading');
const unitResume143=()=>reading143()&&process.env.TFLEX_UNIT_RESUME_143==='1';
const checkpoint144=()=>reading143()&&process.env.TFLEX_CHECKPOINT_144==='1';
const recoverRequests143=()=>reading143()&&process.env.TFLEX_RECOVER_REQUESTS_143==='1';
const readFirst143=()=>unitResume143()&&process.env.TFLEX_READ_FIRST_143==='1';
function readingCrop143(src,label,rotation){
  const context=rotation===undefined&&reading143()&&process.env.TFLEX_LEADER_CONTEXT_143==='1'
    ?leaderReading143(src,label):null;
  if(!context)return labelCrop(src,label,rotation);
  return {...labelCrop(src,{...label,reading_box120:context.box}),
    previous_crop_px:label.reading_box120,leader_shelf_px:context.shelf,leader_shelf_y_px:context.shelf_y};
}
import {issueChain140,submitChain140} from './chain-frames140.mjs';
import {checkChainValues140} from './chain-values140.mjs';
const enabled140=()=>enabled139()&&process.env.TFLEX_STUDY_140==='combined';
import {chains139} from './chains139.mjs';
import {witnessChains139} from './chain-witness139.mjs';
import {colorChains139} from './chain-color139.mjs';
import {registerChain139} from './chain-registration139.mjs';
const enabled139=()=>enabled138()&&process.env.TFLEX_STUDY_139==='combined';
import {caption138,captionSheet138} from './caption138.mjs';
import {findCaptionRegions138} from './caption-region138.mjs';
const enabled138=()=>enabled137()&&process.env.TFLEX_STUDY_138==='combined';
import {caption137} from './caption137.mjs';
import {roleGeometry137} from './role-geometry137.mjs';
import {issueCaptionContext137,transfer137} from './transfer137.mjs';
const enabled137=()=>enabled136('combined')&&process.env.TFLEX_STUDY_137==='combined';
import {axes136} from './axes136.mjs';
import {walls136} from './walls136.mjs';
import {views136} from './views136.mjs';
import {issuePdfReading136,submitPdfReading136} from './pdf-reading136.mjs';
const enabled136=mode=>enabled135('combined')&&[mode,'combined'].includes(process.env.TFLEX_STUDY_136);
import {edge135} from './edge135.mjs';
import {arrows135} from './arrows135.mjs';
import {caption135} from './review135.mjs';
const enabled135=mode=>enabled134('combined')&&[mode,'combined'].includes(process.env.TFLEX_STUDY_135);
import {correction134,local134} from './correction134.mjs';
import {arrows134} from './arrows134.mjs';
const enabled134=mode=>enabled133('combined')&&[mode,'combined'].includes(process.env.TFLEX_STUDY_134);
import {held133,context133} from './held133.mjs';
import {dimension133,initial133,local133,summary133,resumeUnit143} from './observations133.mjs';
const enabled133=mode=>enabled132('combined')&&[mode,'combined'].includes(process.env.TFLEX_STUDY_133);
import {detail132} from './detail132.mjs';
import {centers132,centerDatums132} from './centers132.mjs';
import {views132} from './views132.mjs';
import {queue132,page132} from './queue132.mjs';
const enabled132=mode=>enabled131('combined')&&[mode,'combined'].includes(process.env.TFLEX_STUDY_132);
import {local131} from './local131.mjs';
import {gap131} from './gap131.mjs';
import {radial131,radialDatums131,radialCrops131} from './radial131.mjs';
import {raster131} from './raster131.mjs';
const enabled131=mode=>process.env.TFLEX_STUDY_128==='guarded'&&process.env.TFLEX_STUDY_129==='combined'&&
 process.env.TFLEX_STUDY_130==='combined'&&[mode,'combined'].includes(process.env.TFLEX_STUDY_131);
import {contour130} from './contour130.mjs';
import {tips130} from './tips130.mjs';
import {align130,compare130} from './align130.mjs';
import {align129,compare129} from './align129.mjs';
import {pdfEnabled129,hasPdf129,detailPdf129} from './pdf.mjs';
import {refine129} from './apex129.mjs';
import {tangents129} from './tangents129.mjs';
import {focus128} from './focus128.mjs';
import {joint128} from './joint128.mjs';
import {reconcile128} from './local128.mjs';
import {detail128} from './detail128.mjs';
import {overall128} from './overall128.mjs';
import {opposing128} from './opposing128.mjs';
import {checkLocal126} from './local126.mjs';
import {addRows126} from './chain126.mjs';
import {tips126} from './tips126.mjs';
import {scoped126} from './scoped126.mjs';
import {external125} from './external125.mjs';
import {conflict125} from './conflict125.mjs';
import {localTasks125} from './localTasks125.mjs';
import {local127} from './local127.mjs';
import {recover127} from './hidden127.mjs';
import {supports125} from './supports125.mjs';
import {captionAnswers124} from './caption124.mjs';
import {chain124,focus124} from './chain124.mjs';
import {axis124} from './axis124.mjs';
import {datums123} from './datums123.mjs';
import {caption123} from './caption123.mjs';
import {study122} from './study122.mjs';
import {colourLink121} from './colourLink121.mjs';
import {offset121} from './offset121.mjs';
import {revise121} from './shaft121.mjs';
import {reading120,reviewFrames120} from './reading120.mjs';
import {captions119} from './captions119.mjs';
import {enabled117} from './study117.mjs';
import {checkReplacement117} from './schema117.mjs';
import {nominalPrompt117} from './nominals117.mjs';
import {chroma117} from './chroma117.mjs';
import {enabled116,coverage116,repairTask116,repair116} from './recheck116.mjs';
import {contourRecovery} from './contour-recovery.mjs';
import {localSection116} from './local-section.mjs';
import {gridBrief,gridRecovery} from './grid-recovery.mjs';
import {enabled115,rail115,calibrate115,bands115,join115,anchorPrompt115} from './profile115.mjs';
import {groups115} from './groups115.mjs';
import {depth115} from './depth115.mjs';
import {relief115} from './relief115.mjs';
import {retention as retention114} from './retain195.mjs';
import {datum114} from './datum114.mjs';
import {cuts114} from './cuts114.mjs';
import {scale114,scaleBrief114} from './scale114.mjs';
import {enabled114,compactInstruction,expand114,recoverable114,guardRescue114} from './recovery114.mjs';
import {enabled113,lost113,select113} from './select113.mjs';
import {link113} from './link113.mjs';
import {pattern113} from './pattern113.mjs';
import {shapeDraft,catalogue,namedDimensions} from './shape.mjs';
import {operatorSourceViews} from './source-view-proof.mjs';
import {plateDatumCard} from './plate-datum-review.mjs';
import {gapReviewIssues,gapReviewScope} from './gap-review.mjs';
import {dimensionBindingEvidence} from './dimension-bindings.mjs';
import {targets,unresolved,cachedQuestion,hold,openSupportQuestions,showSupportQuestions,unboundSources} from './human-review.mjs';
import {managedReading,selectReadingSource,readingContext} from './managed-reading.mjs';
import {interruptedPassport,readWithSingleRetry,lastConfirmed,resumeRequest,recordInterruption} from './passport-recovery.mjs';
import {suspiciousReadings} from './reading-recheck.mjs';
import {passportOutcome} from './passport-core/outcome.mjs';
export {selectReadingSource};
import {reviewEvidence} from './crosscheck.mjs';
import {stage} from './stage.mjs';
import {draftBindings,checkRules,examine} from './repair.mjs';
import {compareNative} from './compare.mjs';
import {supportViews,supportOptions,validateSupportSelections} from './support-options.mjs';
import {simpleStock,stockNominalCorrections,stockNominalRecheck} from './nominal-correction.mjs';
import {analysisTools,analyze,automatic,material} from './analysis.mjs';
import {compile} from './compiler.mjs';
import {semantics,layers} from './layers.mjs';
import {viewReport,checkProportions} from './projection-review.mjs';
import {reconstruct,variantId,selectedDraft,changeReview} from './reconstruct.mjs';
import {operationLocks,keepBindings} from './correction193.mjs';
import {normalizePoints,pointIssues} from './ops194.mjs';
import {recheckView} from './recheck194.mjs';
import {interpretSheet,compareSheet} from './interpret110.mjs';
import {firstBrief} from './brief111.mjs';
import {anchorBrief,checkReadings} from './anchors111.mjs';
import {axialEvidence} from './axial111.mjs';
import {axialFallback} from './axialFallback111.mjs';
import {readingTasks,bindReadings,recoverResponse} from './read112.mjs';
import {reviewFeatures,reviewVariants} from './review112.mjs';
import {turnBrief} from './turn112.mjs';
import {preflight} from './preflight.mjs';
import {classifyRegions,parameters} from './evidence.mjs';
import {batch,pages,renderBatch} from './batch.mjs';
import {autoProjection,contours} from './contours.mjs';
import {steppedSleeve144,sleeveStations144,committedSleeve144} from './stepped-sleeve144.mjs';
import {holeDatum144} from './hole-datum144.mjs';
import {committedRingArray144} from './ring-array-proof144.mjs';
import {closeBoreQuestions144} from './resolve-holes144.mjs';
import {serviceEvidence144,closedServiceQuestions144,serviceCategory144} from './service-review144.mjs';
import {nearbyDimensionTip,dimensionGraph,orthos} from './graph.mjs';
import {solve} from './solver.mjs';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {decode} from '../dsh-raster.mjs';
import {detectLabels} from './labels.mjs';
import {graphics,dimensions} from './graphics.mjs';
import {labelCrop,contains,center,valid} from './regions.mjs';
import {section} from './section.mjs';
import {projection,geometry,verify} from './checks.mjs';
import {tiles,review} from '../vision-sweep.mjs';

const str={type:'string'},num={type:'number'},int={type:'integer',minimum:1};
const list=(items,maxItems=100,minItems=0)=>({type:'array',items,minItems,maxItems});
const point=list(num,2,2),box=list({type:'integer',minimum:0},4,4);
const choice=(...values)=>({type:'string',enum:values});
const obj=(properties,required=Object.keys(properties))=>({type:'object',additionalProperties:false,properties,required});
const side=obj({view_id:str,origin:point,target:point,direction:choice('x','y'),reverse:{type:'boolean'},px_per_mm:{type:'number',exclusiveMinimum:0}},
  ['view_id','origin','target','direction','px_per_mm']);
const pair=obj({feature_id:str,axis:choice('X','Y','Z'),first:side,second:side});
const profile={box,axis:choice('x','y'),entry:choice('min','max'),expected:choice('blind_bore','through_bore','pin','outer_cylinder')};
const sections=list(obj({...profile,feature_id:str,view_id:str,exits:list(point,2,2)},['feature_id','view_id','box','axis','entry','expected']),24);
const rules=list(obj({kind:choice('wall','tangent','difference','angle_sum','angle_equal','sum','equal','diameter_radius','blind_depth','inside','symmetric','level','pattern','enclosed'),
  refs:{...list(str,30,2),description:'feature.parameter в порядке аргументов правила из skill'}}));
const pairs=list(pair),page={offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}};
export const compiledPlan=r=>{const issues=gapReviewIssues(r);if(issues.length)return {steps:[],accepted:false,issues};const scope=gapReviewScope(r);return {...compile(r,r.body.passport.engineering),...(scope&&{admission_scope:scope})};};
const specs={...analysisTools,
  ...(enabled132('queue')?{tflex_dimension_page:['Запроси группу размерных надписей по page из queue132. Для чтений верни page_id и answers. Привязки held доступны только для просмотра.',
    {page:int,page_id:str,...(enabled134('correction')?{correct_label:str,verify_bases:list(str,2,2),verify_view:str,verify_axis:str,verify_anchors:list(list({type:'number'},2,2),2,2)}:{}),...(enabled133('held')?{context_label:str}:{}),...(enabled133('readings')?{retry_label:str}:{}),answers:list(obj({label_id:str,frame_id:str,value:{type:['number','string','null']},unit:str,kind:str,...(reading143()?{literal:{type:'string',maxLength:80}}:{})},
      ['label_id','frame_id','value','unit','kind']),4,1)},['page']]}:{}),
  ...(enabled136('pdf')?{tflex_review_pdf_reading:['Запиши ответ по выданному кадру PDF для инженерной сверки.',{label_id:str,frame_id:str,value:{type:['number','string','null']},unit:str,checked_context:{type:'boolean'}},['label_id','frame_id','value','unit']]}:{}),
  ...(checkpoint144()?{tflex_find_sheet_unit_regions144:['Выбрать целые текстовые строки внизу исходного листа для проверки общего примечания о единицах.',{},[]],tflex_passport_checkpoint144:['Прочитать сохранённые размерные страницы текущей ревизии после перезапуска. Без допуска к CAD.',{},[]],
    tflex_resolve_hole_questions144:['После сверки обоих видов закрой только доказанные вопросы о начале отсчёта и совпадении штриховых стенок.',
      {answers:list(obj({gap:int,kind:choice('centre','walls'),confirmed:{type:'boolean'}}),8,1)},['answers']],
    tflex_resolve_service_labels144:['Передай результаты контекстной сверки графики и служебных надписей. Исключение только после независимой проверки листа.',
      {rows:list(obj({candidate_id:str,role:choice('note','nontext'),text:str}),24,1)},['rows']]}:{}),
  ...(reading143()?{tflex_read_sheet_unit143:[readFirst143()?'Проверь статус единиц без аргументов, укажи box видимого примечания о единицах или передай frame_id и literal. Размеры можно записать до уточнения.':'Получи фрагмент общего примечания о единицах либо подтверди его буквальное чтение.',
    {box,frame_id:str,literal:{type:'string',maxLength:140},unit_confirmed:choice('mm','in')},[]]}:{}),
  ...(enabled140()?{tflex_chain_readings140:['Сверь буквальные чтения одной локальной цепи и единицы по выданным кадрам.',{chain_id:str,unit_frame_id:str,unit_literal:{type:'string',maxLength:140},unit_confirmed:choice('mm','in'),answers:list(obj({label_id:str,frame_id:str,literal:{type:'string',maxLength:80}}),12)},['chain_id','unit_frame_id','unit_literal','answers']]}:{}),
  tflex_bind_readings:['Прими отдельные ответы по меткам текущей ревизии, исключи дубликаты и нечисловые значения.',
    {answers:list({type:'object'},64)},['answers']],
  tflex_recover_response:['Восстанови только безопасное оформление JSON либо запроси один повтор. Результат требует проверки.',
    {raw:{type:'string',maxLength:65536},phase:choice('initial','review','label','compact')},['raw','phase']],
  tflex_review_features:['Сверь отверстия и профиль вращения до компиляции. При blocked повтори чтение по оригиналу.',
    {draft:{type:'object'},answers:list({type:'object'},64),previous:{type:'object'},repair_answer:{type:'object'},profile_anchors:{type:'object'}},['draft']],
  tflex_check_readings:['Сверь readings с опорами надписей, единицами и черновиком. Без записи и допуска.',
    {draft:{type:'object'},readings:list({type:'object',properties:{label_id:str,value:num,unit:str,kind:str},required:['label_id','value','unit','kind']},64)},['draft','readings']],
  tflex_profile_bands:['Получи перекрывающиеся участки вала или проверь отдельные ответы по ним. Только гипотеза.',
    {answers:list({type:'object'},8)}],
  tflex_interpret_sheet:['До первого черновика выдели виды, опоры размеров, границы материала и гипотезы в пикселях. Без номиналов по масштабу и без допуска. Для проверки подписей верни caption_answers по выданным идентификаторам.',{...(enabled140()?{chain_view140:str,unit_box140:box}:{}),...(enabled137()?{caption_view137:str,caption_id137:str,caption_confirm137:list(obj({view_id:str,caption_id:str,frame_id:str,text:{type:'string',maxLength:100}}),8)}:{}),...(enabled136('views')?{local_view136:str,local_offset136:int}:{}),...(enabled135('review')?{review_scope:choice('full','partial')}:{}),caption_answers:list(obj({caption_id:str,view_id:str,text:{type:'string',maxLength:100}}),8),local_answers:list(obj({caption_id:str,view_id:str,label_id:str,text:str,kind:choice('linear','diameter'),unit:str,role:str,axis:choice('X','Y','Z'),from:str,to:str}),64)}],
  tflex_recheck_view:['Покажи фрагмент спорной проекции по оси или view_id и укажи ошибочные операции POINTS. Без записи.',{draft:{type:'object'},axis:choice('X','Y','Z'),view_id:str},['draft']],
  tflex_reconstruct_geometry:['Сверь контуры, отверстия, размеры и repair после tflex_assess_shape. Варианты с guard.blocked запрещены. px_per_mm только при независимом масштабе. Без записи.',
    {draft:{type:'object'},nominal_answer:{type:'object'},px_per_mm:{type:'number',exclusiveMinimum:0},variant_id:str,include_timings:{type:'boolean'},recover_blocked:{type:'boolean'},preserve_channels:{type:'boolean'}},['draft']],
  tflex_projection_hypotheses:['Сопоставить виды и пары стенок на исходном листе. size_mm для сверки пропорций. px_per_mm только при независимом общем масштабе.',
    {size_mm:list(num,3,3),px_per_mm:{type:'number',exclusiveMinimum:0}}],
  tflex_shape_catalogue:['Короткие ссылки номиналов из чтений. .count, .pcd и .depth имеют разные роли. Резьбы из thread_sources связывай через draft.threads с feature_id отверстия и source_ref. Не заменяй резьбу сверлением.',{}],
  tflex_shape_evidence:['Без draft покажи виды, пары опор и возможные базы. С draft проверь его параметры и противоречия. Записи и допуска нет.',
    {draft:{type:'object'},offset:page.offset,limit:{type:'integer',minimum:1,maximum:16},
     include_datum_views:{type:'boolean'},reading:obj({size_mm:list(num,3,3),through_bore:{type:'boolean'},stepped:{type:'boolean'},nonrectangular_outline:{type:'boolean'}},[])}],
  tflex_assess_shape:['Проверь форму без записи. draft содержит datum, description, size_mm, ops, views, evidence и unresolved. Пример синтаксиса в skill.',{draft:{type:'object'},profile_anchors:{type:'object'}},['draft']],
  tflex_commit_shape:['Записать новый компактный паспорт с привязками и проверками. При недоказанных значениях допуск блокируется.',{draft:{type:'object'}},['draft']],
  tflex_stage_passport:['Запиши промежуточный паспорт до компиляции. draft содержит description, datum, size_mm, views, rows, operations, gaps, rules. Ошибки строк сохраняются, допуск не выдаётся.',{draft:{type:'object'}},['draft']],
  tflex_review_bindings:['Сохрани годные строки и получи список для адресной досверки. Без записи и допуска.',{rows:list({type:'object'},250,1)},['rows']],
  tflex_review_rules:['Найди непригодные правила без потери корректных. Верни исправления по номерам.',{rules:list({type:'object'})},['rules']],
  tflex_review_candidate_plan:['Оценить материал и габариты в мм. propose предлагает вариант устранения лишнего торцевого элемента без выполнения. Проверь по исходнику.',{
   steps:list({type:'object'},128,1),size_mm:list(num,3,3),allow_rotation:{type:'boolean'},propose:{type:'boolean'},previous_steps:list({type:'object'},128,1)},['steps','size_mm']],
  tflex_compare_cad_views:['Три нативных проекции CAD против листа. Не меняет модель. matches содержит view и необязательный box или view_id.',{
   document_id:str,expected_revision:{type:'integer',minimum:0},matches:list(obj({view:choice('front','back','left','right','top','bottom'),box,view_id:str},['view']),6,1)},['document_id','expected_revision']],
  tflex_preflight_plan:['До CAD проверь схему шагов, дуги, дубликаты вершин и заведомо пустые вычитания. Не меняет документ и не выдаёт допуск.',{
    steps:list(obj({id:str,key:str,args:{type:'object'}}),128,1)
  },['steps']],
  tflex_prepare_parameters:['Без rows — чтения с подсказками рамки и штампа. С rows — проект features и source_requirements. checked только после проверки опор. Перенеси в tflex_save_drawing_passport. Для сохранения спорных строк без допуска передай retain_conflicts=true.',{
    ...page,retain_conflicts:{type:'boolean'},rows:list(obj({candidate_id:str,feature:str,parameter:str,view:str,locator:str,value:num,field:choice('value_mm','depth_mm','quantity','pitch_diameter_mm'),checked:{type:'boolean'}},
      ['candidate_id','feature','parameter','view','locator','value']),250,1)
  }],
  tflex_read_batch:['Чтение по порядку без ручного выбора ID. Сначала tile, offset, limit. Затем те же поля, batch_id, observation и rows. context=true даёт пары текст и окружение. Для повторной проверки limit=1.',{
    tile:int,offset:{type:'integer',minimum:0},limit:{...int,maximum:8},context:{type:'boolean'},batch_id:str,observation:str,question:str,datum:str,
    rows:list({type:'object',additionalProperties:false,required:['text','role'],properties:{text:str,role:{type:'string',enum:['size','location','note','reference','unknown']},kind:str}},8)
  },['tile']],
  tflex_section_contours:['Замкнутые области разреза и связность прямоугольных проб в исходных пикселях.',{box,probes:list(box,16),threshold:{type:'integer',minimum:80,maximum:220}},['box']],
  tflex_suggest_projections:['Найти возможные проекции диаметров на другие виды по окружностям и локальному масштабу. Проверь опоры через tflex_match_projections.',page],
  tflex_dimension_graph:['Граф размеров, опор, цепей и независимых масштабов по видам. После чтения и разметки видов.',page],
  tflex_test_hypotheses:['Проверить исходные значения и одиночные альтернативы через Z3 без изменения паспорта.',{rules,alternatives:list(obj({ref:str,value:num}),16)},['rules']],
  tflex_fork_passport:['Новый паспорт с исходным листом, всеми чтениями и видами, без прежних признаков, исключений и шагов. Исходник сохранён.',{}],
  tflex_detect_labels:['Найти рамки надписей. Для чтения передай label_ids (до 8) или tile с include_images. Координаты сохраняет MCP. Текст читает модель.',
    {...page,...(pdfEnabled129()&&{pdf_box:{...box,description:'Получить только увеличенный фрагмент переданного PDF по [x,y,w,h] исходного листа.'}}),tile:int,label_ids:list(str,8,1),include_images:{type:'boolean'},rotation:{type:'integer',enum:[0,90,180,270]}}],
  tflex_detect_views:['Предложить области видов и разрезов. Границы, буквы и назначение уточнить по листу.',{}],
  tflex_detect_dimension_lines:['Линии, стрелки, выносные, окружности и дуги в исходных пикселях. Для уточнения передай box.',{box,...page}],
  tflex_bind_dimensions:['Сопоставить чтения с опорами и видами. Спорные варианты требуют визуальной проверки.',page],
  tflex_analyze_section:['Оценить штриховку и поперечные границы в продольном разрезе. Поперечные края box по стенкам, axis вдоль оси.',profile,['box','axis']],
  tflex_match_projections:['Сравнить направленные расстояния от одной базы на двух сохранённых видах. Для отражения reverse=true.',{pairs},['pairs']],
  tflex_validate_geometry:['Проверить размерные цепи и ограничения по параметрам сохранённого паспорта.',{rules},['rules']],
  tflex_verify_passport:['Итоговая проверка охвата, привязок, разрезов, проекций и размерных цепей. Повтори pairs, sections и rules. Допуск действует только для этой ревизии в текущем процессе.',{pairs,sections,rules}]
};
specs.tflex_read_and_continue=['Сохрани rows предыдущей пачки и сразу верни следующую. Поля как у tflex_read_batch. Начни без полей пачки.',specs.tflex_read_batch[1]];
export function registerVision(tool,ref){
  const managed=tool('tflex_passport_reading','Чтение нового чертежа с сохранением контекста. next выдаёт пачку. В submit отправь ticket и readings по label_id, пары [label_id, текст] или [label_id, текст, роль]. Можно отправить часть пачки. Старые rows по порядку тоже принимаются. frame возвращает одну вырезку по label_id или row. resume восстанавливает состояние по resume_token. После READING_COMPLETE вызови catalogue, затем assess и commit с draft, затем verify с текущими revision и resume_token. При nominal_recheck перечитай только указанный участок. repair_binding адресно сверяет parameter и принимает binding_ticket с ref один раз. При ZONE_REQUIRED осмотри изображение и вызови zone_submit с ticket, zone_id, outcome, observation, visible. zone_detail для спорного label_id. zone_resolve принимает ticket и text. При DETAIL_TARGET_REQUIRED используй next. После zone_resolve подтверждай подпись вида, название или единицы через confirm_metadata с label_id, metadata_kind и свежим контекстом. Для подписи укажи view_id, отметку operator_confirmed передавай только после явного ответа. После zone_resolve вызови select_reading с drawing_id, source_sha256, revision, question_id, label_id и ref из вопроса и досверки. Выбор не заменяет verify. review_graphics с ticket из coverage сохраняет доказанные стрелки. При числовом конфликте покажи вырезку, дождись явного ответа и передай его в answer_graphics вместе с label_id, question_id, ref, ticket, drawing_id, revision, source_sha256 и operator_confirmed. inventory сохраняет признаки и происхождение величин. review_inventory с drawing_id, source_sha256 и revision проверяет фактические штрихи уже доказанной простой детали и сохраняет происхождение наблюдений. review_thread_geometry проверяет резьбовую выноску и координаты по сохранённому черновику, сохраняет отдельный резьбовой признак только при доказанной геометрии. review_gap с тем же контекстом выдаёт оставшиеся вопросы, answer_gap принимает question_id и choice только после ответа оператора. bind_inventory с evidence_id и feature_id проверяет первичную связь окружности на двух видах. repair_inventory восстанавливает отдельную ссылку на доказанную окружность по evidence_id, drawing_id, revision и source_sha256. repair_claim с claim_id и тем же контекстом сверяет прочитанную надпись с текущим каталогом и опорами. Для спорного размера до оформления геометрии вызови ask_dimension с revision, resume_token, target и candidate_ids, при необходимости view_box. После HUMAN_DIMENSION_REQUIRED покажи user_message человеку и дождись ответа. Только затем answer_dimension с revision, question_id, choice (буква из choices или «По чертежу не определить») либо decision (unknown, value или binding), value и unit для числа, ref только при явном выборе источника.',{
    action:{type:'string',enum:['open','resume','checkpoint','stop','next','submit','submit_readback','frame','catalogue','assess','commit','verify','repair_binding','apply_support','ask_dimension','ask_support','answer_dimension','answer_dimensions','select_reading','coverage','zone_batch','zone_submit','zone_detail','zone_resolve','inventory','review_graphics','answer_graphics','repair_inventory','repair_claim','confirm_metadata','bind_inventory','review_datum','answer_datum','review_inventory','review_gap','answer_gap','review_thread_geometry'],
      description:'checkpoint показывает последнюю сохранённую редакцию, stop фиксирует штатную остановку, resume продолжает тот же паспорт. После READING_RECHECK_REQUIRED передай submit_readback с ticket, drawing_id, source_sha256, revision и readings [label_id, буквальная строка или "?"]. ask_support выдаёт вопросы по сохранённым надписям. Передай drawing_id, source_sha256, revision и candidate_ids. Если известен параметр паспорта, укажи parameter. Покажи отмеченную пару опор, если она есть. Передавай дословный вариант из answer_choices, а для answer_format=literal_or_unknown — надпись со слов человека в choice по question_id с актуальной областью и operator_confirmed только после ответа человека.'},
    support_id:{...str,description:'Для apply_support укажи parameter, drawing_id, source_sha256 и revision. Используй ID из текущего catalogue.'},
    answers:list(obj({question_id:str,choice:{...str,maxLength:64},decision:{...str,enum:['unknown','value','binding']},ref:str,value:num,unit:str,observed_value:num},['question_id']),16,1),
    zone_review_ticket:str,reports:list(obj({zone_id:str,outcome:{type:'string',enum:['read','unreadable','excluded']},observation:str,empty:{type:'boolean'},visible:list(obj({kind:str,box}),32)},['zone_id','outcome','observation','visible']),32),
    zone_id:str,empty:{type:'boolean'},label_id:str,evidence_id:str,claim_id:str,feature_id:str,view_id:str,metadata_kind:{type:'string',enum:['view_caption','sheet_title','sheet_unit']},outcome:{type:'string',enum:['read','unreadable','excluded']},
    visible:list(obj({kind:str,box}),32),entries:list(obj({id:{...str,description:'ID из evidence текущей карты листа.'},
      status:{...str,enum:inventoryStatuses,description:'linked с feature_id при установленной связи, unresolved при сомнении, unsupported для неподдержанного признака, excluded для обоснованно исключённой графики.'},
      reason:{...str,minLength:1,maxLength:inventoryLimits.reason},feature_id:str},['id','status','reason']),inventoryLimits.entries),
    claims:list(obj({id:str,refs:list(str,inventoryLimits.refs),value:num,kind:str,origin:str,formula:str},['id','refs','value','kind','origin']),inventoryLimits.claims),
    revision:{type:'integer',minimum:1},question_id:{type:'string'},include_image:{type:'boolean'},
    choice:{type:'string',maxLength:64},operator_confirmed:{type:'boolean',description:'Передайте true только после явного ответа оператора. Это заявление клиента, а не подтверждение паспорта.'},observed_value:{type:'number',description:'Число, прочитанное оператором на отмеченной опоре. Записывается только как наблюдение.'},decision:{type:'string',enum:['value','binding','unknown']},value:{type:'number'},unit:{type:'string'},
    target:{type:'string',enum:Object.keys(targets)},candidate_ids:{type:'array',items:{type:'string'},maxItems:8},view_box:box,
    drawing_id:{type:'string'},source_sha256:{type:'string'},resume_token:{type:'string'},ticket:{type:'string'},text:str,
    readings:list(list(str,3,2),4),rows:{type:'array',maxItems:4,items:{type:'object',properties:{text:{type:'string'},role:{type:'string'},kind:{type:'string'}}}},row:{type:'integer',minimum:1,maximum:4},observation:{type:'string'},datum:{type:'string'},
    draft:{type:'object'},draft_ticket:{type:'string',description:'Идентификатор черновика из последнего catalogue для assess и commit.'},parameter:{type:'string'},binding_ticket:{type:'string'},ref:{type:'string'},frame:{type:'boolean'},candidate_id:{type:'string'}
  },['action'],false);
  return [managed,...Object.entries(specs).map(([name,[description,props,required=[]]])=>
    tool(name,description,{...ref,...props},['drawing_id','revision',...required],!['tflex_commit_shape','tflex_read_and_continue','tflex_stage_passport','tflex_next_analysis_step','tflex_resolve_analysis_issue','tflex_verify_passport','tflex_fork_passport','tflex_dimension_page','tflex_read_batch','tflex_resolve_service_labels144','tflex_resolve_hole_questions144'].includes(name)))];
}
export const isVision=name=>name==='tflex_passport_reading'||Object.hasOwn(specs,name);
let cached;
const approved=new Map();
export function requireVerified(r){
  if(semantic(r).length)throw Error('INCOMPLETE_SHEET_REVIEW');
  if(r.ocr?.managed_reading?.queue?.length)throw Error('DIMENSION_QUEUE_PENDING');
  if(unresolved(r))throw Error('HUMAN_DIMENSION_UNRESOLVED: '+unresolved(r).parameter);
  if(!r.ocr?.geometry_review)throw Error('PASSPORT_REVIEW_REQUIRED: import legacy evidence with tflex_fork_passport');
  if(approved.get(r.drawing_id)!==r.revision)
    throw Error('PASSPORT_REVIEW_REQUIRED: tflex_verify_passport for current revision');
}
async function source(store,r){
  const key=r.drawing_id+':'+r.source.sha256;
  const dir=store.directory(r.drawing_id);
  const {source_file}=JSON.parse(await readFile(path.join(dir,'sheet.json'),'utf8'));
  if(!/^source\.(?:jpe?g|png)$/i.test(source_file))throw Error('PNG or JPEG required');
  const file=path.join(dir,source_file);
  if(createHash('sha256').update(await readFile(file)).digest('hex')!==r.source.sha256)throw Error('Source changed');
  if(cached?.key!==key)cached={key,src:await decode(file)};
  return cached;
}
async function anchors120(c){
  if(!c.detection&&process.env.TFLEX_STUDY_126){
    c.profile126??={};
    const t=performance.now();
    c.detection=detectLabels(c.src).then(list=>{c.profile126.labels=performance.now()-t;return list});
  }
  c.detection??=detectLabels(c.src);
  return c.detection;
}
async function labels(c){
  if(c.reading120)return c.reading120;
  const list=await anchors120(c),t=performance.now();
  c.reading120=reading120(c.src,list);
  if(c.profile126)c.profile126.focus=performance.now()-t;
  return c.reading120;
}
async function drawing(c){
  const found=await anchors120(c);
  if(enabled117('color')||['layout','combined'].includes(process.env.TFLEX_STUDY_118))c.chroma??=chroma117(c.src,found,['chroma','restore','combined'].includes(process.env.TFLEX_STUDY_123)?30:36);
  if(c.profile126&&!c.drawing){
    const t=performance.now();
    c.drawing=Promise.resolve(graphics(c.chroma?.src??c.src,null,found)).then(g=>{c.profile126.graphics=performance.now()-t;return g});
  }
  c.drawing??=graphics(c.chroma?.src??c.src,null,found);
  return c.drawing;
}
function forTile(r,found,tile){
  if(tile===undefined)return found;
  const plan=tiles(r.source);
  if(!Number.isInteger(tile)||!plan[tile-1])throw Error('Invalid tile');
  return found.filter(l=>plan.findIndex(b=>contains(b,center(l.box)))===tile-1);
}
function pageOf(arr,a,images=false){
  const offset=a.offset??0,limit=a.limit??(images?8:40);
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>(images?8:100))throw Error('Invalid page');
  return {total:arr.length,next_offset:offset+limit<arr.length?offset+limit:null,items:arr.slice(offset,offset+limit)};
}
function linked(r,l){
  return effectiveReadings(r).filter(c=>contains(l.box,center(c.box))&&contains(c.box,center(l.box)));
}
export async function resolveLabels(store,a){
  if(a.readings?.some(t=>'verifiedBox' in t))throw Error('Unsupported reading field');
  if(!a.readings?.some(t=>t.label_id!==undefined))return a;
  const r=await store.get(a.drawing_id);
  if(r.revision!==a.revision)throw Error('Passport revision changed');
  const found=forTile(r,await labels(await source(store,r)),a.tile);
  return {...a,readings:a.readings.map(t=>{
    if(t.label_id===undefined)return t;
    const l=found.find(l=>l.id===t.label_id);
    if(!l||t.bbox_1000!==undefined)throw Error('Use one label_id from this tile or bbox_1000');
    return {...t,verifiedBox:l.box};
  })};
}
export async function runVision(store,name,a,preview,answerCheck=false,reviewNominals=false,compactPrimary=false){
  if(name==='tflex_passport_reading'){
    const before=await readingContext(store,a);
    try{
      const run=(tool,args,review=false)=>{
        const execute=()=>runVision(store,tool,args,preview,a.action==='answer_dimension',review);
        return ['tflex_shape_catalogue','tflex_shape_evidence'].includes(tool)?readWithSingleRetry(execute):execute();
      };
      const result=await managedReading(store,a,{source,labels,drawing,compactPrimary,run});
      const outcome=passportOutcome(result,a.action);
      if(['technical_error','stopped_resumable','source_insufficient'].includes(outcome.state)&&!result.last_confirmed){
        const current=await readingContext(store,a)??before;
        const checkpoint=lastConfirmed(current);
        const interruption_recorded=outcome.state==='technical_error'&&current?
          await recordInterruption(store,current,a.action,outcome.issue?.code??result.status,'technical_error'):false;
        return {fragments:[],...result,...outcome,last_confirmed:checkpoint,interruption_recorded,
          ...(!result.continuation&&{continuation:resumeRequest(checkpoint)})};
      }
      return {fragments:[],...result,...outcome};
    }catch(error){
      const current=await readingContext(store,a);
      return interruptedPassport(store,current??before,a.action,error,before?.revision??a.revision);
    }
  }
  const r=await store.get(a.drawing_id);
  if(r.revision!==a.revision)throw Error('Passport revision changed. Current revision: '+r.revision);
  const base={status:'succeeded',drawing_id:r.drawing_id,revision:r.revision,ready_for_construction:false};
  if(name==='tflex_recover_response'){
    const value=a.phase==='compact'?expand114(a.raw):null;
    if(value)return {...base,action:'validate',value};
    const f=recoverResponse(a.raw,a.phase==='compact'?'initial':a.phase);
    if(enabled114('compact')&&a.phase==='initial'&&f.action==='retry')f.compact_instruction=compactInstruction;
    return {...base,...f};
  }
  if(name==='tflex_verify_passport'){
    approved.delete(r.drawing_id);
    if(!answerCheck&&cachedQuestion(r)&&!a.pairs?.length&&!a.sections?.length&&!a.rules?.length){
      if(cachedQuestion(r).support_review){
        const {src}=await source(store,r);
        const packet=await showSupportQuestions(store,r,src,base,true);
        return {...packet,...passportOutcome(packet,'verify')};
      }
      return {...base,...hold(cachedQuestion(r))};
    }
  }
  if(name==='tflex_review_bindings')return {...base,...draftBindings(r,a.rows)};
  if(name==='tflex_review_rules')return {...base,...checkRules(r,a.rules)};
  if(name==='tflex_review_candidate_plan')return {...base,...examine(r,a)};
  if(name==='tflex_preflight_plan')return {...base,...preflight(a.steps)};
  if(name==='tflex_prepare_parameters')return {...base,...(a.rows===undefined?pageOf(classifyRegions(r.ocr.candidates),a):parameters(r,a.rows,a.retain_conflicts))};
  if(name==='tflex_match_projections'&&!a.pairs?.length)throw Error('Provide at least one projection pair');
  if(name==='tflex_match_projections')return {...base,matches:a.pairs.map(p=>projection(r,p))};
  if(name==='tflex_validate_geometry')return {...base,...geometry(r,a.rules)};
  if(name==='tflex_test_hypotheses')return {...base,solver:await solve(r,a.rules,a.alternatives)};
  const c=await source(store,r);
  if(name==='tflex_find_sheet_unit_regions144'&&checkpoint144())
    return {...base,review_only:true,regions:unitRegions144(c.src),
      instruction:'Проверь целый кадр видимого примечания. Выделение строки само по себе не определяет единицы.'};
  const activeCheckpoint=checkpoint144()&&['tflex_passport_checkpoint144','tflex_read_sheet_unit143','tflex_dimension_page','tflex_resolve_service_labels144','tflex_verify_passport'].includes(name);
  const checkpointDirectory=activeCheckpoint?store.directory(r.drawing_id):null;
  if(checkpointDirectory&&!verifiedUnit143(c,base)){
    restoreUnit143(c,base,c.src,await readUnitCheckpoint144(checkpointDirectory,r));
  }
  if(name==='tflex_passport_checkpoint144'&&checkpointDirectory){
    const unit=verifiedUnit143(c,base);
    return {...base,...await readReadingCheckpoints144(checkpointDirectory,r),...(unit&&{sheet_unit:unit})};
  }
  if(name==='tflex_read_sheet_unit143'&&reading143()){
    const draft=checkpointDirectory?{units143:structuredClone(c.units143)}:c;
    const result=unit143(draft,base,c.src,a,readFirst143());
    if(checkpointDirectory){
      if(result.evidence&&a.literal!==undefined)await saveUnitCheckpoint144(checkpointDirectory,r,result.evidence);
      c.units143=draft.units143;
    }
    const resumed=unitResume143()&&result.status==='SHEET_UNIT_FOR_REVIEW'?resumeUnit143(c.interpretation,base,result.evidence):null;
    return {...base,...result,...resumed};
  }
  if(name==='tflex_chain_readings140'&&enabled140())return {...base,...submitChain140(c,base,a,checkChainValues140)};
  if(name==='tflex_review_pdf_reading'&&enabled136('pdf'))return {...base,...submitPdfReading136(c,base,a)};
  if(name==='tflex_detect_labels'&&a.pdf_box!==undefined){
    if(a.label_ids||a.tile!==undefined||a.rotation!==undefined)throw Error('Use pdf_box alone');
    if(recoverRequests143()&&!hasPdf129(r)){
      const box=valid(a.pdf_box,c.src);
      if(box[2]*box[3]>240000)throw Error('Select a smaller source detail');
      const {label_id,...fragment}=labelCrop(c.src,{box,reading_box120:box,turn120:0});
      return {...base,status:'SOURCE_RASTER_DETAIL',review_only:true,fragments:[{...fragment,purpose:'source_detail'}],
        instruction:'Кадр взят из исходного изображения с увеличением пикселей. Если символ остаётся нечитаемым, запроси более чёткий исходник или оригинальный PDF.'};
    }
    const match=c.interpretation?.revision===r.revision&&Array.isArray(a.pdf_box)?
      c.interpretation.value.dimensions.detail128?.requests?.find(q=>q.source_box_px?.length===4&&
        q.source_box_px.every((v,k)=>v===a.pdf_box[k])):undefined;
    const result=await detailPdf129(r,a.pdf_box,match?.focus_px,c.src,match,match&&enabled135('pdf')?await labels(c):undefined);
    if(enabled136('pdf'))issuePdfReading136(c,base,result);
    return {...base,...result};
  }
  async function projections(){
    const g=await drawing(c);
    const l=c.layers??=layers(c.chroma?.src??c.src,g,await anchors120(c));
    const boxes=['layout','combined'].includes(process.env.TFLEX_STUDY_118)&&c.chroma?.regions;
    const trim118=['trim','combined'].includes(process.env.TFLEX_STUDY_118);
    return c.projectionReport??=viewReport(boxes||trim118?{...l,component_boxes:boxes,trim118,source119:trim118&&c.src}:l,c.chroma?.src??c.src);
  }
  async function sheet(){
    if(c.interpretation?.revision===r.revision)return c.interpretation.value;
    const report=await projections();
    const value=await interpretSheet({src:c.chroma?.src??c.src,g:c.layers,report,labels:await anchors120(c),marks:catalogue(r)});
    if(['guard','conflict'].includes(process.env.TFLEX_STUDY_120)){
      value.dimensions=reviewFrames120(value.dimensions,await labels(c),process.env.TFLEX_STUDY_120==='conflict');
    }
    if(process.env.TFLEX_STUDY_120==='conflict'&&process.env.TFLEX_STUDY_121)
      revise121(c.src,await labels(c),value,['offset','colour','joint','bounded'].includes(process.env.TFLEX_STUDY_121)?'focused':process.env.TFLEX_STUDY_121);
    if(process.env.TFLEX_STUDY_120==='conflict'&&['offset','joint','bounded'].includes(process.env.TFLEX_STUDY_121))
      offset121(c.src,await labels(c),value,process.env.TFLEX_STUDY_121!=='offset');
    if(process.env.TFLEX_STUDY_120==='conflict'&&['colour','joint'].includes(process.env.TFLEX_STUDY_121))
      colourLink121(await labels(c),value);
    if(process.env.TFLEX_STUDY_120==='conflict'&&process.env.TFLEX_STUDY_121==='joint'&&
       process.env.TFLEX_STUDY_122)
      study122(c.src,await labels(c),value,process.env.TFLEX_STUDY_122);
    if(enabled131('raster'))raster131(c.src,value,await labels(c));
    if(['tips','tight','refine','combined'].includes(process.env.TFLEX_STUDY_126))
      value.dimensions.links.push(...tips126(c.src,await labels(c),value,process.env.TFLEX_STUDY_126!=='tips',['refine','combined'].includes(process.env.TFLEX_STUDY_126)));
    if(['rows','combined'].includes(process.env.TFLEX_STUDY_126))
      addRows126(c.src,await labels(c),value,c.layers);
    const experiment128=process.env.TFLEX_STUDY_127==='combined'&&process.env.TFLEX_STUDY_128;
    const mode128=experiment128==='guarded'?'combined':experiment128;
    if(['detect','assign','focus','combined'].includes(mode128))opposing128(c.src,await labels(c),value,mode128);
    if(['late','fine','combined'].includes(mode128))overall128(c.src,await labels(c),value,mode128);
    if(enabled131('gap'))gap131(c.src,value,await labels(c));
    if(enabled131('radial'))radial131(c.src,value,await labels(c));
    if(enabled132('centers'))centers132(c.src,value,await labels(c));
    if(['joint','detail','combined'].includes(mode128))detail128(c.src,await labels(c),value);
    const mode129=experiment128==='guarded'&&process.env.TFLEX_STUDY_129;
    if(['ring','combined'].includes(mode129))tangents129(c.src,value,await labels(c));
    if(value.dimensions.detail128&&hasPdf129(r))value.dimensions.detail128.pdf_detail={
      tool:'tflex_detect_labels',field:'pdf_box',instruction:'Передай source_box_px как pdf_box для повторной отрисовки выбранной страницы PDF.'};
    if(enabled132('detail'))detail132(c.src,value,await labels(c),hasPdf129(r));
    let crops124;
    if(process.env.TFLEX_STUDY_123==='combined'){
      if(['chain','combined','guarded'].includes(process.env.TFLEX_STUDY_124))chain124(value.dimensions);
      if(['focus','combined','guarded'].includes(process.env.TFLEX_STUDY_124))crops124=focus124(c.src,await labels(c),value.dimensions);
    }
    if(['guarded','focus'].includes(experiment128)&&crops124)
      focus128(c.src,await labels(c),value.dimensions,crops124);
    if(['apex','combined'].includes(mode129))refine129(c.src,value.dimensions);
    const mode130=mode129==='combined'&&process.env.TFLEX_STUDY_130;
    if(['contour','combined'].includes(mode130))contour130(c.src,value,await labels(c));
    if(['tips','combined'].includes(mode130))tips130(c.src,value.dimensions);
    const study125=process.env.TFLEX_STUDY_124==='guarded'&&process.env.TFLEX_STUDY_125;
    const budget=study125?{scans:0,skipped:0,ms:0}:null;
    const t0=study125&&performance.now();
    if(['datums','supported','combined'].includes(process.env.TFLEX_STUDY_123))
    {
      const scoped=['scope','tight','refine','combined'].includes(process.env.TFLEX_STUDY_126)?scoped126(value,await labels(c)):new Set();
      const d=value.dimensions;
      const local=scoped.size?{...value,dimensions:{...d,ambiguous:d.ambiguous.filter(id=>!scoped.has(id))}}:value;
      d.datums123=datums123(c.src,local,c.layers,process.env.TFLEX_STUDY_123!=='datums');
      for(const a of d.datums123)if(scoped.has(a.label_id))a.conditional126='ALTERNATE_SHAFT_REVIEW';
    }
    const t1=study125&&performance.now();
    if(value.dimensions.datums123&&['vector','ring','mixed','combined','corner','guarded'].includes(process.env.TFLEX_STUDY_124))
      axis124(c.src,value,c.layers,process.env.TFLEX_STUDY_124,budget);
    if(study125){
      const t2=performance.now();
      supports125(c.src,value,study125);
      if(['local','combined'].includes(process.env.TFLEX_STUDY_127)){
        const groups=local127(value.dimensions);
        if(groups)value.dimensions.local127=groups;
        if(['align','combined'].includes(mode129)){
          const pairings=['align','combined'].includes(mode130)?align130(value):align129(value);
          if(pairings)value.dimensions.alignment129=pairings;
        }
        if(['joint','guarded'].includes(experiment128))joint128(value.dimensions);
      }
      if(process.env.TFLEX_STUDY_126==='combined')recover127(c.src,value,process.env.TFLEX_STUDY_127);
      if(['tight','refine','combined'].includes(process.env.TFLEX_STUDY_126)){
        for(const a of value.dimensions.datums123.filter(a=>a.conditional126)){
          for(const [k,e] of a.evidence.entries())if(e.kind==='edge'){
            a.evidence[k]={kind:'unknown',point_px:e.point_px,source:'conditional_boundary',alternative:e};
            a[k?'to':'from']='unknown';
          }
        }
      }
      if(study125==='external')value.dimensions.external125=external125(c.src,await labels(c),value);
      Object.assign(value.timings_ms,{datums125:t1-t0,axes125:t2-t1,rings125:budget.ms,supports125:performance.now()-t2});
      value.dimensions.search125={scans:budget.scans,skipped:budget.skipped};
    }
    if(enabled131('radial')){
      radialDatums131(value.dimensions);
      radialCrops131(value.dimensions,crops124??=new Map());
    }
    if(enabled132('centers'))centerDatums132(value.dimensions);
    if(enabled133('held'))held133(c.src,value,await labels(c));
    if(enabled134('arrows'))arrows134(c.src,value,await labels(c));
    if(enabled135('arrows'))arrows135(c.src,value,await labels(c));
    if(enabled135('edge'))edge135(c.src,value,await labels(c));
    if(enabled136('walls'))walls136(c.src,value);
    if(enabled136('axes'))axes136(c.src,value);
    if(enabled143('supports')){
      const t=performance.now();
      outerSupports143(c.src,value);
      value.timings_ms.supports143=performance.now()-t;
    }
    c.interpretation={revision:r.revision,value,crops124,review135:enabled135('review')};
    return value;
  }
  if(name==='tflex_check_readings'){
    return {...base,...checkReadings(await sheet(),a.readings,a.draft)};
  }
  async function interpretation(){
    const value=await sheet();
    if(c.interpretation.publicSheet)return c.interpretation.publicSheet;
    const {roles,material,dimensions,hypotheses,sheet:reading}=value;
    const timings_ms={...value.timings_ms,...(c.profile126&&{profile126:c.profile126})};
    let t=performance.now();
    const brief=firstBrief(value);
    timings_ms.brief=performance.now()-t;t=performance.now();
    // Promotion affects the follow-up queue only. Keep the original first reading set.
    const released=dimensions.held133?.released.map(x=>x.label_id)??[];
    const initial=raw=>released.length?{...raw,dimensions:{...dimensions,ambiguous:[...dimensions.ambiguous,...released]}}:raw;
    const anchors=anchorBrief(initial(value));
    timings_ms.anchors=performance.now()-t;t=performance.now();
    let axial=axialEvidence({src:c.chroma?.src??c.src,g:c.layers,report:value.report,reading:value});
    if(!axial.hypotheses.length&&!roles.layout){
      const start=performance.now();
      axial=axialFallback(c.chroma?.src??c.src);
      timings_ms.axial_fallback=performance.now()-start;
    }
    timings_ms.axial=performance.now()-t;
    const data={roles,material,dimensions,hypotheses,families:reading.families,
      brief,anchors,axial,
      warnings:reading.warnings,timings_ms,units:'source_px',next:'tflex_assess_shape'};
    if(enabled143('bores')){
      const t=performance.now();
      data.bores143=steppedBores143(c.src,value,c.layers);
      timings_ms.bores143=performance.now()-t;
    }
    if(enabled143('features')){
      const t=performance.now();
      data.raised_features143=associateRaisedFeatures143(c.src,value);
      timings_ms.features143=performance.now()-t;
    }
    if(dimensions.frame_review?.length)data.warnings=[...reading.warnings,'VERIFY_TOLERANCE_FRAME_BEFORE_SCALING'];
    if(enabled117('budget')||['budget','combined'].includes(process.env.TFLEX_STUDY_118))data.budget117=(await drawing(c)).budget117;
    if(value.report.recovery119)data.recovery119=value.report.recovery119;
    if(value.report.parallel118){
      data.parallel118=value.report.parallel118;
      if(['captions','combined'].includes(process.env.TFLEX_STUDY_119))
        data.captions119=captions119(value.report,await anchors120(c));
    }
    if(value.report.views.some(v=>v.trim118))data.trim118=true;
    if(value.report.views.some(v=>v.registration118))data.registration118={review_only:true,source:'colour_components'};
    if(c.chroma)data.chroma117=c.chroma.evidence;
    if(enabled117('nominals'))data.nominal_prompt117=nominalPrompt117(data,c.src);
    if(enabled117('pad'))data.pad_brief117='После единственной заготовки допускается цилиндрическая бобышка ["pad",D,x,y,высота,"max"] от верхней плоскости основания либо "min" от нижней. Высота без толщины основания. Не применяй turn как вторую заготовку. Для отверстий по углам прямоугольника запиши отдельные hole, pattern только по окружности. Неподдерживаемые рёбра оставь в unresolved.';
    data.reading_tasks=readingTasks(initial(data),readFirst143());
    data.turn_brief=turnBrief(data);
    if(enabled114('scale')){
      const hint=scaleBrief114(data);
      if(hint)data.turn_brief=(data.turn_brief||axial.text||'')+' '+hint;
    }
    if(rail115(data)){
      if(enabled115('calibrate'))data.anchor_prompt115=anchorPrompt115;
      if(enabled115('bands'))data.band_count115=bands115(data,c.src).tasks.length;
    }
    if(enabled116('coverage'))data.coverage116=coverage116(data,c.src);
    if(enabled116('grid'))data.grid_brief116=gridBrief(data,c.src);
    for(const hint of [data.coverage116?.advice,data.grid_brief116])if(hint)data.brief+=' '+hint;
    if(c.interpretation.value===value)c.interpretation.publicSheet=data;
    return data;
  }
  if(name==='tflex_profile_bands'){
    const ctx=await interpretation(),result=bands115(ctx,c.src,!a.answers);
    if(!a.answers)return {...base,...result};
    const merged=join115(ctx,result.tasks,a.answers);
    return {...base,...merged};
  }
  if(name==='tflex_dimension_page'&&enabled132('queue')){
    const ctx=await interpretation(),found=await labels(c);
    const state=c.interpretation;
    if(a.correct_label!==undefined&&(!enabled134('correction')||a.context_label!==undefined))throw Error('CORRECTION_NOT_ALLOWED');
    if(a.context_label!==undefined){
      if(!enabled133('held')||a.answers!==undefined||a.page_id!==undefined||a.retry_label!==undefined||
       !queue132(ctx).pages.some(p=>p.page===a.page&&p.mode==='held'&&p.label_ids.includes(a.context_label)))throw Error('INVALID_CONTEXT');
      return {...base,review_only:true,fragments:[context133(c.src,ctx,a.context_label)]};
    }
    if(a.retry_label!==undefined&&!enabled133('readings'))throw Error('RETRY_DISABLED');
    const handle=a.correct_label!==undefined?correction134:enabled133('readings')?dimension133:page132;
    const checkLiteral=reading143()?row=>verifyLiteral143(row,verifiedUnit143(c,base),unitResume143()&&a.correct_label===undefined,readFirst143()):undefined;
    const queue=queue132(ctx);
    if(recoverRequests143()&&a.answers===undefined&&a.page_id===undefined&&a.retry_label===undefined&&
      a.correct_label===undefined&&a.context_label===undefined&&!queue.pages.some(page=>page.page===a.page)){
      const {groups,...available}=queue;
      return {...base,...available,status:'SELECT_DIMENSION_PAGE',requested_page:a.page,fragments:[]};
    }
    if(readFirst143()&&a.correct_label===undefined)queue.literal_instruction143=
      'Запиши каждую прочитанную надпись сейчас с её literal и frame_id. Если суффикса нет и общие единицы ещё не подтверждены, передай unit=unknown. MCP сохранит буквальное чтение без пересчёта. Одно уточнение об единицах после чтения заменяет повтор кадров.';
    const durable=checkpoint144()&&a.answers!==undefined;
    const working=durable?{...state,observations133:structuredClone(state.observations133),
      receipts132:structuredClone(state.receipts132)}:state;
    const result=handle(working,base,queue,a,id=>{
      const l=found.find(x=>x.id===id);
      if(!l)throw Error('UNKNOWN_LABEL');
      const crop=state.crops124?.get(id);
      return readingCrop143(c.src,crop?{...l,reading_box120:crop}:l);
    },checkLiteral);
    const checkpoint=durable&&result.observations133?saveReadingCheckpoint144(store.directory(r.drawing_id),r,result):null;
    if(durable)Object.assign(state,{observations133:working.observations133,receipts132:working.receipts132});
    return {...base,...result,...(checkpoint?{reading_checkpoint144:checkpoint}:{})};
  }
  if(name==='tflex_interpret_sheet'){
    const result=await interpretation();
    const native=['caption','combined'].includes(process.env.TFLEX_STUDY_123)?caption123(c.src,result):{};
    const beforeCaption138=performance.now();
    const extra=enabled138()?caption138(c.src,result,native,await labels(c),findCaptionRegions138):native;
    if(enabled138())extra.timings_ms={...result.timings_ms,caption138:performance.now()-beforeCaption138};
    if(['questions','combined'].includes(process.env.TFLEX_STUDY_125))conflict125(c.src,result,extra);
    if(enabled137()&&(a.caption_view137!==undefined||a.caption_id137!==undefined)){
      if(a.caption_view137===undefined||a.caption_answers!==undefined||a.caption_confirm137!==undefined||
        a.local_answers!==undefined||a.review_scope!==undefined||a.local_view136!==undefined||a.local_offset136!==undefined||a.chain_view140!==undefined||a.unit_box140!==undefined)
        throw Error('Request the caption context separately from review answers');
      const focused=caption137(c.src,captionSheet138({...base,...result,...extra},extra.caption138?.views),{view_id:a.caption_view137,caption_id:a.caption_id137});
      const question=focused.caption137.questions.find(q=>q.view_id===a.caption_view137);
      const eligible=question.candidates.filter(q=>q.frame_id);
      const overview=focused.fragments.find(f=>f.purpose==='caption_context137');
      if(overview&&eligible.length===1&&question.candidates.length===1)
        issueCaptionContext137(c,base,overview,a.caption_view137,eligible[0].caption_id);
      return {...base,...focused};
    }
    if(enabled140()&&a.unit_box140!==undefined&&a.chain_view140===undefined)throw Error('Select the chain view before requesting its units');
    if(enabled140()&&a.chain_view140!==undefined&&(a.local_view136!==undefined||a.local_offset136!==undefined||a.local_answers!==undefined))
      throw Error('Request the chain frames separately from local readings');
    if(a.caption_answers!==undefined){
      const evidence=captionAnswers124(extra.caption_review123?.requests??[],a.caption_answers);
      if(extra.caption138&&!a.caption_confirm137?.length){
        const recovered=new Set(extra.caption138.candidates.map(c=>c.caption_id));
        evidence.accepted=evidence.accepted.filter(q=>{
          if(!recovered.has(q.caption_id))return true;
          evidence.pending.push({...q,reason:'CHECK_RECOVERED_CAPTION'});
          return false;
        });
      }
      extra.caption_evidence124=evidence;
    }
    if(enabled136('views')&&(a.local_view136!==undefined||a.local_offset136!==undefined)){
      if(a.local_view136===undefined||a.caption_answers!==undefined||a.local_answers!==undefined||a.review_scope!==undefined)
        throw Error('Request local view separately from review answers');
      const found=await labels(c);
      const sheet=views132(c.src,local131(c.src,{...result,...extra},found),found);
      return {...base,...views136(c.src,sheet,found,{view_id:a.local_view136,offset:a.local_offset136})};
    }
    if(enabled137()&&a.caption_confirm137!==undefined&&
       (!a.caption_answers?.length||a.local_answers!==undefined||a.review_scope!=='partial'))
      throw Error('Confirm caption context in a separate partial review');
    const reviewed=enabled135('review')?caption135(extra,a.review_scope??'full',a.caption_answers,a.local_answers):undefined;
    if(extra.caption_evidence124&&['local','combined'].includes(process.env.TFLEX_STUDY_125))
      extra.local_tasks125=localTasks125(result,extra.caption_evidence124);
    if(a.local_answers!==undefined)
      extra.local_review126=checkLocal126(extra.local_tasks125,a.local_answers);
    if(extra.local_review126&&result.dimensions.local127&&['local','combined','guarded'].includes(process.env.TFLEX_STUDY_128))
      extra.local_review128=reconcile128(result.dimensions.local127,extra.local_review126);
    if(extra.local_review126&&result.dimensions.alignment129)
      extra.local_review129=(result.dimensions.alignment129.pairs[0]?.descending?compare130:compare129)(
        result.dimensions.alignment129,extra.local_review126);
    if(enabled132('queue')){
      const {groups,...summary}=queue132(result);
      if(enabled133('held'))summary.instruction+=' Для спорной надписи укажи page и context_label с её label_id, чтобы получить общий вид с отметками.';
      if(enabled134('correction'))summary.instruction+=' При числовом конфликте запроси новый фрагмент через page и correct_label.';
      extra.queue132=summary;
    }
    if(enabled131('local')){
      const sheet=local131(c.src,{...base,...result,...extra},await labels(c));
      const checked=enabled132('views')?views132(c.src,sheet,await labels(c)):sheet;
      if(enabled133('readings'))checked.observations133=enabled137()&&a.caption_confirm137!==undefined?
        summary133(c.interpretation,base):(enabled134('correction')?local134:local133)(c.interpretation,base,checked,reviewed);
      if(enabled136('views'))Object.assign(checked,views136(c.src,checked,await labels(c)));
      if(enabled137()){
        checked.caption137=caption137(c.src,captionSheet138(checked,extra.caption138?.views)).caption137;
        if(enabled139()){
          const labels139=await labels(c);
          const started=performance.now();
          const candidate=chains139(c.src,checked,c,base,a.caption_confirm137,{
            monochrome:(src,sheet)=>witnessChains139(src,sheet,labels139),
            colour:(src,sheet)=>colorChains139(src,sheet,labels139),
            registration:registerChain139
          });
          if(candidate)checked.chains139=candidate;
          checked.timings_ms={...checked.timings_ms,chains139:performance.now()-started};
        }
        if(enabled140()&&a.chain_view140!==undefined)
          return {...base,...issueChain140(c.src,checked,c,base,await labels(c),a)};
        return transfer137(checked,c,base,a.caption_confirm137,roleGeometry137);
      }
      return checked;
    }
    return {...base,...result,...extra};
  }
  if(name==='tflex_bind_readings'||name==='tflex_review_features'){
    const ctx=await interpretation(),bound=bindReadings(ctx.reading_tasks,a.answers??[]);
    if(enabled133('readings')){
      const draft=initial133(c.interpretation,base,queue132(ctx),bound.accepted);
      const blocked=new Set(draft.items.filter(l=>l.status!=='REVIEW').map(l=>l.label_id));
      if(bound.accepted.some(r=>blocked.has(r.label_id))){
        bound.rejected.push(...bound.accepted.filter(r=>blocked.has(r.label_id)).map(r=>({label_id:r.label_id,code:'CHECK_OBSERVATIONS'})));
        bound.accepted=bound.accepted.filter(r=>!blocked.has(r.label_id));
        bound.advice='Сверь с предыдущими наблюдениями до переноса в паспорт.';
      }
      bound.observations133=draft;
    }
    const linked=enabled113('links')&&bound.accepted.length?link113(ctx,bound.accepted,c.src):null;
    if(name==='tflex_bind_readings')return {...base,...bound,...linked};
    const patch=enabled113('pattern')?pattern113(ctx,a.draft,linked?.links??[]):null;
    let next=patch?.changed?patch.plan:a.draft;
    const steps=[];
    const run=(key,fn)=>{
      if(!enabled114(key))return;
      const v=fn();
      if(v.changed)next=v.plan;
      if(v.evidence||v.changed)steps.push({key,changed:v.changed,evidence:v.evidence});
    };
    if(enabled116('contour'))run('contour',()=>contourRecovery(ctx,next,linked?.links??[],c.src));
    run('datum',()=>datum114(ctx,next));
    run('cuts',()=>cuts114(ctx,next,linked?.links??[],c.src));
    run('scale',()=>scale114(ctx,next,linked?.links??[]));
    if(enabled115('groups'))run('groups',()=>groups115(ctx,next,linked?.links??[],c.src));
    if(enabled116('grid'))run('grid',()=>gridRecovery(ctx,next,linked?.links??[],c.src));
    if(enabled115('depth'))run('depth',()=>depth115(ctx,next,linked?.links??[],c.src));
    if(enabled115('relief'))run('relief',()=>relief115(ctx,next,linked?.links??[],c.src));
    if(enabled116('local'))run('local',()=>localSection116(ctx,next,linked?.links??[],c.src));
    const changed=!!patch?.changed||steps.some(x=>x.changed);
    const audit=reviewFeatures(ctx,next);
    if(enabled117('schema')){
      const problem=checkReplacement117(next,a.previous);
      if(problem){
        audit.blocked=true;
        audit.blockers.push(problem.code);
        audit.reject_replacement=!!a.previous;
        audit.advice+=' '+problem.advice;
      }
    }
    const calibration=enabled115('calibrate')&&calibrate115(ctx,next,a.profile_anchors);
    if(calibration){
      steps.push({key:'calibrate',changed:false,evidence:calibration});
      if(calibration.blocked){audit.blocked=true;audit.blockers.push(calibration.code);}
    }
    if(enabled113('preserve')){
      for(const step of steps)if(!step.changed&&step.evidence?.advice)audit.advice+=' '+step.evidence.advice;
      const previous=a.previous??(changed?a.draft:null);
      if(previous){
        const lost=lost113(previous.ops,next.ops,reviewFeatures(ctx,previous));
        if(lost.length){
          audit.blocked=true;
          audit.blockers.push('SUPPORTED_FEATURE_LOST');
          audit.advice+=' Восстанови подтверждённые операции '+lost.join(', ')+'.';
        }
      }
    }
    if(enabled116('patch')&&!a.previous){
      const task=repairTask116(next,audit);
      if(task&&!a.repair_answer)audit.repair_task116=task;
      if(a.repair_answer){
        const draft=repair116(next,task,a.repair_answer);
        if(draft){
          const checked=await runVision(store,name,{...a,draft,previous:next,repair_answer:undefined},preview);
          if(!checked.blocked&&!checked.proposed)return {...checked,proposed:draft,patched:true,steps114:steps};
        }
        audit.repair_rejected=true;
      }
    }
    return {...base,...audit,steps114:steps,pattern:patch?.evidence,...(changed&&!audit.blocked&&{proposed:next})};
  }
  if(name==='tflex_recheck_view'){
    const normalized=normalizePoints(a.draft);
    return {...base,...recheckView(c.src,(await sheet()).report,a.axis,a.view_id),point_issues:pointIssues(normalized),
      ...(JSON.stringify(normalized)!==JSON.stringify(a.draft)&&{normalized_draft:normalized})};
  }
  if(['tflex_assess_shape','tflex_reconstruct_geometry'].includes(name)&&a.draft){
    const normalized=normalizePoints(a.draft);
    if(JSON.stringify(normalized)!==JSON.stringify(a.draft)){
      a={...a,draft:normalized};
      base.normalized_draft=normalized;
    }
  }
  if(name==='tflex_reconstruct_geometry'){
    const started=performance.now(),timings=a.include_timings===true?{}:undefined;
    const context=await interpretation();
    const audit=reviewFeatures(context,a.draft);
    const recovery=a.recover_blocked===true&&recoverable114(a.draft,audit);
    if(audit.blocked&&!recovery)return {...base,status:'failed',feature_review:audit,error:{code:'FEATURE_CONFLICT'}};
    const elapsed=()=>timings?{timings_ms:{...timings,tool_total:performance.now()-started}}:{};
    const g=await drawing(c);
    if(timings)timings.drawing=performance.now()-started;
    const current=shapeDraft(r,g,a.draft);
    const projectionStart=performance.now();
    if(timings)timings.draft=projectionStart-started-timings.drawing;
    const reading=await sheet(),report=reading.report;
    if(timings)timings.projections=performance.now()-projectionStart;
    const marks=catalogue(r);
    const linked={...r,body:current.body};
    const graph=marks.length&&orthos(linked).length?dimensionGraph(linked,c.src,g):null;
    const locks=operationLocks(current);
    const result=await reconstruct(c.src,c.layers,report,a.draft,a.px_per_mm,marks,{graph,locks,timings,reading,nominal_answer:enabled117('nominals')?a.nominal_answer:undefined});
    for(const item of result.candidates)item.variant_id=variantId(r,item);
    reviewVariants(context,result);
    if(recovery)guardRescue114(result,a.draft,audit);
    if(enabled114('cuts')&&a.preserve_channels===true){
      for(const item of result.candidates){
        if(item.origin==='draft'||item.guard.blocked)continue;
        const diff=retention114(a.draft.ops,item.ops);
        if(diff.risk){
          item.guard.blocked=true;
          item.guard.reasons.push('PROJECTED_CHANNELS_CHANGED');
        }
      }
    }
    result.comparison=compareSheet(result);
    const t113=performance.now();
    select113(result);
    if(timings)timings.selection113=performance.now()-t113;
    result.summary.review_only=result.candidates.filter(c=>!c.guard.blocked&&c.guard.review_only).map(c=>[c.origin,c.guard.warnings]);
    const proposal=id=>{
      const draft=selectedDraft(r,a.draft,result,id);
      if(result.candidates.find(c=>c.variant_id===id).origin!=='draft')keepBindings(a.draft,draft,locks);
      const assessment=shapeDraft(r,g,draft);
      const rechecked=operationLocks(assessment);
      if(locks.some(l=>!rechecked.some(t=>t.op===l.op&&t.ref===l.ref)))throw Error('CONFIRMED_BINDING_LOST');
      return {draft,assessment};
    };
    const preferred=result.candidates.find(t=>t.origin===result.recommended_origin&&!t.guard?.blocked&&!t.guard?.review_only&&result.comparison.variant_ids.includes(t.variant_id));
    if(preferred){
      const {draft:proposed}=proposal(preferred.variant_id);
      result.repair={status:'review',variant_id:preferred.variant_id,proposed,changes:changeReview(a.draft,proposed)};
    }else result.repair={status:'keep_draft'};
    if(a.variant_id!==undefined){
      if(recovery&&!result.comparison.variant_ids.includes(a.variant_id))throw Error("VARIANT_BLOCKED");
      const {draft:proposed,assessment}=proposal(a.variant_id);
      const guard=result.candidates.find(t=>t.variant_id===a.variant_id).guard;
      return {...base,variant_id:a.variant_id,guard,nominal117:result.candidates.find(c=>c.variant_id===a.variant_id).nominal117,engineering:result.candidates.find(c=>c.variant_id===a.variant_id).engineering,proposed,changes:changeReview(a.draft,proposed),plan:assessment.plan,operation_audit:assessment.operation_audit,...elapsed(),
        scope:'Только проверка. Не переноси старые привязки на новые операции. Перепроверь все размеры и обработку.'};
    }
    return {...base,...result,...elapsed()};
  }
  if(name==='tflex_projection_hypotheses'){
    if(a.px_per_mm!==undefined&&a.size_mm===undefined)throw Error('Provide size_mm for scale comparison');
    const {report}=await sheet();
    const {status:projection_status,...details}=report;
    return {...base,...details,projection_status,...(a.size_mm!==undefined&&{comparison:checkProportions(report,a.size_mm,a.px_per_mm)})};
  }
  const geometryPreview=name==='tflex_shape_evidence'&&(a.draft===undefined||
    a.draft&&typeof a.draft==='object'&&!Array.isArray(a.draft)&&!Object.keys(a.draft).length);
  if(name==='tflex_shape_catalogue'||geometryPreview){
    const items=catalogue(r),geometry=await drawing(c);
    const support_marks=items.filter(item=>item.field==='value'&&['linear','diameter','radius'].includes(item.kind));
    const analysis=geometryPreview||support_marks.length?await sheet():null;
    const views=analysis?supportViews(analysis.report.views,geometry.views):new Map();
    const support_options=analysis?supportOptions(r,analysis,views):[];
    const offered=new Set(support_options.map(option=>option.ref));
    const evidence={support_options,support_missing:support_marks.filter(item=>!offered.has(item.ref)).slice(0,48)
      .map(({ref,box})=>({ref,box,reason:'SUPPORT_NOT_ESTABLISHED'})),
     view_candidates:(analysis?.roles.views??[]).filter(view=>view.axes&&views.has(view.id))
      .map(({id,role,axes,shared})=>({id:views.get(id),projection_view_id:id,role,axes,
       shared:shared.filter(pair=>views.has(pair.with)).map(pair=>({...pair,with:views.get(pair.with)}))}))};
    if(geometryPreview){
      const byView=new Map(geometry.views.map(view=>[view.id,view]));
      const scopedViews=evidence.view_candidates.map(view=>({...view,box:byView.get(view.id)?.box}));
      const bases=datums123(c.src,analysis,c.layers).filter(pair=>views.has(pair.view_id));
      const datum_candidates=support_options.flatMap(option=>{
        const same=bases.filter(pair=>pair.view_id===option.projection_view_id&&
          JSON.stringify(pair.evidence.map(end=>end.point_px))===JSON.stringify(option.anchors_px));
        return same.length===1?[{ref:option.ref,support_id:option.id,view_id:option.view_id,axis:option.axis,
          status:'review',endpoints:same[0].evidence}]:[];
      });
      const fragments=a.include_datum_views?geometry.views.slice(0,4)
        .map(view=>({purpose:'geometry_view',view_id:view.id,...coverageWindow(c.src,view.box)})):[];
      const continuation=review(r).pending.length?readingRequest({action:'next'}):nextGeometryStep(r,items,evidence);
      return {...base,status:'GEOMETRY_PREVIEW',...evidence,view_candidates:scopedViews,views:geometry.views,continuation,
        ...passportOutcome({continuation},'shape_evidence'),datum_candidates,fragments,
        scope:'Виды, оси и опоры являются кандидатами. Проверяй обе опоры на исходнике. Размеры в пикселях не задают номинал.'};
    }
    if(a.support_only===true)return {...base,...evidence,views:geometry.views};
    const reading_conflicts=items.length&&r.ocr.candidates.length<=500?catalogueOffsetConflicts(r,c.src,geometry,items):[];
    return {...base,items,thread_sources:threadSources(r),views:geometry.views,...evidence,
      ...(reading_conflicts.length&&{reading_conflicts,
        fragments:reading_conflicts.map(q=>({purpose:'offset_reading_review',ref:q.ref,...coverageWindow(c.src,q.crop)}))})};
  }
  if(['tflex_shape_evidence','tflex_assess_shape','tflex_commit_shape'].includes(name)
    &&a.draft?.size_mm&&typeof a.draft.size_mm==='object'&&!Array.isArray(a.draft.size_mm)){
    base.normalized_size_mm=namedDimensions(a.draft.size_mm);
    a={...a,draft:{...a.draft,size_mm:base.normalized_size_mm}};
  }
  let draftSupports=[];
  if(['tflex_shape_evidence','tflex_assess_shape','tflex_commit_shape'].includes(name)&&
     Array.isArray(a.draft?.evidence)&&a.draft.evidence.some(row=>row&&Object.hasOwn(row,'support_id'))){
    const analysis=await sheet();
    const views=supportViews(analysis.report.views,(await drawing(c)).views);
    draftSupports=supportOptions(r,analysis,views);
    validateSupportSelections(a.draft.evidence,draftSupports);
  }
  if(name==='tflex_shape_evidence'){
    const g=await drawing(c);
    const sourceViews=operatorSourceViews(r,c.src,g,a.draft);
    const checked=reviewEvidence(r,c.src,g,a.draft,shapeDraft(r,g,a.draft,undefined,draftSupports,sourceViews),a.reading,a.offset,a.limit,a.include_datum_views);
    const first=checked.items[0];
    const continuation=first?{stop:'DRAFT_BINDING_REVIEW_REQUIRED',parameter:first.parameter,candidates:first.candidates,
      question:'Уточни обе опоры параметра на исходном виде или оставь его спорным.'}:checked.issues.length?
      {stop:'DRAFT_EVIDENCE_CONFLICT',issue:checked.issues[0]}:r.ocr?.managed_reading?
      readingRequest({action:'assess',draft_ticket:draftTicket(r)},['draft']):undefined;
    return {...base,...checked,...(continuation&&{continuation}),...passportOutcome({continuation},'shape_evidence')};
  }
  if(name==='tflex_assess_shape'||name==='tflex_commit_shape'){
    let sleeve;
    if(checkpoint144()&&a.draft?.reviewed_sleeve144===true){
      const g=await drawing(c);
      const provisional=shapeDraft(r,g,a.draft,undefined,draftSupports);
      const geometryRecord={...r,body:provisional.body};
      const graph=dimensionGraph(geometryRecord,c.src,g);
      sleeve=steppedSleeve144(a.draft,g,graph,catalogue(r),provisional.body.passport.views,c.src);
      if(!sleeve||sleeve.axial_line.axis!=='y'||a.draft.ops.length!==1||
        JSON.stringify(a.draft.ops[0][1])!==JSON.stringify(sleeveStations144(sleeve))||
        JSON.stringify(a.draft.pairs)!==JSON.stringify([sleeve.projection])){
        throw Error('SLEEVE_SUPPORT_NOT_CONFIRMED');
      }
    }
    const auditDraft=sleeve?{...a.draft,ops:[['turn',sleeveStations144(sleeve,true)]]}:a.draft;
    const audit=reviewFeatures(await interpretation(),auditDraft,name==='tflex_commit_shape');
    const structural=enabled117('schema')&&checkReplacement117(a.draft);
    if(structural){
      audit.blocked=true;audit.blockers.push(structural.code);audit.advice+=' '+structural.advice;
      return {...base,status:'failed',feature_review:audit,can_recover:false,error:{code:'FEATURE_CONFLICT'}};
    }
    const cal=enabled115('calibrate')&&calibrate115(await interpretation(),a.draft,a.profile_anchors);
    if(cal?.blocked){audit.blocked=true;audit.blockers.push(cal.code);audit.advice+=' '+cal.advice;}
    if(audit.blocked)return {...base,status:'failed',feature_review:audit,can_recover:name==='tflex_assess_shape'&&recoverable114(a.draft,audit),error:{code:'FEATURE_CONFLICT'}};
    base.feature_review=audit;
    const g=await drawing(c),sourceViews=operatorSourceViews(r,c.src,g,a.draft);
    const draft=shapeDraft(r,g,a.draft,sleeve?.projection,draftSupports,sourceViews);
    const projection_review=checkProportions((await sheet()).report,a.draft.size_mm);
    if(name==='tflex_assess_shape')return {...base,plan:draft.plan,links:draft.links,problems:draft.problems,selected_supports:draft.selected_supports,source_view_proofs:draft.source_view_proofs,operation_audit:draft.operation_audit,
      projection_review};
    if(r.body.features.length)throw Error('Use tflex_resolve_analysis_issue to preserve existing features');
    const session=r.ocr.managed_reading;
    const readingSession=session&&draft.selected_supports.length?{...session,support_applications:[...(session.support_applications??[]),
      ...draft.selected_supports.map(proof=>({...proof,revision:r.revision,source_sha256:r.source.sha256}))]}:undefined;
    const saved=await store.save({...draft.body,drawing_id:r.drawing_id,expected_revision:r.revision},undefined,{readingSession});
    return {...base,revision:saved.revision,...draft,projection_review,next:'tflex_next_analysis_step'};
  }
  if(name==='tflex_read_and_continue'){
    let record=r;
    if(a.rows!==undefined||a.batch_id!==undefined){
      const saved=await batch(store,r,c.src,await labels(c),a);
      if(saved.retry)return saved;
      record={drawing_id:r.drawing_id,revision:saved.revision};
    }
    const next=await runVision(store,'tflex_next_analysis_step',{drawing_id:r.drawing_id,revision:record.revision});
    if(next.batch_id)return {...next,next:'tflex_read_and_continue',instruction:'Повтори tflex_read_and_continue. Скопируй drawing_id, revision, tile, limit, offset и batch_id из этого ответа. Добавь observation и rows по порядку вырезок, для пустой пачки rows=[].'};
    if(next.next==='tflex_prepare_parameters')return {...base,revision:record.revision,fragments:[],next:'tflex_shape_catalogue',
      pending:next.pending,questions:next.questions,issues:next.issues,provisional_views:next.provisional_views,
      anchors:next.anchors,scales:next.scales,supports:next.supports,
      instruction:'Вызови tflex_shape_catalogue с drawing_id и revision из этого ответа. Проверь предполагаемые опоры, масштаб и связи по видам чертежа.'};
    return next;
  }
  if(name==='tflex_stage_passport'){
    if(r.body.passport.engineering)throw Error('Use tflex_resolve_analysis_issue for a compiled passport');
    const draft=stage(r,await drawing(c),a.draft);
    if(!draft.body)return {...base,...draft};
    const saved=await store.save({...draft.body,drawing_id:r.drawing_id,expected_revision:r.revision});
    return {...base,...draft,saved:true,revision:saved.revision,next:'tflex_resolve_analysis_issue'};
  }
  if(name==='tflex_compare_cad_views'){
    const result=await compareNative(c.src,await labels(c),orthos(r).length?orthos(r):(await drawing(c)).views,a,preview);
    if((await store.get(r.drawing_id)).revision!==r.revision)throw Error('Passport revision changed');
    return {...base,...result};
  }
  if(name==='tflex_fork_passport'){
    const {source_file}=JSON.parse(await readFile(path.join(store.directory(r.drawing_id),'sheet.json'),'utf8'));
    if(!/^source\.(png|jpe?g)$/i.test(source_file))throw Error('Invalid sheet');
    const copy=await store.save({image_path:path.join(store.directory(r.drawing_id),source_file),
      candidate_ids:r.ocr.candidates.map(c=>c.id),features:[],passport:{views:r.body.passport.views,steps:[],gaps:[]}},
      {...r.ocr,geometry_review:true,forked_from:{drawing_id:r.drawing_id,revision:r.revision}});
    if(copy.source.sha256!==r.source.sha256)throw Error('Source changed during fork');
    return {...base,drawing_id:copy.drawing_id,revision:copy.revision,readings:copy.ocr.candidates.length};
  }
  if(name==='tflex_section_contours')return {...base,...await contours(c.src,a)};
  const graph=async()=>dimensionGraph(r,c.src,await drawing(c));
  if(Object.hasOwn(analysisTools,name))return analyze({name,a,base,r,c,g:await drawing(c),found:await labels(c),graph,store,run:runVision,approved:approved.get(r.drawing_id)===r.revision});
  if(name==='tflex_suggest_projections'){
    const analysis=await graph();
    return {...base,scales:analysis.scales,...pageOf(autoProjection(analysis,await drawing(c),orthos(r)),a)};
  }
  if(name==='tflex_dimension_graph'){
    const {edges,relations,...summary}=await graph();
    const slice=pageOf(edges,a);
    return {...base,...summary,...slice,relations:relations.filter(t=>slice.items.some(e=>t.ids[0]===e.id))};
  }
  if(name==='tflex_analyze_section')return {...base,...section(c.src,a)};
  const found=await labels(c);
  if(name==='tflex_resolve_hole_questions144'&&checkpoint144()){
    if(!Array.isArray(a.answers)||!a.answers.length||a.answers.length>8||
       a.answers.some(row=>!row||!Number.isSafeInteger(row.gap)||row.gap<1||
        !['centre','walls'].includes(row.kind)||typeof row.confirmed!=='boolean')||
       new Set(a.answers.map(row=>row.gap)).size!==a.answers.length)throw Error('Invalid hole review');
    const original=r.body.passport;
    if(!original.engineering)return {...base,resolved:[]};
    let ops;
    try{ops=original.steps.map(step=>JSON.parse(step.operation));}
    catch{return {...base,resolved:[]};}
    if(ops.length!==2||ops[0]?.[0]!=='block'||ops[1]?.[0]!=='hole')return {...base,resolved:[]};
    const marks=catalogue(r);
    const proof=holeDatum144({ops,size_mm:original.engineering.size_mm},await graph(),await drawing(c),marks,original.views,c.src);
    const passport=closeBoreQuestions144(r,compiledPlan(r),proof,marks,a.answers);
    if(!passport)return {...base,resolved:[]};
    const saved=await store.save({...r.body,passport,drawing_id:r.drawing_id,expected_revision:r.revision});
    return {...base,revision:saved.revision,resolved:passport.engineering.resolved_hole_questions};
  }
  if(name==='tflex_resolve_service_labels144'&&checkpointDirectory){
    const rows=a.rows;
    if(!Array.isArray(rows)||!rows.length||rows.length>24||new Set(rows.map(row=>row?.candidate_id)).size!==rows.length){
      throw Error('Specify 1 to 24 distinct candidate IDs');
    }
    const note=verifiedUnit143(c,base);
    const analysis=await graph();
    const g=await drawing(c),marks=catalogue(r);
    const ring=committedRingArray144(r,g,marks,analysis);
    const sleeve=committedSleeve144(r,g,analysis,marks,c.src);
    const checked=rows.map(row=>({id:row.candidate_id,evidence:serviceEvidence144(r,c.src,analysis.edges,note,row,ring,sleeve)}));
    const accepted=checked.filter(row=>row.evidence);
    const unresolved=checked.filter(row=>!row.evidence).map(row=>row.id);
    if(!accepted.length)return {...base,accepted,unresolved,closed_tiles:[]};
    const closed=closedServiceQuestions144(r,found,accepted);
    const saved=await store.addModelReadings(r.drawing_id,r.revision,[],{
      serviceReviews:accepted,closedServiceQuestions:closed
    });
    return {...base,revision:saved.revision,accepted,unresolved,closed_tiles:closed};
  }
  if(name==='tflex_read_batch')return batch(store,r,c.src,found,a);
  if(name==='tflex_detect_labels'){
    const crops=c.interpretation?.revision===r.revision&&c.interpretation.crops124;
    let selected=forTile(r,found,a.tile);
    if(crops?.size)selected=selected.map(l=>crops.has(l.id)?{...l,reading_box120:crops.get(l.id)}:l);
    if(a.label_ids){
      if(!Array.isArray(a.label_ids)||a.label_ids.length>8)throw Error('Choose at most eight labels');
      selected=a.label_ids.map(id=>selected.find(l=>l.id===id));
      if(selected.some(v=>!v))throw Error('Unknown label in selected tile');
    }
    const images=!!(a.include_images||a.label_ids);
    const capImages=recoverRequests143()&&images&&Number.isInteger(a.limit)&&a.limit>8&&a.limit<=100;
    const result=pageOf(selected,capImages?{...a,limit:8}:a,images);
    if(capImages)result.image_limit={requested:a.limit,applied:8};
    return {...base,...result,items:result.items.map(l=>({...l,tile:tiles(r.source).findIndex(b=>contains(b,center(l.box)))+1,candidates:linked(r,l).map(c=>c.id)})),
      fragments:images?result.items.map(l=>a.label_ids?readingCrop143(c.src,l,a.rotation):labelCrop(c.src,l,a.rotation)):[],
      instruction:'Запиши text, kind, role, label_id через tflex_vision_sweep record. Не пересчитывай рамки. Если есть next_offset, продолжай с more=true. При сомнении проверь detail с контекстом.'};
  }
  if(name==='tflex_verify_passport'){
    const ruleReview=checkRules(r,[...(r.body.passport.interpretation?.rules??[]),...(a.rules??[])]);
    a={...a,rules:ruleReview.valid};
    const ir=r.body.passport.engineering;
    const analysis=await graph();
    const geometry=ir&&await drawing(c);
    const marks=ir&&catalogue(r);
    const {proofs,bindings}=dimensionBindingEvidence(r,analysis,geometry,marks,c.src);
    let checkedRecord=r;
    if(proofs.coordinate_locations?.length){
      const issues=r.audit.issues.filter(i=>!(i.code==='DIM_ROLE_NOT_SIZE'&&i.role==='location'&&
        proofs.coordinate_locations.some(p=>p.parameter===i.feature_id+'.'+i.parameter&&p.candidate_id===i.candidate_id)));
      const complete=r.audit.complete_for_listed_features||!issues.length&&r.body.features.length>0&&
        !r.audit.missing.length&&!r.audit.uncertain.length;
      checkedRecord={...r,audit:{...r.audit,issues,complete_for_listed_features:complete}};
    }
    if(proofs.plate_basis_verified&&!checkedRecord.ocr.datum){
      // The legacy sweep datum is another representation of the already
      // verified engineering datum. Do not create a fictitious OCR reading.
      checkedRecord={...checkedRecord,ocr:{...checkedRecord.ocr,datum:ir.coordinate_system.origin}};
    }
    const additions=ir&&automatic(r,analysis,geometry,c.src,a);
    if(ir)a={...a,...additions};
    if(proofs.thread){const threadChecks=threadGeometryChecks(proofs.thread);a={...a,pairs:[...(a.pairs??[]),...threadChecks.pairs],sections:[...(a.sections??[]),...threadChecks.sections]};}
    if((a.sections?.length??0)>24)throw Error('Limit 24 section probes per verification');
    const ignoredZones=r.body.passport.views.filter(v=>v.reviewed&&['title','notes'].includes(v.kind));
    const boundGraphics=new Set([...calloutDispositions(r).values(),...confirmedMetadata(r).values()].map(d=>d.box.join(',')));
    const unread=found.filter(l=>!boundGraphics.has(l.box.join(','))&&!linked(r,l).length&&
      !ignoredZones.some(v=>contains(v.box,center(l.box)))).map(l=>l.id);
    const result=verify(checkedRecord,a,(a.sections??[]).map(s=>material(c.src,s)),unread,boundGraphics);
    if(proofs.coordinate_locations?.length)result.coordinate_location_bindings=proofs.coordinate_locations;
    if(proofs.thread)result.thread_geometry=proofs.thread;
    if(ruleReview.rejected.length){
      result.issues.push({code:'INVALID_RULES',...ruleReview});
      result.ready_for_construction=false;
    }
    if(ir){
      const plan=compiledPlan(r);
      result.automatic=additions;
      result.compilation=plan;
      if(plan.admission_scope)result.admission_scope=plan.admission_scope;
      result.issues.push(...plan.issues);
      for(const t of semantics(r)){
        if(r.body.ignored_ids?.includes(t.id)&&(t.role!=='note'||!t.confirmed_service&&!['grid','view','scale'].includes(t.kind)&&
           !r.ocr.candidates.find(c=>c.id===t.id)?.service144))
          result.issues.push({code:'CHECK_EXCLUDED_LABEL',id:t.id,kind:t.kind});
        if(!r.body.ignored_ids?.includes(t.id)&&!boundGraphics.has(t.box.join(','))&&t.severity==='unknown'&&t.role!=='size')
          result.issues.push({code:'UNKNOWN_LABEL',id:t.id});
      }
      if(result.issues.length)result.ready_for_construction=false;
    }
    if(ir){
      result.cross_view=plateCrossCheck(r,analysis,geometry,marks,c.src,proofs.plate);
      if(result.cross_view&&!result.cross_view.verified&&['SOURCE_OR_AXIS_CONFLICT','SECOND_SPAN_CONFLICT','AMBIGUOUS_SECOND_SPAN','PROJECTED_SIZE_CONFLICT'].includes(result.cross_view.reason)&&
        !bindings.some(i=>i.parameter===result.cross_view.parameter)){
        const x=result.cross_view;
        bindings.push({code:'DIMENSION_BINDING',parameter:x.parameter,reason:x.reason,views:x.view_ids,
          candidates:[{id:x.ref,view_id:x.pair.first.view_id}],expected_refs:[]});
      }
      result.issues.push(...bindings);
      if(bindings.length)result.ready_for_construction=false;
    }
    const suspect=analysis.edges.filter(e=>e.flags.includes('SCALE_OUTLIER')&&e.flags.length===1&&Math.abs(e.mm-e.span_mm)>.12*e.mm);
    if(found.length){
      const byBox=new Map(r.ocr.candidates.filter(t=>!r.body.ignored_ids?.includes(t.id)).map(t=>[t.box.join(','),t]));
      const missing=new Set(unread);
      const doubtful=new Set(result.issues.flatMap(i=>[i.candidate_id,i.id,...(Array.isArray(i.ids)?i.ids:[])]));
      const conflicts=new Set([...analysis.conflicts.flatMap(t=>t.ids),...suspect.map(e=>e.id)]);
      const queue=[];
      for(const [i,list] of pages(c.src,found).entries())for(const [offset,l] of list.entries()){
        if(boundGraphics.has(l.box.join(',')))continue;
        const t=byBox.get(l.box.join(','));
        if(missing.has(l.id)||t&&(t.text==='?'||doubtful.has(t.id)||conflicts.has(t.id))){
          const tip=checkpoint144()&&t?.text==='?'&&nearbyDimensionTip(l.box,analysis.edges);
          queue.push({tile:i+1,offset,label:l.id,candidate:t?.id,priority:conflicts.has(t?.id)?'geometry':tip?'dimension_tip':'reading',
            ...(tip&&{tip,review_only:true})});
        }
      }
      if(queue.length){
        const rank={geometry:0,reading:1,dimension_tip:2};
        queue.sort((a,b)=>rank[a.priority]-rank[b.priority]);
        result.reread={total:queue.length,items:queue.slice(0,12),tool:'tflex_read_batch',limit:1,context:true};
        if(checkpointDirectory){
          const note=verifiedUnit143(c,base);
          const g=await drawing(c),marks=catalogue(r);
          const ring=committedRingArray144(r,g,marks,analysis);
          const sleeve=committedSleeve144(r,g,analysis,marks,c.src);
          result.reread.service_items=queue.flatMap(row=>{
            const kind=row.candidate&&serviceCategory144(r,c.src,analysis.edges,note,row.candidate,ring,sleeve);
            return kind?[{...row,service_kind:kind}]:[];
          }).slice(0,24);
        }
        const focus=found.find(l=>l.id===queue[0].label);
        // Preview only. Never change a saved reading or reuse a stale batch ID.
        try{result.fragments=renderBatch(c.src,[focus],true);}
        catch(err){result.reread.preview_error=err.message;}
      }
    }
    result.graph_review={scales:analysis.scales,conflicts:analysis.conflicts,outliers:suspect.map(e=>e.id)};
    if(analysis.conflicts.some(t=>t.ids.every(id=>analysis.edges.find(e=>e.id===id)?.flags.length===0))||suspect.length){
      result.issues.push({code:'CHECK_DIMENSION_GRAPH',...result.graph_review});
      result.ready_for_construction=false;
    }
    if(a.rules?.length){
      result.solver=await solve(r,a.rules);
      if(result.solver.status!=='consistent_candidate'){
        result.issues.push({code:'SOLVER_REVIEW'});result.ready_for_construction=false;
      }
    }
    const gaps=semantic(r);
    if(gaps.length){result.issues.push(...gaps);result.ready_for_construction=false}
    if(r.ocr?.managed_reading?.queue?.length){
      result.ready_for_construction=false;
      result.issues.push({code:'DIMENSION_QUEUE_PENDING'});
    }
    const pending=unresolved(r);
    if(pending){
      result.ready_for_construction=false;
      result.issues.push({code:'HUMAN_DIMENSION_UNRESOLVED',question_id:pending.id,parameter:pending.parameter,
        question:pending.text,area:pending.fallback,decision:pending.decisions.at(-1)?.scope});
    }
    if(reviewNominals&&!result.ready_for_construction&&!pending&&simpleStock(r)&&r.ocr.managed_reading?.coverage?.complete){
      const measured=await sheet();
      const views=supportViews(measured.report.views,geometry.views);
      const options=supportOptions(r,measured,views);
      result.nominal_corrections=stockNominalCorrections(r,options,measured.roles.layout,marks,result.issues,verifiedUnit143(c,base));
      if(!result.nominal_corrections.length){
        const recheck=stockNominalRecheck(r,measured.roles.layout,options,marks);
        if(recheck)result.nominal_recheck=recheck;
      }
    }
    const unreadDimensions=suspiciousReadings(r);
    if(unreadDimensions.length){
      result.issues.push(...unreadDimensions.map(({label_id,box,reason})=>({code:'READING_RECHECK_REQUIRED',id:label_id,box,reason})));
      result.ready_for_construction=false;
    }
    if(proofs.plate_datum_candidate){
      const card=plateDatumCard(r,proofs.plate_datum_candidate,c.src);
      result.datum_review={question:card.question,answer_scope:card.answer_scope,continuation:card.continuation,...(card.decision&&{decision:card.decision})};
      result.fragments=[...(result.fragments??[]),...card.fragments];
    }
    if(result.ready_for_construction&&(await store.get(r.drawing_id)).revision===r.revision)approved.set(r.drawing_id,r.revision);
    else {
      if(approved.get(r.drawing_id)===r.revision)approved.delete(r.drawing_id);
      result.ready_for_construction=false;
    }
    if(!answerCheck&&!result.ready_for_construction&&r.ocr.reading_mode==='hybrid'&&!r.ocr.managed_reading&&
       !r.body.passport.engineering){
      const refs=unboundSources(r,result.issues);
      if(refs.length){
        const evidence=await runVision(store,'tflex_shape_catalogue',{drawing_id:r.drawing_id,revision:r.revision,support_only:true},preview);
        const packet=await openSupportQuestions(store,r,refs.slice(0,64),evidence,c.src,base,true);
        if(packet.status==='HUMAN_DIMENSION_REQUIRED')return {...packet,state:'needs_clarification',verification_issues:result.issues,
          coverage_unverified:true,remaining_source_count:Math.max(0,refs.length-64)};
      }
    }
    return {...base,...result};
  }
  const g=a.box?await graphics(c.src,a.box,found):await drawing(c);
  if(name==='tflex_detect_views')return {...base,views:g.views,unassigned:found.filter(l=>!g.views.some(v=>contains(v.box,center(l.box)))).map(l=>l.id)};
  if(name==='tflex_detect_dimension_lines'){
    const subset=found.filter(l=>!a.box||contains(a.box,center(l.box)));
    const page=pageOf(subset,a);
    const outline=a.box?await drawing(c):g;
    const candidates=dimensions(c.src,outline,page.items).map(d=>({...d,options:d.options.slice(0,3)}));
    const ids=new Set(candidates.flatMap(l=>l.options.flatMap(o=>[o.segment,...o.extensions,...(o.shaft_segments??[]),o.outer_support?.wall])));
    const segments=outline.segments.filter(s=>ids.has(s.id));
    return {...base,...page,items:candidates,segments,circles:g.circles.slice(0,100),arcs:g.arcs.slice(0,100)};
  }
  const page=pageOf(found,a);
  const items=dimensions(c.src,g,page.items).map((d,i)=>{
    const readings=linked(r,page.items[i]).filter(t=>!r.body.ignored_ids?.includes(t.id)),best=d.options[0],views=orthos(r).filter(v=>best?.anchors.every(p=>contains(v.box,p)));
    const flags=[];
    if(readings.some(t=>t.text==='?'))flags.push('UNREAD_TEXT');
    if(readings.length!==1)flags.push('CHECK_READING');
    if(views.length!==1)flags.push('CHECK_VIEW');
    if(d.status!=='supported_candidate')flags.push('CHECK_ARROWS');
    if(readings.some(t=>t.kind==='diameter'||/^[Ø⌀Ф]/iu.test(t.text))&&best){
      const mid=best.anchors[0].map((v,i)=>(v+best.anchors[1][i])/2),axis=best.axis==='y'?1:0;
      if(!g.circles.some(o=>Math.abs(mid[axis]-o.center[axis])<6&&Math.abs(o.radius*2-Math.abs(best.anchors[0][axis]-best.anchors[1][axis]))<7))
        flags.push('CHECK_DIAMETER_IN_SECTION');
    }
    const parameters=r.body.features.flatMap(f=>Object.entries(f.parameters).filter(([,v])=>
      v.candidate_ids?.some(id=>readings.some(t=>t.id===id))||v.source_box&&contains(v.source_box,center(d.box))&&contains(d.box,center(v.source_box)))
      .map(([key,v])=>({feature_id:f.id,parameter:key,locator:v.locator,view_ids:f.view_ids})));
    if(!parameters.length)flags.push('NO_PARAMETER_LINK');
    if(parameters.some(p=>!views.some(v=>p.view_ids?.includes(v.id))))flags.push('CHECK_FEATURE_VIEW');
    return {...d,options:d.options.slice(0,3),parameters,readings:readings.map(t=>({id:t.id,text:t.text,role:t.role})),views:views.map(v=>v.id),flags};
  });
  return {...base,...page,items};
}
