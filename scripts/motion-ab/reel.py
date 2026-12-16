from PIL import Image,ImageDraw,ImageFont
from pathlib import Path
import subprocess as sp
d=Path('workspace/motion-ab')
ff='node_modules/@ffmpeg-installer/darwin-arm64/ffmpeg'
labels=[
('NOVA 智能眼镜','光线扫过镜架，镜头如何进入城市，又如何回到产品？','两版都修正了品牌呈现与城市粒子的分布。'),
('宇宙的尺度','从眼睛到星系，留意地球大小、星系可见度和首尾衔接。','两版都校正了天体与相机的尺度，B 版另修复了透明度累乘。'),
('雨夜绘画','观察草稿、五官、上色和雨滴是否逐步形成。','A 版修复底色和线稿遮挡。两版仍是简化插画。'),
('金陵生长','从地形到城市，观察桥梁、城墙和楼群能否同时辨认。','模型原始画面。两版均为艺术化模型，非实景测绘。'),
('PAVO 粒子标志','观察羽毛、飞鸟、莫比乌斯环与字标之间的形态变化。','两版调整了粒子取景，并清理末尾重复字标。'),
('Pavo AI 发布片','看输入的文字如何进入城市，再检查编辑器里的操作和结果。','模型原始画面。界面为概念演示。'),
('玻璃机关','观察导轨展开、小球运动和机关复位，比较首尾衔接。','统一拉近取景，用前半段逐帧倒放复位。未实现完整分色。'),
('短角球战术回放','关注右侧的短角球配合、传中线路与 9 号头球。','两版均重新接入 Metrica Sports · Sample Game 1 数据，并加入解说字幕。')]
def make(i,title,hint,fix):
 img=Image.new('RGBA',(1920,1080),'#0d1118')
 pen=ImageDraw.Draw(img)
 def txt(x,y,msg,size,col='#f0f4fa'):
  pen.text((x,y),msg,fill=col,font=ImageFont.truetype('/System/Library/Fonts/Hiragino Sans GB.ttc',size))
 mint='#7ae9c3';gray='#9baabf'
 txt(48,36,'MOTION   /   0%d     +     08'%i,24,mint)
 txt(48,87,title,56)
 txt(1455,47,'DEEPSEEK FLASH    /    30 FPS',25,gray)
 txt(1455,104,'交付版     ·     同步对照',28)
 for x,g,desc,c in [(48,'A','原系统提示词','#a8bef8'),(976,'B','加入动作与转场要求',mint)]:
  pen.line((x,187,x+896,187),fill=c,width=2)
  txt(x,207,g,33,c);txt(x+58,210,desc,27)
 txt(48,826,'观察重点',25,mint);txt(212,818,hint,33)
 txt(48,916,'制作说明',25,gray);txt(212,913,fix,27,gray)
 pen.line((48,994,1872,994),fill='#364451',width=2)
 for j in range(8):pen.rectangle((48+j*230,1023,260+j*230,1028),fill=mint if j==i-1 else '#303947')
 for x in [48,976]:pen.rectangle((x,270,x+895,773),fill=(0,0,0,0))
 img.save(d/f'plate{i}.png')
 sp.run([ff,'-v','error','-y','-i',str(d/f'{i}A/video.mp4'),'-i',str(d/f'{i}B/video.mp4'),'-i',str(d/f'plate{i}.png'),'-filter_complex','[0:v]scale=896:504[a];[1:v]scale=896:504[b];[a]pad=1920:1080:48:270[left];[left][b]overlay=976:270[bg];[bg][2:v]overlay[tmp]','-map','[tmp]','-an','-c:v','libx264','-crf','17','-threads','4','-preset','veryfast','-pix_fmt','yuv420p',str(d/f'pair{i}.mp4')],check=True)
 print(i,flush=True)
def join():
 (d/'pairs.txt').write_text(''.join(f'file pair{i}.mp4\n' for i in range(1,9)))
 (d/'tracks.txt').write_text(''.join(f'file {i}.wav\n' for i in range(1,9)))
 sp.run([ff,'-v','error','-y','-f','concat','-i',str(d/'pairs.txt'),'-f','concat','-i',str(d/'tracks.txt'),'-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart',str(d/'AB.mp4')],check=True)

if __name__=='__main__':
 for i,entry in enumerate(labels,1):make(i,*entry)
 join()
