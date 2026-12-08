// Run against a local Spatial Lab server serving this checkout's dist directory.
const {chromium}=require('playwright');
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');

async function main(){
  const origin=new URL(process.argv[2]||'http://127.0.0.1:8765');
  const plate='samples/clip-2-room.png';
  const samples=path.join(__dirname,'../dist/samples');
  const manifestFile=path.join(samples,'clip-2-room.json');
  const manifest=JSON.parse(await fs.readFile(manifestFile,'utf8'));
  const sha=createHash('sha256').update(await fs.readFile(path.join(samples,'clip-2-room.png'))).digest('hex');
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||(process.platform==='win32'?'msedge':undefined)});
  try{
    const page=await browser.newPage();
    await page.goto(new URL(plate,origin).href);
    const png=await page.evaluate(async expected=>{
      const bytes=await (await fetch(location.href,{cache:'no-store'})).arrayBuffer();
      const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
      if(Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==expected)
        throw new Error('The server is serving a different room plate');
      const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
      const worker=new Worker('../depth-worker.js',{type:'module'});
      try{
        const depth=await new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>reject(new Error('Depth inference timed out')),240000);
          worker.onerror=e=>{clearTimeout(timer);reject(new Error(e.message));};
          worker.onmessage=({data})=>{
            if(data.type==='depth'){clearTimeout(timer);resolve(data);}
            if(data.type==='error'){clearTimeout(timer);reject(new Error(data.message));}
          };
          worker.postMessage({type:'depth',id:1,session:1,resolution:518,bitmap},[bitmap]);
        });
        const canvas=document.createElement('canvas');canvas.width=depth.width;canvas.height=depth.height;
        const ctx=canvas.getContext('2d'),image=ctx.createImageData(depth.width,depth.height);
        let min=Infinity,max=-Infinity;
        for(const value of depth.values){min=Math.min(min,value);max=Math.max(max,value);}
        if(!(max>min))throw new Error('Empty depth range');
        depth.values.forEach((v,i)=>{
          const g=Math.round((v-min)*255/(max-min));
          image.data.set([g,g,g,255],i*4);
        });
        ctx.putImageData(image,0,0);
        return canvas.toDataURL('image/png').split(',')[1];
      }finally{worker.terminate();}
    },sha);
    await fs.writeFile(path.join(samples,'clip-2-depth.png'),Buffer.from(png,'base64'));
    manifest.plateSha256=sha;
    manifest.depthForPlateSha256=sha;
    await fs.writeFile(manifestFile,JSON.stringify(manifest,null,2)+'\n');
    console.log('Prepared relative depth for '+plate);
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
