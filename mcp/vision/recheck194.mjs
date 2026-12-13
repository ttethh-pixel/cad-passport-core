import {PNG} from 'pngjs';

// Choose an actual orthogonal view. Never invent a location on an ambiguous sheet.
export function recheckView(src,report,axis,viewId){
 const layouts=report.layout_candidates.filter(l=>l.status==='candidate');
 const layout=layouts.length===1?layouts[0]:null;
 const ids=viewId?[viewId]:layout?(axis==='Z'?[layout.front,layout.side]:[layout.plan,layout.front,layout.side]):[];
 const view=ids.map(id=>report.views.find(v=>v.id===id)).find(v=>v&&(!axis||v.axes?.includes(axis)));
 if(!view)return {fragments:[],warnings:['CHECK_VIEW_ASSIGNMENT']};
 const [x,y,w,h]=view.box,pad=Math.ceil(Math.max(w,h)*.22);
 const left=Math.max(0,Math.floor(x-pad)),top=Math.max(0,Math.floor(y-pad));
 const width=Math.min(src.width,Math.ceil(x+w+pad))-left,height=Math.min(src.height,Math.ceil(y+h+pad))-top;
 if(!(width>0&&height>0&&width*height<=4000000))return {fragments:[],warnings:['SELECT_SMALLER_FRAGMENT']};
 const out=new PNG({width,height});
 PNG.bitblt(src,out,left,top,width,height,0,0);
 return {fragments:[{view_id:view.id,axes:view.axes,box:[left,top,width,height],png:PNG.sync.write(out).toString('base64')}],
 instruction:'Повторно прочитай выносные линии и размер на фрагменте. При неоднозначности сохрани вопрос открытым. Масштаб изображения не подтверждает размер.'};
}
