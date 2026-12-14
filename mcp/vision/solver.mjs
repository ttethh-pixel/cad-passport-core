import {init} from 'z3-solver';
import {geometry} from './checks.mjs';
let engine,queue=Promise.resolve();
export function solve(record,rules,alternatives=[]){
  const next=queue.then(()=>check(record,rules,alternatives));
  queue=next.catch(()=>{});
  return next;
}
async function check(record,rules,alternatives){
  if(!rules?.length||!Array.isArray(alternatives)||alternatives.length>16)throw Error('Supply rules and up to 16 alternatives');
  const checks=geometry(record,rules).checks;
  if(checks.some(c=>!c.values))return {status:'review',checks};
  const {Context}=await(engine??=init());
  const {Solver,Real,And}=new Context('passport');
  const s=new Solver(),terms=new Map(),values=new Map();
  s.set('timeout',1500);
  try{
    for(const {kind,refs,values:nums} of checks){
      const args=refs.map((k,i)=>{
        if(!terms.has(k))terms.set(k,Real.const('v'+terms.size));
        values.set(k,nums[i]);return terms.get(k);
      });
      const [a,b,c]=args;
      s.add(({
        wall:()=>And(a.gt(b),b.ge(0),c.gt(0),a.sub(b).eq(c.mul(2))),
        tangent:()=>And(b.gt(0),c.gt(0),a.eq(b.add(c))),
        difference:()=>And(a.gt(b),b.ge(0),a.sub(b).eq(c)),
        angle_equal:()=>And(a.gt(0),a.le(360),b.gt(0),b.le(360),a.sub(b).le(Real.val('0.000001')),b.sub(a).le(Real.val('0.000001'))),
        angle_sum:()=>And(a.gt(0),a.le(360),b.gt(0),c.gt(0),a.eq(b.add(c))),
        equal:()=>a.eq(b),sum:()=>a.eq(args.slice(1).reduce((x,y)=>x.add(y))),
        diameter_radius:()=>And(a.gt(0),a.eq(b.mul(2))),
        blind_depth:()=>And(a.gt(0),a.lt(b)),
        inside:()=>And(b.gt(0),a.mul(2).ge(b),a.mul(2).add(b).le(c.mul(2))),
        symmetric:()=>And(a.neq(0),a.eq(b.neg())),
        level:()=>And(b.gt(0),a.sub(b).eq(c)),
        pattern:()=>And(a.gt(0),b.gt(0),c.gt(1),a.eq(b.mul(c.sub(1)))),
        enclosed:()=>And(a.gt(0),b.gt(0),a.add(b).lt(c))
      })[kind]());
    }
    const results=[];
    for(const item of [null,...alternatives]){
      if(item&&(!terms.has(item.ref)||!Number.isFinite(item.value)||item.value<=0||
        checks.some(c=>c.kind==='pattern'&&c.refs[2]===item.ref&&!Number.isInteger(item.value))))throw Error('Check alternative ref, positive value and integral count');
      s.push();
      for(const [k,v] of terms){
        const n=k===item?.ref?item.value:values.get(k);
        if(!Number.isFinite(n)||Math.abs(n)>1e8)throw Error('Invalid dimension');
        s.add(v.eq(Real.val(n.toFixed(8))));
      }
      results.push({alternative:item,result:await s.check()});
      s.pop();
    }
    return {status:results[0].result==='sat'?'consistent_candidate':results[0].result==='unsat'?'conflict':'review',results,
      scope:'Проверены заданные ограничения. Каждая альтернатива проверяется отдельно, исходное чтение не меняется.'};
  }finally{s.release();}
}
