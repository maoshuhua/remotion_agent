from reel import d,labels
from pathlib import Path
import json,shutil
notes=[
('B 略优','A 的镜片更圆润，推进更明显，但品牌写成了 AETHER。B 展示了镜腿，原始片近黑帧更少，仍缺少清晰品牌收尾。两版城市都偏抽象。'),
('均需返工','两版镜头拉远速度都超过了天体的可辨认尺度。B 的星云和虹膜更细致，原始地球、银河仍然过小。'),
('B 更好','B 从白底线稿过渡到有头发、五官和伞骨的肖像。A 的铺色覆盖了线稿。两版都没有充分表现逐笔绘制、擦除和最后抬头。'),
('B 略优','B 的纸面、城墙、老城和现代楼群依次出现，A 的河道和山体更自然。两版都有近景楼体挡住主体的问题。'),
('B 更好','B 的羽毛、飞鸟和环形轮廓更容易辨认，收尾却叠出了两个字标。A 的粒子稀疏，形态变化较难辨认。'),
('A 更好','A 的城市轮廓在进入编辑器后仍然可见，B 的预览区长时间接近空白。两版都没有完整呈现操作引起的场景变化。'),
('B 略优','B 的螺旋机构和分类槽更突出。两版均有重力运动，但都没有完成清晰的逐色归类和自然复位。'),
('原始均不合格','两个原始版本都重写了 match(t)，球员和球的位置属虚构，不能用作比赛证据。修复版已改用样本第 2143–2309 帧，并配中文解说。箭头和补位建议是解释性标注。')]
raw=json.loads((d/'raw.json').read_text())
video=json.loads((d/'video.json').read_text())
data=[]
for k,((title,hint,fix),(vote,reason)) in enumerate(zip(labels,notes),1):
 a,b=[d/(str(k)+g) for g in 'AB']
 assert (a/'brief.txt').read_bytes()==(b/'brief.txt').read_bytes()
 row=dict(title=title,hint=hint,fix=fix,vote=vote,reason=reason)
 for folder in [a,b]:
  same=(folder/'raw.js').read_bytes()==(folder/'scene.js').read_bytes()
  row[folder.name[1]]=dict(raw=raw[folder.name],video=video[folder.name],same=same)
  if not same: assert (folder/'raw.mp4').exists()
 data.append(row)
for group in 'AB':
 shutil.copy(Path(__file__).with_name(group+'.md'),d)
html=Path(__file__).with_name('index.html').read_text()
(d/'index.html').write_text(html.replace('/*DATA*/',json.dumps(data,ensure_ascii=False)))
