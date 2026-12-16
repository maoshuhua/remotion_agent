"""Nanjing, the river of time. Run in Blender 5.3 in this directory."""
import bpy,random,sys
from pathlib import Path
from math import *
from mathutils import Vector
root=Path.cwd()
bpy.ops.wm.read_factory_settings(use_empty=True)
D=bpy.data
S=bpy.context.scene
S.world=D.worlds.new('Sky')
R=S.render
R.engine='BLENDER_EEVEE'
R.resolution_x,R.resolution_y,R.resolution_percentage=1280,720,100
S.eevee.use_raytracing=True;R.fps=24;S.frame_end=960;S.eevee.taa_render_samples=16
R.image_settings.file_format='PNG';R.image_settings.color_mode='RGB';R.image_settings.compression=6
S.view_settings.look='AgX - Medium High Contrast'
rng=random.Random(55);u=rng.uniform;pick=rng.choice
def obj(n,d):
 o=D.objects.new(n,d);S.collection.objects.link(o);return o
def key(o,k,t,v):
 setattr(o,k,v);o.keyframe_insert(data_path=k,frame=round(t*24)+1)
def track(sock,seq):
 for t,v in seq:key(sock,'default_value',t,v)
sky=[(0,(.65,.52,.41,1)),(8,(.72,.64,.5,1)),(15,(.62,.75,.8,1)),(23,(.72,.78,.8,1)),(28,(1,.64,.32,1)),(31,(.37,.31,.31,1)),(35,(.024,.052,.117,1)),(40,(.009,.02,.049,1))]
S.world.use_nodes=True;track(S.world.node_tree.nodes['Background'].inputs[0],sky)
sun=obj('Low sun',D.lights.new('Raking light','SUN'));sun.data.angle=.105
for t,e,a,c in [(0,3,.74,(1,.79,.54)),(10,4,.91,(1,.83,.63)),(20,4,1,(1,.86,.72)),(27,4.4,1.25,(1,.62,.29)),(31,2,1.43,(1,.37,.13)),(35,.18,.6,(.48,.61,1))]:
 key(sun.data,'energy',t,e);key(sun,'rotation_euler',t,(.31,a,.42));key(sun.data,'color',t,c)
mats=[]
def mat(n,c,rough=.65,metal=0,glow=0):
 m=D.materials.new(n);mats.append(m);m.use_nodes=True;nt=m.node_tree;N=nt.nodes.new;L=nt.links.new
 p=nt.nodes['Principled BSDF'];i=p.inputs;i['Base Color'].default_value=(*c,1);i['Roughness'].default_value=rough;i['Metallic'].default_value=metal
 if glow:
  i['Emission Color'].default_value=(*c,1);track(i['Emission Strength'],[(0,0),(28,0),(33,glow),(37,glow*.7),(40,.16)])
 # Exponential-like aerial separation via a smoothstep in camera space.
 z=N('ShaderNodeCameraData');f=N('ShaderNodeMapRange');f.interpolation_type='SMOOTHERSTEP'
 for t,a,b in [(0,80,98),(5.8,38,70),(9,9,58),(25,9,60),(31,8,52),(38,21,61)]:
  track(f.inputs[1],[(t,a)]);track(f.inputs[2],[(t,b)])
 L(z.outputs['View Distance'],f.inputs[0]);h=N('ShaderNodeEmission');track(h.inputs[0],sky)
 mix=N('ShaderNodeMixShader');L(f.outputs[0],mix.inputs[0]);L(p.outputs[0],mix.inputs[1]);L(h.outputs[0],mix.inputs[2]);L(mix.outputs[0],nt.nodes['Material Output'].inputs[0])
 if n=='Silk':
  tex=N('ShaderNodeTexImage');tex.image=D.images.load(str(root/'silk.jpg'));L(tex.outputs[0],i['Base Color'])
 if n in ['River','Walnut','Rampart','Grass']:
  t=N('ShaderNodeTexNoise');t.noise_dimensions='4D';t.inputs['Scale'].default_value={'River':3,'Walnut':2,'Rampart':17,'Grass':3}[n];t.inputs['Detail'].default_value=3
  g=N('ShaderNodeTexCoord');v=N('ShaderNodeVectorMath');v.operation='MULTIPLY';v.inputs[1].default_value=(.7,5,1) if n=='River' else (.23,3,1)
  L(g.outputs['Object'],v.inputs[0]);L(v.outputs[0],t.inputs['Vector'])
  if n=='River':track(t.inputs['W'],[(0,0),(40,5)])
  b=N('ShaderNodeBump');b.inputs['Strength'].default_value=.27;b.inputs['Distance'].default_value=.016;L(t.outputs[0],b.inputs['Height']);L(b.outputs[0],i['Normal'])
  a=N('ShaderNodeValToRGB');a.color_ramp.elements[0].color=(*[x*.4 for x in c],1);a.color_ramp.elements[1].color=(*[x*1.45 for x in c],1);L(t.outputs[0],a.inputs[0]);L(a.outputs[0],i['Base Color'])
 return len(mats)-1
