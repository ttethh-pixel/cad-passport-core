import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {buildRegistry,extractHierarchy,reconcileMetadata} from '../scripts/build-coverage.mjs';
import {getCoverage,coverageSummary,isEngineeringCapability,fullEngineeringCapabilityCoverage} from '../mcp/coverage.mjs';
import {generateEngineeringQueue} from '../scripts/generate-engineering-queue.mjs';

const symbols=[
  {id:'T:TFlex.Model.Model3D.Block',kind:'type',type:'TFlex.Model.Model3D.Block',assembly:'TFlexAPI3D',source_file:'a.xml'},
  {id:'M:TFlex.Model.Model3D.Block.#ctor(TFlex.Model.Document)',kind:'method',type:'TFlex.Model.Model3D.Block',assembly:'TFlexAPI3D',source_file:'a.xml'},
  {id:'T:TFlex.Model.Model3D.Spiral',kind:'type',type:'TFlex.Model.Model3D.Spiral',assembly:'TFlexAPI3D',source_file:'a.xml'}
];
const pages=[{id:'block',source_chm_path:'html/block.htm',content:'Пространство имён: TFlex.Model.Model3D\nСборка: TFlexAPI3D (в TFlexAPI3D.dll)\npublic class Block : Operation'}];
test('each assembly/member has one classification, duplicate evidence is retained',()=>{
 const r=buildRegistry([...symbols,symbols[0],{...symbols[0],assembly:'Other'}],pages,[]);
 assert.equal(r.symbols.length,4);assert.equal(r.summary.source_records,5);assert.equal(r.summary.duplicate_records,1);
 assert.equal(r.symbols[0].evidence.filter(e=>e.kind==='xml_record').length,2);
 assert.equal(r.summary.classification_completeness.ratio,1);assert.equal(r.summary.verified_coverage.ratio,0);
 assert.equal(r.symbols[2].status,'blocked');assert.ok(r.symbols[2].evidence.some(e=>e.file?.includes('SPIRAL')));
 assert.equal(r.capability_groups[0].constructors.length,1);assert.deepEqual(r.capability_groups[0].base_names,['Operation']);
});
test('catalogue mappings do not claim all class members implemented or verified',()=>{
 const r=buildRegistry(symbols,pages,[{id:'block',sources:[{member:'TFlex.Model.Model3D.Block'}],status:'verified'}]);
 assert.equal(r.symbols[0].status,'implemented_unverified');assert.equal(r.symbols[1].status,'candidate');
 assert.equal(r.summary.verified_coverage.verified,0);
 assert.ok(!JSON.stringify(r).includes('Пространство'));
});
test('nonpublic declarations do not become capability groups',()=>{
 assert.equal(extractHierarchy([{...pages[0],content:pages[0].content.replace('public class','internal class')}]).size,0);
});
test('engineering coverage uses constructible engineering hierarchy, never all symbols',()=>{
 const r=buildRegistry(symbols,pages,[{id:'block',sources:[{member:'TFlex.Model.Model3D.Block'}]}]);
 assert.equal(r.summary.verified_coverage.total,1);
 assert.equal(r.summary.symbol_verification.total,3);
 assert.equal(r.capability_groups[0].role,'engineering_operation');
 assert.equal(r.capability_groups[0].status,'candidate');
 assert.deepEqual(r.capability_groups[0].ancestry,['Operation']);
});
test('a catalogue member without signature does not implement every overload',()=>{
 const s={id:'M:TFlex.Model.Model3D.Block.Move(System.Double)',kind:'method',type:'TFlex.Model.Model3D.Block',assembly:'TFlexAPI3D',source_file:'a.xml'};
 const r=buildRegistry([s],pages,[{id:'move',sources:[{member:'TFlex.Model.Model3D.Block.Move'}]}]);
 assert.equal(r.symbols[0].status,'documented');assert.deepEqual(r.symbols[0].operation_ids,[]);
 const exact=buildRegistry([s],pages,[{id:'move',sources:[{member:'TFlex.Model.Model3D.Block.Move(Double)'}]}]);
 assert.equal(exact.symbols[0].status,'implemented_unverified');
});
test('runtime filters, counts, limit, and summary remain distinct',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'tflex-coverage-'));
 try{const file=path.join(dir,'coverage.json');await writeFile(file,JSON.stringify(buildRegistry(symbols,pages,[])));
  const result=await getCoverage({domain:'3D',limit:1},{file});assert.equal(result.matched,3);assert.equal(result.results.length,1);
  const blocked=await getCoverage({status:'blocked',summary:true},{file});assert.equal(blocked.matched,1);assert.equal(blocked.results.length,0);assert.equal(blocked.summary.by_status.blocked,1);
  await assert.rejects(getCoverage({}, {file:path.join(dir,'missing')}),/build-coverage/);
  await writeFile(file,'{}');await assert.rejects(getCoverage({}, {file}),/schema/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('partial coverage never contributes to verified coverage',()=>{
 const r=coverageSummary([{status:'partially_verified',domain:'3D',reason:'Some evidence'}]);assert.equal(r.symbol_verification.verified,0);
});
test('actual metadata reconciles public types and keeps metadata-only names separate',()=>{
 const r=buildRegistry(symbols,pages,[]);
 const report=reconcileMetadata(r,{mode:'reflection_only_no_execution',assemblies:[{name:'TFlexAPI3D',version:'17.0',complete:true,diagnostics:[],types:[{name:'TFlex.Model.Model3D.Block',base_type:'TFlex.Model.Model3D.Operation',interfaces:['IFoo'],constructors:['Void .ctor(Document)'],members:[{name:'Move',signature:'Void Move(Double)'}],complete:true},{name:'TFlex.Model.Model3D.NewFeature',base_type:'TFlex.Model.Model3D.Operation',interfaces:[],constructors:['Void .ctor(Document)'],members:[],complete:true}]}]});
 assert.deepEqual(report.metadata_not_documented,['TFlexAPI3D|TFlex.Model.Model3D.NewFeature']);
 assert.deepEqual(report.doc_not_installed,['TFlexAPI3D|TFlex.Model.Model3D.Spiral']);
 assert.equal(r.symbols[2].status,'blocked');
 assert.equal(r.summary.verified_coverage.total,2);
 assert.equal(r.summary.verified_coverage.verified,0);
 assert.equal(r.capability_groups.find(g=>g.type.endsWith('Block')).installed_public,true);
});
test('partial assembly load never establishes missing public types',()=>{
 const r=buildRegistry(symbols,pages,[]);
 const report=reconcileMetadata(r,{mode:'reflection_only_no_execution',assemblies:[{name:'TFlexAPI3D',complete:false,types:[],diagnostics:['ReflectionTypeLoadException: missing dependency']}]});
 assert.equal(report.doc_not_installed.length,0);assert.equal(report.unresolved_documented.length,2);
 assert.ok(r.symbols.every(s=>s.status!=='unavailable'));
 assert.ok(r.symbols.every(s=>s.installed_type_presence==='unresolved'));
});
test('candidate generation preserves all engineering stable keys exactly once',()=>{
 const r=buildRegistry(symbols,pages,[]),q=generateEngineeringQueue(r);
 assert.deepEqual(q.entries.map(e=>e.key),r.capability_groups.filter(g=>g.role==='engineering_operation').map(g=>g.key));
 const e=q.entries[0];assert.equal(e.candidate_example.executable,false);assert.equal(e.verification.status,'not_run');assert.equal(e.status,'candidate');
 assert.equal(e.candidate_example.expected.kind,'solid');assert.match(e.candidate_example.independent_invariant.check_ru,/6000/);
 assert.equal(q.counts.verified,0);
});
test('public engineering queue derives the full eligible set without executable claims',async()=>{
 const q=JSON.parse(await readFile(new URL('../docs/engineering-queue.json',import.meta.url),'utf8'));
 const summary=JSON.parse(await readFile(new URL('../docs/coverage-summary.json',import.meta.url),'utf8'));
 const registry=JSON.parse(await readFile(new URL('../mcp/coverage-registry.json',import.meta.url),'utf8'));
 const eligible=registry.capability_groups.filter(isEngineeringCapability);
 assert.equal(q.group_count,eligible.length);assert.equal(q.group_count,summary.summary.full_engineering_capability_coverage.total);
 assert.equal(q.historical_primary_group_count,summary.summary.verified_coverage.total);
 assert.equal(q.entries.length,eligible.length);assert.equal(new Set(q.entries.map(e=>e.key)).size,eligible.length);
 assert.deepEqual(q.entries.map(e=>e.key).sort(),eligible.map(g=>g.key).sort());
 for(const name of ['TFlex.Model.Model2D.Area','TFlex.Model.Model2D.FreeNode','TFlex.Model.Variable','TFlex.Model.Model3D.PointsLCS'])assert.ok(q.entries.some(e=>e.type===name),name);
 for(const service of ['document.open','document.save','geometry.mass'])assert.ok(q.entries.some(e=>e.service_id===service),service);
 assert.ok(!q.entries.some(e=>/ColorModelType$/.test(e.type)));
 const symbolKeys=new Set(registry.symbols.map(s=>s.key));
 for(const e of q.entries){assert.ok(e.key&&e.type&&e.domain&&e.goal_ru);assert.ok(e.api_source_keys.length||e.source_pointers.some(p=>p.kind==='installed_public_metadata'));for(const key of e.api_source_keys)assert.ok(symbolKeys.has(key),'Source symbol must exist: '+key);assert.ok(['candidate','blocked'].includes(e.status));assert.ok(e.candidate_example.independent_invariant.state);assert.equal(e.candidate_example.executable,false);assert.equal(e.verification.status,'not_run');assert.ok(e.priority.order>=0);}
 assert.equal(q.entries.find(e=>e.type.endsWith('.Spiral')).status,'blocked');
 assert.equal(q.counts.verified,0);
});

const metadataType=(name,base_type,constructors=[],members=[],extra={})=>({name,base_type,constructors,members,interfaces:[],complete:true,is_abstract:false,is_interface:false,is_enum:false,...extra});
test('full scope includes constructible ModelObjects and groups public document actions, not UI helpers',()=>{
 const r=buildRegistry([],[],[]);
 const model='TFlex.Model.ModelObject',object2d='TFlex.Model.Model2D.Object2D';
 reconcileMetadata(r,{mode:'reflection_only_no_execution',assemblies:[{name:'TFlexAPI',complete:true,diagnostics:[],types:[
  metadataType(model,'System.Object'),metadataType(object2d,model),
  metadataType('TFlex.Model.Model2D.Area',object2d,['Void .ctor(TFlex.Model.Document)']),
  metadataType('TFlex.Model.Model2D.FreeNode',object2d,['Void .ctor(TFlex.Model.Document)']),
  metadataType('TFlex.Model.Variable',model,['Void .ctor(TFlex.Model.Document, System.String, Double)']),
  metadataType('TFlex.Model.Model3D.LCS',model),
  metadataType('TFlex.Model.Model3D.PointsLCS','TFlex.Model.Model3D.LCS',['Void .ctor(TFlex.Model.Document)']),
  metadataType('TFlex.Model.Model3D.PrivateCtorNode',model,[]),
  metadataType('TFlex.Model.Model2D.AbstractNode',object2d,['Void .ctor(TFlex.Model.Document)'],[],{is_abstract:true}),
  metadataType('TFlex.UI.Dialog','System.Object',['Void .ctor(TFlex.Model.Document)']),
  metadataType('TFlex.Model.Document','System.Object',[],[{kind:'Method',name:'Save',signature:'Boolean Save()'},{kind:'Method',name:'Save',signature:'Boolean Save(SaveOptions)'},{kind:'Method',name:'SaveAs',signature:'Boolean SaveAs(String)'}]),
  metadataType('TFlex.Application','System.Object',[],[{kind:'Method',name:'OpenDocument',signature:'Document OpenDocument(String)'},{kind:'Method',name:'OpenFileDialog',signature:'String OpenFileDialog(String)'}])
 ]}]});
 const groups=r.capability_groups.filter(isEngineeringCapability);
 assert.equal(groups.length,6);assert.equal(r.summary.verified_coverage.total,0);
 for(const name of ['Area','FreeNode','Variable','PointsLCS'])assert.ok(groups.some(g=>g.type.endsWith('.'+name)));
 assert.ok(!groups.some(g=>/\.(LCS|Dialog|PrivateCtorNode|AbstractNode)$/.test(g.type)));
 const save=groups.find(g=>g.service_id==='document.save');assert.equal(save.action_members.length,3);
 assert.equal(groups.filter(g=>g.service_id==='document.save').length,1);
 assert.equal(fullEngineeringCapabilityCoverage(groups).verified,0);
 assert.equal(generateEngineeringQueue(r).group_count,6);
});
test('IO adapters require a concrete Document constructor and inherited import/export action',()=>{
 const r=buildRegistry([],[],[]);
 reconcileMetadata(r,{mode:'reflection_only_no_execution',assemblies:[{name:'TFlexAPI',complete:true,diagnostics:[],types:[
  metadataType('TFlex.Model.ExportTo','System.Object',[],[{kind:'Method',name:'Export',signature:'Boolean Export(String)'}],{is_abstract:true}),
  metadataType('TFlex.Model.ExportToSTEP','TFlex.Model.ExportTo',['Void .ctor(TFlex.Model.Document)']),
  metadataType('TFlex.Model.ExportToDialog','System.Object',['Void .ctor(TFlex.Model.Document)']),
  metadataType('TFlex.Model.ExportToSTEP+ColorModelType','System.Enum',[],[],{is_enum:true}),
  metadataType('TFlex.Model.ExportToNoDocument','TFlex.Model.ExportTo',['Void .ctor()'])
 ]}]});
 const groups=r.capability_groups.filter(isEngineeringCapability);assert.equal(groups.length,1);assert.equal(groups[0].type,'TFlex.Model.ExportToSTEP');assert.equal(groups[0].capability_kind,'io_adapter');assert.equal(groups[0].action_members[0].name,'Export');
});
test('partial installed metadata does not remove a documented document service as absent',()=>{
 const r=buildRegistry([{id:'M:TFlex.Application.OpenDocument(System.String)',kind:'method',type:'TFlex.Application',assembly:'TFlexAPI',source_file:'api.xml'}],[],[]);
 reconcileMetadata(r,{mode:'reflection_only_no_execution',assemblies:[{name:'TFlexAPI',complete:false,types:[],diagnostics:['incomplete']}]});
 const service=r.capability_groups.find(g=>g.service_id==='document.open');assert.ok(service);assert.equal(service.installed_public,null);assert.equal(service.metadata_complete,false);assert.equal(r.symbols.length,1);
});
