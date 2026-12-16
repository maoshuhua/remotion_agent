import puppeteer from 'puppeteer-core'
import {pathToFileURL} from 'node:url'
const browser=await puppeteer.launch({channel:'chrome'})
try{
 const p=await browser.newPage()
 p.on('pageerror',e=>console.error(e.message))
 await p.setViewport({width:1400,height:940})
 await p.goto(pathToFileURL('workspace/motion-ab/index.html').href)
 for(let i=1;i<=8;i++){
  await p.click('nav button:nth-child('+i+')')
  for(const m of ['raw','video']){
   await p.select('#mode',m)
   await p.waitForFunction(()=>vs.every(v=>v.readyState>=2&&v.duration===D),{timeout:5000})
   await p.evaluate(()=>seek(D*.61))
   await p.waitForFunction(()=>vs.every(v=>!v.seeking&&Math.abs(v.currentTime-D*.61)<.1))
   await p.click('#play')
   await p.waitForFunction(()=>vs.every(v=>v.currentTime>D*.61+.1))
   await p.click('#play')
   console.log(i,m,await p.evaluate(()=>vs.map(v=>v.currentTime)))
   if(i===5&&m==='video')await p.screenshot({path:'workspace/motion-ab/page.png'})
  }
 }
}finally{await browser.close()}