paper=mat('Silk',(.82,.67,.42));wood=mat('Walnut',(.18,.061,.019));ink=mat('Ink',(.025,.03,.029))
water=mat('River',(.046,.22,.23),.19,.72);land=mat('Grass',(.21,.25,.125));stone=mat('Rampart',(.23,.235,.216));trim=mat('Edge',(.49,.46,.38))
red=mat('Cinnabar',(.45,.055,.012));roof=mat('Glazed slate',(.035,.072,.073),.33,.22);wall=mat('Lime',(.83,.74,.54))
gold=mat('Lantern',(1,.32,.035),.45,.14,3.8);coal=mat('Road',(.05,.055,.065));ivory=mat('Steel',(.66,.68,.62),.36,.53)
tree=[mat('Leaf',c) for c in [(.067,.135,.049),(.098,.176,.089),(.26,.26,.05),(.037,.08,.038)]]
glass=[mat('Facade',c,.26,.52) for c in [(.068,.141,.174),(.155,.2,.201),(.31,.32,.29),(.085,.122,.14)]]
lit=[mat('Room',c,.41,.2,e) for c,e in [((1,.6,.21),3.9),((1,.87,.54),1.1),((.53,.76,1),1.55)]]
V=[];F=[];I=[]
def face(pts,m):
 q=len(V);V.extend(pts);I.append(m);F.append(tuple(range(q,len(V))))
def flush(n,t=-1,d=1,h=.0):
 a=D.meshes.new(n);a.from_pydata(V,[],F);o=obj(n,a)
 for i in sorted(set(I)):a.materials.append(mats[i])
 lookup={mats.index(m):i for i,m in enumerate(a.materials)}
 a.polygons.foreach_set('material_index',[lookup[m] for m in I])
 V.clear();F.clear();I.clear();a.update()
 if t>=0:
  key(o,'hide_render',t-.1,True);key(o,'hide_render',t,False)
  key(o,'scale',t,(1,1,.0001));key(o,'scale',t+d,(1,1,1))
 o.location.z=h
 return o
def ring(x,y,z,w,d):return [(x+i*w*.5,y+j*d*.5,z) for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]]
def loft(a,b,m):
 face(a[::-1],m);face(b,m)
 for j in range(len(a)):face([a[j-1],a[j],b[j],b[j-1]],m)
def box(x,y,z,w,d,h,m):loft(ring(x,y,z,w,d),ring(x,y,z+h,w,d),m)
def rod(a,b,r,m):
 v=(Vector(b)-Vector(a)).normalized();u=v.orthogonal().normalized()*r;w=v.cross(u)
 def ends(x):return [Vector(x)+p for p in (u,w,-u,-w)]
 loft(ends(a),ends(b),m)
