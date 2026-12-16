import bpy,random,math
from math import *
from mathutils import Vector
s=bpy.context.scene; D=bpy.data; random.seed(31);R=random.uniform
s.view_settings.view_transform='AgX';s.view_settings.look='AgX - Medium High Contrast'
def obj(n,d):
 o=D.objects.new(n,d);s.collection.objects.link(o);return o
def k(o,a,t,v):setattr(o,a,v);o.keyframe_insert(data_path=a,frame=1+t*24)
def mat(n,c):
 m=D.materials.new(n);m.diffuse_color=(*c,1);return m
paper=mat('Silk',(.78,.56,.29));jade=mat('Yangtze',(.045,.28,.29));stone=mat('Brick',(.21,.23,.21));rim=mat('Limestone',(.56,.49,.36));red=mat('Lacquer',(.46,.073,.028));tile=mat('Tile',(.038,.09,.105));gold=mat('Copper',(.86,.41,.085));ink=mat('Ink',(.049,.036,.022))
V=[];F=[];M=[];I=[]
def face(q,m):
 if m not in M:M.append(m)
 I.append(M.index(m));F.append(list(range(len(V),len(V)+len(q))));V.extend(q)
def box(x,y,z,w,d,h,m):
 p=[(x+i*w/2,y+j*d/2,z+l*h) for l in (0,1) for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]]
 for a in [(3,2,1,0),(4,5,6,7)]+[(i,(i+1)%4,(i+1)%4+4,i+4) for i in range(4)]:face([p[i] for i in a],m)
def flush(n,t=None,d=1):
 a=D.meshes.new(n);a.from_pydata(V,[],F);o=obj(n,a)
 for m in M:a.materials.append(m)
 a.polygons.foreach_set('material_index',I);V.clear();F.clear();M.clear();I.clear()
 if t!=None:
  k(o,'location',t-.1,(0,0,-.3));k(o,'location',t,(0,0,0));k(o,'scale',t,(1,1,.001));k(o,'scale',t+d,(1,1,1))
 return o
def hall(x,y,z,w,h):
 box(x,y,z,w*.72,w*.48,h,red)
 for i in range(-4,5):box(x+w*i*.089,y-w*.25,z,.024,.045,h,gold)
 for side in [-1,1]:
  def p(i,j):return (x+w*i*(.043+.007*j),y+side*w*.34*j,z+h+w*(.17*(1-j)**2+.055*(i/10)**6*j))
  for i in range(-10,10):
   for j in range(4):face([p(i,j/4),p(i+1,j/4),p(i+1,(j+1)/4),p(i,(j+1)/4)],tile)
   a,b=p(i,1),p(i+1,1);face([a,b,(*b[:2],b[2]-.035),(*a[:2],a[2]-.035)],gold)
 box(x,y,z+h+.17*w,w*.91,.05,.05,gold)
def shader(m):
 m.use_nodes=True;p=m.node_tree.nodes.get('Principled BSDF');p.inputs[0].default_value=m.diffuse_color;return p.inputs
for m in list(D.materials):shader(m)
def new(n,c,light=0):
 m=mat(n,c);p=shader(m)
 if light:
  p['Emission Color'].default_value=(*c,1)
  for t,v in [(28+R(0,2),0),(34,light),(40,light)]:k(p['Emission Strength'],'default_value',t,v)
 return m
