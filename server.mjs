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
 const meta=req.url==='/library'
 if(!meta&&!/^\/media\/[a-f0-9-]{36}\/\d{1,6}$/.test(req.url))return send(404)
 const file=path.join(root,req.url.slice(1).replaceAll('/','_'))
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
