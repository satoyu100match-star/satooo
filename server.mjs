import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import {timingSafeEqual,randomUUID} from 'node:crypto'
const password=process.env.STUDIO_PASSWORD
if(!/^[!-~]{16,128}$/.test(password||''))throw Error('Set STUDIO_PASSWORD to 16-128 printable ASCII characters without spaces')
const auth=Buffer.from('Basic '+Buffer.from('studio:'+password).toString('base64'))
const root=path.resolve(process.env.STUDIO_DATA||'./private-data')
fs.mkdirSync(root,{recursive:true,mode:0o700})
const html=fs.readFileSync(new URL('index.html',import.meta.url))
const server=http.createServer(async(req,res)=>{
 const send=(code,body='',headers={})=>{res.writeHead(code,{'Cache-Control':'private,no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY',...headers});res.end(body)}
 try{
 const token=Buffer.from(req.headers.authorization||'')
 if(token.length!==auth.length||!timingSafeEqual(token,auth))return send(401,'Login required',{'WWW-Authenticate':'Basic realm="Short Studio"'})
 if(req.url==='/'&&req.method==='GET')return send(200,html,{'Content-Type':'text/html;charset=utf-8'})
 if(req.url.startsWith("/render/"))return await routeRender(req,res,send)
 const meta=req.url==='/library'
 if(!meta&&!/^\/media\/[a-f0-9-]{36}\/\d{1,6}$/.test(req.url))return send(404)
 const file=path.join(root,req.url.slice(1).replaceAll('/','_'))
 if(req.method==='HEAD'&&!meta)return fs.existsSync(file)?send(200,'',{'Content-Length':fs.statSync(file).size}):send(404)
 function current(){return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{v:'',data:{}}}
 if(req.method==='GET'){
 if(meta){const {v,data}=current();return send(200,JSON.stringify(data),{'Content-Type':'application/json','X-Version':v})}
 return fs.existsSync(file)?send(200,fs.readFileSync(file),{'Content-Type':'application/octet-stream'}):send(404)
 }
 if(req.method!=='PUT'||req.headers['x-studio']!=='1'||req.headers['sec-fetch-site']==='cross-site')return send(403)
 let chunks=[],n=0
 for await(const chunk of req){n+=chunk.length;if(n>16777216)return send(413);chunks.push(chunk)}
 let body=Buffer.concat(chunks)
 if(meta){
 if(current().v!==(req.headers['x-version']||''))return send(409)
 const data=JSON.parse(body)
 if(!Array.isArray(data.assets)||!Array.isArray(data.projects))return send(400)
 body=JSON.stringify({v:randomUUID(),data})
 }else if(fs.existsSync(file))return send(200)
 const temp=file+'.'+randomUUID()
 fs.writeFileSync(temp,body,{mode:0o600});fs.renameSync(temp,file);send(200)
 }catch{send(500)}
})
server.listen(Number(process.env.PORT||3000),process.env.HOST||'127.0.0.1',()=>console.log('Studio ready'))

