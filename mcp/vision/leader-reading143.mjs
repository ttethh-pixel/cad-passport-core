import {ink} from './graphics.mjs';

function diagonal(src,x,y,dir,stepCount) {
  for (const orientation of [-1,1]) for (const slope of [0.5,0.625,0.75,1,1.25,1.5,1.75]) {
    let hits=0;
    for(let step=1;step<=stepCount;step++){
      const u=x+dir*step,v=y+orientation*Math.round(step*slope);
      if(ink(src,u,v-1)||ink(src,u,v)||ink(src,u,v+1))hits++;
    }
    if(hits>=.85*stepCount)return true;
  }
  return false;
}

// A leader shelf can carry a prefix outside a glyph-only crop. Return a wider
// reading region only, without classifying the prefix or changing any support.
export function leaderReading143(src,label) {
  const tight=label.reading_box120;
  if(!tight||label.rotation!==0||(label.turn120??0)!==0)return null;
  const [x,y,w,h]=label.box;
  const [left,top,width,height]=tight;
  if(height<10||height>64||w>8*height||w<1.75*height||
    left-x<.55*height||left+width>x+w+3||top<y-3||top+height>y+h+3)return null;
  const step=Math.max(6,Math.round(height*.5));
  for(let shelf=top+height-3;shelf<=Math.min(y+h,top+height+Math.ceil(height*.35));shelf++){
    let start=-1;
    for(let column=x;column<=x+w;column++){
      if(column<x+w&&ink(src,column,shelf)){
        if(start<0)start=column;
        continue;
      }
      if(start<0)continue;
      const end=column-1;
      const leftEnd=start;
      start=-1;
      if(left-leftEnd<.55*height||end<left+width*.65||leftEnd<x-2||end-leftEnd<1.4*height||
        !diagonal(src,leftEnd,shelf,-1,step))continue;
      // Require visible ink above the shelf in the newly included field.
      let visibleRows=0;
      for(let row=Math.max(y,top-Math.round(height*.3));row<shelf-2;row++){
        let hits=0;
        for(let u=leftEnd;u<left-2;u++)if(ink(src,u,row))hits++;
        if(hits>=2)visibleRows++;
      }
      if(visibleRows<.45*height)continue;
      const startX=Math.max(0,leftEnd-2);
      const startY=Math.max(0,Math.min(y,top));
      const edge=Math.min(src.width,Math.max(left+width,end+2));
      const bottom=Math.min(src.height,Math.max(top+height,shelf+2));
      if(edge-startX>6*height||bottom<=startY)return null;
      return {box:[startX,startY,edge-startX,bottom-startY],shelf_y:shelf,shelf:[leftEnd,end]};
    }
  }
  return null;
}