def noise(m,scale,lo,hi,stretch=(1,1,1),flow=False):
 p=shader(m);nt=m.node_tree;N=lambda n:nt.nodes.new('ShaderNode'+n);L=nt.links.new;tex=N('TexCoord');mul=N('VectorMath');mul.operation='MULTIPLY';mul.inputs[1].default_value=stretch;L(tex.outputs['Object'],mul.inputs[0]);n=N('TexNoise');n.inputs['Scale'].default_value=scale;L(mul.outputs[0],n.inputs[0]);r=N('ValToRGB');L(n.outputs[0],r.inputs[0]);a,b=r.color_ramp.elements;a.position=.32;b.position=.68;a.color=(*lo,1);b.color=(*hi,1);L(r.outputs[0],p[0]);bump=N('Bump');bump.inputs['Strength'].default_value=.32;bump.inputs['Distance'].default_value=.036;L(n.outputs[0],bump.inputs['Height']);L(bump.outputs[0],p['Normal'])
 if flow:
  n.noise_dimensions='4D';k(n.inputs['W'],'default_value',0,0);k(n.inputs['W'],'default_value',40,16);p['Roughness'].default_value=.18
 return a,b
wood=new('Walnut',(.11,.04,.01));noise(wood,1,(.035,.008,.003),(.24,.077,.024),(1,14,1));a,b=noise(paper,5,(.67,.47,.24),(.93,.76,.5));noise(jade,2,(.008,.107,.14),(.17,.54,.52),(.48,4,1),True)
for e,c in [(a,(.18,.23,.16,1)),(b,(.39,.43,.29,1))]:k(e,'color',13,e.color[:]);k(e,'color',21,c)
box(0,0,-.8,110,86,.56,wood);flush('Table');box(0,0,-.22,38,24,.22,paper);flush('Silk')
for x in [-19,19]:
 for j in range(32):
  def end(l,y):return (x+.36*cos(l*pi/16),y,.12+.36*sin(l*pi/16))
  for u,v,m in [(-12,12,paper),(-13,-12,wood),(12,13,wood),(-12.3,-12,gold),(12,12.3,gold)][:3]:face([end(j,u),end(j+1,u),end(j+1,v),end(j,v)],m)
flush('Rollers')
def line(x,y,X,Y,w,m=ink,z=.009):
 a=atan2(Y-y,X-x);u=w*sin(a)/2;v=w*cos(a)/2;face([(x+u,y-v,z),(X+u,Y-v,z),(X-u,Y+v,z),(x-u,y+v,z)],m)
def river(x):return -6.25+.68*sin(x*.27)
for w in [18,18.2,18.35]:
 for l in [-1,1]:line(-w,l*(w-7),w,l*(w-7),.055);line(l*w,7-w,l*w,w-7,.055)
for i in range(135):
 x=R(-17,17);y=R(5,10) if i<85 else R(-2,5);w=R(.34,1.3)
 if y<5 and abs(x)<9:continue
 for q in range(5):
  for j in range(12):
   def ridge(j):return x+w*(j/6-1),y+w*(1-q*.15)*sin(pi*j/12)**1.7+R(-.04,.04)
   line(*ridge(j),*ridge(j+1),.023)
for i in range(-13,14):
 for j in range(6):
  x=i*1.06;y=j*.87-.65
  for u in range(3):
   if R(0,1)<.27:continue
   X=x+u*.31;line(X,y,X+.24,y,.035);line(X,y,X,y+.59,.026);line(X,y+.59,X+.24,y+.59,.026);line(X+.24,y,X+.24,y+.59,.018)
for i in range(280):
 x=i/10-14;line(x,-1.7+.55*sin(x*.63),x+.11,-1.7+.55*sin((x+.11)*.63),.18)
for i in range(440):
 x=R(-17,16);y=river(x)+R(-1.86,1.86);line(x,y,x+R(.1,.88),y+.04,.022)
for l in [-1,1]:
 for i in range(350):
  x=i*.1-17.5;line(x,river(x)+2*l,x+.1,river(x+.1)+2*l,.06)
o=flush('Atlas');k(o,'location',10,(0,0,0));k(o,'location',13,(0,0,-.06))
for i in range(36):
 for j in range(10):
  x=i-18+j*.1
  for l in [-1,1]:line(x,river(x)+1.94*l,x+.11,river(x+.11)+1.94*l,R(.07,.22),ink,.022)
 o=flush('Ink');t=.1+i*.102;k(o,'location',t,(0,0,-.04));k(o,'location',t+.15,(0,0,0));k(o,'location',6,(0,0,0));k(o,'location',7,(0,0,-.1))
