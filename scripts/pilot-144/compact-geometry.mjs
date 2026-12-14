const stocks=new Set(['block','cylinder','ring','turn','profile']);
const cuts=new Set(['hole','blind','pattern','pocket','boss','pad']);
const text=value=>typeof value==='string'&&value.trim()&&value.length<=600;

export const compactGeometryPrompt144='Верни только JSON {"d":"кратко форма","a":"фактическая база и оси X,Y,Z","s":[X,Y,Z],"o":[операции],"q":[вопросы]}. '+
  'Первая операция: ["block",X,Y,Z], ["cylinder",D,H], ["ring",D,d,H] или ["turn",[[z,D,d],...]]. '+
  'Далее ["hole",d,x,y], ["blind",d,x,y,глубина,"max" или "min"], ["pattern",d,x,y,число,PCD]. '+
  'Читай форму, отверстия и глубины по исходнику. Не путай наружный размер с глубиной или длиной от края до оси. '+
  'В s укажи три известных габарита числами. При неизвестных единицах явно укажи вопрос. Не придумывай отсутствующие числа. При неизвестном габарите верни null в его позиции.';

export function expandCompactGeometry144(reply){
  if(!reply||!text(reply.d)||!text(reply.a)||!Array.isArray(reply.s)||reply.s.length!==3||
     !reply.s.every(x=>Number.isFinite(x)&&x>0&&x<=1e6)||!Array.isArray(reply.o)||
     !reply.o.length||reply.o.length>32||!Array.isArray(reply.q)||!reply.q.every(text))return null;
  if(!reply.o.every((row,i)=>Array.isArray(row)&&(i?cuts:stocks).has(row[0])))return null;
  return {description:reply.d,datum:reply.a,size_mm:reply.s,ops:reply.o,unresolved:reply.q};
}