box(0,0,-.5,124,96,.38,wood);flush('Table')
face(ring(0,0,0,48,32),paper);a=flush('Atlas');a.data.uv_layers.new()
for loop,co in zip(a.data.uv_layers.active.data,[(0,0),(1,0),(1,1),(0,1)]):loop.uv=co
for x in [-24,24]:rod((x,-17,0),(x,17,0),.31,wood)
flush('Rollers')
def river(x):return -4.9+.78*sin(.32*x)+.24*sin(.61*x)
def pt(x,y,z):return (x,y+river(x),z)
for j in range(13):
 for k in range(65):
  x=k*.5-16;y=(j-6)*.36
  rod(pt(x,y,.018),pt(x+.501,y,.018),.023 if j%3==0 else .011,ink)
 o=flush('Brush');key(o,'scale',1.4+j*.095,(.001,1,1));key(o,'scale',4+j*.08,(1,1,1))
for a,b,z,m in [(-60,-2.65,.056,land),(-2.65,2.65,.04,water),(2.65,70,.056,land)]:
 for j in range(100):
  x=j-50
  def coast(x,y):
   return pt(x+(.075 if m==land else 0)*(y-(a if b>60 else b)),y,z)
  face([coast(x,a),coast(x+1,a),coast(x+1,b),coast(x,b)],m)
  o=flush('Bank');t=(3.65 if m==water else 4.81)+j*.023
  key(o,'location',t,(0,0,-.42));key(o,'location',t+.61,(0,0,0))
# Continuous wooded ridgelines
for j in range(4):
 def ridge(x,y):
  h=2.9+j*1.45+1.3*sin(x*.38+j*4)+.72*cos(x*.93+j)+.24*sin(x*2.1+y)
  return (x,y+14+j*4+sin(x*.39+j),h*sin(pi*y/10)**1.4+.084*sin(x*22+y*11))
 for i in range(220):
  x=i*.36-40
  for k in range(20):
   y=k*.5;face([ridge(x,y),ridge(x+.36,y),ridge(x+.36,y+.5),ridge(x,y+.5)],tree[1])
 o=flush('Zhongshan',6.4+j*.38,3)
 for p in o.data.polygons:p.use_smooth=True
def hall(x,y,z,w,h):
 box(x,y,z,w*.67,w*.5,h,wall)
 for i in range(9):box(x+(i-4)*w*.085,y-w*.26,z,w*.023,w*.025,h,red)
 box(x,y,z+h*.14,w*.66,.52*w,h*.45,wood)
 for i in range(13):box(x+(i-6)*w*.053,y-.264*w,z+.2*h,.014,.018,h*.31,gold)
 for side in [-1,1]:
  def p(i,j):return (x+i*w/16,y+j*side*w*.124,z+h+w*(.24*(1-j/3)**2+.091*(abs(i)/8)**4*(j/3)))
  for i in range(-8,8):
   for j in range(3):
    q=[p(i,j),p(i+1,j),p(i+1,j+1),p(i,j+1)]
    face(q if side>0 else q[::-1],roof)
    if j==2:rod(q[2],q[3],.021,wood)
    if w>1.1:rod(q[0],q[3],.013,roof)
 for d in [-1,1]:box(x+w*.37*d,y-.33*w,z+h*.41,.049,.049,.12,gold)
def axis(x):return -.86+.42*sin(x*.62)
for j in range(41):
 x=(j-20)*.86;y=axis(x);h=.84+.071*cos(x*1.2)
 box(x,y,0,.875,.79,h,stone);box(x,y,h,.876,.86,.074,trim)
 for i in range(4):
  for b in [-1,1]:box(x+.215*(i-1.5),y+b*.38,h+.06,.135,.105,.125,stone)
 for k in range(6):
  for l in range(4):box(x+(l-1.5)*.19,y-.398,(k+.26)*.13,.18,.024,.115,stone if rng.random()<.86 else glass[1])
 if j%8==4:
  box(x,y,0,1.83,1.3,1.06,stone)
  hall(x,y,1.06,2.02,.44);hall(x,y,1.77,1.52,.36)
 flush('Wall',10.15+x*.195,1.26,.057)
for j in range(130):
 x=u(-16,16);y=u(.33,4.35)
 if abs(x-3)<1.4:continue
 hall(x,y,0,u(.36,.81),.23);flush('Courtyard',u(13,16),1.21,.06)
for i in range(7):
 w=2.5-.21*i
 hall(3,1.74,i*.62,w,.41);flush('Porcelain tower',13.2+i*.43,1.6,.06)
