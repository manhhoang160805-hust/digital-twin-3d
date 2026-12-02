/* One inference in flight; never transfer camera frames to a server. */
importScripts('cv-core.js');
let pose=null,fallbackPose=null,objects=null,profile='balanced',engine='body3d',lastPeopleCount=0,ready=false;const profiles={fast:{dim:192,base:'lite_mobilenet_v2'},balanced:{dim:256,base:'lite_mobilenet_v2'},detail:{dim:320,base:'mobilenet_v2'}};
const report=(phase)=>postMessage({type:'progress',phase});
async function init(p,kind,poseOnly=false){profile=p;engine=kind||'body3d';report('Đang tải TensorFlow và WebAssembly…');importScripts('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js','https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@4.22.0/dist/tf-backend-wasm.min.js');tf.wasm.setWasmPaths('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@4.22.0/dist/');tf.wasm.setThreadsCount(1);try{await tf.setBackend('wasm');await tf.ready()}catch{await tf.setBackend('cpu');await tf.ready()}
report(engine==='body3d'?'Đang tải BlazePose GHUM: khớp người 3D…':'Đang tải MoveNet…');importScripts('https://cdn.jsdelivr.net/npm/@tensorflow-models/pose-detection@2.1.3/dist/pose-detection.min.js');pose=engine==='body3d'?await poseDetection.createDetector(poseDetection.SupportedModels.BlazePose,{runtime:'tfjs',enableSmoothing:false,modelType:p==='fast'?'lite':p==='detail'?'heavy':'full'}):await poseDetection.createDetector(poseDetection.SupportedModels.MoveNet,{modelType:poseDetection.movenet.modelType.MULTIPOSE_LIGHTNING,multiPoseMaxDimension:profiles[p].dim,minPoseScore:.2,enableSmoothing:false,enableTracking:false});
postMessage({type:'pose-ready',backend:tf.getBackend()});if(!poseOnly){report('Đang tải mô hình vật thể…');try{importScripts('https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js');objects=await cocoSsd.load({base:profiles[p].base})}catch(e){postMessage({type:'warning',message:'Chỉ nhận diện người: mô hình vật thể tải lỗi. '+e.message})}}ready=true;postMessage({type:'ready',backend:tf.getBackend(),objects:!!objects,engine})}
let canvas,ctx;
function pixels(bitmap,region){let x=0,y=0,w=bitmap.width,h=bitmap.height;if(region){x=Math.floor(region.x*w);y=Math.floor(region.y*h);w=Math.ceil(region.w*bitmap.width);h=Math.ceil(region.h*bitmap.height)}const scale=Math.min(1,640/Math.max(w,h)),tw=Math.max(1,Math.round(w*scale)),th=Math.max(1,Math.round(h*scale));if(!canvas){canvas=new OffscreenCanvas(tw,th);ctx=canvas.getContext('2d',{willReadFrequently:true})}if(canvas.width!==tw||canvas.height!==th){canvas.width=tw;canvas.height=th}ctx.drawImage(bitmap,x,y,w,h,0,0,tw,th);const image=ctx.getImageData(0,0,tw,th);const tensor=tf.tidy(()=>tf.tensor3d(image.data,[th,tw,4],'int32').slice([0,0,0],[th,tw,3]));return{tensor,x,y,sx:w/tw,sy:h/th}}
async function multiPose(input,timestamp){if(!fallbackPose)fallbackPose=await poseDetection.createDetector(poseDetection.SupportedModels.MoveNet,{modelType:poseDetection.movenet.modelType.MULTIPOSE_LIGHTNING,multiPoseMaxDimension:profiles[profile].dim,minPoseScore:.2,enableSmoothing:false,enableTracking:false});return fallbackPose.estimatePoses(input.tensor,{flipHorizontal:false},timestamp)}
function mapMulti(ps,input,bitmap){return ps.filter(p=>(p.score||0)>.2).map(p=>({score:p.score,engine:'fallback2d',has3D:false,landmarks33:null,keypoints:p.keypoints.map(k=>{const x=k.x*input.sx+input.x,y=k.y*input.sy+input.y;return{...k,x,y,score:x<0||y<0||x>bitmap.width||y>bitmap.height?Math.min(k.score||0,.1):k.score,local3D:null}})}))}
onmessage=async({data:m})=>{if(m.type==='init'){try{await init(m.profile||'balanced',m.engine,m.poseOnly)}catch(e){postMessage({type:'error',fatal:true,message:'Không khởi tạo được AI: '+e.message})}return}if(m.type!=='infer')return;const start=performance.now();let input;try{if(!pose)throw new Error('Mô hình người chưa sẵn sàng');input=pixels(m.bitmap,m.region);let result=[];if(m.kind==='pose'||m.kind==='body'){
 if(m.still&&engine==='body3d')pose.reset?.();let usedEngine=engine,padX=0,padY=0;
 let ps=await pose.estimatePoses(input.tensor,{flipHorizontal:false},m.timestamp);
 // Partial bodies can fail the full-body ROI detector. A padded pass changes
 // the scale/context without pretending pixels outside the input were observed.
 if(!ps.length&&engine==='body3d'){
  padX=Math.round(input.tensor.shape[1]*.2);padY=Math.round(input.tensor.shape[0]*.2);
  const padded=tf.pad(input.tensor,[[padY,Math.round(input.tensor.shape[0]*.8)],[padX,padX],[0,0]],127);
  try{pose.reset?.();ps=await pose.estimatePoses(padded,{flipHorizontal:false},m.timestamp+.1)}finally{padded.dispose();pose.reset?.()}
 }
 if(!ps.length&&engine==='body3d'){
  ps=await multiPose(input,m.timestamp+.2);usedEngine='fallback2d';padX=padY=0;
 }
 const indices=[0,2,5,7,8,11,12,13,14,15,16,23,24,25,26,27,28];
 result=ps.map(p=>{const all=p.keypoints.map((k,i)=>{const x=(k.x-padX)*input.sx+input.x,y=(k.y-padY)*input.sy+input.y;return{...k,x,y,score:x<0||y<0||x>m.bitmap.width||y>m.bitmap.height?Math.min(k.score||0,.1):(k.score||0),local3D:p.keypoints3D?.[i]?{x:p.keypoints3D[i].x,y:p.keypoints3D[i].y,z:p.keypoints3D[i].z}:null}});return{score:p.score||all.reduce((s,k)=>s+(k.score||0),0)/all.length,keypoints:usedEngine==='body3d'?indices.map(i=>all[i]):all,landmarks33:usedEngine==='body3d'?all:null,engine:usedEngine,has3D:!!p.keypoints3D}});
if(usedEngine==='body3d'&&result.length&&(lastPeopleCount>1||result.some(p=>[13,14,15,16].filter(i=>(p.keypoints[i].score||0)>.45).length<3))){
 const candidates=mapMulti(await multiPose(input,m.timestamp+.3),input,m.bitmap);
 if(candidates.length){const candidate=result[0];const scores=candidates.map(p=>CVCore.poseAgreement(candidate.keypoints,p.keypoints)),best=Math.min(...scores),index=scores.indexOf(best);
  if(best>.4){result=candidates.map(p=>({...p,validation:'3D and multi-person joints disagree; showing 2D fallback'}));pose.reset?.()}
  else result=[candidate,...candidates.filter((_,i)=>i!==index)];
 }
}
}else if(objects){result=(await objects.detect(input.tensor,30,.2)).map(o=>({...o,bbox:[o.bbox[0]*input.sx+input.x,o.bbox[1]*input.sy+input.y,o.bbox[2]*input.sx,o.bbox[3]*input.sy],tile:!!m.region}));if(!m.region)lastPeopleCount=result.filter(o=>o.class==='person'&&o.score>.4).length}postMessage({type:'result',requestId:m.requestId,session:m.session,kind:m.kind,result,region:m.region,latency:performance.now()-start,tensors:tf.memory().numTensors})}catch(e){postMessage({type:'error',fatal:false,requestId:m.requestId,session:m.session,message:e.message})}finally{input?.tensor.dispose();m.bitmap?.close()}};
