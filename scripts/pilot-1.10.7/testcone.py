from solid import make
from math import pi
s=make([dict(key='op1',id='create_cone',args=dict(diameter1_mm=4,diameter2_mm=10,height_mm=20,base_mm=[0,0,0])),dict(key='op2',id='transform_operation',args=dict(target_ref={'$step':'op1'},rotation_deg=[180,0,0],translation_mm=[0,0,20]))])
assert abs(s.Volume()-pi*20*39/3)<1e-5 and s.Center().z>10
print('cone verified')
