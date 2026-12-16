import { inspectMovie } from '../../../src/render/media-probe.js';
import { readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const root=process.argv[2],out={};
await Promise.all(['before','after','codex','scored','three'].map(async file=>{
 const wide=file==='three';
 const result=await inspectMovie(join(root,file+'.mp4'),{width:wide?1920:1280,height:wide?424:720,fps:24,duration:40,silent:!['scored','codex'].includes(file)});
 console.log(file,result.ok,result.actual);
 assert(result.ok);
 out[file]=result;
}));
await writeFile(join(root,'checks.json'),JSON.stringify(out,null,2));
const b=await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
try{
 const p=await b.newPage();p.setDefaultTimeout(6500);
 p.on('pageerror',e=>console.error(e.message));await p.setViewport({width:1440,height:780});
 await p.goto('file://'+join(root,'index.html'));
 await p.click('#play');await p.waitForFunction(()=>Array.from(document.querySelectorAll('video')).every(v=>v.currentTime>.15));
 await p.click('#anchors button:nth-child(6)');await p.waitForFunction(()=>Array.from(document.querySelectorAll('video')).every(v=>v.currentTime===31&&!v.seeking));
 await p.screenshot({path:join(root,'view.png')});
 await p.click('[data-set="12"]');await p.click('#next');
 await p.waitForFunction(()=>Array.from(document.querySelectorAll('video')).every(v=>Math.abs(v.currentTime-31-1/24)<.001&&!v.seeking));
 console.log('frame and sync check passed');
}finally{await b.close()}
