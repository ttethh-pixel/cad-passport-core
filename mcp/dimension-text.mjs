export function nominal(text){
  const hit=/^\s*(?:(\d+)\s*(?:отв\.?|holes?|[xх×])\s*)?([Ø⌀ФΦR]?)\s*(\d+(?:[.,]\d+)?)\s*(?:±\s*\d+(?:[.,]\d+)?\s*)?(?:mm|мм)?\s*$/iu.exec(text);
  if(!hit||+hit[1]===0||hit[1]&&!hit[2])return null;
  return {mm:Number(hit[3].replace(',','.')),kind:!hit[2]?'linear':/^r$/i.test(hit[2])?'radius':'diameter',
    ...(hit[1]&&{count:Number(hit[1])})};
}