for i in range(600):
 x=i*.2-60;face([(u,river(u)+v*(2.08+.2*sin(u*.47)),.057) for u,v in [(x,-1),(x+.2,-1),(x+.2,1),(x,1)]],jade)
o=flush('Yangtze');k(o,'rotation_euler',2.6,(0,.009,0));k(o,'location',0,(0,0,-1));k(o,'location',2.6,(0,0,-.54));k(o,'location',6.6,(0,0,.13));k(o,'rotation_euler',6.6,(0,0,0));k(o,'location',8,(0,0,0))
for i in range(800):
 x=R(-30,28);y=river(x)+R(-1.32,1.32);line(x,y,x+R(.03,.46),y+.006,.009,rim,.067)
o=flush('Ripples');
for t,z in [(6,-.3),(7,0),(40,0)]:k(o,'location',t,((t-7)*.23,0,z))
box(0,0,-.55,120,100,.548,paper);o=flush('Land');k(o,'location',7,(0,0,-1));k(o,'location',10,(0,0,0))
from mathutils import noise as ns
for j in range(6):
 m=new('Mountain',(.048+.065*j,.176+.058*j,.123+.084*j));noise(m,1,(.03+.08*j,.12+.08*j,.09+.09*j),(.25+.08*j,.36+.08*j,.21+.11*j))
 for i in range(250):
  def peak(i,l):
   x=i*.32-40;y=6+j*6+l*.34;return (x,y,(2.3+j*1.15+2.2*ns.fractal(Vector((x*.21,y*.24,2)),.9,2,4))*sin(l*pi/25)**1.4-.05)
  for l in range(25):face([peak(i,l),peak(i+1,l),peak(i+1,l+1),peak(i,l+1)],m)
 o=flush('Zhongshan',5.75+j*.32,3.8)
for i in range(-15,16):
 x=i*1.15;y=-1.7+.55*sin(x*.63);h=1+.12*cos(x*.72);t=11.7+i*.165
 box(x,y,0,1.16,1.12,h,stone);box(x,y,h,1.16,1.16,.072,rim)
 for j in range(5):
  for l in [-1,1]:box(x+j*.23-.46,y+l*.51,h+.07,.15,.13,.18,stone)
 for j in range(9):
  for l in range(5):box(x+(l-2)*.22+.05*(j%2),y-.566,j*.106,.21,.018,.097,random.choice([stone,stone,rim]) if R(0,1)<.2 else stone)
 if i%6==0:
  box(x,y,0,2,1.8,h+.19,stone);hall(x,y,h+.19,2.45,.55);hall(x,y,h+.88,1.86,.41)
 flush('Ming',t,1.05)
def cam(n,keys):
 o=obj(n,D.cameras.new(n));o.data.lens=42
 for t,x,y,z,a,b,c in keys:
  k(o,'location',t,(x,y,z));k(o,'rotation_euler',t,(Vector((a,b,c))-o.location).to_track_quat('-Z','Y').to_euler())
 return o
cream=new('Plaster',(.84,.72,.54));leaf=[new('Canopy',c) for c in [(.08,.25,.074),(.26,.42,.08),(.045,.136,.08),(.61,.21,.033)]];lamp=new('Amber',(1,.48,.115),5);ice=new('Ice',(.32,.76,1),3);tail=new('Tail',(1,.04,.008),5);glass=[new('Curtain',c) for c in [(.06,.16,.24),(.17,.32,.39),(.36,.44,.46),(.071,.11,.155)]]
for m in glass:shader(m)['Metallic'].default_value=.44;shader(m)['Roughness'].default_value=.22
for j in range(6):
 for i in range(-14,15):
  x=i*1.62;y=.5+j*1.16
  if abs(i)<2 and j<4:continue
  for u in [-.35,.35]:
   h=R(.24,.58);box(x+u,y,0,.62,.63,h,cream)
   for l in [-1,1]:face([(x+u+a,y+b,h+c) for a,b,c in [(-.36,0,.22),(.36,0,.22),(.36,l*.39,0),(-.36,l*.39,0)]],tile)
   for l in range(4):box(x+u-.2+.127*l,y-.32,.09,.09,.018,.13,wood)
  flush('Hutong',14+j*.35+R(0,1.6),1.2)
