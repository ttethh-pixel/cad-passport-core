import {center} from './regions.mjs';

function endpointSize(box){
 const size=Math.max(box[2],box[3]);
 return size>=5&&size<=28?size:0;
}

function brackets(first,second,caption,axis){
 const size=endpointSize(first),box=caption;
 if(!size||Math.max(second[2],second[3])>size*1.4||box[2]*box[3]<3*first[2]*first[3])return false;
 const point=center(first),other=center(second),p=center(box),cross=1-axis;
 const span=Math.abs(point[axis]-other[axis]);
 return span>=3*size&&span<=20*size&&Math.abs(point[cross]-other[cross])<=4&&
  Math.abs(p[cross]-(point[cross]+other[cross])/2)<=box[2+cross]/2&&
  box[axis]>=Math.min(point[axis],other[axis])+size*.25&&
  box[axis]+box[axis+2]<=Math.max(point[axis],other[axis])-size*.25;
}

// A pair of small aligned frames can bracket a larger caption. This is
// a crop-routing hint, never an engineering or graphics disposition.
export function captionsNearEndpoint(map,selected){
 const size=endpointSize(selected.box);
 if(!size)return [];
 const peers=map.labels.filter(peer=>peer!==selected&&Math.max(peer.box[2],peer.box[3])<=size*1.4);
 return map.labels.filter(caption=>caption!==selected&&peers.some(peer=>caption!==peer&&
  (brackets(selected.box,peer.box,caption.box,0)||brackets(selected.box,peer.box,caption.box,1))))
  .slice(0,4).map(caption=>caption.id);
}

export function verticalCaption(map,caption){
 const [,y,w,h]=caption.box;
 const [cx]=center(caption.box);
 const endpoints=map.labels.filter(label=>label.id!==caption.id&&endpointSize(label.box)&&
  Math.abs(center(label.box)[0]-cx)<=w/2+2&&Math.abs(center(label.box)[1]-y)<=560+h);
 const above=endpoints.filter(label=>center(label.box)[1]<y);
 const below=endpoints.filter(label=>center(label.box)[1]>y+h);
 return above.some(a=>below.some(b=>brackets(a.box,b.box,caption.box,1)||brackets(b.box,a.box,caption.box,1)));
}
