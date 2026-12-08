const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname,'dist');
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.jpg':'image/jpeg','.png':'image/png','.mp4':'video/mp4','.zip':'application/zip'};
const server = http.createServer(async (req,res)=>{
  try {
    if(req.method!=='GET' && req.method!=='HEAD')return res.writeHead(405).end();
    const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
    if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
    const stat=await fs.promises.stat(file);
    if(!stat.isFile())return res.writeHead(404).end();
    let start=0,end=stat.size-1;
    const range=req.headers.range;
    const headers={'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache','Accept-Ranges':'bytes'};
    if(range){
      const match=/^bytes=(\d*)-(\d*)$/.exec(range);
      if(match && (match[1]||match[2])){
        start=match[1]?Number(match[1]):Math.max(0,stat.size-Number(match[2]));
        end=match[1]&&match[2]?Math.min(end,Number(match[2])):end;
      }else start=stat.size;
      if(start>end)return res.writeHead(416,{'Content-Range':'bytes */'+stat.size}).end();
      headers['Content-Range']='bytes '+start+'-'+end+'/'+stat.size;
    }
    headers['Content-Length']=end-start+1;
    res.writeHead(range?206:200,headers);
    if(req.method==='HEAD'||!stat.size)return res.end();
    const stream=fs.createReadStream(file,{start,end});
    res.on('close',()=>stream.destroy());
    stream.on('error',()=>res.destroy()).pipe(res);
  }catch(error){
    res.writeHead(error.code==='ENOENT'?404:400).end();
  }
});
server.listen(58397,'127.0.0.1',()=>console.log('Spatial Lab: http://127.0.0.1:58397/'));
