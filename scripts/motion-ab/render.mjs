import fs from 'node:fs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import puppeteer from 'puppeteer-core'
import cases from './cases.mjs'
const dir='workspace/motion-ab/'
const browser=await puppeteer.launch({channel:'chrome',args:['--enable-gpu','--use-angle=metal','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']})
const raw=!!process.env.RAW
const ids=process.argv.slice(2)
async function run(id){
 const path=dir+id+'/', D=cases[+id[0]-1][1]
 const page=await browser.newPage()
 try {
 await page.setRequestInterception(true)
 page.on('request',r=>r.abort())
 page.on('console',m=>{if(m.type()==='error') console.log(id,m.text().slice(0,400))})
 await page.setContent('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' \'unsafe-eval\'; img-src data: blob:"><canvas width="1920" height="1080" id="screen"></canvas>')
 if(cases[+id[0]-1][2])await page.addScriptTag({path:dir+'package/build/three.min.js'})
 if(id[0]==='8')await page.addScriptTag({path:dir+'match.js'})
 await page.evaluate(code=>{
 const c=document.querySelector('canvas')
 const draw=Function('canvas',code+'\nreturn draw;')(c)
 const tile=document.createElement('canvas');tile.width=1280;tile.height=720
 window.frame=(t,i)=>{
 const cached=draw(t)
 if(i!==undefined){
 tile.getContext('2d').drawImage(c,i%4*320,Math.floor(i/4)*180,320,180)
 return i===15?tile.toDataURL('image/jpeg',.92).split(',')[1]:''
 }
 return (cached||c.toDataURL('image/jpeg',.95)).split(',')[1]
 }
 },fs.readFileSync(path+(raw?'raw.js':'scene.js'),'utf8'))
 if(!process.env.MOVIE){
 for(let i=0;i<16;i++){
 const data=await page.evaluate((t,i)=>window.frame(t,i),i===15?D-1/30:(i+.25)*D/16,i)
 if(data)fs.writeFileSync(path+(raw?'raw.jpg':'sheet.jpg'),Buffer.from(data,'base64'))
 }
 console.log(id,'checked');return
 }
 const enc=spawn('node_modules/@ffmpeg-installer/darwin-arm64/ffmpeg',['-loglevel','error','-y','-f','image2pipe','-framerate','30','-vcodec','mjpeg','-i','-','-i',dir+id[0]+'.wav',...(raw&&id[0]==='8'?['-an']:[]),'-c:v','libx264','-threads','4','-crf','16','-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart',path+(raw?'raw.mp4':'video.mp4')],{stdio:['pipe','ignore','inherit']})
 const done=once(enc,'close')
 try{
 for(let i=0;i<D*30;i++){
 let data=await page.evaluate(t=>window.frame(t),i/30)
 if(!enc.stdin.write(Buffer.from(data,'base64')))await once(enc.stdin,'drain')
 if(i%300===0)console.log(id,i,new Date())
 }
 }finally{enc.stdin.end()}
 if((await done)[0])throw Error('encoder')
 console.log(id,'done',new Date())
 }finally{await page.close()}
}
try{await Promise.all(Array.from({length:3},async()=>{while(ids.length){let id=ids.shift();try{await run(id)}catch(e){console.log(id,e.stack);process.exitCode=1}}}))}finally{await browser.close()}
