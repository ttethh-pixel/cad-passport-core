import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {McpClient} from '../../tests/mcp-client.mjs'
const api=process.env.STRATA_API??'http://127.0.0.1:8080/v1/'
const packages=process.env.CAD_PACKAGES??'CAD-Packages'
const model=(await(await fetch(api+'models')).json()).data[0].id
const independent=process.env.PILOT_INDEPENDENT==='1'
const specimen=process.env.PILOT_SPECIMEN
if(specimen&&independent)throw Error('Choose only one panel')
const root=specimen?'specimen/':independent?'independent/':''
const panel=independent?JSON.parse(fs.readFileSync(new URL('./independent-panel.json',import.meta.url))).samples:[]
const ids=specimen?[3001]:independent?panel.map(x=>x.id):[1003,1022,1038,1007,1029,1055,2004,2011,1053,2006]
const now=()=>performance.now()/1000,sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const scenarios=independent?['combined','combined2']:['control','nominals','color','schema','pad','budget','combined','control2','combined2']
for(const tag of (process.argv.length>2?process.argv.slice(2):scenarios)){
if(!scenarios.includes(tag))throw Error('Unknown scenario')
const on=k=>['brief','anchors','retention','axial','labels','holes','center','turn','json','links','pattern','wall','preserve','views','datum','cuts','scale','compact','rescue','groups','depth','relief','bands','calibrate'].includes(k)||tag===k||tag.startsWith('combined')
const version=tag.startsWith('control')?'1.10.6':'1.10.7'
const kit=tag.startsWith('control')?'T-FLEX-Harness-1.10.6':'T-FLEX-Harness-1.10.7'
const client=new McpClient(path.resolve(kit+'/mcp/engineer-server.mjs'),{args:['--dsh-vision'],env:{TFLEX_ASSISTANT_DATA:path.resolve(root+'db/'+tag),TFLEX_LEGACY_RETENTION:'0',TFLEX_STUDY_112:'',TFLEX_STUDY_113:'',TFLEX_STUDY_114:'',TFLEX_STUDY_115:'',TFLEX_STUDY_116:'',TFLEX_STUDY_117:tag},timeout:120000})
try{
if((await client.initialize()).serverInfo.version!==version)throw Error('version')
for(const id of ids){
 const dir=root+'runs/'+tag+'/'+id+'/'
 if(fs.existsSync(dir))throw Error('Use an empty run directory')
 fs.mkdirSync(dir,{recursive:true})
 const save=(k,o)=>fs.writeFileSync(dir+k+'.json',JSON.stringify(o,null,1))
 const file=specimen?'source.jpg':'source.png'
 const src=fs.readFileSync(specimen||path.join(packages,String(id),'source/input.png'))
 if(specimen&&sha(src)!=='b9c7d885ea709b26ec53b1c468b922029a2067a667cb1a883d8fd2ba1c125e2f')throw Error('Unexpected drawing')
 if(independent&&sha(src)!==panel.find(x=>x.id===id).sha256)throw Error('independent image changed')
 fs.writeFileSync(dir+file,src)
 const start=now(),ref={},time={},r={id,tag,version,model,sha256:sha(src),time,stage:'initial'}
 async function call(k,name,args={}){
 const t=now(),res=await client.request('tools/call',{name:'tflex_'+name,arguments:{...ref,...args}})
 time[k]=now()-t
 const o=res.structuredContent??{error:res.content[0]?.text}
 save(k,o)
 if(o.ready_for_construction)throw Error('ready')
 if(res.isError&&!['assess','retry'].includes(k))throw Error(k+JSON.stringify(o).slice(0,300))
 const imgs=res.content.filter(x=>x.type==='image').map((x,i)=>{fs.writeFileSync(dir+k+(i||'')+'.png',Buffer.from(x.data,'base64'));return x.data})
 return {o,imgs}
 }
 async function ask(k,text,images,n,retry=true){
 const req={model,temperature:0,stream:false,cache_prompt:false,max_tokens:n,chat_template_kwargs:{enable_thinking:false},response_format:{type:'json_object'},messages:[{role:'user',content:[{type:'text',text},...images.map(x=>({type:'image_url',image_url:{url:'data:image/png;base64,'+x}}))]}]}
 save(k+'-request',{model,text,images:images.map(x=>sha(Buffer.from(x,'base64'))),n})
 const t=now(),raw=await(await fetch(api+'chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(req),signal:AbortSignal.timeout(360000)})).json()
 time['model_'+k]=now()-t;save(k+'-response',raw)
 if(raw.error&&raw.error.type!=='structured_output_failed'&&!/finish_reason=length|did not return valid JSON/.test(raw.error.message))throw Error(raw.error.message)
 const content=raw.choices?.[0]?.message?.content??''
 try{const o=JSON.parse(content);if(o&&typeof o==='object'&&!Array.isArray(o))return o}catch{}
 r.json_failures=(r.json_failures??0)+1
 if(on('json')&&retry){
 const phase=k.startsWith('read_')?'label':k==='review'?'review':'initial'
 const {o:f}=await call('recover_'+k,'recover_response',{phase,raw:content})
 const short=on('compact')&&phase==='initial'&&f.compact_instruction
 let answer=f.action==='validate'?f.value:await ask(k+'_retry',short||text+' '+f.instruction,images,n,false)
 if(short&&!answer.error){
  const {o:parsed}=await call('expand_'+k,'recover_response',{phase:'compact',raw:JSON.stringify(answer)})
  answer=parsed.action==='validate'?parsed.value:{error:'JSON'}
 }
 if(answer.error!=='JSON')r.recovered=(r.recovered??0)+1
 return answer}
 return {error:'JSON'}
 }
 const {o:p}=await call('prepare','prepare_drawing_passport',{image_path:path.resolve(dir+file),passport_mode:'fresh',user_request:'Составь паспорт с нуля',include_fragments:true})
 if(p.package_lookup!=='SKIPPED_BY_REQUEST'||p.cad_package||p.source.sha256!==r.sha256)throw Error('source')
 Object.assign(ref,{drawing_id:p.drawing_id,revision:p.revision})
 await call('labels','detect_labels')
 const {imgs:[image]}=await call('overview','start_analysis')
 const {o:s}=await call('sheet','interpret_sheet')
 let text=fs.readFileSync(new URL('./prompt.txt',import.meta.url),'utf8'),imgs=[image]
 if(on('brief'))text+=' '+s.brief
 if(s.pad_brief117)text+=' '+s.pad_brief117
 let bound
 if(on('labels')){
 const answers=[]
 if(s.reading_tasks.length){
 const {imgs:crops}=await call('labels_first','detect_labels',{include_images:true,label_ids:s.reading_tasks.map(v=>v.label_id)})
 if(crops.length!==s.reading_tasks.length)throw Error('crop count')
 for(const [i,task] of s.reading_tasks.entries()){
 const x=await ask('read_'+i,task.prompt,[crops[i]],100)
 answers.push({label_id:task.label_id,value:x.value??null,unit:x.unit,kind:x.kind,...(on("links")&&{quantity:x.quantity,pitch_diameter_mm:x.pitch_diameter_mm,depth_mm:x.depth_mm})})
 }
 bound=(await call('bind','bind_readings',{answers})).o
 text+=' '+bound.advice
 }
 }else if(on('anchors')){
 text+=' '+s.anchors.text
 if(s.anchors.label_ids.length)imgs.push(...(await call('labels_first','detect_labels',{include_images:true,label_ids:s.anchors.label_ids})).imgs)}
 if(on('axial'))text+=' '+(on('turn')&&s.turn_brief?s.turn_brief:s.axial.text)
 let profile_anchors
 if(s.anchor_prompt115&&on('calibrate')){
  const v=await ask('anchors115',s.anchor_prompt115,[image],120,false)
  if(!v.error){
   profile_anchors=v
   if(Number.isFinite(v.length)&&v.length>0&&Number.isFinite(v.diameter)&&v.diameter>0&&v.broken===false)
    text+=' Повторно сверь на листе возможную длину '+v.length+' мм и наибольший Ø '+v.diameter+' мм.'
  }
 }
 async function readBands(){
  if(!s.band_count115||!on('bands'))return
  const {o:parts,imgs:pics}=await call('bands','profile_bands')
  if(parts.tasks.length!==pics.length)throw Error('band count')
  const answers=[]
  for(const [i,task] of parts.tasks.entries())answers.push(await ask('band_'+i,task.prompt,[pics[i]],240,false))
  const {o:j}=await call('join','profile_bands',{answers})
  if(j.proposed)r.band_proposal=true
  return j.proposed
 }
 let preserve=false
 let draft=await ask('initial',text,imgs,1000)
 if(draft.error==='JSON')draft=await readBands()??draft
 if(draft.error==='JSON'){
 r.error='JSON';save('assess',{error:'JSON'});r.total=now()-start;save('result',r);console.log(tag,id,'JSON',r.total);continue}
 if(on('turn')||on('center')||on('holes')){
 const extra={answers:bound?.accepted??[],...(profile_anchors&&{profile_anchors})}
 let {o:v}=await call('features','review_features',{draft,...extra})
 if(v.repair_task116&&on('patch')){
  const repair_answer=await ask('patch',v.repair_task116.prompt,[image],520,false)
  const {o:fix}=await call('patched','review_features',{draft,...extra,repair_answer})
  if(fix.patched){v=fix;r.patched=true}
 }
 if(v.proposed){save('prepattern',draft);draft=v.proposed;preserve=v.steps114?.some(x=>['cuts','groups','depth','relief','grid','local','contour'].includes(x.key)&&x.changed)}
 if(v.blocked){
 save('blocked',draft)
 const alternative=!time.bands&&draft.ops?.length===1&&draft.ops[0]?.[0]==='turn'?await readBands():null
 const revised=alternative??await ask('repair',text+' '+v.advice+' Исправь черновик, верни целый JSON. Было: '+JSON.stringify(draft.ops).slice(0,2000),imgs,1000)
 if(!revised.error){
  if(on('preserve')||on('pattern')){
   const {o:check}=await call('revised','review_features',{draft:revised,previous:draft,...extra})
   if(check.blockers.includes('PROFILE_NOMINAL_CONFLICT'))r.anchor_conflict=true
   if(!check.reject_replacement&&!check.blockers.includes('SUPPORTED_FEATURE_LOST')){draft=check.proposed??revised;preserve=check.proposed&&check.steps114?.some(x=>['cuts','groups','depth','relief','grid','local','contour'].includes(x.key)&&x.changed)}
  }else draft=revised
 }
 }
 }
 const readings=on('labels')?bound?.accepted??[]:draft.readings??[];delete draft.readings;save('draft',draft)
 const {o:a}=await call('assess','assess_shape',{draft,...(profile_anchors&&{profile_anchors})})
 let advice=''
 if(on('anchors')&&Array.isArray(readings)&&readings.length&&draft.ops){
 const {o:q}=await call('readings','check_readings',{draft,readings})
 advice=q.advice;r.readings=q.summary}
 if(on('holes')&&a.feature_review?.holes?.advice)advice+=' '+a.feature_review.holes.advice
 const recovery=on('rescue')&&a.can_recover?{recover_blocked:true}:{}
 if(preserve)recovery.preserve_channels=true
 if(a.plan||recovery.recover_blocked){
 if(s.nominal_prompt117){
  const answer=await ask('nominal',s.nominal_prompt117,[image],220,false)
  if(!answer.error)recovery.nominal_answer=answer
 }
 const {o:out}=await call('reconstruct','reconstruct_geometry',{draft,include_timings:true,...recovery})
 const cmp=out.comparison,opts=out.candidates.filter(c=>cmp.variant_ids.includes(c.variant_id))
 r.options=opts.length
 if(opts.some(c=>c.origin!=='draft')){
 let prompt='Сверь геометрию с исходником, проверь контур, толщину, материал, отверстия и номиналы. score оценивает силуэт. При сомнениях оставь draft, если он есть. Верни JSON {"choice":номер,"why":"кратко"}. '+JSON.stringify(opts.map((c,choice)=>({choice,kind:c.origin,ops:c.ops,score:c.sheet_check?.agreement?.score??c.preview.score,frame:c.frame,checks:c.preview.warnings})))
 if(on('holes'))prompt+=' Контроль отверстий [вариант,признаки] '+JSON.stringify(opts.map((c,i)=>[i,[...new Set(c.feature_review?.holes?.checks?.map(x=>x.code)??[])]]))
 if(on('views')&&cmp.view_checks?.length>1)prompt+=' Сверь по видам [вариант,[вид,габарит,края,пропуски окружностей]]. '+JSON.stringify(opts.map((c,i)=>[i,cmp.view_checks.find(x=>x.variant_id===c.variant_id)?.views.map(x=>[x.id,x.fit,x.edge,x.miss])]))
 let pics=[image]
 if(cmp.recheck?.axis){pics.push(...(await call('detail','recheck_view',{draft,axis:cmp.recheck.axis})).imgs);prompt+=' Дополнительно дан увеличенный вид.'}
 if(cmp.check_labels?.length){pics.push(...(await call('labels_review','detect_labels',{label_ids:cmp.check_labels.slice(0,4),include_images:true})).imgs);prompt+=' Проверь надписи на последних фрагментах.'}
 if(advice)prompt+=' '+advice
 if(on('retention')&&cmp.retention?.length)prompt+=' '+JSON.stringify(cmp.retention.filter(x=>!x.held).map(x=>[opts.findIndex(c=>c.variant_id===x.variant_id),x.codes]).filter(x=>x[0]>=0))
 const ans=await ask('review',prompt,pics,250),c=opts[ans.choice]
 if(c&&Number.isInteger(ans.choice)){
 const {o:q}=await call('selection','reconstruct_geometry',{draft,variant_id:c.variant_id,...recovery})
 if(q.guard.blocked)throw Error('blocked')
 if(q.plan?.steps?.length&&!q.plan.issues.some(x=>['COMPILATION','PLAN_SCHEMA'].includes(x.code))){r.stage='review';r.origin=c.origin}
 }
 }
 }
 r.total=now()-start;save('result',r);console.log(tag,id,r.stage,r.origin,r.total.toFixed(2),a.error?.code??'')
}
}finally{client.close()}
}
