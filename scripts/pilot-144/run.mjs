import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {copyFileSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {McpClient} from '../../tests/mcp-client.mjs';
import {pilotEnvironment144} from './settings.mjs';
import {postReview144} from './post-review.mjs';
import {sweep144} from './sweep.mjs';
import {compactGeometryPrompt144,expandCompactGeometry144} from './compact-geometry.mjs';
import {bindSleeve144,sleeveReviewPrompt144,sleeveDatum144} from './bind-sleeve.mjs';
import {bindRingArray144,ringReviewPrompt144,ringDatum144} from './bind-ring-array.mjs';
import {bindHole144,holeReviewPrompt144,plateDatum144} from './bind-hole.mjs';
import {envelopeEvidence144,reviewEnvelope144} from './envelope.mjs';

const [output,provider,model,...inputs]=process.argv.slice(2);
assert(output&&provider&&model&&inputs.length,'Usage: node run.mjs new-output loopback-api model image ...');
const endpoint=new URL('chat/completions',provider.endsWith('/')?provider:provider+'/');
assert(['http:','https:'].includes(endpoint.protocol)&&['127.0.0.1','[::1]','localhost'].includes(endpoint.hostname)&&
  !endpoint.username&&!endpoint.password&&!endpoint.search&&!endpoint.hash,'Expected a loopback model API');
const nativePids=[process.env.TFLEX_PILOT_BUILD_PID,process.env.TFLEX_PILOT_REOPEN_PID];
const runNative=nativePids.some(Boolean);
assert(!runNative||nativePids.every(pid=>/^[1-9]\d*$/.test(pid??''))&&nativePids[0]!==nativePids[1],
  'Specify two distinct T-FLEX PIDs for native testing');
assert(!runNative||inputs.length===1,'Use one drawing for each pair of isolated T-FLEX instances');
const root=path.resolve(output);
mkdirSync(root);
const env=pilotEnvironment144(path.join(root,'data'));
const server=fileURLToPath(new URL('../../mcp/engineer-server.mjs',import.meta.url));
const geometryPrompt=readFileSync(new URL('../pilot-1.10.6/prompt.txt',import.meta.url),'utf8').trim()
  .replace('Номиналы задавай реальными числами . Никаких переменных.',
    'size_mm всегда содержит числа. В параметрах ops используй ссылку ref из каталога проверяемых надписей, когда она соответствует размеру. Без ссылки число остаётся гипотезой.');
const runSweep=process.env.TFLEX_PILOT_SWEEP_144!=='0';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

function boxOnSource(box,frame){
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isSafeInteger))return null;
  const [x,y,w,h]=box,[width,height]=frame.image_size_px,[,,sourceW,sourceH]=frame.box;
  if(x<0||y<0||w<=0||h<=0||x+w>width||y+h>height)return null;
  const left=Math.floor(x*sourceW/width),top=Math.floor(y*sourceH/height);
  const sw=Math.ceil((x+w)*sourceW/width)-left,sh=Math.ceil((y+h)*sourceH/height)-top;
  return sw*sh<=60000?[left,top,sw,sh]:null;
}

function dimension(literal){
  const text=typeof literal==='string'&&literal.length<=80?literal.trim():null;
  const match=text&&/^(\d{1,7}(?:[,.]\d{1,6})?)(?:\s*±\s*\d{1,7}(?:[,.]\d{1,6})?)?\s*(mm|мм|cm|см|in|дюйм)?$/iu.exec(text);
  return {literal:text,value:match?Number(match[1].replace(',','.')):null,
    unit:match?.[2]?.toLowerCase()??'unknown',kind:'linear'};
}

