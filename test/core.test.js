import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {
  scopeVersion, geometryVersion, checkRevision, checkSupportId, sameSupportEvidence,
  contourIssues, provenanceIssues, invalidateDependentFacts, typedContourIssues
} from 'cad-passport-core';
import * as geometry from 'cad-passport-core/geometry';
import * as scope from 'cad-passport-core/v1';

const fixture = name => JSON.parse(readFileSync(new URL('fixtures/' + name, import.meta.url)));
const tflex = () => fixture('tflex-four-holes.json');
const kompas = () => fixture('kompas-bracket.json');
const xywh = ([l,t,r,b]) => [l,t,r-l,b-t];

// Explicit fixture adapter. A KOMPAS rectangle is not proof of a circular contour.
function kompasBody(raw) {
  const dimensions = new Map(raw.dimensions.map(d => [d.id,d]));
  const provenance = new Map(raw.geometry.provenance.map(p => [p.dimension,p]));
  return {
    candidate_ids: raw.dimensions.map(d => d.id),
    ignored_ids: [],
    features: raw.features.map(f => {
      const parameters = {};
      for (const dim of f.dimensions) {
        const d = dimensions.get(dim);
        assert.equal(provenance.get(dim).status,'read');
        for (const field of d.fields) {
          const suffix = field.role === 'nominal' ? '' : '.' + field.role;
          parameters[dim + '_' + field.role] = {
            value: field.value, unit: field.unit === 'count' ? 'pcs' : field.unit,
            status: 'confirmed', candidate_ids: [dim], source_ref: dim + suffix,
            source_box: xywh(d.region.box), provenance: {kind:'read'}
          };
        }
      }
      return {
        id: f.id, view_ids: f.views, required: Object.keys(parameters), parameters,
        depends_on: raw.geometry.features.find(g=>g.id===f.id).depends_on
      };
    }),
    passport: {
      views: raw.views.map(v=>({id:v.id,kind:v.kind,reviewed:v.reviewed,box:xywh(v.region.box)})),
      steps: raw.steps.map(s=>({id:s.id,feature_ids:s.features}))
    }
  };
}

const kompasContours = raw => raw.geometry.observations.map(o=>({
  id:o.id, feature_id:o.feature, view_id:o.view, kind:o.kind, form:o.form,
  count:o.count, box:xywh(o.region.box)
}));

test('public entry points retain existing core functions and versions',()=>{
  assert.equal(scopeVersion,'1.2.0');
  assert.equal(geometryVersion,'1.1.0');
  assert.equal(checkRevision,scope.checkRevision);
  assert.equal(contourIssues,geometry.contourIssues);
});

test('T-FLEX saved four-hole example passes core checks; missing contour fails',()=>{
  const f=tflex();
  assert(checkRevision(f.scope,f.request_scope).ok);
  assert.deepEqual(provenanceIssues(f.body,{requireProvenance:true}),[]);
  assert.deepEqual(contourIssues(f),[]);
  assert(checkSupportId(f.support_options,f.bindings[0],{overallPair:true}).ok);
  f.observations.pop();
  assert(contourIssues(f).some(i=>i.code==='CONTOUR_VIEW_COUNT'&&i.actual===3));
});

test('T-FLEX stale or foreign binding and changed evidence fail',()=>{
  const f=tflex();
  assert.equal(checkRevision(f.scope,{...f.request_scope,revision:6}).reason,'REVISION_STALE');
  assert.equal(checkSupportId(f.support_options,{...f.bindings[0],ref:'m-holes'},{overallPair:true}).reason,'SUPPORT_SOURCE_MISMATCH');
  assert.equal(sameSupportEvidence(f.support_options[0],{...f.support_options[0],anchors_px:[[10,100],[100,100]]}),false);
});

