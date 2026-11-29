import assert from 'node:assert/strict';
import test from 'node:test';
import {planDrawingViews} from '../mcp/drawing-view-plan.mjs';
import {validateOperation} from '../mcp/catalog.mjs';

test('drawings with internal details in two planes get two orthogonal sections',()=>{
 const standard=planDrawingViews({part_class:'bushing',axis:'Z'});
 assert.equal(standard.views.filter(view=>view.role==='section').length,1);
 const input={part_class:'stepped_part',axis:'Z',features:['non_axisymmetric','internal_features_in_two_planes']};
 const plan=planDrawingViews(input);
 const sections=plan.views.filter(view=>view.role==='section');
 assert.equal(sections.length,2);
 assert.equal(sections[0].direction.reduce((n,x,i)=>n+x*sections[1].direction[i],0),0);
 assert.match(plan.execution_hint,/include_contours/);
 assert.match(planDrawingViews({...input,axis:'X'}).execution_hint,/поддерживает исходный вид вдоль Z/);
});

test('second section requires distinct direction and identity; dimensions accept explicit views',()=>{
 const input={section_kind:'simple',additional_section:{name:'longitudinal',label:'Б',angle_deg:0,position_mm:[115,220]}};
 assert.deepEqual(validateOperation('create_flange_drawing',input),input);
 for(const change of [{angle_deg:270},{name:'section-primary'}])
   assert.throws(()=>validateOperation('create_flange_drawing',
     {...input,additional_section:{...input.additional_section,...change}}),/different section direction/);
 const dimension={view:'longitudinal',section_linear:{mid_x_mm:0,mid_y_mm:5,length_mm:20}};
 assert.deepEqual(validateOperation('add_section_linear_dimension',dimension),dimension);
 const horizontal={...dimension,section_linear:{...dimension.section_linear,direction:'horizontal'}};
 assert.deepEqual(validateOperation('add_section_linear_dimension',horizontal),horizontal);
 assert.throws(()=>validateOperation('add_section_linear_dimension',
   {...horizontal,section_linear:{...horizontal.section_linear,direction:'diagonal'}}));
});

test('native drawing styles expose only qualified values and keep manual and automatic styles separate',()=>{
 const section={section_kind:'simple',show_section_captions:true,section_caption_gap_mm:14};
 assert.deepEqual(validateOperation('create_flange_drawing',section),section);
 assert.throws(()=>validateOperation('create_flange_drawing',{...section,show_section_captions:false}),/GAP_REQUIRES_CAPTIONS/);
 assert.throws(()=>validateOperation('create_flange_drawing',{...section,section_label:{text:'А–А',x_mm:0,y_mm:85}}),/CAPTION_CONFLICT/);
 const end_leader={diameter_mm:10,center_x_mm:0,center_y_mm:0,text:'4 отв.',angle_deg:45,offset_x_mm:12,offset_y_mm:15,arrow_style:'filled'};
 assert.deepEqual(validateOperation('add_end_leader',{end_leader}),{end_leader});
 assert.throws(()=>validateOperation('add_end_leader',{end_leader:{...end_leader,arrow_type:3}}),/ARROW_STYLE_CONFLICT/);
 const end_radial={radius_mm:10,center_x_mm:0,center_y_mm:0,start_x_mm:10,start_y_mm:0,end_x_mm:-10,end_y_mm:0,
   angle_deg:-60,offset_mm:12,placement:'opposite'};
 assert.deepEqual(validateOperation('add_end_radial_dimension',{end_radial}),{end_radial});
 assert.throws(()=>validateOperation('add_end_radial_dimension',{end_radial:{...end_radial,placement:'floating'}}));
});

test('explicit perpendicular supports are rejected before a linear dimension can alter CAD',()=>{
 const first={mid_x_mm:0,mid_y_mm:0,length_mm:20,end:false,direction:'horizontal'};
 const second={...first,mid_y_mm:20,direction:'vertical'};
 assert.throws(()=>validateOperation('add_section_between_dimension',
   {section_between:{first,second,expected_mm:20}}),/SUPPORTS_NOT_PARALLEL/);
});
