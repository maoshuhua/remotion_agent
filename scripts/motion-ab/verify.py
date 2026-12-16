from pathlib import Path
import numpy as np,json,subprocess as sp,sys
d=Path('workspace/motion-ab')
ff='node_modules/@ffmpeg-installer/darwin-arm64/ffmpeg'
def verify(path,seconds,silent):
 meta=json.loads(sp.check_output([str(d/'probe'),'-v','error','-show_streams','-of','json',str(path)]))['streams']
 v=meta[0]
 assert (v['width'],v['height'],v['codec_name'],v['r_frame_rate'],int(v['nb_frames']))==(1920,1080,'h264','30/1',seconds*30),path
 assert len(meta)==(1 if silent else 2),path
 def decode(*args):
  return sp.check_output([ff,'-v','error','-xerror','-threads','3','-i',str(path),*args,'-'])
 frames=np.frombuffer(decode('-an','-vf','scale=96:54','-pix_fmt','gray','-f','rawvideo'),dtype=np.uint8).reshape(-1,54,96).astype(float)
 assert len(frames)==seconds*30
 peak=None
 if not silent:
  assert meta[1]['codec_name']=='aac' and abs(float(meta[1]['duration'])-seconds)<.06
  audio=np.frombuffer(decode('-vn','-ac','2','-ar','16000','-f','f32le'),np.float32)
  peak=round(float(abs(audio).max()),4)
  assert peak>.03
 delta=abs(frames[15:]-frames[:-15]).mean(axis=(1,2))
 result=dict(seconds=seconds,frames=len(frames),audioPeak=peak,medianDiff=round(float(np.median(delta)),2),dimFrames=int((frames.max(axis=(1,2))<12).sum()),loopDiff=round(float(abs(frames[-1]-frames[0]).mean()),2))
 print(path,result,flush=True)
 return result
if __name__=='__main__':
 mode=sys.argv[1]
 if mode=='reel':verify(d/'AB.mp4',224,False);quit()
 out={}
 for i,D in enumerate([30,45,20,40,15,30,20,24],1):
  for g in 'AB':
   id=str(i)+g
   path=d/id/(mode+'.mp4')
   if not path.exists() and (d/id/'raw.js').read_bytes()==(d/id/'scene.js').read_bytes():path=d/id/'video.mp4'
   out[id]=verify(path,D,i==8 and mode=='raw')
 (d/(mode+'.json')).write_text(json.dumps(out,indent=2))