for j in range(4):
 hall(0,1.65,1.06*j,3.36-.48*j,.8);flush('Pavilion',14+j*.61,1.36)
for i in range(-14,15):line(i*1.62+.81,-.2,i*1.62+.81,8,.18,rim,.022)
for j in range(7):line(-23,j*1.16-.08,23,j*1.16-.08,.32,rim,.024)
flush('Lanes',15,1.75)
for j in range(40):
 for i in range(25):
  x=R(-22,22);y=R(.1,8) if j%3 else R(-3.55,-2.97);h=R(.31,.88);r=h*.31;box(x,y,0,.047,.047,h*.7,wood);m=random.choice(leaf)
  for l in range(7):
   def pt(a,b,z):return x+r*b*cos(a*.898),y+r*b*sin(a*.898),h*z
   for q,b,z,B,Z in [(0,0,.39,1,.64),(1,1,.64,.76,.94),(2,.76,.94,0,1.13)]:face([pt(l,b,z),pt(l+1,b,z),pt(l+1,B,Z),pt(l,B,Z)],m)
 flush('Grove',16+R(0,2.8),1.5)
def tower(x,y,z,w,h,m):
 box(x,y,z,w,w,h,m);n=max(3,int(h/.171));dz=h/n
 for i in range(n):
  a=z+i*dz;box(x,y,a,w+.028,w+.028,.024,stone)
  for j in range(6):
   b=(j-2.5)*w/6;col=random.choice([lamp,lamp,ice,m,m,m,m,m,m,m,m,m]);box(x+b,y-w*.5,a+.041,w*.126,.016,dz*.46,col);box(x+w*.5,y+b,a+.041,.016,w*.126,dz*.46,col)
 box(x,y,z+h,w*.54,w*.53,.13,stone)
for i in range(-16,17):
 for j in range(8):
  x=i*1.42+R(-.18,.18);y=3.5+j*1.34
  if abs(x-1)<1.4 and j<2:continue
  h=R(1.5,5.1) if j>1 else R(1.2,2.5);tower(x,y,0,R(.65,1.16),h,random.choice(glass));flush('District',20+R(0,4.8)+abs(i)*.1,2.4)
for z,w,h,x in [(0,2.1,2.7,1),(2.7,1.8,2.4,.92),(5.1,1.46,2.14,.79),(7.24,1.13,1.12,.67),(8.36,.72,.51,.5)]:
 tower(x,4,z,w,h,glass[0]);box(x,4,z+h,w+.04,w+.04,.048,ice)
 for l in [-1,1]:box(x+l*w*.47,4-w*.52,z,.055,.06,h,rim)
box(.29,4,0,.28,1.63,9.18,glass[2]);box(.29,4,9.14,.054,.055,1.41,ice);box(.29,4,10.52,.09,.09,.1,tail);flush('Zifeng',21.9,4.08)
steel=new('Vermilion',(.45,.058,.025))
for i in range(16):
 y=-13+i*.86;x=5
 box(x,y,1.18,1.16,.87,.11,stone);box(x,y,.51,1,.87,.074,steel)
 if i%3==0:box(x,y-.4,0,.76,.3,.59,rim)
 for l in [-1,1]:
  X=x+l*.54;box(X,y,1.3,.035,.87,.055,lamp);box(X,y,.55,.045,.86,.046,steel);box(X,y-.4,.55,.048,.05,.65,steel)
  for f in [-1,1]:
   for u in [-.025,.025]:face([(X+u,y+a,b) for a,b in [(f*.44,.55),(f*.39,.55),(0,1.22),(f*.05,1.22)]],steel)
  if i%2==0:box(X,y,1.3,.021,.02,.31,stone);box(X,y,1.6,.048,.048,.079,lamp)
 flush('Twin deck',25.8+i*.144,.92)
