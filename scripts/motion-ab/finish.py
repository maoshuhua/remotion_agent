from pathlib import Path
import re
root=Path('workspace/motion-ab')
for folder in sorted(root.glob('?[AB]')):
 id=folder.name
 raw=folder.joinpath('response.txt').read_text()
 m=re.search(r'```(?:javascript|js)?\s*([\s\S]+?)```',raw,re.I)
 s=(m[1] if m else raw).strip()
 folder.joinpath('raw.js').write_text(s)
 if id=='1A':
  s=s.replace('AETHER','NOVA').replace('smooth(12,15,t)*(1-smooth(19,22,t))','smooth(9,12,t)*(1-smooth(22,25,t))').replace('CITY_N=9000','CITY_N=48000').replace('Math.pow(rnd(),2)*18+1','(1+Math.sin(gx*48+gz*87))*8+2')
 if id=='1B':
  s=s.replace('const cityMat=', 'const originals=cpos.slice();const cityMat=').replace('pos.array[i*3+1]+=','pos.array[i*3+1]=originals[i*3+1]+').replace('seg(t,10.5,12.5)','seg(t,7.8,10.5)').replace('seg(t,21,23)','seg(t,22,25)').replace('const x=Math.cos(ang)*rad, z=Math.sin(ang)*rad;', 'const x=Math.round(Math.cos(ang)*rad/3)*3+rr(-.42,.42),z=Math.round(Math.sin(ang)*rad/3)*3+rr(-.42,.42);').replace('const h=rr(0,26)','const h=12*(1+Math.sin(Math.round(x/3)*7+Math.round(z/3)*47))')
  s=re.sub('const CITY_N=\\d+', 'const CITY_N=55000',s)
  s=s.replace('renderer.render(scene,camera);','''if(!scene.userData.word){const w=new THREE.Sprite(new THREE.SpriteMaterial({map:makeTextTex("N O V A"),transparent:true,depthTest:false}));w.scale.set(5,1.25,1);w.position.y=-2.7;scene.add(w);scene.userData.word=w}
  scene.userData.word.material.opacity=smooth(seg(t,26,28));renderer.render(scene,camera);''')
 if id=='2A':
  s=s.replace('[3,0.8],[7,3],[11,12],[15,40],[20,120],[24,300],[29,900],[34,3000],[39,12000],[43,40000]', '[3,2.4],[7,4],[11,12],[15,40],[20,90],[24,150],[29,300],[34,650],[39,1200],[43,1800]').replace('humanGroup.scale.setScalar(1);','''humanGroup.position.y=-.75;
  earthGroup.scale.setScalar(18);moonGroup.scale.setScalar(22);solarGroup.scale.setScalar(8);
  galaxyGroup.scale.setScalar(4);clusterGroup.scale.setScalar(4);webGroup.scale.setScalar(3);
  solarGroup.rotation.x=.45;''').replace('19.5,21','23.5,25').replace('0.5*smoothstep(0,5,t)','0.11*smoothstep(0,5,t)*(1-smoothstep(42,45,t))').replace('0.4*smoothstep(5,15,t)','0.1*smoothstep(5,15,t)*(1-smoothstep(42,45,t))').replace('const dist=camDist(t);','const dist=camDist(t);irisMesh.scale.multiplyScalar((1+Math.min(1,Math.abs(t-22.5)/19))*((dist+.5)/1.1));')
 if id=='2B':
  s=re.sub(r'\(ch.material.opacity \|\| ([\d.]+)\)',r'\1',s).replace('renderer.render(scene, camera);','''earthGroup.scale.setScalar(11);moonGroup.scale.setScalar(12);solarGroup.scale.setScalar(6);
  galaxyGroup.scale.setScalar(7);clusterGroup.scale.setScalar(3);webGroup.scale.setScalar(2);
  solarGroup.rotation.x=.5;camera.lookAt(0,0,-1);
  irisMesh.scale.setScalar((cz-irisMesh.position.z)*.94*irisVis);
  irisMesh.position.z=0;
  renderer.render(scene, camera);''').replace('0.25 + (i % 5) * 0.06','0.09 + (i % 5) * 0.02')
 if id=='3A':
  s=s.replace('ctx.fillStyle = bg;', 'ctx.fillStyle = "#fffaf2";').replace('function drawLineArt(p){','function drawLineArt(p){const rnd=mulberry32(124);').replace('if(pLight>0)', 'if(pColor>0)drawLineArt(1);if(pLight>0)')
 if id=='5A':
  s=s.replace('drawBG(t);','drawBG(t);ctx.save();ctx.translate(CX,CY);ctx.scale(1.45,1.45);ctx.translate(-CX,-CY);').replace('if(wLogo>0) drawLogo(t, wLogo);','if(wLogo>0)drawLogo(t,wLogo*(1-clamp01(t-12)));ctx.restore();')
 if id=='5B':
  s=s.replace('if (t > 12.8)', 'if (false)').replace('ctx.scale(camScale, camScale);','ctx.scale(camScale*.85,camScale*.85);')
 if id[0]=='7':
  s=s.replace('function draw(t)', 'function simulate(t)').replace('label.position.set','label.visible=false;label.position.set')
  s+='''
camera.zoom=1.27;camera.updateProjectionMatrix();
const frames=[];
function draw(t){
 const i=Math.round(Math.min(t,20-t)*30)
 if(!frames[i]){
  simulate(i/30)
  frames[i]=canvas.toDataURL('image/jpeg',.95)
 }
 return frames[i]
}'''
 if id[0]=='8':
  s=s.replace('function match(t)','function unusedMock(t)').replace('function draw(t)','function original(t)')
  if id=='8A':
   s=s[:s.index('  // 动态箭头',s.index('const m = match(t)'))]+'''  let k=Math.floor(t/4)*4
  let start=match(k).ball, end=match(Math.min(24,k+4)).ball
  if(t<4||t>=8&&t<16||t>=20) drawArrow(VX(start.x),VY(start.y),VX(end.x),VY(end.y),"#ffd84d",.95)
  '''+s[s.index('// 虚线：防守'):]
   s=s.replace('p.n===4','p.n===18').replace('p.n===5','p.n===22').replace('16) ? 4 : -1','16) ? 18 : 22').replace('W-360','95').replace('W-210','245')
  else:
   s=s.replace('gx=x=>PX0+x*PW','gx=x=>PX0+(x-.5)*2*PW').replace('const m=match(t);','const m=match(t);m.home.sort((a,b)=>a.n-b.n);').replace('const bp=ballPos(', 'const bp=match(').replace('const bp=match(tt);','const bp=match(tt).ball;').replace('const bp=match(t);','const bp=match(t).ball;').replace('W-420','80').replace('W-260','80').replace('W-250','90').replace('0.24,0.10,0.40,0.40','0.84,0.04,0.97,0.21').replace('0.60,0.20,0.74,0.44','0.88,0.41,0.95,0.54').replace('m.away[1], d2=m.away[2]','m.away[4], d2=m.away[8]')
  s+='''
function draw(t){
 original(t);ctx.save();ctx.resetTransform();ctx.globalAlpha=1;ctx.fillStyle="#071016";ctx.fillRect(0,950,1920,130);
 ctx.fillStyle="#fff";ctx.textAlign="center";ctx.textBaseline="middle";ctx.font="bold 44px sans-serif";ctx.fillText(subs[Math.min(5,Math.floor(t/4))],960,1013);ctx.restore()
}'''
 if id=='2A':s=s.replace('size:radius*0.008','size:radius>10?2.2:3.5').replace('galaxy.rotation.x=0.3','galaxy.rotation.x=0.67')
 if id=='2B':s=s.replace('size: 0.16, map: dotTex','size: 0.98, map: dotTex').replace('size: 0.5, map: dotTex','size: 1.6, map: dotTex').replace('size: 0.022','size: 0.047').replace('galaxyGroup.rotation.x = 0.35','galaxyGroup.rotation.x = 0.68').replace('irisMesh.position.z = lerp(0, -0.5, smooth(0, 4, T));','irisMesh.position.z = 0;').replace('*.94*irisVis','*.94*irisVis*(camera.fov/42)')
 if id=='8A':
  s=s[:s.index('const HOME_NUM')]+s[s.index('function drawPitch'):]
  s=s.replace('const b = ballAt(t);','const b = match(t).ball;').replace('const bx = dstX + (b.x - srcX)/srcW * dstW;', 'const bx=dstX+dstW/2;for(const team of ["away","home"])for(const p of match(t)[team]){ctx.fillStyle=team==="home"?"#2257ed":"#eee";ctx.beginPath();ctx.arc(bx+(p.x-b.x)*9200,dstY+dstH/2+(p.y-b.y)*4600,22,0,7);ctx.fill();ctx.font="bold 18px sans-serif";ctx.textAlign="center";ctx.fillStyle=team==="home"?"#fff":"#111";ctx.fillText(p.n,bx+(p.x-b.x)*9200,dstY+dstH/2+(p.y-b.y)*4600+6)}').replace('const by = dstY + (b.y - srcY)/srcH * dstH;', 'const by=dstY+dstH/2;')
 if id=='8B':
  s=s[:s.index('/* ---------- keyframe tracks')]+s[s.index('function drawPitch'):]
  s=s.replace('gx(0.72)','gx(0.84)').replace('gx(0.90)','gx(0.948)').replace('gx(0.86),gy(0.5)','gx(0.895),gy(0.5)').replace('GOAL_Y0=0.36, GOAL_Y1=0.64','GOAL_Y0=0.445, GOAL_Y1=0.555')
 if id=='2A':
  s=s.replace('irisIn=smoothstep(0,0.5,t)*','irisIn=').replace('irisMesh.rotation.z=t*0.1','irisMesh.rotation.z=Math.sin(t*Math.PI*2/45)*.4').replace('const rotT=t*0.05','const rotT=Math.min(t,45-t)*0.05').replace('lerp(1,0.6,smoothstep(43,45,t))','lerp(1,0.5,smoothstep(43,45,t))')
 if id=='2B':
  s=s.replace('irisMat.uniforms.uTime.value = T;', 'irisMat.uniforms.uTime.value = Math.min(T,45-T);').replace('lerp(42, 52, smooth(0, 45, T))','lerp(42,52,smooth(0,35,T)*(1-smooth(41,45,T)))').replace('camera.lookAt(0,0,-1);','camera.position.x*=1-irisVis;camera.position.y*=1-irisVis;camera.lookAt(0,0,-1);').replace('renderer.render(scene, camera);','webGroup.visible=wv>0.001&&T<44;nebulaGroup.visible=T<44;starField.visible=T<44;renderer.render(scene, camera);')
 folder.joinpath('scene.js').write_text(s)
