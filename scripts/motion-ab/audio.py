import numpy as np, subprocess as sp, wave,json,csv
from pathlib import Path
p=Path('workspace/motion-ab')
rng=np.random.default_rng(193)
sr=44100
subs=['六号开出短角球，十号在边路接应。','注意十八号，他得防住传中的线路。','十号拉开角度，起脚传中。','看中路，九号和二十二号紧贴在一起。','防守人贴得很近，九号还是抢先顶到球。','球进了！边路更早封堵，或许能阻止传中。']
for k,D in enumerate([30,45,20,40,15,30,20,24],1):
 a=np.zeros(sr*D)
 def add(start,v):
  i=int(sr*start)
  a[i:i+len(v)]+=v[:len(a)-i]
 def tone(start,m,d,g,dec=2,atk=.01):
  t=np.arange(int(sr*d))/sr
  f=440*2**((m-69)/12)
  z=t*f*2*np.pi
  y=np.sin(z)+.32*np.sin(z*2.004)+.12*np.sin(z*3.002)+.14*np.sin(z*.998)
  add(start,g*y*np.exp(-dec*t/d)*np.minimum(t/atk,1)*np.minimum((d-t)*12,1))
 beat=[.5,.75,.625,.625,.375,.5,.5,.5][k-1]
 root=[38,36,42,38,35,41,43,35][k-1]
 for i,s in enumerate(np.arange(0,D,beat)):
  off=[0,-5,3,-2,0,7,5,-2][i//8%8]
  b=root+off
  gain=(.13+.87*s/D if k==2 else .42 if k==8 else 1)
  if k!=7 and i%8==0:
   for n in [0,12,19,26,31]:
    tone(s,b+n,beat*10,.083*gain,1.5,.7)
  if k not in (7,8) and i%8 in [0,2,3,5,7]:
   tone(s,b+([24,26,31,33,36,31,26,33] if k==4 else [24,28,31,38,36,43,31,26])[i%8],1.85,.092*gain,5)
  if k in (1,5,6,2) and i%2==0:
   t=np.arange(int(sr*.42))/sr
   kick=.31*np.sin(6.28*(47*t-3*np.exp(-34*t)))*np.exp(-11*t)
   add(s,kick)
   if k==2:add(s+.24,kick*.5)
 if k==3:
  add(0,rng.normal(0,.012,len(a)))
 for s in [[],[2,9,12,22,27],[7,15,24,32,42],[7,14,18],[5,15,22,32,37],[3,6,9,12],[3,10,15,24,28],[],[4,12,20]][k]:
  t=np.arange(sr*2)/sr
  add(s-1,np.convolve(rng.normal(0,1,len(t)),np.ones(26)/26,'same')*np.exp(-abs(t-1)*4)*.45)
  tone(s,31,2,.33,5)
 if k==7:
  for s in rng.uniform(0,10,430):
   m=rng.choice([67,72,74,76,79,84,88,91])
   for z in [s,20-s]:tone(z,m,.14,rng.uniform(.04,.2),7,.001)
 if k==8:
  for i,line in enumerate(subs):
   sp.run(['say','-v','Tingting','-r','330','-o',str(p/'voice.aiff'),line],check=True)
   v=np.frombuffer(sp.check_output(['node_modules/@ffmpeg-installer/darwin-arm64/ffmpeg','-v','error','-i',str(p/'voice.aiff'),'-ar',str(sr),'-ac','1','-f','f32le','-']),np.float32)
   print(i,len(v)/sr)
   if len(v)>sr*3.95: v=np.interp(np.linspace(0,len(v)-1,int(sr*3.95)),np.arange(len(v)),v)
   add(i*4+.02,v*.68/max(abs(v)))
 t=np.arange(len(a))/sr
 a=np.tanh(a*1.55)*np.minimum(1,np.minimum(t*10,(D-t)*2))
 with wave.open(str(p/f'{k}.wav'),'wb') as f:
  f.setparams((2,2,sr,0,'NONE','NONE'))
  f.writeframes((np.stack([a,.86*a+.14*np.roll(a,855)],1)*30000).astype('<i2').tobytes())
rows=[]
for team in ['Home','Away']:
 data=list(csv.reader(open(p/(team+'.csv'))))
 rows.append([[[float(r[j]),float(r[j+1]),int(data[1][j])] for j in range(3,25,2)]+[[float(r[-2]),float(r[-1]),0]] for r in data[2145:2312]])
(p/'match.js').write_text('const tracking='+json.dumps(rows,allow_nan=False)+';const subs='+json.dumps(subs)+';'+'''
function match(t){
 let i=Math.min(5,Math.floor(t/4)),keys=[0,41,41,120,146,146,166]
 let n=keys[i]+(keys[i+1]-keys[i])*(t/4-i),j=Math.floor(n)
 let [home,away]=tracking.map(team=>team[j].map(([x,y,id],k)=>{
 let b=team[Math.min(166,j+1)][k];return {x:x+(b[0]-x)*(n-j),y:y+(b[1]-y)*(n-j),n:id}}))
 let ball=home.pop();away.pop()
 return {home,away,ball}
}
''')
