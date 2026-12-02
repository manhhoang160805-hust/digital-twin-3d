/* Dedicated non-blocking object & furniture detection worker (runs independently of pose-worker). */
let objects=null,profile='balanced',backendUsed='wasm',ready=false;
const profiles={
  fast:{base:'lite_mobilenet_v2',objEdge:512,liveEdge:448},
  balanced:{base:'mobilenet_v2',objEdge:640,liveEdge:512},
  detail:{base:'mobilenet_v2',objEdge:800,liveEdge:640}
};

async function setupBackend(preferWebGL=true){
  if(preferWebGL&&typeof OffscreenCanvas!=='undefined'){
    try{
      const c=new OffscreenCanvas(16,16);
      const gl=c.getContext('webgl2')||c.getContext('webgl');
      if(gl){
        await tf.setBackend('webgl');
        await tf.ready();
        const warm=tf.tidy(()=>tf.zeros([1,8,8,3]).add(1));
        await warm.data();
        warm.dispose();
        backendUsed=tf.getBackend();
        return backendUsed;
      }
    }catch{}
  }
  try{
    tf.wasm.setWasmPaths('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@4.22.0/dist/');
    tf.wasm.setThreadsCount(1);
    await tf.setBackend('wasm');
    await tf.ready();
  }catch{
    await tf.setBackend('cpu');
    await tf.ready();
  }
  backendUsed=tf.getBackend();
  return backendUsed;
}

async function loadDetector(){
  try{
    return await cocoSsd.load({base:profiles[profile].base});
  }catch{
    return await cocoSsd.load({base:'lite_mobilenet_v2'});
  }
}

async function init(p){
  profile=profiles[p]?p:'balanced';
  postMessage({type:'progress',phase:'Đang tải luồng nhận diện vật thể & nội thất…'});
  importScripts(
    'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
    'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@4.22.0/dist/tf-backend-wasm.min.js',
    'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js'
  );
  await setupBackend(true);
  try{
    objects=await loadDetector();
  }catch{
    await setupBackend(false);
    objects=await loadDetector();
  }
  ready=true;
  postMessage({type:'ready',backend:backendUsed,objects:!!objects});
}

let canvas,ctx;
function pixels(bitmap,region,maxEdge=640){
  let x=0,y=0,w=bitmap.width,h=bitmap.height;
  if(region){
    x=Math.max(0,Math.floor(region.x*w));
    y=Math.max(0,Math.floor(region.y*h));
    w=Math.min(bitmap.width-x,Math.ceil(region.w*bitmap.width));
    h=Math.min(bitmap.height-y,Math.ceil(region.h*bitmap.height));
  }
  const scale=Math.min(1,maxEdge/Math.max(w,h));
  const tw=Math.max(1,Math.round(w*scale)),th=Math.max(1,Math.round(h*scale));
  if(!canvas){canvas=new OffscreenCanvas(tw,th);ctx=canvas.getContext('2d',{willReadFrequently:true});}
  if(canvas.width!==tw||canvas.height!==th){canvas.width=tw;canvas.height=th;}
  ctx.drawImage(bitmap,x,y,w,h,0,0,tw,th);
  const image=ctx.getImageData(0,0,tw,th);
  const tensor=tf.tidy(()=>tf.tensor3d(image.data,[th,tw,4],'int32').slice([0,0,0],[th,tw,3]));
  return{tensor,x,y,w,h,tw,th,sx:w/tw,sy:h/th};
}

onmessage=async({data:m})=>{
  if(m.type==='init'){
    try{await init(m.profile||'balanced');}
    catch(e){postMessage({type:'warning',message:'Luồng vật thể tạm tắt: '+e.message});postMessage({type:'ready',backend:backendUsed,objects:false});}
    return;
  }
  if(m.type!=='infer')return;
  const start=performance.now();
  let input;
  try{
    if(!ready||!objects){
      postMessage({type:'result',requestId:m.requestId,session:m.session,kind:'object',result:[],region:m.region,latency:0});
      return;
    }
    const maxEdge=m.still?profiles[profile].objEdge:profiles[profile].liveEdge;
    input=pixels(m.bitmap,m.region,maxEdge);
    let raw;
    try{
      raw=await objects.detect(input.tensor,40,.18);
    }catch(err){
      if(backendUsed==='webgl'){
        input.tensor.dispose();
        await setupBackend(false);
        objects=await loadDetector();
        input=pixels(m.bitmap,m.region,maxEdge);
        raw=await objects.detect(input.tensor,40,.18);
      }else throw err;
    }
    const result=raw.map(o=>({
      ...o,
      bbox:[o.bbox[0]*input.sx+input.x,o.bbox[1]*input.sy+input.y,o.bbox[2]*input.sx,o.bbox[3]*input.sy],
      tile:!!m.region
    }));
    postMessage({
      type:'result',
      requestId:m.requestId,
      session:m.session,
      kind:'object',
      result,
      region:m.region,
      backend:backendUsed,
      latency:performance.now()-start,
      tensors:tf.memory().numTensors
    });
  }catch(e){
    postMessage({type:'error',fatal:false,requestId:m.requestId,session:m.session,kind:'object',message:e.message});
  }finally{
    input?.tensor.dispose();
    m.bitmap?.close();
  }
};