import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import os from 'node:os'
const exec=promisify(execFile)
let job
async function routeRender(req,res,send){
 const op=req.url.slice(8)
 const json=obj=>send(200,JSON.stringify(obj),{'Content-Type':'application/json'})
 if(req.method==='GET'){
  if(!job||op.split('/')[0]!==job.id)return send(404)
  if(op.endsWith('/movie')&&job.done){
   let file=path.join(job.dir,'movie.mp4')
   res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':fs.statSync(file).size,'Cache-Control':'no-store'})
   fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);return
  }
  return json({stage:job.stage,done:job.done,error:job.error})
 }
 if(req.method!=='PUT'||req.headers['x-studio']!=='1'||req.headers['sec-fetch-site']==='cross-site')return send(403)
 let chunks=[],n=0
 for await(const c of req){n+=c.length;if(n>16777216)return send(413);chunks.push(c)}
 let body=Buffer.concat(chunks)
 if(op==='new'){
  if(job&&!job.done&&!job.error&&Date.now()-job.time<(job.started?900000:120000))return send(409)
  if(job){job.controller.abort();fs.rm(job.dir,{recursive:true,force:true},()=>{})}
  const j=job={dir:fs.mkdtempSync(path.join(os.tmpdir(),'ss-')),id:randomUUID(),time:Date.now(),stage:'準備中',controller:new AbortController()}
  setTimeout(()=>{j.controller.abort();if(job===j)job=null;fs.rm(j.dir,{recursive:true,force:true},()=>{})},1800000).unref()
  return json({id:j.id})
 }
 const j=job
 if(!j||op.split('/')[0]!==j.id)return send(404)
 const action=op.split('/')[1]
 if(action==='cancel'){j.controller.abort();j.error='停止しました';return send(200)}
 if(j.started)return send(409)
 if(/^[0-3]$/.test(action)){
  if(body.toString('hex',0,8)!=='89504e470d0a1a0a')return send(400)
  fs.writeFileSync(path.join(j.dir,action+'.png'),body);return send(200)
 }
 if(action!=='start')return send(404)
 const data=JSON.parse(body)
 j.started=true
 renderJob(j,data).catch(e=>{console.error(j.stage,e.message.slice(-450));j.error=j.stage+'で失敗しました。'+(j.reason||'素材の形式と長さをご確認ください。')})
 return send(202)
}
async function renderJob(j,{p,w,assets}){
 const check=ok=>{if(!ok)throw Error('invalid data')}
 const num=(v,a,b)=>{check(Number.isFinite(v)&&v>=a&&v<=b);return v}
 check([720,1080].includes(w)&&p.chapters.length===4&&/^#[0-9a-f]{6}$/i.test(p.color))
 const h=w*16/9,cut=Math.round(w*num(p.split,.1,.9)/2)*2
 const run=(bin,args)=>exec(bin,['-v','error',...args],{cwd:j.dir,signal:j.controller.signal,timeout:240000})
 const ff=args=>run('ffmpeg',['-nostdin','-filter_complex_threads','1',...args])
 const formats='mov,matroska,webm,mp3,wav,aac,ogg,flac,avi,mpegts'
 const inputs=['-protocol_whitelist','file','-format_whitelist',formats,'-threads','2','-stream_loop','-1','-i']
 const known=new Map()
 async function materialize(id){
  if(known.has(id))return known.get(id)
  check(/^[0-9a-f-]{36}$/.test(id))
  let a=assets.find(x=>x.id===id);num(a.bytes,1,2147483648)
  let file=path.join(j.dir,id)
  j.reason='素材の転送が不完全です。同期を再試行してください。'
  for(let i=0;i*8388608<a.bytes;i++){
   let chunk=await fs.promises.readFile(path.join(root,'media_'+id+'_'+i))
   check(chunk.length===Math.min(8388608,a.bytes-i*8388608))
   await fs.promises.appendFile(file,chunk)
  }
  j.reason='素材を読み込めません。別の形式に変換するか、再登録してください。'
  let info=JSON.parse((await run('ffprobe',['-protocol_whitelist','file','-format_whitelist',formats,'-show_entries','stream=codec_type','-of','json',file])).stdout)
  let types=info.streams.map(x=>x.codec_type)
  known.set(id,types);j.reason='';return types
 }
 let total=0
 for(const [i,c] of p.chapters.entries()){
  j.stage='区間 '+(i+1)+' / 4'
  let dur=num(c.seconds,1,30),speed=num(c.speed,.25,4);total+=dur
  let args=['-f','lavfi','-i','color=c=0x'+p.color.slice(1)+':s='+w+'x'+h+':r=30'],filters=[],last='0:v',index=1,audio=null
  for(let k of ['bg','video']){
   if(!c[k]||k==='bg'&&assets.find(a=>a.id===c.bg)?.kind==='image')continue
   let types=await materialize(c[k]);check(types.includes('video'))
   args.push(...inputs,c[k])
   let bg=k==='bg',width=bg?w:w-cut,z=num(c[k+'Zoom'],.2,4)
   let x=Math.round(num(c[k+'X']??0,-100,100)*w),y=Math.round(num(c[k+'Y']??0,-100,100)*h)
   let factor=(bg?'max':'min')+'('+width+'/iw,'+h+'/ih)*'+z
   let resized="scale=w='min(7680,max(2,trunc(iw*"+factor+"/2)*2))':h='min(7680,max(2,trunc(ih*"+factor+"/2)*2))'"
   let fx='['+index+':v]setpts=(PTS-STARTPTS)/'+(bg?1:speed)+',fps=30,'+resized+',setsar=1'
   if(bg)fx+=',format=yuva420p,colorchannelmixer=aa='+num(c.opacity,0,1)
   filters.push(fx+'[v'+index+']')
   filters.push('['+last+'][v'+index+']overlay=x=(W-w)/2+'+x+':y=(H-h)/2+'+y+'[s'+index+']')
   if(!bg){
    filters[filters.length-1]='['+last+']split=2[base][copy];[copy]crop='+width+':'+h+':'+cut+':0[side];[side][v'+index+']overlay=x=(W-w)/2+'+x+':y=(H-h)/2+'+y+'[right];[base][right]overlay='+cut+':0[s'+index+']'
    if(types.includes('audio'))audio=index
   }
   last='s'+index++
  }
  args.push('-i',i+'.png')
  filters.push('['+last+']['+index+':v]overlay=0:0:repeatlast=1,format=yuv420p[out]')
  let sound=audio?'['+audio+':a]asetpts=PTS-STARTPTS,atempo='+Math.sqrt(speed)+',atempo='+Math.sqrt(speed)+',volume='+num(c.volume,0,1)+',aresample=48000,apad':'anullsrc=r=48000:cl=stereo'
  filters.push(sound+',atrim=duration='+dur+'[a]')
  await ff([...args,'-filter_complex',filters.join(';'),'-map','[out]','-map','[a]','-t',String(dur),'-c:v','libx264','-threads','2','-preset','veryfast','-crf','18','-r','30','-c:a','pcm_s16le','-ac','2',i+'.mkv'])
 }
 j.stage='音声と映像を結合中'
 fs.writeFileSync(path.join(j.dir,'list.txt'),[0,1,2,3].map(i=>'file '+i+'.mkv').join('\n'))
 let args=['-f','concat','-safe','1','-i','list.txt']
 if(p.bgm){
  check((await materialize(p.bgm)).includes('audio'))
  args.push(...inputs,p.bgm,'-filter_complex','[1:a]volume='+num(p.music,0,1)+'[music];[0:a][music]amix=inputs=2:duration=first:normalize=0[mix]','-map','0:v','-map','[mix]')
 }
 await ff([...args,'-t',String(total),'-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart','movie.mp4'])
 j.stage='映像の長さを確認中'
 const probe=JSON.parse((await run('ffprobe',['-select_streams','v:0','-show_entries','stream=nb_frames,duration','-of','json','movie.mp4'])).stdout).streams[0]
 check(+probe.nb_frames===Math.round(total*30)&&Math.abs(probe.duration-total)<.08)
 j.done=true
}
