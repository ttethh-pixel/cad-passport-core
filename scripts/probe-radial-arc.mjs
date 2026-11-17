// Isolated CAD probe. Creates a new document; does not close or overwrite any file.
import {McpClient} from '../tests/mcp-client.mjs';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';

const pid=Number(process.argv[2]);
const out=process.argv[3]&&path.resolve(process.argv[3]);
const scale=process.argv[4]===undefined?1:Number(process.argv[4]);
if(!Number.isInteger(pid)||pid<=0||!out||![0.5,1,2].includes(scale))throw Error('Usage: node scripts/probe-radial-arc.mjs <dedicated-pid> <output-directory> [0.5|1|2]');
process.env.TFLEX_RESEARCH_MODE='1';
await mkdir(out,{recursive:true});
const runId=randomUUID(),logPath=path.join(out,`radial-arc-${runId}.json`);
const client=new McpClient(path.resolve('mcp/engineer-server.mjs'));
const evidence=[];let context;
const record=()=>writeFile(logPath,JSON.stringify(evidence,null,2),{encoding:'utf8'});
async function mutate(id,args={}) {
  const input={id,args,operation_id:randomUUID()};
  if(context?.document)Object.assign(input,{document_id:context.document.document_id,expected_revision:context.document.revision});
  const entry={input,status:'running'};evidence.push(entry);await record();
  const result=await client.tool('tflex_run',input);entry.result=result;entry.status=result.status;await record();
  if(result.status!=='succeeded')throw Error(`${id}: ${result.status}`);
  context=result.context;return result;
}
try {
  await client.initialize();
  const connection=await client.tool('tflex_connect',{process_id:pid});
  evidence.push({connect:connection});await record();
  if(connection.status!=='succeeded'||connection.drawing_annotations_version<11)throw Error('Bridge version 11 required');
  await mutate('create_document');
  const block=await mutate('create_block',{x_mm:10,y_mm:8,z_mm:6,center_mm:[0,0,0]});
  const edges=await client.tool('tflex_list_edges',{target_ref:block.created_ref,bounds:{min_mm:[5,4,-3],max_mm:[5,4,3],tolerance_mm:0.001}});
  evidence.push({edges});await record();
  if(edges.matched_count!==1||edges.edges?.length!==1||!edges.edges[0].ref)throw Error('Vertical edge is not uniquely identified');
  await mutate('fillet_edges',{edge_refs:[edges.edges[0].ref],radius_mm:0.5});
  const drawing=await mutate('create_flange_drawing',{section_kind:'simple',view_scale:scale,end_position_mm:[300,180],section_position_mm:[100,180]});
  const end=drawing.drawing_evidence?.views?.find(v=>v.role==='end_view');
  const arcs=(end?.contours||[]).filter(c=>!c.service&&c.arc_in_projection_page_mm);
  evidence.push({diagnostic:'Inspect these arcs against the independently expected R0.5 before any radial dimension mutation.',arcs});await record();
  await mutate('save_document',{path:path.join(out,`radial-arc-${runId}.grb`)});
  if(!arcs.length)throw Error('No arc reported; inspect the saved evidence and projection orientation');
  console.log(JSON.stringify({status:'diagnostic_only',arcs,evidence:logPath}));
} catch(error) {
  evidence.push({status:'stopped',error:String(error?.message||error),note:'Any mutation left running has an unknown outcome; inspect the MCP journal before retrying.'});
  await record();
  throw error;
} finally {
  await record();
  try{await client.tool('tflex_disconnect');}catch{}
  client.close();
}