rod((3,1.74,4.53),(3,1.74,5.5),.033,gold);flush('Spire',15.9,1.3,.06)
for j in range(32):
 for k in range(19):
  x=u(-18,18);y=pick([u(-1.93,-1.54),u(4.4,5.2),u(.05,.6)])
  h=u(.26,.65);box(x,y,0,.038,.038,h,wood)
  m=pick(tree)
  for z,r in [(.42,.32),(.75,.43),(1,.21)]:
   def leaf(e,s):return [(x+h*s*cos(i*pi/3),y+h*s*sin(i*pi/3),e*h+u(-.06,.06)) for i in range(6)]
   loft(leaf(z,r),leaf(z+.31,r*.47),m)
 flush('Canopy',u(12,16),1.38,.057)
for i in range(-8,9):
 for y in [4.82,6.32,7.82,9.32,10.82]:
  box(i*2,y,0,2,.235,.01,coal);box(i*2,y,.011,2,.01,.005,gold)
 box(i*2+1,8,.001,.21,7,.01,coal)
 flush('Avenues',16+u(0,1),1,.062)
def highrise(x,y,w,d,h,m,hero=False):
 box(x,y,0,w,d,h,m);box(x,y,h,w*.77,d*.77,.102,ivory)
 for k in range(1,int(h/.18)):
  z=k*.18
  if hero or k%2==0:box(x,y,z,w+.016,d+.016,.018,ivory if hero else coal)
  for i in range(4):
   if rng.random()<.32:face([(x+(i/4-.46+a)*w,y-d/2-.013,z+b) for a,b in [(0,.048),(.16,.048),(.16,.116),(0,.116)]],pick(lit))
   if rng.random()<.24:box(x+w/2+.006,y+(i/4-.37)*d,z+.036,.018,.17*d,.069,pick(lit))
 if hero:
  for i in [-1,1]:box(x+i*w*.49,y-d*.51,0,.052,.054,h,ivory)
  box(x+w*.49,y-d*.54,0,.03,.03,h,lit[2])
for i in range(-13,14):
 for j in range(7):
  x=i*2;y=5.56+j*1.5
  if i==-1 and j in [0,1]:continue
  h=u(1,3.87+j*.19)*(.71+.28*cos(i*1.3))
  highrise(x,y,u(.72,1.53),u(.71,1.1),h,pick(glass))
 flush('District',u(17.9,21.9),u(3.5,5.4),.066)
for x,y,w,d,h in [(-2,6.3,1.38,1.37,7.4),(-2.57,5.94,.73,.92,5.31),(-1.67,6.03,.64,1.26,6.33),(-2.32,6.75,.71,.71,8.54)]:
 highrise(x,y,w,d,h,glass[0],True)
rod((-2.61,6.75,8.39),(-2.61,6.75,9.82),.039,lit[2])
for i in range(12):box(-2.6+i*.05,6.74,8.53,.033,.66,.67-i*.05,ivory)
flush('Zifeng',19,5.7,.059)
X=7.25
for j in range(16):
 y=j*1.3-16
 box(X,y,0,.38,.21,1.09,stone);box(X,y,.99,1.02,1.302,.093,coal);box(X,y,.52,1,1.302,.073,coal)
 for sg in [-1,1]:
  x=X+.452*sg;box(x,y,1,.071,1.302,.092,red);box(x,y,.5,.088,1.302,.088,red);box(x,y,1.09,.065,1.3,.039,gold)
  for k in range(4):
   y0=y-.65+k*.325
   for a,b in [(.55,1),(1,.55)]:rod((x,y0,a),(x,y0+.325,b),.039,red)
  box(x,y,1.1,.025,.025,.255,ivory);box(x,y,1.36,.06,.06,.06,lit[1])
  if j in (6,11):
   box(X+sg*.56,y,0,.31,.54,2.2,trim);box(X+sg*.56,y,2.2,.33,.54,.24,red)
   for i in range(3):box(X+sg*.56+(i-1)*.1,y,2.44,.065,.051,.44-.1*abs(i-1),gold)
 if j in (6,11):box(X,y,1.9,1.22,.38,.25,red)
 flush('Bridge',26-j*.171,.91,.05)
