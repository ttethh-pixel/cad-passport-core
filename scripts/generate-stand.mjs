import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {createRequire} from 'node:module';
import {validatePackageSteps} from '../mcp/cad-packages.mjs';
import {pixelHash} from '../mcp/pdm/stand.mjs';
const {PNG}=createRequire(new URL('../mcp/package.json',import.meta.url))('pngjs');
if(!process.argv[2])throw Error('Specify a new output directory');
const out=path.resolve(process.argv[2]);
await mkdir(out);
const root=path.join(out,'_Стенд','T-FLEX-20');
for(const folder of ['drawings','parts'])await mkdir(path.join(root,folder),{recursive:true});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const glyphs={
  '0':'75557','1':'26227','2':'71747','3':'71717','4':'55711','5':'74717','6':'74757','7':'71111','8':'75757','9':'75717',
  'S':'34716','L':'44447','W':'55572','T':'72222','H':'55755','D':'65556','X':'55255','Y':'55222',
  'Z':'71247','N':'57775','F':'74644','V':'55552','A':'25755','P':'75744','I':'72227','E':'74647','R':'65655',
  '=':'07070','-':'00700','.':'00002',' ':'00000',':':'02020','*':'05250'
};
function drawing(part){
  const image=new PNG({width:1000,height:850});image.data.fill(255);
  function point(x,y,tone=25){
    if(x<0||y<0||x>=image.width||y>=image.height)return;
    const i=(y*image.width+x)*4;image.data.fill(tone,i,i+3);
  }
  function line(x,y,u,v,tone=25){
    const n=Math.max(1,Math.ceil(Math.max(Math.abs(u-x),Math.abs(v-y))));
    for(let i=0;i<=n;i++){
      const a=Math.round(x+(u-x)*i/n),b=Math.round(y+(v-y)*i/n);
      point(a,b,tone);point(a+1,b,tone);
    }
  }
  function rect(x,y,w,h,tone){line(x,y,x+w,y,tone);line(x+w,y,x+w,y+h,tone);line(x+w,y+h,x,y+h,tone);line(x,y+h,x,y,tone);}
  function circle(x,y,r){
    for(let i=0;i<240;i++){
      const a=i*Math.PI/120,b=(i+1)*Math.PI/120;
      line(x+r*Math.cos(a),y+r*Math.sin(a),x+r*Math.cos(b),y+r*Math.sin(b));
    }
  }
  function label(s,x,y,scale=3){
    for(const c of s){
      const rows=glyphs[c]??glyphs[' '];
      for(let row=0;row<5;row++)for(let col=0;col<3;col++)if(Number(rows[row])&(4>>col))
        for(let i=0;i<scale;i++)for(let j=0;j<scale;j++)point(x+col*scale+i,y+row*scale+j);
      x+=4*scale;
    }
  }
  function horizontal(x,u,y,base,value){
    line(x,base,x,y-9,105);line(u,base,u,y-9,105);line(x,y,u,y,105);
    line(x,y,x+12,y-5,105);line(x,y,x+12,y+5,105);line(u,y,u-12,y-5,105);line(u,y,u-12,y+5,105);
    label(String(value),(x+u)/2-13,y-28);
  }
  const {x,y,h,round,holes}=part,cx=500,cy=253,s=4;
  rect(22,22,955,805); label(part.id,42,42,5);
  if(round)circle(cx,cy,x*s/2);else rect(cx-x*s/2,cy-y*s/2,x*s,y*s);
  for(const hole of holes){
    const u=cx+hole.x*s,v=cy-hole.y*s;
    circle(u,v,hole.d*s/2);line(u-7,v,u+7,v,145);line(u,v-7,u,v+7,145);
  }
  horizontal(cx-x*s/2,cx+x*s/2,cy+y*s/2+52,cy+y*s/2,round?'D'+x:x);
  rect(cx-x*s/2,510,x*s,h*s);horizontal(cx-x*s/2,cx+x*s/2,510+h*s+35,510+h*s,x);
  for(const hole of holes)for(const dir of [-1,1]){
    const u=cx+s*(hole.x+dir*hole.d/2);
    for(let i=0;i<h*s;i+=10)line(u,512+i,u,Math.min(510+h*s,518+i),111);
  }
  label(`X=${x} Y=${y} H=${h}`,40,674);
  holes.forEach((hole,i)=>label(`D${hole.d} X=${hole.x} Y=${hole.y}`,40+Math.floor(i/3)*420,709+i%3*30));
  rect(788,783,189,44);label(part.id,810,796);
  return PNG.sync.write(image);
}
const index=[];
for(let n=1;n<=20;n++){
  const id='S'+String(n).padStart(2,'0'),round=n>=16;
  const x=round?34+2*n:44+2*n,y=round?x:30+2*n,h=7+n;
  const holes=[];
  if(n>=6&&n<=10)holes.push({d:4+n%3,x:0,y:0});
  if(n>=11&&n<=15)for(const [a,b] of [[-15,-10],[15,-10],[-15,10],[15,10]])holes.push({d:4+n%3,x:a,y:b});
  if(round)holes.push({d:20+n%4*2,x:0,y:0});
  if(round&&n>=18)for(const [a,b] of [[-20,0],[20,0],[0,20],[0,-20]])holes.push({d:5,x:a,y:b});
  const steps=[{key:'base',id:round?'create_cylinder':'create_block',args:round?
    {diameter_mm:x,height_mm:h,center_mm:[0,0,h/2],axis:'Z'}:{x_mm:x,y_mm:y,z_mm:h,center_mm:[0,0,h/2]}}];
  let prior='base';
  holes.forEach((hole,i)=>{
    const tool='drill'+i,cut='cut'+i;
    steps.push({key:tool,id:'create_cylinder',args:{diameter_mm:hole.d,height_mm:h+4,center_mm:[hole.x,hole.y,h/2],axis:'Z'}},
      {key:cut,id:'boolean',args:{type:'Subtract',target_ref:{$step:prior},tool_ref:{$step:tool}}});
    prior=cut;
  });
  const png=drawing({id,x,y,h,round,holes});
  const plan={version:2,id,name:(round?'Втулка ':'Плита ')+id,source_sha256:sha(png),steps,expected:{size_mm:[x,y,h],
    volume_mm3:h*((round?Math.PI*x*x/4:x*y)-holes.reduce((area,bore)=>area+Math.PI*bore.d*bore.d/4,0))}};
  validatePackageSteps(plan);
  const bytes=Buffer.from(JSON.stringify(plan)+'\n');
  await writeFile(path.join(root,'drawings',id+'.png'),png);
  await writeFile(path.join(root,'parts',id+'.json'),bytes);
  index.push({id,sha256:plan.source_sha256,pixels:pixelHash(png),plan:sha(bytes)});
}
await writeFile(path.join(root,'index.json'),JSON.stringify({version:1,parts:index},null,2)+'\n');
await writeFile(path.join(root,'manifest.json'),JSON.stringify({version:1,license:'CC0-1.0',
  description:'Синтетические детали. Вычисленные габариты и объёмы. Внешние чертежи не использовались.',parts:20},null,2)+'\n');
