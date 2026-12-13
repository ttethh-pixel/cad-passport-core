import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {McpClient} from '../../tests/mcp-client.mjs'
const api=process.env.STRATA_API??'http://127.0.0.1:8080/v1/'
const packages=process.env.CAD_PACKAGES??'CAD-Packages'
const model=(await(await fetch(api+'models')).json()).data[0].id
const ids=[1003,1022,1038,1007,1029,1055,2004,2011]
const now=()=>performance.now()/1000,sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const scenarios=['control','brief','anchors','retention','axial','combined']
for(const tag of (process.argv.length>2?process.argv.slice(2):scenarios)){
if(!scenarios.includes(tag))throw Error('Unknown scenario')
const on=k=>tag===k||tag==='combined'
const version=tag==='control'?'1.10.0':'1.10.1'
const kit=tag==='control'?'T-FLEX-Harness-1.10.0':'T-FLEX-Harness-1.10.1'
const client=new McpClient(path.resolve(kit+'/mcp/engineer-server.mjs'),{args:['--dsh-vision'],env:{TFLEX_ASSISTANT_DATA:path.resolve('db/'+tag),TFLEX_LEGACY_RETENTION:on('retention')?'0':'1'},timeout:120000})
try{
if((await client.initialize()).serverInfo.version!==version)throw Error('version')
for(const id of ids){
 const dir='runs/'+tag+'/'+id+'/'
 if(fs.existsSync(dir+'result.json'))throw Error('Use an empty run directory')
 fs.mkdirSync(dir,{recursive:true})
 const save=(k,o)=>fs.writeFileSync(dir+k+'.json',JSON.stringify(o,null,1))
 const src=fs.readFileSync(path.join(packages,String(id),'source/input.png'))
 fs.writeFileSync(dir+'source.png',src)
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
 async function ask(k,text,images,n){
 const req={model,temperature:0,stream:false,cache_prompt:false,max_tokens:n,chat_template_kwargs:{enable_thinking:false},response_format:{type:'json_object'},messages:[{role:'user',content:[{type:'text',text},...images.map(x=>({type:'image_url',image_url:{url:'data:image/png;base64,'+x}}))]}]}
 save(k+'-request',{model,text,images:images.map(x=>sha(Buffer.from(x,'base64'))),n})
 const t=now(),raw=await(await fetch(api+'chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(req),signal:AbortSignal.timeout(360000)})).json()
 time['model_'+k]=now()-t;save(k+'-response',raw)
 if(raw.error?.type==='structured_output_failed'||/finish_reason=length|did not return valid JSON/.test(raw.error?.message))return {error:'JSON'}
 if(raw.error)throw Error(raw.error.message)
 try{return JSON.parse(raw.choices[0].message.content)}catch{return {error:'JSON'}}
 }
 const {o:p}=await call('prepare','prepare_drawing_passport',{image_path:path.resolve(dir+'source.png'),passport_mode:'fresh',user_request:'Составь паспорт с нуля',include_fragments:true})
 if(p.package_lookup!=='SKIPPED_BY_REQUEST'||p.cad_package||p.source.sha256!==r.sha256)throw Error('source')
 Object.assign(ref,{drawing_id:p.drawing_id,revision:p.revision})
 await call('labels','detect_labels')
 const {imgs:[image]}=await call('overview','start_analysis')
 const {o:s}=await call('sheet','interpret_sheet')
 let text=fs.readFileSync(new URL('./prompt.txt',import.meta.url),'utf8'),imgs=[image]
 if(on('brief'))text+=' '+s.brief
 if(on('anchors')){
 text+=' '+s.anchors.text
 if(s.anchors.label_ids.length)imgs.push(...(await call('labels_first','detect_labels',{include_images:true,label_ids:s.anchors.label_ids})).imgs)}
 if(on('axial'))text+=' '+s.axial.text
 let draft=await ask('initial',text,imgs,1000)
 if(draft.error==='JSON'){
 r.error='JSON';save('assess',{error:'JSON'});r.total=now()-start;save('result',r);console.log(tag,id,'JSON',r.total);continue}
 const readings=draft.readings??[];delete draft.readings;save('draft',draft)
 const {o:a}=await call('assess','assess_shape',{draft})
 let advice=''
 if(on('anchors')&&Array.isArray(readings)&&readings.length&&draft.ops){
 const {o:q}=await call('readings','check_readings',{draft,readings})
 advice=q.advice;r.readings=q.summary}
 if(a.plan){
 const {o:out}=await call('reconstruct','reconstruct_geometry',{draft,include_timings:true})
 const cmp=out.comparison,opts=out.candidates.filter(c=>cmp.variant_ids.includes(c.variant_id))
 r.options=opts.length
 if(opts.some(c=>c.origin!=='draft')){
 let prompt='Сверь геометрию с исходником, проверь контур, толщину, материал, отверстия и номиналы. score оценивает силуэт. При сомнениях оставь draft, если он есть. Верни JSON {"choice":номер,"why":"кратко"}. '+JSON.stringify(opts.map((c,choice)=>({choice,kind:c.origin,ops:c.ops,score:c.sheet_check?.agreement?.score??c.preview.score,frame:c.frame,checks:c.preview.warnings})))
 let pics=[image]
 if(cmp.recheck?.axis){pics.push(...(await call('detail','recheck_view',{draft,axis:cmp.recheck.axis})).imgs);prompt+=' Дополнительно дан увеличенный вид.'}
 if(cmp.check_labels?.length){pics.push(...(await call('labels_review','detect_labels',{label_ids:cmp.check_labels.slice(0,4),include_images:true})).imgs);prompt+=' Проверь надписи на последних фрагментах.'}
 if(advice)prompt+=' '+advice
 if(on('retention')&&cmp.retention?.length)prompt+=' '+JSON.stringify(cmp.retention.filter(x=>!x.held).map(x=>[opts.findIndex(c=>c.variant_id===x.variant_id),x.codes]).filter(x=>x[0]>=0))
 const ans=await ask('review',prompt,pics,250),c=opts[ans.choice]
 if(c&&Number.isInteger(ans.choice)){
 const {o:q}=await call('selection','reconstruct_geometry',{draft,variant_id:c.variant_id})
 if(q.guard.blocked)throw Error('blocked')
 if(q.plan?.steps?.length&&!q.plan.issues.some(x=>['COMPILATION','PLAN_SCHEMA'].includes(x.code))){r.stage='review';r.origin=c.origin}
 }
 }
 }
 r.total=now()-start;save('result',r);console.log(tag,id,r.stage,r.origin,r.total.toFixed(2),a.error?.code??'')
}
}finally{client.close()}
}
