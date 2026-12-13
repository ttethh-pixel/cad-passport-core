// Offline metamorphic tests. The detector never receives the answers or case name.
// Run from the repository root with node scripts/pilot-120/transfer130.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {align129,compare129} from '../../mcp/vision/align129.mjs';
import {ring129} from '../../mcp/vision/tangents129.mjs';
import {checkLocal126} from '../../mcp/vision/local126.mjs';
const versions=[{name:'129',align:align129,compare:compare129}];
if(!process.argv.includes('--baseline')){
  const {align130,compare130}=await import('../../mcp/vision/align130.mjs');
  versions.push({name:'130',align:align130,compare:compare130});
}
const results=[];
function record(v,family,scenario,axis,scale,offset,order,width,expect,got){
  results.push([v,family,scenario,axis,scale,offset,order,width,expect,got,Number(expect===got)]);
}
const scenarios={
 direct:'CONSISTENT',mirror:'CONSISTENT',mirror_in:'CONSISTENT',mirror_out:'CONSISTENT',
 direct_flip:'CONSISTENT',mirror_flip:'CONSISTENT',
 wrong_joint:'CHECK_BASES',flip_wrong_joint:'CHECK_BASES',
 wrong_number:'VALUE_CONFLICT',mirror_number:'VALUE_CONFLICT',
 wrong_unit:'CHECK_DIRECTION_OR_KIND',diameter:'CHECK_DIRECTION_OR_KIND',
 competing:'NONE',offset:'NONE',overlap:'NONE',center:'CHECK_DIRECTION_OR_KIND'
};
// Build local intervals from two physical wall positions. Raster placement is
// applied independently to each view. The local handedness remains known.
for(const [scenario,expected] of Object.entries(scenarios))
for(const vertical of [false,true])for(const scale of [1,2,4])
for(const move of [-2,2])for(const order of [0,1]){
  const mirror=scenario.startsWith('mirror');
  const base=41+scale*13+move,span=99*scale,depth=39*scale;
  const shift=mirror?move:0;
  const pos=[base,base+shift],rows=[57,57+depth+(scenario==='overlap'?-5:60)];
  const limits=scenario==='center'?[21*scale,78*scale]:[11*scale,37*scale];
  const jitter=scenario==='mirror_in'?-1:scenario==='mirror_out'?1:scenario==='offset'?8:0;
  const point=(u,v)=>vertical?[v,u]:[u,v];
  const views=[0,1].map(k=>({id:'projection-'+k,box:[...point(pos[k],rows[k]),...point(span+1,depth)]}));
  const links=[],items=[],answers=[];
  for(const k of [0,1]){
    const label_id='ink-'+k,view_id=views[k].id,caption_id='caption-'+k;
    // The second view may be reflected physically and/or digitised in
    // reverse order. Keep the wall names attached to the original endpoints.
    const wallIndices=k===1&&mirror!==scenario.includes('flip')?[1,0]:[0,1];
    const anchors=wallIndices.map(n=>point(pos[k]+(k&&mirror?span-limits[n]:limits[n])+k*jitter,rows[k]-13));
    links.push({label_id,view_id,anchors,status:'review'});
    const role=k?'front':'bottom',possible_axis=vertical?'Z':'X';
    const ref={label_id,view_id,caption_id,role};
    items.push({...ref,anchors_px:anchors,possible_axis,status:'review'});
    const [from,to]=wallIndices.map(n=>'wall-'+n);
    const dia=k&&scenario==='diameter';
    answers.push({...ref,from:k&&scenario==='wrong_joint'?'other':k&&scenario==='flip_wrong_joint'?to:from,
      to:k&&scenario==='flip_wrong_joint'?from:to,kind:dia?'diameter':'linear',unit:k&&scenario==='wrong_unit'?'cm':'mm',
      axis:possible_axis,text:dia?'Ø26':k&&scenario.endsWith('number')?'27':'26'});
  }
  if(scenario==='competing')links.push({...links[1],label_id:'other-ink'});
  if(order)links.reverse();
  const sheet={material:{views},dimensions:{local122:{local_links:links}}};
  const review=checkLocal126({items},answers);
  for(const v of versions){
    const copy=structuredClone(sheet);
    const alignment=v.align(copy);
    assert.deepEqual(copy,sheet);
    let result='NONE';
    if(alignment?.pairs?.length){
      assert(alignment.review_only);
      const check=v.compare(alignment,structuredClone(review));
      assert(check.review_only);
      result=check.pairs.length===1?check.pairs[0].result:'MULTIPLE';
    }
    record(v.name,'views',scenario,vertical?'V':'H',scale,move,order,'',expected,result);
  }
}
// Independent synthetic contours sampled with 3 by 3 pixel coverage.
for(const family of ['circle','ellipse','box','arc','neighbor'])
for(const radius of [49,76,120])for(const width of [1,2,3])
for(const phase of [0,.4]){
  const x=7+radius%11,y=11+radius%7,size=2*radius+1;
  const w=size+x+11,h=size+y+11,data=Buffer.alloc(4*w*h,255);
  for(let v=0;v<h;v++)for(let u=0;u<w;u++){
    let n=0;
    for(const i of [-1,0,1])for(const j of [-1,0,1]){
      const a=u+i/3-x-radius-phase,b=v+j/3-y-radius+phase;
      const distance=family==='box'?Math.max(Math.abs(a),Math.abs(b)):Math.hypot(a,b*(family==='ellipse'?1.2:1));
      const hole=family==='arc'&&a>0&&b>0;
      const target=family==='neighbor'?radius-6:radius;
      if(!hole&&Math.abs(distance-target)<=width/2)n++;
    }
    const k=4*(v*w+u);
    data.fill(Math.round(255*(1-n/9)),k,k+3);
  }
  const hit=ring129({width:w,height:h,data},[x,y,size,size]);
  record('129','contour',family,'',radius,phase,'',width,family==='circle'?'RING':'NONE',hit?'RING':'NONE');
}
const header='rule,family,scenario,orientation,scale_or_radius,offset_px,reverse_order,width_px,expected,observed,ok';
if(!process.argv.includes('--baseline')){
  fs.writeFileSync(new URL('../../docs/results/transfer130.csv',import.meta.url),[header,...results.map(r=>r.join(','))].join('\n')+'\n');
}
for(const family of ['views','contour'])for(const {name} of versions){
  const rows=results.filter(r=>r[0]===name&&r[1]===family);
  if(!rows.length)continue;
  const errors=rows.filter(r=>!r.at(-1));
  const fp=errors.filter(r=>r[9]==='CONSISTENT'||r[9]==='RING');
  console.log({family,name,total:rows.length,errors:errors.length,fp:fp.length,
    byCase:Object.fromEntries(Object.entries(Object.groupBy(errors,r=>r[2])).map(([k,g])=>[k,g.length]))});
  if((family==='contour'||name==='130')&&errors.length)process.exitCode=1;
}
