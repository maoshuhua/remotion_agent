import {parseEnv} from 'node:util'
import fs from 'node:fs'
import {resolve} from 'node:path'
import cases from './cases.mjs'
const root=resolve('workspace/native-ab')
fs.mkdirSync(root,{recursive:true})
const queue=[]
for(const g of 'AB'){
 const base=root+'/runtime'+g
 fs.mkdirSync(base+'/prompts',{recursive:true})
 fs.cpSync('src',base+'/src',{recursive:true})
 fs.copyFileSync('scripts/motion-ab/'+g+'.md',base+'/prompts/system.md')
 if(!fs.existsSync(base+'/node_modules'))fs.symlinkSync(resolve('node_modules'),base+'/node_modules')
}
async function run(id){
 const i=Number(id[0]),dir=root+'/'+id
 const [title,D,,brief]=cases[i-1]
 fs.mkdirSync(dir+'/workspace',{recursive:true})
 if(i===8)fs.copyFileSync('workspace/motion-ab/match.js',dir+'/workspace/match.js')
 const prompt=title+'。'+brief+(i===8?'使用工作区 match.js，其中 match(t) 按成片秒数返回 home、away 球员数组（x,y 为左上起归一化坐标，n 为号码）及 ball，subs 为每4秒一句的中文解说词，请自行制作字幕和旁白。':'')+'直接制作并交付 '+D+' 秒 1920×1080 30fps 有声 MP4，创意细节自行决定，无需提问。'
 fs.writeFileSync(dir+'/input.txt',prompt)
 let s
 const log=data=>fs.appendFileSync(dir+'/events.jsonl',JSON.stringify({at:new Date(),...data})+'\n')
 try{
 const {createPiAgent}=await import(root+'/runtime'+id[1]+'/src/agent/agent-session.js')
 s=await createPiAgent({projectDir:dir,audioEnv:parseEnv(fs.readFileSync('.env','utf8')),modelEnv:{AI_ENV_FILE:resolve('.env')},fileCards:true,forms:true,generationArgs:{aspectRatio:'16:9',durationMs:D*1000}})
 log({model:s.model.id})
 s.subscribe(e=>{
 if(e.type==='tool_execution_start')log({tool:e.toolName,action:e.args?.action})
 if(e.type==='tool_execution_end')log({end:e.toolName,error:e.isError,receipt:e.result?.content?.filter(c=>c.type==='text').map(c=>c.text.slice(0,3000))})
 if(e.type==='message_end'&&e.message.role==='assistant')log({reason:e.message.stopReason,usage:e.message.usage?.totalTokens})
 })
 await s.prompt(prompt)
 const last=s.planTracker.answer??s.agent.state.messages.at(-1)
 log({finished:true,reason:last?.stopReason,error:last?.errorMessage,answer:last?.content?.filter(c=>c.type==='text')})
 }catch(e){log({failed:e.message})}finally{s?.dispose()}
}
for(let i=1;i<=8;i++)for(const g of 'AB')if(!fs.existsSync(root+'/'+i+g+'/events.jsonl'))queue.push(i+g)
await Promise.all(Array.from({length:4},async()=>{while(queue.length)await run(queue.shift())}))
