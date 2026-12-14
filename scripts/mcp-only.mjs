// Use a clean process for each variant. Input is images only, no model endpoint or reference geometry.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {McpClient} from '../tests/mcp-client.mjs';
const [kit,out,...images]=process.argv.slice(2);
if(!kit||!out||!images.length)throw Error('node scripts/mcp-only.mjs <kit> <new-output> <input.png|input.jpg> ...');
fs.mkdirSync(out);
const client=new McpClient(path.resolve(kit,'mcp/engineer-server.mjs'),{args:['--dsh-vision'],
 env:{TFLEX_ASSISTANT_DATA:path.resolve(out,'data')},timeout:120000});
const jobs=new Set();
const cache135=process.env.TFLEX_STAMP_135==='1'?await import('./pilot-120/stamp135.mjs'):null;
const stamp=cache135?.fingerprint();
try{
 const version=(await client.initialize()).serverInfo.version;
 for(const [i,input] of images.entries()){
  const dir=path.resolve(out,String(i+1));
  fs.mkdirSync(dir);
  const bytes=fs.readFileSync(input);
  const sha=createHash('sha256').update(bytes).digest('hex');
  const file=path.join(dir,bytes[0]===255?'source.jpg':'source.png');
  fs.writeFileSync(file,bytes);
  const ref={},timer={};
  async function call(key,args={}){
   const t=performance.now();
   const res=await client.request('tools/call',{name:'tflex_'+key,arguments:{...ref,...args}});
   timer[key]=+(0.001*(performance.now()-t)).toFixed(4);
   const data=res.structuredContent;
   if(res.isError||!data||data.ready_for_construction)throw Error(key+': '+res.content[0]?.text?.slice(0,200));
   if(key==='interpret_sheet'&&(data.caption_review123||data.support_review125)){
     const pictures=res.content.filter(c=>c.type==='image');
     const qs=[...(data.caption_review123?.requests??[]),...(data.support_review125?.requests??[])];
     if(!pictures.length||pictures.length!==data.fragments.length||pictures.length!==qs.length)throw Error('Missing caption image');
     for(const [i,f] of data.fragments.entries()){
       const q=qs[i];
       const png=Buffer.from(pictures[i].data,'base64');
       if(f.image_number!==i+1||f.view_id!==q.view_id||f.label_id!==(q.caption_id??q.label_id)||f.side!==q.side||f.png||
          png.readUInt32BE(16)!==f.width||png.readUInt32BE(20)!==f.height)throw Error('Wrong caption');
       fs.writeFileSync(path.join(dir,(q.caption_id?'caption-':'support-')+i+'.png'),png);
     }
   }
   fs.writeFileSync(path.join(dir,key+'.json'),JSON.stringify(data,null,1));
   return data;
  }
  const p=await call('prepare_drawing_passport',{image_path:file,passport_mode:'fresh',user_request:'Составь паспорт с нуля',include_fragments:true});
  if(p.package_lookup!=='SKIPPED_BY_REQUEST'||p.cad_package||p.source.sha256!==sha||!p.drawing_id||jobs.has(p.drawing_id))throw Error('Isolation');
  jobs.add(p.drawing_id);Object.assign(ref,{drawing_id:p.drawing_id,revision:p.revision});
  await call('detect_labels',{limit:100});
  const raw=await call('start_analysis'),s=await call('interpret_sheet');
  if(process.env.TFLEX_PILOT_CROPS==='1'){
    const pages=[],t=performance.now();
    for(let offset=0;offset!==null;){
      const res=await client.request('tools/call',{name:'tflex_detect_labels',arguments:{...ref,limit:8,offset,include_images:true}});
      const page=res.structuredContent,pictures=res.content.filter(c=>c.type==='image');
      if(res.isError||!page||page.drawing_id!==p.drawing_id||page.items.length!==pictures.length||
         pictures.length!==page.fragments.length||page.next_offset!==null&&!(page.next_offset>offset))throw Error('Invalid crop page');
      for(const [index,frame] of page.fragments.entries()){
        const png=Buffer.from(pictures[frame.image_number-1].data,'base64');
        if(frame.label_id!==page.items[index].id||png.readUInt32BE(16)!==frame.width||png.readUInt32BE(20)!==frame.height)throw Error('Wrong crop');
        if(['aligned','chain','wide','close','refine','frames','stubs','context','guard','conflict'].includes(process.env.TFLEX_STUDY_120)&&frame.rotation!==page.items[index].rotation)throw Error('Label rotation differs from rendered crop');
        pages.push({...frame,sha256:createHash('sha256').update(png).digest('hex')});
      }
      offset=page.next_offset;
      if(offset===null&&pages.length!==page.total)throw Error('Incomplete pages');
    }
    timer.crops=+((performance.now()-t)/1000).toFixed(4);
    fs.writeFileSync(path.join(dir,'crops.json'),JSON.stringify(pages));
    if(s.queue132){
     const {delivery132}=await import('./pilot-120/delivery132.mjs');
     fs.writeFileSync(path.join(dir,'delivery132.json'),JSON.stringify(await delivery132(client,ref,s,pages)));
    }
  }
  const row={detail125:s.timings_ms,search125:s.dimensions.search125,study143:process.env.TFLEX_STUDY_143??'',study141:process.env.TFLEX_STUDY_141??'',study140:process.env.TFLEX_STUDY_140??'',study139:process.env.TFLEX_STUDY_139??'',study138:process.env.TFLEX_STUDY_138??'',study137:process.env.TFLEX_STUDY_137??'',study136:process.env.TFLEX_STUDY_136??'',study135:process.env.TFLEX_STUDY_135??'',study134:process.env.TFLEX_STUDY_134??'',study133:process.env.TFLEX_STUDY_133??'',study132:process.env.TFLEX_STUDY_132??'',study131:process.env.TFLEX_STUDY_131??'',study130:process.env.TFLEX_STUDY_130??"",study129:process.env.TFLEX_STUDY_129??"",study128:process.env.TFLEX_STUDY_128??"",study127:process.env.TFLEX_STUDY_127??"",study126:process.env.TFLEX_STUDY_126??"",study125:process.env.TFLEX_STUDY_125??"",study124:process.env.TFLEX_STUDY_124??"",study123:process.env.TFLEX_STUDY_123??"",study122:process.env.TFLEX_STUDY_122??"",study121:process.env.TFLEX_STUDY_121??"",study120:process.env.TFLEX_STUDY_120??'',index:i+1,sha,version,study119:process.env.TFLEX_STUDY_119??'',recovery:s.recovery119?.method,captions:s.captions119?.candidates.length,study:process.env.TFLEX_STUDY_117??'',views:s.material.views.map(v=>v.box),
    roles:s.roles.views.map(v=>v.role),registration:!!s.registration118,study118:process.env.TFLEX_STUDY_118??'',regions:s.roles.views.length,layout:s.roles.layout?.status??null,links:s.dimensions.links.length,
    tasks:s.reading_tasks.length,detected:raw.detected,chroma:!!s.chroma117,budget:s.budget117?.votes??null,
    seconds:timer,total_s:+Object.values(timer).reduce((a,b)=>a+b,0).toFixed(4)};
  if(stamp)row.input135=cache135.inputKey(stamp,row,dir);
  fs.appendFileSync(path.join(out,'jobs.jsonl'),JSON.stringify(row)+'\n');
  console.log(row.index,row.regions,row.layout,row.links,row.tasks,row.total_s);
 }
}finally{client.close()}
