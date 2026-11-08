// Synthetic exact WORLD traces for positive/negative oracle tests; never CAD evidence.
export function helicalSpec(){return {name:'owned_helix',points_mm:[[-.3,-.3],[.3,0],[-.3,.3]],radius_mm:4,pitch_mm:1,turns:5,sections_per_turn:96,handedness:'right',origin_mm:[0,0,0],axis:'Z',initial_phase_deg:180,max_sampled_deviation_mm:.002};}
export function helicalFixture(s=helicalSpec()){
 const basis={Z:[[1,0,0],[0,1,0],[0,0,1]],X:[[0,0,-1],[0,1,0],[1,0,0]],Y:[[1,0,0],[0,0,-1],[0,1,0]]}[s.axis];
 const sign=s.handedness==='right'?1:-1;const n=Math.ceil(s.turns*128);
 const frame={origin_mm:s.origin_mm,axis:s.axis,initial_phase_deg:180,basis_x:basis[0],basis_y:basis[1],basis_z:basis[2],units:'mm'};
 const edges=s.points_mm.map(([dr,z],edge_index)=>({edge_index,curve_type:'SyntheticTestCurve',interval:[0,1],samples:Array.from({length:n+1},(_,i)=>{const t=i/n,theta=sign*t*s.turns*2*Math.PI,p=[-(s.radius_mm+dr)*Math.cos(theta),-(s.radius_mm+dr)*Math.sin(theta),z+t*s.pitch_mm*s.turns];return {parameter:t,point_mm:s.origin_mm.map((v,k)=>v+p.reduce((a,x,j)=>a+x*basis[j][k],0))};})}));
 return {solid_count:1,volume_mm3:22.0539804282,body_check_diagnostics:[],helix_evidence:{version:1,unknown_between_samples:true,global_error_bound_mm:null,frame,edge_samples:edges,face_type_counts:{SyntheticSplineSurface:3}}};
}