for j in range(45):
 g=pick([-1,1]);x=X+g*.175;z=1.14
 box(x,0,z,.132,.304,.115,pick([red,ivory,glass[0]]));box(x,g*.156,z,.102,.017,.052,lit[1] if g==1 else gold)
 y=u(-17,1);o=flush('Traffic',26,.4);key(o,'location',26,(0,y,0));key(o,'location',40,(0,y+g*13,0))
for j in range(14):
 y=j*.57;box(X,y,.65,.32,.56,.23,wall);box(X,y,.64,.33,.566,.058,red)
 for i in range(4):box(X-.167,y+.135*(i-1.5),.73,.015,.102,.091,lit[0])
o=flush('Metro',26,.5);key(o,'location',26,(0,0,0));key(o,'location',35,(0,-18,0))
for j in range(10):
 x=j*3.5-17;y=u(-5.85,-4.25)
 if j==5:x=1
 loft(ring(0,y,0,1.11,.34),ring(0,y,.129,1.45,.411),coal)
 box(-.43,y,.13,.31,.36,.23,wall);box(-.43,y,.25,.333,.372,.073,gold)
 for i in range(3):box(-.063+i*.26,y,.13,.241,.322,.156,pick([ivory,red,glass[1]]))
 for d in [-1,1]:rod((-.55,y+d*.157,.001),(-1.81,y+d*.36,.0),.011,trim)
 o=flush('Barge',24.2,1.13);key(o,'location',24,(x-5,y*0,.047));key(o,'location',40,(x+6,0,.047))
# A single camera, no cuts. Sample a cubic Hermite path with shared velocities.
cam=obj('Journey',D.cameras.new('River level to skyline'));S.camera=cam;cam.data.lens=34;cam.data.clip_end=180
keys=[
(0,(-2,-22,55,-1,-2,0)),(3,(-4,-19,29,-2,-1,0)),(6,(-5,-17,13,-3,-3,0)),
(9,(-7,-13,5,-4,-1,1)),(12,(-5,-9,3,-.5,-1,1.2)),(15,(-2,-7,2.25,2,.8,2.3)),
(18,(2,-8.7,3.9,2,2,2.92)),(21,(6,-10,6,0,3,3.5)),(24,(5,-16,5.7,-1,4,4.72)),
(26,(-.8,-20,5.65,2,2,4.7)),(28,(-5,-13,3.5,5.3,-4,1.9)),(30,(-5,-9,2.5,6,-5,1.35)),
(32,(-3,-15,5.2,5,-2,3.4)),(35,(2,-23,8,0,3,4.56)),(38,(4,-24,11,-1,3,3.5)),(40,(4.4,-25,12,-1,3,3.5))]
def slope(i,d):
 a,b=keys[max(0,i-1)],keys[min(len(keys)-1,i+1)]
 return (b[1][d]-a[1][d])/(b[0]-a[0])
for i,((s,a),(e,b)) in enumerate(zip(keys,keys[1:])):
 for j in range((e-s)*6+1):
  q=j/((e-s)*6);v=q*q*(3-2*q)
  points=[(1-v)*l+v*r+(e-s)*q*(1-q)*((1-q)*slope(i,d)-q*slope(i+1,d)) for d,(l,r) in enumerate(zip(a,b))]
  eye=Vector(points[:3]);target=Vector(points[3:]);t=s+j/6
  key(cam,'location',t,eye);key(cam,'rotation_euler',t,(target-eye).to_track_quat('-Z','Y').to_euler())
if '--movie' in sys.argv:
 bpy.ops.file.pack_all();bpy.ops.wm.save_as_mainfile(filepath=str(root/'Nanjing.blend'))
 R.filepath=str(root/'frames'/'f');bpy.ops.render.render(animation=True)
else:
 R.resolution_percentage=50;S.eevee.taa_render_samples=4
 for t in [0,4,7,10,12,15,18,21,24,26,28,30,32,34,36,39]:
  S.frame_set(t*24+1);R.filepath=str(root/f'v{t:02}.png');bpy.ops.render.render(write_still=True)