for y in [-9.75,-3.22]:
 for x in [4.31,5.69]:
  box(x,y,0,.36,.46,2.14,cream);box(x,y,2.14,.46,.55,.09,red)
  for j in range(3):box(x,y-.235,1.42+j*.22,.24,.018,.107,lamp)
 flush('Bridgehead',28,1.1)
for i in range(32):
 l=(-1)**i;box(5+l*.24,0,1.29,.14,.27,.079,random.choice([red,cream,tile]));box(5+l*.24,.13*l,1.33,.13,.03,.045,lamp if l<0 else tail);o=flush('Car');t=28.7+i*.32;k(o,'location',t-.03,(0,-7-6*l,-3));k(o,'location',t,(0,-7-6*l,0));k(o,'location',t+5,(0,-7+6*l,0));k(o,'location',t+5.05,(0,-7+6*l,-3))
for i in range(6):
 box(5,i*.8,.61,.39,.76,.34,cream);box(5,i*.8,.66,.4,.76,.04,red)
 for j in range(5):box(5,i*.8+j*.135-.27,.74,.41,.095,.12,ice)
o=flush('Metro');k(o,'location',29,(0,-20,-2));k(o,'location',29.8,(0,-17,0));k(o,'location',35,(0,-5,0));k(o,'location',36,(0,-2,-3))
for i in range(6):
 box(0,0,.08,1.28,.36,.13,tile);box(-.32,0,.21,.47,.3,.16,cream);box(-.33,0,.31,.49,.314,.047,lamp);box(-.44,0,.37,.08,.08,.12,red)
 for l in [-1,1]:line(-.6,l*.16,-2,l*.42,.043,cream,.083)
 o=flush('Ferry');x=-19+i*5.4;k(o,'location',27,(x,river(x),-1))
 for j in range(14):X=x+j*.71;k(o,'location',28+j,(X,river(X)+.54*(-1)**i,0))
s.world.use_nodes=True;bg=s.world.node_tree.nodes.get('Background');sun=obj('Sun',D.lights.new('Sun','SUN'));sun.data.angle=.12
for t,v,col,sky,ang in [(0,2.6,(1,.85,.63),(.57,.49,.38),-.78),(12,3.7,(1,.84,.63),(.46,.57,.68),-.64),(21,4.1,(1,.89,.74),(.56,.69,.84),.12),(28,3.6,(1,.48,.2),(.51,.41,.4),1.09),(34,.24,(.31,.43,1),(.029,.063,.151),1.4),(40,.14,(.3,.4,1),(.016,.037,.092),1.5)]:
 k(sun.data,'energy',t,v);k(sun.data,'color',t,col);k(sun,'rotation_euler',t,(.58,ang,-.3));k(bg.inputs[0],'default_value',t,(*sky,1))
s.camera=cam('Sweep',[(0,0,-14,53,0,0,0),(3,1,-13,31,0,-2,0),(6,2,-12,13,-1,-4,.1),(8,3,-15,11,-2,2,.43),(10,4,-14,7,-3,1,.65),(14,7,-9,4,1,-1,1),(18,6,-9,6.1,0,1.5,2.1),(21,3,-10,7,0,2,1.65),(24,0,-16,8,1,3,3.6),(26,3,-26,11,1,3,5.3),(28,10,-21,12,2,0,3.2),(31,15,-13,9,4,-5,1.65),(33,17,-14,8,4,-4,1.8),(36,14,-24,12,1,0,3),(40,9,-34,16,0,0,4.5)])
cam('High',[(10,-4,-9,13,-2,-1,0),(14,0,-8,10,1,-1,1)])
