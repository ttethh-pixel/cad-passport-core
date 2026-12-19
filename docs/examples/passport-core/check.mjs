import {readFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {version as geometryVersion,contourIssues,provenanceIssues} from './geometry.mjs';
import {version as scopeVersion,checkRevision,checkSupportId} from './v1.mjs';

// Example adapter for this four-hole fixture. In a real adapter the current
// scope, expected groups, reviewed views, and required supports are independently
// obtained from the source and the saved state before accepting converted data.
const result=issues=>({contract_ok:issues.length===0,ready_for_construction:false,
 versions:{geometry:geometryVersion,scope:scopeVersion},issues});
const within=(outer,inner)=>inner[0]>=outer[0]&&inner[1]>=outer[1]&&inner[0]+inner[2]<=outer[0]+outer[2]&&inner[1]+inner[3]<=outer[1]+outer[3];
const unique=values=>Array.isArray(values)&&values.every(x=>typeof x==='string'&&x.trim())&&new Set(values).size===values.length;
function reviewExample(input){
 const scope=checkRevision(input?.scope,input?.request_scope);
 if(!scope.ok)return result([{code:scope.reason}]);
 const {body,groups,observations,support_options,required_groups,required_parameters,required_bindings,bindings}=input;
 const issues=[...provenanceIssues(body,{requireProvenance:true}),...contourIssues({groups,observations})];
 // Do not dereference incomplete or ambiguous transferred objects.
 if(issues.some(issue=>issue.code==='PORTABLE_BODY_CONTRACT'||issue.code.startsWith('CONTOUR_')&&issue.code.endsWith('INVALID')))
  return result(issues);
 const features=new Map(body.features.map(f=>[f.id,f])),views=new Map(body.passport.views.map(v=>[v.id,v]));
 const active=new Set(body.candidate_ids.filter(id=>!body.ignored_ids?.includes(id)));
 if(!Array.isArray(required_groups)||!required_groups.length||!unique(required_groups.map(g=>g?.source)))issues.push({code:'EXPECTED_GROUP_CATALOGUE_REQUIRED'});
 else{
  for(const expected of required_groups){
   const actual=groups.filter(g=>g.source===expected.source);
   if(actual.length!==1||actual[0].count!==expected.count||!isDeepStrictEqual([...actual[0].feature_ids].sort(),Array.isArray(expected.feature_ids)?[...expected.feature_ids].sort():null)||!active.has(expected.source)||actual[0].feature_ids.some(id=>!features.has(id)))
    issues.push({code:'GROUP_MAPPING_UNPROVED',source:expected.source});
  }
  if(groups.length!==required_groups.length)issues.push({code:'GROUP_MAPPING_UNPROVED'});
 }
 if(!Array.isArray(required_parameters)||!required_parameters.length||!unique(required_parameters.map(p=>p?.parameter)))issues.push({code:'REQUIRED_PARAMETER_CATALOGUE_MISSING'});
 else for(const expected of required_parameters){
  const [feature,name,...extra]=expected.parameter.split('.'),f=features.get(feature),p=f?.parameters[name];
  if(extra.length||!p||!f.required.includes(name)||expected.source_ref!==undefined&&p.source_ref!==expected.source_ref||
     expected.from!==undefined&&!isDeepStrictEqual(p.provenance?.from,expected.from))issues.push({code:'PARAMETER_MAPPING_UNPROVED',parameter:expected.parameter});
 }
 for(const observation of observations){
  const feature=features.get(observation.feature_id),view=views.get(observation.view_id);
  const mappings=groups.filter(g=>g.feature_ids.includes(observation.feature_id));
  if(!feature||!view?.reviewed||!feature.view_ids.includes(view.id)||!within(view.box,observation.box)||mappings.length!==1)
   issues.push({code:'CONTOUR_MAPPING_UNPROVED',id:observation.id});
 }
 if(!Array.isArray(required_bindings)||!required_bindings.length||!unique(required_bindings.map(b=>b?.parameter))||!Array.isArray(bindings))
  issues.push({code:'REQUIRED_BINDING_CATALOGUE_MISSING'});
 else{
  for(const expected of required_bindings){
   const matches=bindings.filter(b=>b?.parameter===expected.parameter);
   const [feature,name,...extra]=expected.parameter.split('.');
   if(extra.length||matches.length!==1||!['ref','view','axis'].every(k=>matches[0][k]===expected[k])||features.get(feature)?.parameters[name]?.source_ref!==expected.ref||
      !features.get(feature)?.view_ids.includes(expected.view)){
    issues.push({code:'BINDING_MAPPING_UNPROVED',parameter:expected.parameter});continue;
   }
   const check=checkSupportId(support_options,matches[0],{overallPair:true});
   if(!check.ok)issues.push({code:check.reason,parameter:expected.parameter});
  }
  if(bindings.length!==required_bindings.length)issues.push({code:'BINDING_MAPPING_UNPROVED'});
 }
 return result(issues);
}

try{
 const input=JSON.parse(await readFile(process.argv[2],'utf8'));
 const output=reviewExample(input);console.log(JSON.stringify(output));if(!output.contract_ok)process.exitCode=1;
}catch(error){console.log(JSON.stringify(result([{code:'INPUT_INVALID',message:error.message}])));process.exitCode=1;}
