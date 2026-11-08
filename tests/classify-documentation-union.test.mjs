import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {classifyDocumentationUnion} from '../scripts/classify-documentation-union.mjs';

const record=(id,assembly='A',visibility='public',version='17.1.30.0')=>({key:`${assembly}|${id}`,id,assembly,provenance:[{kind:'chm_leaf',id,page:'synthetic.htm',sha256:'a'.repeat(64),signature:id,visibility,version,assembly}]});
const registry=(symbols=[],capability_groups=[])=>({symbols,capability_groups});
test('preserves every existing registry record exactly, including statuses and evidence',()=>{
 const old={key:'A|T:Example.Box',assembly:'A',id:'T:Example.Box',kind:'type',status:'verified',reason:'existing',evidence:[{kind:'test'}],operation_ids:['x']},r=registry([old],[{key:'group',engineering_capability:true,status:'candidate'}]);
 const snapshot=structuredClone(r),out=classifyDocumentationUnion([record(old.id),record('P:Example.Box.Value')],r);
 assert.strictEqual(out.symbols[0],old);assert.deepEqual(r,snapshot);assert.deepEqual(out.symbols[0],snapshot.symbols[0]);assert.equal(out.summary.existing_symbols_preserved,1);assert.equal(out.summary.classified_symbols,2);assert.equal(out.summary.classification_ratio,1);assert.equal(out.additions[0].status,'documented');assert.deepEqual(out.additions[0].operation_ids,[]);
});
test('resolves longest known type prefix, including nested types and explicit interface method names',()=>{
 const out=classifyDocumentationUnion([record('T:TFlex.Model.Model3D.Box'),record('T:TFlex.Model.Model3D.Box.Nested'),record('M:TFlex.Model.Model3D.Box.Nested.IFoo.Run(System.Int32)'),record('P:TFlex.Model.Model3D.Box.Value')],registry());
 assert.equal(out.additions[2].defining_type,'TFlex.Model.Model3D.Box.Nested');assert.equal(out.additions[2].domain,'3D');assert.equal(out.additions[3].defining_type,'TFlex.Model.Model3D.Box');assert.equal(out.additions[3].role,'engineering_parameter_contract');
});
test('type-prefix resolution remains assembly qualified and unresolved is explicit',()=>{
 const out=classifyDocumentationUnion([record('T:Example.Box','A'),record('M:Example.Box.Run','B')],registry());
 assert.equal(out.additions[1].defining_type,null);assert.equal(out.additions[1].domain,'unresolved');assert.equal(out.summary.unresolved_defining_type,1);assert.equal(out.additions[1].installed_member_reconciliation,'pending');
});
test('protected and unspecified declarations stay documented with pending member/version review',()=>{
 const r=record('M:Example.Box.Run','A','protected');r.provenance.push({...r.provenance[0],visibility:'unspecified',version:'17.1.33.0'});
 const out=classifyDocumentationUnion([record('T:Example.Box'),r,record('P:Example.Box.State','A','internal')],registry());
 const m=out.additions[1];assert.equal(m.status,'documented');assert.equal(m.accessibility,'uncertain');assert.equal(m.accessibility_uncertain,true);assert.deepEqual(m.documentation_versions,['17.1.30.0','17.1.33.0']);assert.deepEqual(m.evidence,r.provenance);assert.equal(out.additions[2].accessibility,'explicit_nonpublic_documentation');assert.equal(m.version_reconciliation,'pending');assert.ok(!('installed_type_presence' in m));
});
test('interface and enum roles use passive type metadata rather than name guesses',()=>{
 const groups=[{assembly:'A',type:'Example.Contract',metadata_is_interface:true},{assembly:'A',type:'Example.Mode',metadata_is_enum:true}];
 const out=classifyDocumentationUnion([record('T:Example.Contract'),record('M:Example.Contract.Run'),record('T:Example.Mode'),record('T:Example.IFiction')],registry([],groups));
 assert.equal(out.additions[0].role,'interface_contract');assert.equal(out.additions[1].role,'interface_contract');assert.equal(out.additions[2].role,'value_set_contract');assert.equal(out.additions[3].role,'infrastructure_contract');
});
test('geometry, UI, event and engineering methods remain documentation contracts',()=>{
 const out=classifyDocumentationUnion([record('T:TFlex.Geometry.Point'),record('M:TFlex.Geometry.Point.Normalize'),record('T:TFlex.Command.Tool'),record('E:TFlex.Command.Tool.Changed'),record('T:TFlex.Model.Document'),record('M:TFlex.Model.Document.#ctor(System.String)')],registry());
 assert.equal(out.additions[1].role,'geometry_helper_contract');assert.equal(out.additions[2].role,'interface_support_contract');assert.equal(out.additions[3].role,'notification_contract');assert.equal(out.additions[5].role,'engineering_method_contract');assert.ok(out.additions.every(x=>x.status==='documented'&&!('engineering_capability' in x)&&!('constructors' in x)));
});
test('rejects duplicate keys, incomplete unions, corrupt keys and canonical collisions',()=>{
 const r=record('T:Example.Box');assert.throws(()=>classifyDocumentationUnion([r,r],registry()),/Duplicate/);assert.throws(()=>classifyDocumentationUnion([],registry([{assembly:'A',id:r.id}])),/omits/);assert.throws(()=>classifyDocumentationUnion([{...r,key:'bad'}],registry()),/invalid/);assert.throws(()=>classifyDocumentationUnion([],registry([{assembly:'A',id:'M:X.Run()'},{assembly:'A',id:'M:X.Run'}])),/collision/);
});
test('canonical spelling aliases retain the original registry object without adding a symbol',()=>{
 const old={key:'A|M:Example.Box+Nested.Run()',assembly:'A',id:'M:Example.Box+Nested.Run()',status:'blocked'};
 const out=classifyDocumentationUnion([record('M:Example.Box.Nested.Run')],registry([old]));assert.strictEqual(out.symbols[0],old);assert.equal(out.additions.length,0);assert.equal(out.summary.classified_symbols,1);
});
test('optional local real union preserves all XML records and engineering groups',{skip:!process.env.TFLEX_DOCUMENTATION_UNION_REAL_INDEX||!process.env.TFLEX_DOCUMENTATION_UNION_REAL_REGISTRY},async()=>{
 const records=(await readFile(process.env.TFLEX_DOCUMENTATION_UNION_REAL_INDEX,'utf8')).trim().split(/\r?\n/).map(JSON.parse),existing=JSON.parse(await readFile(process.env.TFLEX_DOCUMENTATION_UNION_REAL_REGISTRY,'utf8'));
 const before=JSON.stringify(existing),out=classifyDocumentationUnion(records,existing);
 assert.equal(JSON.stringify(existing),before);assert.equal(out.summary.union_symbols,23213);assert.equal(out.summary.existing_symbols_preserved,17929);assert.equal(out.additions.length,5284);assert.equal(out.summary.unresolved_defining_type,0);assert.equal(existing.capability_groups.filter(g=>g.engineering_capability).length,281);
 existing.symbols.forEach((s,i)=>assert.strictEqual(out.symbols[i],s));assert.ok(out.additions.every(s=>s.status==='documented'&&s.installed_member_reconciliation==='pending'&&s.evidence.some(e=>e.kind==='chm_leaf')));
});
