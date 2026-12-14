import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

export async function delivery132(client,ref,s,all){
 const pages=s.queue132.pages,seen=new Set(),rows=[];
 const counts={first:0,next:0,held:0};
 let paged=0,bulk=0;
 async function request(name,args,expected){
  const t=performance.now();
  const res=await client.request('tools/call',{name,arguments:{...ref,...args}});
  const dt=performance.now()-t;
  if(res.isError)throw Error(res.content[0].text);
  const data=res.structuredContent,pics=res.content.filter(c=>c.type==='image');
  assert(!data.ready_for_construction&&data.revision===ref.revision&&data.drawing_id===ref.drawing_id);
  assert.equal(expected.length,pics.length);
  assert.deepEqual(data.fragments.map(f=>f.label_id),expected);
  for(const f of data.fragments){
   const hash=createHash('sha256').update(Buffer.from(pics[f.image_number-1].data,'base64')).digest('hex');
   assert.equal(hash,all.find(c=>c.label_id===f.label_id).sha256);
  }
  return {data,dt};
 }
 for(const {page,mode,label_ids} of pages){
  const {data,dt}=await request('tflex_dimension_page',{page},label_ids);
  paged+=dt;
  assert(data.review_only&&data.items.length<=4&&data.mode===mode);
  assert.deepEqual(data.items.map(l=>l.label_id),label_ids);
  if(mode!=='first')assert.equal(new Set(data.items.map(l=>l.view_id)).size,1);
  for(const l of data.items){
   assert(!seen.has(l.label_id)&&l.frame_id);
   seen.add(l.label_id);counts[mode]++;
   assert.equal(mode==='held',s.dimensions.ambiguous.includes(l.label_id));
  }
  rows.push({page,mode,label_ids,seconds:dt/1000});
 }
 const ids=[...seen];
 assert.equal(ids.length,s.dimensions.links.filter(l=>['overall','step'].includes(l.kind)).length);
 for(let i=0;i<ids.length;i+=8){
  const label_ids=ids.slice(i,i+8);
  bulk+=(await request('tflex_detect_labels',{label_ids,include_images:true},label_ids)).dt;
 }
 return {counts,rows,paged_s:paged/1000,bulk_s:bulk/1000};
}
