import test from 'node:test';
import assert from 'node:assert/strict';
import {threadedPlateGeometry,correctedThreadDraft} from '../mcp/vision/thread-geometry.mjs';

function fixture(){
 const src={width:500,height:380,data:new Uint8Array(500*380*4).fill(255)};
 const mark=(x,y)=>{x=Math.round(x);y=Math.round(y);if(x>=0&&x<src.width&&y>=0&&y<src.height)src.data.fill(0,4*(y*src.width+x),4*(y*src.width+x)+3);};
 const segments=[];
 function line(id,a,b){const length=Math.hypot(b[0]-a[0],b[1]-a[1]);for(let i=0;i<=Math.ceil(length);i++)mark(a[0]+(b[0]-a[0])*i/Math.ceil(length),a[1]+(b[1]-a[1])*i/Math.ceil(length));segments.push({id,a,b,length,axis:a[0]===b[0]?'y':a[1]===b[1]?'x':'oblique'});}
 const views=[{id:'V1',kind:'view',reviewed:true,box:[0,0,500,235]},{id:'V2',kind:'section',reviewed:true,box:[0,240,500,125]}];
 line('left',[80,75],[80,195]);line('right',[320,75],[320,195]);line('top',[80,75],[320,75]);line('bottom',[80,195],[320,195]);
 line('xw',[80,202],[80,214]);line('yw',[326,195],[344,195]);line('cx',[182,65],[182,226]);line('cy',[70,147],[344,147]);
 for(let k=0;k<360;k++){const a=k*Math.PI/180;mark(182+20*Math.cos(a),147+20*Math.sin(a));if(k<275)mark(182+24*Math.cos(a),147+24*Math.sin(a));}
 line('lead',[196,132],[385,67]);line('shelf',[385,67],[478,67]);
 for(const [id,x] of [['sl',80],['sr',320],['il',162],['ir',202],['ml',158],['mr',206]])line(id,[x,260],[x,320]);
 for(const y of [260,320]){line('railL'+y,[80,y],[162,y]);line('railR'+y,[202,y],[320,y]);}
 const edge=(id,mm,role,view_id,axis,anchors,box,contacts)=>{const i=axis==='x'?0:1;const span=anchors.map(a=>a[i]);return {id,mm,role,view_id,kind:'linear',flags:[],box,line:{axis,anchors,span,length:span[1]-span[0],extensions:[id+'a',id+'b'],arrow_evidence:[true,true],...(contacts&&{outer_support:{contacts}})}};};
 const edges=[edge('m1',40,'size','V1','x',[[80,35],[320,35]],[170,15,24,18],[[80,75],[320,75]]),edge('m2',20,'size','V1','y',[[40,75],[40,195]],[10,120,24,18],[[80,75],[80,195]]),edge('m3',17,'location','V1','x',[[80,220],[182,220]],[120,203,24,18]),edge('m4',8,'location','V1','y',[[350,147],[350,195]],[357,165,24,18]),edge('m5',10,'size','V2','y',[[350,260],[350,320]],[357,280,24,18],[[320,260],[320,320]])];
 const record={source:{sha256:'synthetic'},ocr:{candidates:[{id:'m6',kind:'thread',text:'M8×1.25-6H THRU',role:'size',box:[383,48,90,15]}]},body:{ignored_ids:[]}};
 const draft={ops:[['block','m1','m2','m5'],['hole',8,['half','m1'],['half','m2']]],size_mm:[40,20,10],datum:{center:[0,0,0],axes:['X','Y','Z']},views,evidence:[]};
 return {record,draft,geometry:{views,segments,circles:[{center:[182,147],radius:20,support:1}]},graph:{edges},src};
}
const prove=f=>threadedPlateGeometry(f.record,f.draft,f.geometry,f.graph,f.src);

test('metric thread off centre: two exterior datums, leader and open section',()=>{
 const f=fixture(),p=prove(f);
 assert.equal(p.kind,'thread_geometry_proved',JSON.stringify(p));
 assert.deepEqual(p.coordinates.map(c=>c.value_mm),[-3,-2]);
 assert.equal(p.thread.pitch_mm,1.25);assert.equal(p.thread.fit,'6H');
 assert.deepEqual(p.section.major_wall_ids,['ml','mr']);
 const corrected=correctedThreadDraft(f.draft,p);
 assert.deepEqual(corrected.ops[1],['thread_hole','m6',['sub','m3',['half','m1']],['sub','m4',['half','m2']],'Z']);
 assert(corrected.unresolved.some(s=>s.includes('pilot_diameter_mm')));
});

test('same nominal on wrong supports, ambiguous rim and absent section proof remain blocked',()=>{
 const f=fixture();f.graph.edges[2].line.anchors=[[100,220],[202,220]];f.graph.edges[2].line.span=[100,202];assert.equal(prove(f).reason,'THREAD_COORDINATE_SUPPORT_UNPROVED');
 const g=fixture();g.geometry.circles.push({center:[260,147],radius:20,support:1});assert.equal(prove(g).reason,'THREAD_RIM_AMBIGUOUS');
 const h=fixture();h.geometry.segments=h.geometry.segments.filter(s=>s.id!=='ml');assert.equal(prove(h).reason,'THREAD_SECTION_UNPROVED');
});

test('callout on wrong view or ignored source does not certify thread',()=>{
 const f=fixture();f.record.body.ignored_ids=['m6'];assert.equal(prove(f).reason,'THREAD_CALLOUT_UNPROVED');
 const g=fixture();g.geometry.views=structuredClone(g.geometry.views);g.geometry.views[0].box=[0,10,500,225];assert.equal(prove(g).reason,'THREAD_VIEW_GEOMETRY_MISMATCH');
 const h=fixture();h.geometry.segments=h.geometry.segments.filter(s=>s.id!=='lead');assert.equal(prove(h).reason,'THREAD_LEADER_UNPROVED');
});