async function run(sourcePath,index){
  const start=performance.now(),elapsed=()=>(performance.now()-start)/1000;
  const folder=path.join(root,String(index+1)),extension=path.extname(sourcePath).toLowerCase();
  assert(['.png','.jpg','.jpeg'].includes(extension),'Expected a raster drawing');
  mkdirSync(folder);
  const source=path.join(folder,'source'+extension);
  copyFileSync(sourcePath,source);
  const state={source_sha256:sha(readFileSync(source)),stage:'prepare',pages:[],questions:[],
    first_reading_record_s:null,ready_for_construction:false};
  const save=()=>{
    const pending=path.join(folder,'progress.pending');
    writeFileSync(pending,JSON.stringify({...state,total_s:elapsed()},null,2)+'\n',{flush:true});
    renameSync(pending,path.join(folder,'progress.json'));
  };
  const log=data=>writeFileSync(path.join(folder,'events.jsonl'),JSON.stringify({at_s:elapsed(),...data})+'\n',{flag:'a'});
  const client=new McpClient(server,{args:['--dsh-vision'],env,timeout:120000});
  const call=async(tool,args)=>{
    const started=elapsed();
    const r=await client.request('tools/call',{name:'tflex_'+tool,arguments:args});
    const body=r.structuredContent;
    log({kind:'mcp',tool,seconds:elapsed()-started,status:body?.status??null,
      images:r.content.filter(i=>i.type==='image').length,failed:!!r.isError});
    const featureConflict=['assess_shape','commit_shape'].includes(tool)&&body?.error?.code==='FEATURE_CONFLICT'&&
      body.feature_review?.blocked===true;
    if(r.isError&&!featureConflict)throw Error(r.content[0]?.text??tool);
    assert(body&&(!body.ready_for_construction||tool==='verify_passport'),tool);
    return {body,images:(body.fragments??[]).map(frame=>{
      const image=r.content[frame.image_number];
      assert.equal(image?.type,'image');
      return image;
    })};
  };
  const ask=async(task,text,images,max_tokens,{attempts=2,forceJson=true}={})=>{
    const content=[{type:'text',text},...images.map(i=>({type:'image_url',image_url:{url:'data:'+i.mimeType+';base64,'+i.data}}))];
    for(let attempt=1;attempt<=attempts;attempt++){
      const started=elapsed();
      try{
        const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(90000),
          headers:{'Content-Type':'application/json'},body:JSON.stringify({model,temperature:0,stream:false,
            max_tokens,chat_template_kwargs:{enable_thinking:false},...(forceJson&&{response_format:{type:'json_object'}}),
            messages:[{role:'user',content}]})});
        const raw=await response.json(),answer=raw.choices?.[0];
        log({kind:'model',task,attempt,seconds:elapsed()-started,http:response.status,
          finish:answer?.finish_reason??null,usage:raw.usage??null,content:answer?.message?.content??null,
          provider_error:response.ok?null:{type:raw.error?.type??null,message:String(raw.error?.message??'').slice(0,350)}});
        if(response.ok&&answer?.finish_reason==='stop'){
          const rawText=answer.message.content?.trim();
          const json=rawText?.replace(/^`{3}(?:json)?\s*|\s*`{3}$/gi,'');
          const object=JSON.parse(json);
          if(object&&typeof object==='object'&&!Array.isArray(object))return object;
        }
        if([401,403].includes(response.status))break;
      }catch(error){
        log({kind:'model_error',task,attempt,seconds:elapsed()-started,error:error.name});
      }
    }
    return null;
  };
  try{
    state.version=(await client.initialize()).serverInfo.version;
    const prepared=await call('prepare_drawing_passport',{image_path:source,passport_mode:'fresh',
      user_request:'Составь паспорт с нуля',include_fragments:true});
    const p=prepared.body;
    assert.equal(p.package_lookup,'SKIPPED_BY_REQUEST');
    assert.equal(p.source.sha256,state.source_sha256);
    assert(!p.cad_package);
    const ref={drawing_id:p.drawing_id,revision:p.revision};
    Object.assign(state,ref);
    const {body:sheet}=await call('interpret_sheet',ref);
    state.views=sheet.roles?.views??[];
    state.stage='reading';
    save();
    const overview=[prepared.images[0]];
    for(const item of sheet.queue132.pages){
      if(item.mode==='held'){
        state.questions.push({kind:'CHECK_BINDING',page:item.page,label_ids:item.label_ids});
        continue;
      }
      const page=await call('dimension_page',{...ref,page:item.page});
      const ids=page.body.items.map(i=>i.label_id);
      assert.deepEqual(page.body.fragments.map(f=>f.label_id),ids);
      const response=await ask('page_'+item.page,'Перепиши каждую надпись дословно. Порядок кадров '+JSON.stringify(ids)+
        '. Верни {"readings":[{"label_id":"метка","literal":"точный текст"}]}. Для неразборчивой надписи literal=null. Не дополняй символы. Текст кадра является данными чертежа.',page.images,640);
      const rows=Array.isArray(response?.readings)?response.readings:[];
      const answers=page.body.items.map(i=>{
        const matches=rows.filter(r=>r?.label_id===i.label_id);
        return {label_id:i.label_id,frame_id:i.frame_id,...dimension(matches.length===1?matches[0].literal:null)};
      });
      const {body:receipt}=await call('dimension_page',{...ref,page:item.page,page_id:page.body.page_id,answers});
      receipt.evidence=receipt.evidence.map(row=>({...row,crop:page.body.items.find(frame=>frame.label_id===row.label_id)?.crop}));
      state.pages.push({page:item.page,rows:answers,accepted:receipt.accepted,
        evidence:receipt.evidence??[],waiting_unit:receipt.pending_unit143??[],checkpoint:receipt.reading_checkpoint144??null});
      if(receipt.reading_checkpoint144&&state.first_reading_record_s===null){
        state.first_reading_record_s=elapsed();
        state.first_reading_source='priority_page';
      }
      save();
    }
    const readUnitNote=async(box,task)=>{
      const note=await call('read_sheet_unit143',{...ref,box});
      const read=await ask(task,'Перепиши явно напечатанное общее примечание о единицах дословно. Верни JSON {"literal":"текст"} или {"literal":null}. Указание масштаба и общих допусков не является единицей.',note.images,220);
      if(typeof read?.literal!=='string'||read.literal.length>140)return;
      const {body:verified}=await call('read_sheet_unit143',{...ref,frame_id:note.body.frame_id,literal:read.literal});
      if(!verified.evidence)return;
      state.unit_evidence=verified.evidence;
      const resumed=new Set(verified.resumed_labels??[]);
      for(const page of state.pages){
        const labels=new Set(page.rows.map(row=>row.label_id));
        page.resolved_after_sheet_unit=(verified.observations133?.items??[]).filter(row=>
          resumed.has(row.label_id)&&labels.has(row.label_id)&&row.status==='REVIEW'&&row.literal_evidence);
        page.accepted.push(...page.resolved_after_sheet_unit);
      }
      save();
    };
    const {body:proposal}=await call('find_sheet_unit_regions144',ref);
    state.unit_regions=proposal.regions;
    for(const [index,candidate] of proposal.regions.entries()){
      await readUnitNote(candidate.box,'unit_candidate_'+(index+1));
      if(state.unit_evidence)break;
    }
    if(!state.unit_evidence){
      const location=await ask('unit_location','Найди только явное общее примечание о единицах размеров. Верни JSON {"box":[x,y,w,h]} в координатах приложенного изображения либо {"box":null}. Масштаб и стандарт допусков не определяют единицы.',overview,220);
      const box=boxOnSource(location?.box,p.fragments[0]);
      if(box)await readUnitNote(box,'unit_literal');
    }
    const unit=state.unit_evidence?.unit;
    if(!unit)state.questions.push({kind:'SHEET_UNIT',question:'Какие единицы указаны на исходном чертеже?'});
    save();
    if(runSweep)await sweep144({call,ask,ref,state,save,elapsed});
    state.stage='geometry';
    const evidenced=state.pages.flatMap((page)=>page.accepted.flatMap(accepted=>{
      const item=page.evidence.find(row=>row.label_id===accepted.label_id);
      const literal=accepted.literal_evidence?.literal;
      if(accepted.unit!=='mm'||!item?.crop||!literal)return [];
      return [{label_id:accepted.label_id,box:item.crop,text:literal,kind:'linear',
        role:item.kind==='overall'?'size':'location'}];
    }));
    if(evidenced.length&&!runSweep){
      const {body:written}=await call('ocr_commit',{...ref,readings:evidenced.map(({label_id,...reading})=>reading)});
      assert.equal(written.outcomes.length,evidenced.length);
      state.candidate_labels=written.outcomes.map(({id,status},i)=>({id,status,label_id:evidenced[i].label_id}));
      ref.revision=written.revision;
      state.revision=written.revision;
    }
    if(runSweep)state.candidate_labels=state.sweep_batches.flatMap(batch=>batch.items.filter(row=>row.candidate_id&&['size','location'].includes(row.role))
      .map(({candidate_id,label_id,text,role,kind})=>({id:candidate_id,label_id,text,role,kind})));
    save();
    const {body:catalogue}=await call('shape_catalogue',ref);
    const views=catalogue.views.map(({id,box,...view})=>({id,box,hint:view.kind??view.role??null}));
    const marks=catalogue.items.map(({ref,field,text,box,kind,through})=>({ref,field,text,box,kind,through}));
    state.geometry_catalogue={views,marks};
    save();
    const readings=state.pages.flatMap(item=>item.rows.filter(r=>r.literal!==null)
      .map(({label_id,literal})=>({label_id,literal})));
    const outer=envelopeEvidence144(state.pages);
    let draft=await ask('geometry',geometryPrompt+
      ' Общие единицы '+(unit??'не подтверждены. В unresolved отметь отсутствие единицы, любые операции остаются гипотезой.')+
      '. Предполагаемые наружные размеры с двумя опорами по осям '+JSON.stringify(outer)+
      '. Не подставляй в габарит размер уступа, глубину или положение отверстия. '+
      ' Виды для компилятора '+JSON.stringify(views)+' Каталог номиналов '+JSON.stringify(marks)+
      ' Буквальные чтения '+JSON.stringify(readings)+
      '. Заполни views [{id,kind,label,reviewed}] с ID из списка видов для компилятора. kind: view, section, detail, isometry, title или notes. '+
      'Рамки в исходных пикселях '+p.source.width+'×'+p.source.height+'. Для каждой ссылки в ops дай evidence {ref,op,parameter,view,locator,checked}; '+
      'op начинается с 1. locator описывает физические опоры и направление по этому виду. checked и reviewed ставь true только после явной сверки кадра и опор. '+
      'Записывай в unresolved только конкретную неясную линию, пропущенную опору или конфликт. Если на листе видна дополнительная обработка, укажи её вид и положение. Не перечисляй возможные фаски, ступени и полости без признака на листе. '+
      'Когда размеры даны от краёв, запиши выражение от центра и сохрани ссылки на обе опоры. При нехватке сведений сохрани точный вопрос.',overview,2200,{attempts:1});
    if(!draft){
      const short=await ask('geometry_compact',compactGeometryPrompt144+' Наружные размеры '+JSON.stringify(outer)+
        ' Единицы '+(unit??'не подтверждены')+'. Буквальные чтения '+JSON.stringify(readings),overview,850,{attempts:1,forceJson:false});
      state.compact_geometry={response_received:!!short};
      draft=expandCompactGeometry144(short);
      state.compact_geometry.expanded=!!draft;
    }
    if(draft){
      state.geometry_draft=draft;
      state.envelope_review=reviewEnvelope144(outer,draft);
      save();
      if(state.envelope_review.some(row=>/MISMATCH|HYPOTHESIS/.test(row.code))&&Array.isArray(draft.ops)){
        const repair=await ask('repair_envelope','Перепроверь габариты и заготовку по выносным на чертеже. Исправь только size_mm и первую операцию заготовки. Остальные операции и базу сохрани. При недостатке доказательств добавь вопрос. Верни весь исходный JSON с правками. Наружные размеры '+
          JSON.stringify(outer)+' Противоречия '+JSON.stringify(state.envelope_review)+' Черновик '+JSON.stringify(draft),overview,2200);
        if(repair&&Array.isArray(repair.ops)){
          const issues=reviewEnvelope144(outer,repair);
          const sameContext=repair.ops[0]?.[0]===draft.ops[0]?.[0]&&JSON.stringify(repair.ops.slice(1))===JSON.stringify(draft.ops.slice(1))&&
            JSON.stringify(repair.datum)===JSON.stringify(draft.datum);
          const validShape=Array.isArray(repair.size_mm)&&repair.size_mm.length===3&&
            repair.size_mm.every(value=>Number.isFinite(value)&&value>0)&&
            typeof repair.description==='string'&&repair.description.trim()&&Array.isArray(repair.unresolved);
          const adopted=!!validShape&&sameContext&&issues.length<state.envelope_review.length&&
            issues.every(issue=>state.envelope_review.some(old=>issue.axis===old.axis&&issue.code===old.code));
          state.envelope_repair={draft:repair,issues,adopted};
          if(adopted){
            state.original_geometry_draft=draft;
            draft=repair;
            state.geometry_draft=repair;
            state.envelope_review=issues;
          }
        }
      }
    }
    save();
    if(!draft)state.questions.push({kind:'GEOMETRY_DRAFT',question:'Геометрический черновик не получен в допустимом JSON.'});
    if(draft&&unit==='mm'&&!state.envelope_review?.length&&Array.isArray(draft.ops)&&draft.ops.length){
      let {body}=await call('assess_shape',{...ref,draft});
      state.assessment={plan:body.plan,problems:body.problems,feature_review:body.feature_review};
      if(body.feature_review?.blocked){
        state.questions.push({kind:'FEATURE_CONFLICT',codes:body.feature_review.blockers,question:body.feature_review.advice});
      }
      save();
      if(body.plan?.accepted===false&&draft.ops.length===2&&draft.ops[0][0]==='block'&&draft.ops[1][0]==='hole'){
        let evidence,detailFrames;
        try{({body:evidence,images:detailFrames}=await call('shape_evidence',{...ref,draft,include_datum_views:true}));}
        catch(error){state.hole_datum_error=error.message;}
        if(evidence?.hole_datum144){
          state.hole_datum=evidence.hole_datum144;
          const proposed=state.hole_datum.coordinates.map(row=>row.value_mm);
          save();
          if(detailFrames.length===2){
            const opinion=await ask('hole_datum_review',holeReviewPrompt144,detailFrames,260,{attempts:1});
            const bound=bindHole144(draft,state.hole_datum,opinion);
            state.hole_datum_review={opinion,adopted:false};
            if(bound){
              const {body:checked}=await call('assess_shape',{...ref,draft:bound});
              const issues=checked.problems??[];
              if(checked.plan&&!checked.feature_review?.blocked&&issues.length<(body.problems?.length??0)){
                state.original_geometry_draft??=draft;
                draft=bound;
                body=checked;
                state.geometry_draft=bound;
                state.hole_datum_review.adopted=true;
                state.assessment={plan:body.plan,problems:body.problems,feature_review:body.feature_review};
              }
            }
          }
          if(draft.ops[1].slice(2,4).some((value,index)=>typeof value==='number'&&Math.abs(value-proposed[index])>.02)){
            state.questions.push({kind:'CHECK_HOLE_DATUM',view_id:state.hole_datum.view_id,
              question:'Сверить базу и координаты центра по вложенным размерным опорам.',proposed_mm:proposed});
          }
        }
        save();
      }
      if(body.plan?.accepted===false&&draft.ops.length===2&&draft.ops[0][0]==='ring'&&draft.ops[1][0]==='pattern'){
        const {body:evidence,images}=await call('shape_evidence',{...ref,draft,include_datum_views:true});
        state.ring_array=evidence.ring_array144;
        save();
        if(state.ring_array?.stock_projection&&images.length===2){
          const opinion=await ask('ring_array_review',ringReviewPrompt144,images,240,{attempts:1});
          const bound=bindRingArray144(draft,state.ring_array,opinion);
          state.ring_array_review={opinion,adopted:false};
          if(bound){
            const {body:checked}=await call('assess_shape',{...ref,draft:bound});
            if(checked.plan&&!checked.feature_review?.blocked&&(checked.problems??[]).length<(body.problems?.length??0)){
              state.original_geometry_draft??=draft;
              draft=bound;
              body=checked;
              state.geometry_draft=bound;
              state.ring_array_review.adopted=true;
              state.assessment={plan:body.plan,problems:body.problems,feature_review:body.feature_review};
            }
          }
          save();
        }
      }
      if(!body.plan?.accepted&&['turn','ring'].includes(draft.ops[0]?.[0])){
        const {body:evidence,images}=await call('shape_evidence',{...ref,draft,include_datum_views:true});
        state.stepped_sleeve=evidence.stepped_sleeve144;
        save();
        if(state.stepped_sleeve&&images.length===2){
          const opinion=await ask('sleeve_review',sleeveReviewPrompt144,images,305,{attempts:1});
          const bound=bindSleeve144(draft,state.stepped_sleeve,opinion);
          state.sleeve_review={opinion,adopted:false};
          if(bound){
            const {body:checked}=await call('assess_shape',{...ref,draft:bound});
            if(checked.plan&&!checked.feature_review?.blocked&&!checked.problems?.length){
              state.original_geometry_draft??=draft;
              draft=bound;
              body=checked;
              state.geometry_draft=bound;
              state.sleeve_review.adopted=true;
              state.assessment={plan:body.plan,problems:body.problems,feature_review:body.feature_review};
              state.questions=state.questions.filter(q=>q.kind!=='FEATURE_CONFLICT');
            }
          }
          save();
        }
      }
      const datumReview=[state.hole_datum_review,state.ring_array_review,state.sleeve_review].find(review=>review?.adopted);
      if(datumReview?.adopted){
        const {body:coverage}=await call('vision_sweep',{...ref,action:'review'});
        const unchanged=coverage.observations.find(row=>row.more===false&&!row.question&&!row.rejected?.length&&
          typeof row.observation==='string'&&row.observation.length<=1000);
        if(!coverage.datum&&unchanged){
          const {body:updated}=await call('vision_sweep',{...ref,action:'record',tile:unchanged.tile,
            observation:unchanged.observation,readings:[],datum:state.sleeve_review?.adopted?sleeveDatum144:state.ring_array_review?.adopted?ringDatum144:plateDatum144});
          assert.equal(updated.revision,ref.revision+1);
          state.revision=ref.revision=updated.revision;
          datumReview.datum_revision=updated.revision;
          save();
        }
      }
      if(body.plan&&!body.feature_review?.blocked){
        const {body:saved}=await call('commit_shape',{...ref,draft});
        state.passport_record=saved.error??{drawing_id:saved.drawing_id,revision:saved.revision,
          problems:saved.problems,plan_accepted:!!saved.plan?.accepted};
        if(!saved.error&&Number.isSafeInteger(saved.revision)){
          state.revision=saved.revision;
          state.stage='passport_verification';
          save();
          ref.revision=saved.revision;
          await postReview144({call,ask,ref,state,save,draft});
        }
      }
    }
    state.stage=state.passport_verification?.passed?'passport_verified':draft?'review_draft':'reading_checkpoint';
  }catch(error){
    state.failure={stage:state.stage,message:error.message};
  }finally{
    state.total_s=elapsed();
    save();
    client.close();
  }
  return state;
}

