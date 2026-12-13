import {configuration,checkedPath} from './io.mjs';
import {intent} from './intent.mjs';
import {storedImage,findPackage,verifySelection} from '../vision/library.mjs';
import {findPart,verifyPart} from './packages.mjs';
import {jobs} from '../assembly/jobs.mjs';
import {findAssembly,findComponent,componentPackage} from '../assembly/catalog.mjs';
import {prepareInput} from '../vision/pdf.mjs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

const fail=code=>{throw Error(code);};
const denied=(reason,extra={})=>({status:'blocked',cad_changed:false,reason,fragments:[],...extra});
const miss=r=>['NO_MATCH','NO_VISUAL_MATCH','PDM_SOURCE_MISSING'].includes(r.reason);
const defaults={type:'string',minLength:1};
const scope={source_policy:{type:'string',enum:['auto','fresh','benchmark','recovery_fresh']},
  chat_id:defaults,designation:defaults};
const actions={
  tflex_assembly_report:['report','Обновить состав, доступность документов и предложение. Без CAD.'],
  tflex_assembly_continue:['continue','Продолжить последнее предложение в этом чате. Передай дословный ответ инженера.'],
  tflex_assembly_recover:['recover','После отдельного разрешения выполнить проверочное построение предложенных деталей.'],
  tflex_assembly_insert:['insert','После согласования проверить возможность вставки или восстановления ссылки.'],
  tflex_assembly_verify:['verify','Сверить доступное дерево выбранного текущего документа.'],
  tflex_assembly_reconcile:['reconcile','Запросить статус операции и сверку вхождений после прерывания.']
};
const readTools=new Set(['tflex_pdm_search','tflex_pdm_resolve']);
export function registerPdm(tool,prep){
  Object.assign(prep.inputSchema.properties,scope);
  const lookup={...prep.inputSchema.properties};
  return [...[...readTools].map((name,i)=>tool(name,i?
    'Проверить паспорт и редакцию по приложенному листу или обозначению. Без записи.':
    'Найти деталь или сборку по листу, фото или обозначению и показать связи PDM. Для построения по листу используй tflex_prepare_drawing_passport.',
    lookup,['user_request'])),
    ...Object.entries(actions).map(([name,[action,label]])=>{
      const write=['continue','recover','insert'].includes(action);
      return tool(name,label,{assembly_job_id:defaults,chat_id:defaults,proposal_id:defaults,
        user_request:defaults,codes:{type:'array',items:defaults,uniqueItems:true,minItems:1},
        document_id:defaults,expected_revision:{type:'integer',minimum:0},operation_id:defaults,relink:{type:'boolean'}},
        ['assembly_job_id',...(write?['proposal_id','user_request']:[])],!write);
    })];
}
export const isPdmTool=name=>readTools.has(name)||Object.hasOwn(actions,name);
export function router(deps){
  const {data,store}=deps;
  const tasks=jobs(deps);
  let current={policy:'auto'}, generation=0;
  const fresh=()=>current.policy!=='auto'||process.env.TFLEX_PDM_BENCHMARK==='1';
  async function begin(a){
    const req=intent(a);
    if(fresh()&&req.policy==='auto'&&!a.user_request?.trim())return {stop:denied('PDM_POLICY_DENIED')};
    current={...req,request:req,generation:++generation};
    if(req.conflict)return {stop:denied('CONFLICTING_INTENT',{question:'Выполнить новый разбор или использовать сохранённый паспорт?'})};
    if(req.pdfOnly&&!/\.pdf$/i.test(a.image_path))return {stop:denied('PDF_REQUIRED')};
    if(a.image_path)await checkedPath(a.image_path);
    if(req.policy!=='auto')return {req,isolated:true};
    const cfg=await configuration(data);
    if(cfg.io&&a.image_path)await cfg.io.input(a.image_path);
    return {req,cfg};
  }
  async function resolve(ctx,a,result){
    const {req,cfg}=ctx;
    if(ctx.isolated)return {reason:'SKIPPED_BY_REQUEST'};
    if(cfg.source==='legacy')return findPackage(store,result,data);
    if(!cfg.io)return {reason:'SOURCE_DISABLED'};
    const {io}=cfg;
    try{
      await io.ready();
      const q={sha256:result?.source.sha256,pdfSha256:result?.pdf?.sha256,designation:a.designation,exactOnly:true};
      const part=await findPart(io,q);
      if(!miss(part)||part.reason==='PDM_SOURCE_MISSING')return part;
      const comp=await findComponent(io,q).catch(e=>{if(e.code!=='ENOENT')throw e;return {};});
      if(comp.code){
        const pkg=await componentPackage(io,comp.product,comp.code);
        return {...pkg,match:{...pkg.match,document:comp.match},steps:undefined};
      }
      if(comp.reason==='AMBIGUOUS_COMPONENT')return comp;
      const visual=result?await storedImage(store,result):undefined;
      const assembly=await findAssembly(io,{...q,png:visual,exactOnly:!visual}).catch(e=>{
        if(e.code!=='ENOENT')throw e;return {reason:'NO_MATCH'};
      });
      if(assembly.product&&q.pdfSha256&&assembly.match.method!=='sha256')return {report:denied('PDM_REVISION_CONFLICT',{kind:'assembly',candidates:assembly.candidates})};
      if(assembly.product||assembly.reason!=='NO_MATCH'||req.assembly){
        if(!assembly.product)return {report:denied(assembly.reason,{candidates:assembly.candidates,kind:'assembly'})};
        return {report:await tasks.start(io,a,assembly)};
      }
      if(!visual)return part;
      return await findPart(io,{...q,png:visual,exactOnly:false});
    }catch(e){
      return {reason:e.code==='ENOENT'?'PDM_SOURCE_MISSING':e.code==='EACCES'?'PDM_ACCESS_DENIED':e.code||e.message};
    }
  }
  async function verify(r,ref){
    if(fresh())fail('PDM_POLICY_DENIED');
    const cfg=await configuration(data);
    if(ref?.source!=='pdm-part'){
      if(cfg.source!=='legacy')fail('PACKAGE_CHANGED');
      return verifySelection(store,r,ref);
    }
    if(!cfg.io||!current.write)fail('PDM_WRITE_NOT_AUTHORIZED');
    await storedImage(store,r);
    await cfg.io.ready();
    const pkg=await verifyPart(cfg.io,ref);
    if(current.input&&createHash('sha256').update(await readFile(await cfg.io.input(current.input))).digest('hex')!==current.inputHash)
      fail('PACKAGE_INPUT_CHANGED');
    return pkg;
  }
  function bind(ctx,a,r,pkg){
    if(ctx.req!==undefined&&(ctx.req!==current.request||ctx.req.policy!==current.policy))fail('PDM_CONTEXT_CHANGED');
    current.drawing_id=r.drawing_id;
    const canWrite=ctx.req.action==='build'&&!(ctx.req.parametric&&pkg.stepPath);
    current.write=canWrite&&!pkg.report&&(!!pkg.steps||miss(pkg)&&!ctx.req.only);
    if(ctx.cfg?.io){
      current.input=a.image_path;
      current.inputHash=r.pdf?.sha256??r.source.sha256;
      current.controlled=true;
      if(pkg.report)return {...pkg.report,fragments:[]};
      if(pkg.steps&&!canWrite)return {status:'succeeded',cad_changed:false,fragments:[],kind:'part',
        reason:ctx.req.parametric&&pkg.stepPath?'PARAMETRIC_REQUIRED':'REPORT_ONLY',reading_mode:'cad_package',
        cad_package:pkg.data,package_match:pkg.match,ready_for_construction:false};
      if(!pkg.steps&&(ctx.req.only||pkg.reason==='PDM_SOURCE_MISSING'||!miss(pkg)||ctx.req.action!=='build')){
        return denied(pkg.reason??'NO_MATCH',{kind:'part',review_passport:pkg.data,package_match:pkg.match,
          candidates:pkg.candidates,ready_for_construction:false,next_action:pkg.data?'review':'clarify_or_fresh'});
      }
    }
    if(ctx.req.only&&!pkg.steps)return denied(pkg.reason);
  }
  async function tool(name,a){
    if(!fresh()&&readTools.has(name)&&intent(a).policy==='recovery_fresh'){
      if(!a.designation||a.image_path||intent(a).conflict)return denied('SPEC_DESIGNATION_REQUIRED');
      current={policy:'recovery_fresh',generation:++generation};
      const {io}=await configuration(data);
      if(!io)return denied('PDM_NOT_CONFIGURED');
      await io.ready();
      return tasks.start(io,a,{product:a.designation},'recovery_fresh');
    }
    if(fresh()||intent(a).policy!=='auto')return denied('PDM_POLICY_DENIED');
    const cfg=await configuration(data);
    if(!cfg.io)return denied('PDM_NOT_CONFIGURED');
    const start=generation;
    const active=()=>generation===start&&!fresh();
    await cfg.io.ready();
    if(readTools.has(name)){
      current={policy:'auto',controlled:true,write:false};
      if(!a.image_path&&!a.designation)return denied('INPUT_REQUIRED');
      if(a.image_path)await cfg.io.input(a.image_path);
      const result=a.image_path?await prepareInput(store,a):null;
      const pkg=await resolve({cfg,req:intent(a)},a,result);
      if(!active())return denied('PDM_CONTEXT_CHANGED');
      return pkg.report??{status:pkg.data?'succeeded':'blocked',kind:'part',source:'pdm',cad_changed:false,
        package_match:pkg.match,cad_package:pkg.data,candidates:pkg.candidates,reason:pkg.reason,
        ready_for_construction:!!pkg.steps,next_action:pkg.steps?'tflex_prepare_drawing_passport':'review'};
    }
    return tasks.resume(cfg,a,actions[name][0],active);
  }
  return {begin,resolve,bind,verify,tool,
    clear(){current={policy:'auto'};generation++;},
    async guard(name,a){
      if(name==='tflex_run'){
        const paths=[];
        function collect(o){
          for(const [key,v] of Object.entries(o)){
            if(v&&typeof v==='object')collect(v);
            else if(typeof v==='string'&&/(?:path|filename|file_name)$/i.test(key))paths.push(v);
          }
        }
        collect(a);
        if(paths.length){
          if(fresh())fail('PDM_POLICY_DENIED');
          const {io}=await configuration(data);
          if(io)for(const p of paths)await io.external(p,true);
        }
      }
      if(name==='tflex_prepare_drawing_passport')return;
      if(fresh()&&a.drawing_id&&a.drawing_id!==current.drawing_id)fail('PDM_POLICY_DENIED');
      if(fresh()&&(name==='tflex_build_cad_package'||name==='tflex_run'&&['open_document','import_step'].includes(a.id)))fail('PDM_POLICY_DENIED');
      if(current.controlled&&!current.write&&name==='tflex_run')fail('PDM_WRITE_NOT_AUTHORIZED');
    }};
}
