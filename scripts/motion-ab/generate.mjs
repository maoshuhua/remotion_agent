import cases from './cases.mjs'
import fs from 'node:fs'
import {readModelConfig} from '../../src/agent/model-config.js'
const cfg=await readModelConfig(process.cwd())
const base='workspace/motion-ab/'
const queue=process.argv.slice(2)
async function generate(id){
 const [name,D,webgl,brief]=cases[+id[0]-1]
 const path=base+id
 fs.mkdirSync(path,{recursive:true})
 const system=fs.readFileSync(import.meta.dirname+'/'+id[1]+'.md','utf8')
 const task=brief+' 时长'+D+'秒。直接制作。此次仅负责在固定播放器里编写完整视觉代码，音频和导出检查由外部统一处理。没有工具。只输出可直接运行的纯 JS，不要markdown。初始化写在顶层，最后定义 function draw(t) 纯时间绘制，t为秒0到'+D+'，可任意跳转。播放器在闭包中传入参数 canvas（1920x1080），不要重复声明canvas。禁止外部资源、计时器、随机数（请自写有种子随机函数）、DOM插入。精心设计丰富细节，避免单调简陋，控制在约6500 tokens以内。'+(webgl?'已提供全局THREE r160，使用 new THREE.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true})，用离屏canvas做程序纹理和文字，注意性能用Points或InstancedMesh。':'使用canvas.getContext("2d")自行初始化绘制。每帧重置状态。')+(id[0]=='8'?'全局 match(t) 返回 {home,away,ball}，home和away各为11个{x,y,n}对象的数组，n是球衣号码，ball是{x,y}。坐标归一化0~1左上原点。0-4秒6号短角球给10号，4-8秒定格边路，8-12秒推进至10号传中，12-16秒慢放传中给9号，16-20秒定格9号头球，20-24秒球入网。':'')
 fs.writeFileSync(path+'/brief.txt',task)
 const r=await fetch(cfg.baseUrl+'/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+cfg.key,'Content-Type':'application/json'},body:JSON.stringify({model:cfg.id,temperature:0.2,max_tokens:16384,thinking:{type:'disabled'},messages:[{role:'system',content:system},{role:'user',content:task}]}),signal:AbortSignal.timeout(360000)})
 if(!r.ok)throw Error('HTTP '+r.status)
 const data=await r.json(),msg=data.choices[0]
 const code=msg.message.content
 fs.writeFileSync(path+'/response.txt',code)
 fs.writeFileSync(path+'/meta.json',JSON.stringify({model:cfg.id,usage:data.usage,finish:msg.finish_reason}))
 fs.writeFileSync(path+'/scene.js',(code.match(/```(?:javascript|js)?\s*([\s\S]+?)```/i)?.[1]||code).trim())
 console.log(id,data.usage.completion_tokens,msg.finish_reason,new Date())
}
await Promise.all(Array.from({length:4},async()=>{while(queue.length){let id=queue.shift();try{await generate(id)}catch(e){console.log(id,e.message)}}}))
