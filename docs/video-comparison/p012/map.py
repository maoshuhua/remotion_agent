from PIL import Image,ImageDraw,ImageFont
import numpy as np,math,random
r=random.Random(4)
W,H=3072,2048
im=Image.new('RGB',(W,H),(224,202,157))
d=ImageDraw.Draw(im,'RGBA')
ink=(64,44,23,185)
for j in range(4):
 b=32+[0,5,11,28][j]
 d.rectangle((b,b,W-b,H-b),outline=ink,width=4 if j==1 else 2)
def river(x):return -4.9+.78*math.sin(.32*x)+.24*math.sin(.61*x)
def pt(x,y):return (W/2+x*64,H/2-y*64)
for x in range(72,W-72,114):
 d.line((x,68,x,H-68),fill=(64,48,26,35),width=2)
for y in range(72,H-72,114):
 d.line((68,y,W-68,y),fill=(64,48,26,35),width=2)
for j in range(150):
 x=r.randrange(120,2920);y=r.randrange(135,669)
 w=r.randrange(28,133);h=w*r.uniform(.3,.75)
 for k in range(7):
  d.line([(x+a*w/40,y-h*(1-k/10)*math.cos(a*math.pi/80)**2*(1+.055*math.cos(a*.55))) for a in range(-40,41)],fill=(56,53,38,148-k*17),width=2)
for j in range(13):
 d.line([pt(i/20,river(i/20)+(j-6)*.36) for i in range(-450,451)],fill=(41,53,53,170 if j in [0,12] else 47),width=3)
for j in range(95):
 x=r.uniform(-16,18);y=r.uniform(-1.8,5)
 d.rectangle([pt(x,y+1),pt(x+r.uniform(.2,1.7),y)],outline=(71,43,24,94),width=2)
for w in (0,.11):
 d.line([pt(x,y+w) for x,y in [(-14,-.7),(-10,-1.45),(-5,-1.1),(1,-1.8),(6,-.8),(10,1),(9,5),(2,6),(-7,4),(-12,3),(-14,-.7)]],fill=ink,width=4)
def label(x,y,word,sz):
 f=ImageFont.truetype('/System/Library/Fonts/Supplemental/Songti.ttc',sz,index=1)
 for i,g in enumerate(word):
  d.text(pt(x,y-i*sz*1.15/64),g,fill=ink,font=f,anchor='mm')
label(-15,9,'金陵輿圖',151)
for a in (0,7):d.rectangle((447-a,324-a,703+a,1076+a),outline=ink,width=3)
d.rectangle((511,1132,610,1230),fill=(147,40,19,220))
d.text((560,1177),'寧',anchor='mm',font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Songti.ttc',78),fill=(251,222,171))
for x,y,n in [(4,9,'鐘山'),(10,1,'朝陽門'),(-7,3,'石頭城'),(0,2,'金陵'),(-3,-3.1,'長江'),(15,-.2,'秦淮'),(17,8,'棲霞')]:label(x,y,n,54)
a=np.random.default_rng(2).normal(0,7,(H,W,1))
Image.fromarray(np.clip(np.asarray(im)+a,0,255).astype('uint8')).save('silk.jpg',quality=95)