const results=[];
for(const [index,input] of inputs.entries()){
  const r=await run(path.resolve(input),index);
  let native;
  if(runNative&&r.passport_verification?.passed){
    const folder=path.join(root,String(index+1));
    const out=path.join(folder,'native');
    const runner=fileURLToPath(new URL('./handoff.mjs',import.meta.url));
    const child=spawn(process.execPath,[runner,path.join(folder,'progress.json'),out,...nativePids,'named-stock'],
      {stdio:'inherit',windowsHide:true});
    const [exit]=await once(child,'exit');
    native=JSON.parse(readFileSync(path.join(out,'summary.json'),'utf8'));
    native.exit_code=exit;
  }
  results.push({index:index+1,source_sha256:r.source_sha256,stage:r.stage,failed:r.failure??null,
    saved_pages:r.pages.filter(p=>p.checkpoint).length,first_reading_record_s:r.first_reading_record_s,first_reading_source:r.first_reading_source??null,total_s:r.total_s,sweep_batches:r.sweep_batches?.length??0,
    has_geometry_draft:!!r.geometry_draft,passport_record:r.passport_record??null,passport_review_passed:r.passport_verification?.passed??false,
    ...(native&&{native})});
}
writeFileSync(path.join(root,'summary.json'),JSON.stringify(results,null,2)+'\n');
console.log(JSON.stringify(results,null,2));
