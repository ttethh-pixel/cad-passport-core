const feature=(id,values)=>({
  id,required:Object.keys(values),parameters:Object.fromEntries(Object.entries(values).map(([key,value])=>[
    key,{value,status:'confirmed',source_box:[0,0,5,5],...(typeof value==='number'&&{unit:'mm'})},
  ])),
});

export function facetedPassportFixture(scale=1) {
  const features=[
    feature('base',{shape:'tangent_lobed_base',basis:'centered_boss_bottom_z',left_reach:100,left_width:75,
      corner_radius:15,ear_offset:45,ear_radius:18,right_radius:45,left_transition_radius:10,
      right_transition_radius:10,thickness:20}),
    feature('boss',{shape:'cylindrical_top_boss',center_x:0,center_y:0,z_min:20,z_max:52,diameter:58}),
    feature('bore',{shape:'double_counterbore',axis:'Z',x:0,y:0,lower_z:0,upper_z:52,diameter:30,
      low_diameter:66,high_diameter:42,low_depth:10,high_depth:10,low_entry_diameter:59,low_entry_depth:5}),
    feature('slot',{shape:'open_boss_slot',axis:'Y',width:20,depth:5}),
    feature('relief',{shape:'open_underside_relief',axis:'X',start:-100,end:45,side_min:-15,side_max:15,bottom_z:0,depth:5}),
    feature('mount',{shape:'mounting_bore',axis:'Z',x:-85,y:22.5,lower_z:0,upper_z:20,diameter:10,
      seat_side:'high',seat_diameter:20,seat_depth:5}),
    feature('outline',{shape:'unverified_outline'}),
  ];
  for(const item of features)for(const param of Object.values(item.parameters))
    if(param.unit==='mm')param.value*=scale;
  return {revision:2,audit:{},body:{features,passport:{
    views:[{kind:'view',reviewed:true}],source_requirements:features.map(({id})=>({feature_id:id})),
  }}};
}
