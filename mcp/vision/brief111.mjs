// Draft-independent and intentionally short. Only geometric evidence is
// interpolated into the model instructions, never sheet text or user notes.
export function firstBrief({roles,material,sheet}){
 const layout=roles.layout;
 const useful=roles.views.filter(v=>v.section||v.isometric||['front','plan','side'].includes(v.role));
 const data=useful.slice(0,8).map(v=>[v.id,v.role,v.axes,v.section?'section':v.isometric?'iso':'']);
 const evidence={views:data};
 if(layout?.status==='candidate'&&layout.extent_px?.every(x=>x>0)){
  const m=Math.max(...layout.extent_px);
  evidence.xyz_ratio=layout.extent_px.map(x=>Math.round(x/m*100)/100);
  evidence.faces=sheet.families.slice(0,3).map(f=>[f.view,f.family,f.normal,f.rim_count]);
 }
 if(material.bores.length)evidence.bores=material.bores.slice(0,6).map(b=>[b.view,b.kind]);
 return 'Предварительный разбор MCP. Виды [номер,роль,оси,разрез или изометрия], faces [вид,гипотеза,нормаль,число внутренних окружностей]. '+
  JSON.stringify(evidence)+'. Сверь с оригиналом. xyz_ratio — пропорции, не мм. Не измеряй длину по изометрии. Сначала прочитай три габарита и определи базу. Отличай выступ от кармана, дно от сквозного канала. При смене оси переставь габариты и центры вместе.';
}
