import {McpClient} from '../tests/mcp-client.mjs';import {randomUUID} from 'node:crypto';import {mkdir,writeFile} from 'node:fs/promises';import path from 'node:path';
const c=new McpClient(path.resolve('mcp/engineer-server.mjs'));
try{await c.initialize();await c.tool('tflex_connect',{process_id:21344});const ctx=await c.tool('tflex_bind_document',{document_id:'abb8925d-90e5-4686-b154-8535473438de'});const final=ctx.operations.find(o=>o.name==='Деталь_8');if(!final||!final.top_level)throw Error('Target changed; stopped');
const measurement=(await c.tool('tflex_measure',{target_ref:final.ref})).measurement;
const strip=(R,a)=>2*(a*Math.sqrt(R*R-a*a)+R*R*Math.asin(a/R));const N=1000,h=10/N;let integral=0,correction=0;for(let i=0;i<=N;i++){const y=-5+i*h,a=Math.sqrt(900-y*y),w=i===0||i===N?1:i%2?4:2;integral+=(45-a)**2*w;correction+=(30-a)**2*w;}integral*=h/3;correction*=5*h/3;
const expected=225000+63000*Math.PI+(100/30)*integral-correction-(56.25*50+225*50)*Math.PI-30*(strip(30,10)-strip(15,10));
const checks=[{quantity:'body_count',passed:measurement.body_count===1},{quantity:'size_mm',passed:measurement.size_mm.every((v,i)=>Math.abs(v-[120,70,100][i])<0.01)},{quantity:'volume_mm3',expected,actual:measurement.volume_mm3,tolerance:0.2,passed:Math.abs(measurement.volume_mm3-expected)<0.2}];
console.log(JSON.stringify({measurement,checks}));if(checks.some(c=>!c.passed))throw Error('Geometry verification failed');
await mkdir('models',{recursive:true});const file=path.resolve('models/Опора_120x70x100.grb');await c.tool('tflex_run',{id:'save_document',args:{path:file},operation_id:randomUUID(),document_id:ctx.document.document_id,expected_revision:ctx.document.revision});
await writeFile('docs/SUPPORT-EVIDENCE.json',JSON.stringify({status:'passed',cad_version:'T-FLEX CAD 17',measurement,checks,scope:'Габариты, число тел и независимый расчёт объёма данной конфигурации; не универсальная проверка параметров.',volume_correction_mm3:correction},null,2));console.log('Saved '+file);
}finally{try{await c.tool('tflex_disconnect');}catch{}c.close();}
