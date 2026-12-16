"""Composite the last 5.5s of lanterns, original stereo music, and encode 24 fps."""
import subprocess,sys,wave
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import numpy as np
from imageio_ffmpeg import get_ffmpeg_exe
F=get_ffmpeg_exe()
sr=48000
rng=np.random.default_rng(77)
mix=np.zeros((40*sr,2))
def note(t,length,f,level,kind,pan=.5):
 first=int(sr*t);n=min(len(mix)-first,int(sr*length));v=np.arange(n)/sr
 w=2*np.pi*f*v
 if kind=='strings':
  wavelet=(np.sin(w)+.38*np.sin(w*1.003)+.13*np.sin(2*w)+.064*np.sin(w*3.001))*np.sin(np.pi*v/length)**1.45
 elif kind=='bell':
  wavelet=(np.sin(w)+.37*np.sin(2.003*w)+.14*np.sin(3.01*w)+.043*np.sin(5.4*w))*np.exp(-2.41*v)*np.minimum(v*160,1)
 elif kind=='air':
  a=rng.normal(size=n);wavelet=np.convolve(a,np.ones(int(f))/np.sqrt(f),'same')*np.sin(np.pi*v/length)**2
 else:
  wavelet=np.sin(w-12*np.exp(-27*v))*np.exp(-4.5*v)*np.minimum(v*120,1)
 mix[first:first+n]+=level*wavelet[:,None]*np.sqrt([1-pan,pan])
for k,notes in enumerate([(38,45,52,57),(34,41,50,53),(36,43,52,55),(38,45,53,57),(41,48,55,60),(36,43,50,55),(34,41,48,53),(36,43,50,55),(38,45,52,57),(38,45,50,57)]):
 for j,p in enumerate(notes):
  note(max(0,4*k-1.6),7.4,440*2**((p-69)/12),.078 if j!=0 else .12,'strings',.26+.16*j)
for k,seq in enumerate([(74,76),(81,79,76),(74,69,76,74),(72,69,67,64),(69,72,76,79),(81,84,81,79),(76,74,69,65),(67,69,72,76),(74,81,86),(81,74)]):
 for j,p in enumerate(seq):note(4*k+[.25,1.5,2.25,3][j],3.6,440*2**((p-69)/12),.092 if j==0 else .059,'bell',rng.uniform(.18,.82))
for t in [5.1,9.15,12,14,16,18,19.5,20,22,23.5,24,26,27,28,30,32,33,34,36.6]:
 note(t,1.5,48,.175,'drum')
for t,n in [(1.2,2.8),(4.1,5.5),(9.2,3.5),(18,5),(23,4),(28,5),(34,4.2)]:
 for ch in [0,1]:note(t+.15*ch,n,123,.023,'air',ch)
for ch in [0,1]:
 for k in range(1,8):
  delay=int(sr*(.181+.045*ch)*k)
  mix[delay:,ch]+=.14*.59**(k-1)*mix[:-delay,1-ch]
mix*=np.clip((40-np.arange(len(mix))/sr)/2.65,0,1)[:,None]
with wave.open('score.wav','wb') as out:
 out.setparams((2,2,sr,0,'NONE',''));out.writeframes((mix*26800/abs(mix).max()).astype('<i2').tobytes())
if '--music' in sys.argv:sys.exit()
size=(1280,720)
mask=Image.new('L',size)
draw=ImageDraw.Draw(mask)
font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Songti.ttc',196,index=1)
for x,letter in [(516,'南'),(764,'京')]:draw.text((x,322),letter,anchor='mm',fill=255,font=font,stroke_width=1)
y,x=np.where(np.asarray(mask)>118)
K=7000;idx=rng.choice(len(y),K)
tx=x[idx]+rng.normal(0,.62,K);ty=y[idx]+rng.normal(0,.62,K)
iy,ix=np.where(np.asarray(Image.open('frames/f0829.png').convert('L'))>139)
idx=rng.choice(len(iy),K);sx=ix[idx];sy=iy[idx]
wait=rng.uniform(0,1.28,K);arc=rng.uniform(-135,80,K);speed=rng.uniform(0,6.28,K)
def smooth(z):
 z=np.clip(z,0,1);return z*z*(3-2*z)
def end(im,t):
 f=smooth((t-34.5-wait)/2.17);q=np.sin(np.pi*f);g=smooth((t-34.5)/.7)
 im=Image.blend(im,Image.new('RGB',size,(4,11,23)),.64*smooth((t-34.5)/3.4))
 x=sx+f*(tx-sx)+q*60*np.sin(speed+f*2)
 y=sy+f*(ty-sy)+q*arc
 a=np.zeros((720,1280),dtype=np.float32)
 for i in (0,1):
  for j in (0,1):
   xx=x.astype(int)+i;yy=y.astype(int)+j
   np.add.at(a,(yy.clip(0,719),xx.clip(0,1279)),(1-abs(xx-x))*(1-abs(yy-y))*g*(1.4+.55*np.sin(t*4+speed)))
 points=Image.fromarray(np.clip(a*245,0,255).astype('uint8'))
 glow=points.filter(ImageFilter.GaussianBlur(5.5))
 a=np.array(points,dtype='float32')+np.array(glow)*1.32+np.array(mask)*(.73*smooth((t-37.34)/.76))
 v=np.array(im)+a[:,:,None]*[1,.804,.49]
 im=Image.fromarray(np.minimum(v,255).astype('uint8'))
 d=ImageDraw.Draw(im,'RGBA');alpha=int(238*smooth((t-37.25)/1))
 d.text((640,485),'N   A   N   J   I   N   G',font=ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc',18),anchor='mm',fill=(247,217,166,alpha))
 for x in [462,747]:d.line((x,484,x+70,484),fill=(245,209,152,alpha//2))
 return im
Path('finish').mkdir(exist_ok=True)
for k in range(829,961):
 im=Image.open(f'frames/f{k:04}.png').convert('RGB')
 end(im,(k-1)/24).save(f'finish/f{k:04}.png',compress_level=1)
for k in range(1,829):
 path=Path(f'finish/f{k:04}.png')
 if not path.exists():path.symlink_to('../frames/'+path.name)
subprocess.run([F,'-loglevel','error','-y','-framerate','24','-start_number','1','-i','finish/f%04d.png','-i','score.wav','-vf','eq=contrast=1.04:saturation=0.94,vignette=PI/8.5','-c:v','libx264','-crf','16','-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart','codex.mp4'],check=True)
