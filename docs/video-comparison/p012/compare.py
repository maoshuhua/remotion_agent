"""Run in the report directory, passing the before and after MP4 paths."""
import subprocess,sys,io
from imageio_ffmpeg import get_ffmpeg_exe
from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
F=get_ffmpeg_exe()
paths=[*sys.argv[1:3],'codex.mp4']
names=['改造前','改造后','Codex 直制']
ink='#111a21';chalk='#f0efe9';teal='#a3e4cf'
def font(n,mono=False):
 return ImageFont.truetype('/System/Library/Fonts/Monaco.ttf' if mono else '/System/Library/Fonts/STHeiti Medium.ttc',n)
def title(d,x,y,i,n):
 d.text((x,y),f'0{i+1}',font=font(n-5,True),fill=teal,anchor='lm')
 d.text((x+n*1.85,y),names[i],font=font(n),fill=chalk,anchor='lm')
frames=[1,7,13,18,26,31,39]
contact=Image.new('RGB',(1324,len(frames)*240+64),ink);d=ImageDraw.Draw(contact)
banner=Image.new('RGB',(1920,62),ink);head=ImageDraw.Draw(banner)
args=[]
for i,p in enumerate(paths):
 args+=['-i',p]
 title(head,640*i+24,32,i,26);title(d,70+420*i,32,i,24)
 for j,t in enumerate(frames):
  frame=subprocess.check_output([F,'-loglevel','error','-ss',str(t),'-i',p,'-frames:v','1','-vf','scale=416:234','-f','image2pipe','-vcodec','png','-'])
  contact.paste(Image.open(io.BytesIO(frame)),(60+i*420,64+j*240))
  if i==0:d.text((31,180+j*240),f'{t:02}s',font=font(17,True),fill=teal,anchor='mm')
contact.save('frames.jpg',quality=95)
banner.save('banner.png')
vf=';'.join(f'[{i}:v]scale=640:360:flags=lanczos,setsar=1,setpts=PTS-STARTPTS[v{i}]' for i in range(3))
vf+=';[v0][v1][v2]hstack=inputs=3,pad=1920:424:0:62:color=0x111a21[strip];[strip][3:v]overlay=0:0,settb=1/24,setpts=N[out]'
subprocess.run([F,'-loglevel','error','-y',*args,'-i','banner.png','-filter_complex',vf,'-map','[out]','-an','-r','24','-frames:v','960','-pix_fmt','yuv420p','-c:v','libx264','-crf','16','-preset','veryfast','-movflags','+faststart','three.mp4'],check=True)