test('T-FLEX recalculates only dependent dimensions after a changed source',()=>{
  const f=tflex(),next=structuredClone(f.body);
  next.features[0].parameters.width.value=44;
  const result=invalidateDependentFacts(f.body,next,{revision:8});
  assert.deepEqual(result.invalidated.sort(),['holes.offset','stock.half']);
  assert.deepEqual(result.steps,['stock-step','holes-step']);
  assert.deepEqual(next.features[1].parameters.diameter,f.body.features[1].parameters.diameter);
  assert(provenanceIssues(next).some(i=>i.reason==='SOURCE_CHANGED'));
  for(const [index,name] of [[0,'half'],[1,'offset']]){
    const p=next.features[index].parameters[name];
    p.value=22;p.status='derived';delete p.provenance.invalidated_by;delete p.provenance.invalidated_revision;
  }
  assert.deepEqual(provenanceIssues(next,{requireProvenance:true}),[]);
});

test('KOMPAS saved bracket fixture preserves typed contours and dimensional provenance',()=>{
  const raw=kompas(),body=kompasBody(raw),expected=kompasContours(raw);
  assert.deepEqual(provenanceIssues(body,{requireProvenance:true}),[]);
  assert.deepEqual(typedContourIssues({expected,observations:kompasContours(raw)}),[]);
  assert.equal(expected.length,8);
  const lost=structuredClone(raw);lost.geometry.observations.pop();
  assert.deepEqual(typedContourIssues({expected,observations:kompasContours(lost)}),[
    {code:'TYPED_CONTOUR_MISSING',id:'BBore',feature_id:'Bore',view_id:'B'}
  ]);
  const changed=structuredClone(raw);changed.geometry.observations[4].kind='section_line';
  assert(typedContourIssues({expected,observations:kompasContours(changed)}).some(i=>i.code==='TYPED_CONTOUR_MISMATCH'));
  assert(typedContourIssues({expected,observations:[...expected,expected[0]]}).some(i=>i.code==='TYPED_CONTOUR_REFERENCE_INVALID'));
  assert(typedContourIssues({expected,observations:[...expected,{...expected[0],id:'unknown'}]}).some(i=>i.code==='TYPED_CONTOUR_UNREVIEWED'));
  assert(typedContourIssues({expected:[],observations:[]}).some(i=>i.code==='TYPED_CONTOUR_CATALOGUE_REQUIRED'));
});

test('KOMPAS fixture scope rejects stale request and changed document',()=>{
  const raw=kompas();
  // Synthetic fixture has no raster or real revision; use a test scope only.
  const current={drawing_id:'kompas-bracket-fixture',source_sha256:createHash('sha256').update(JSON.stringify(raw)).digest('hex'),revision:2};
  assert(checkRevision(current,{...current}).ok);
  assert.equal(checkRevision(current,{...current,revision:1}).reason,'REVISION_STALE');
  assert.equal(checkRevision(current,{...current,drawing_id:'foreign'}).reason,'DRAWING_MISMATCH');
  // This fixture contains no native extension-line IDs or axes.
  assert.equal(checkSupportId([],{support_id:'missing',ref:'BaseSize',view:'A',axis:'X'},{overallPair:true}).reason,'SUPPORT_NOT_FOUND');
});

test('KOMPAS saved 30 to 32 base-size correction revisits its dependent features',()=>{
  const raw=kompas(),prior=kompasBody(raw);
  const previousReadings=raw.dimensions.map(d=>({id:d.id,text:d.raw,box:xywh(d.region.box)}));
  raw.dimensions[0].raw='32';raw.dimensions[0].fields[0].value=32;
  const next=kompasBody(raw),readings=raw.dimensions.map(d=>({id:d.id,text:d.raw,box:xywh(d.region.box)}));
  const result=invalidateDependentFacts(prior,next,{oldReadings:previousReadings,readings,revision:3});
  assert.deepEqual(result.changed,['Base.BaseSize_nominal']);
  assert.deepEqual(result.features.sort(),['Base','Bore','Notches','Ribs']);
  assert.deepEqual(result.steps.sort(),['Base','Bore','Notches','Ribs']);
  assert.deepEqual(next.features[1].parameters,prior.features[1].parameters);
  assert.deepEqual(result.invalidated,[]); // No dimension formula is declared in this fixture.
  assert.deepEqual(provenanceIssues(next,{requireProvenance:true}),[]);
});
