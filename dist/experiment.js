import {createRenderer} from './renderer.js';

const $ = id => document.getElementById(id);
const C = globalThis.CVCore;
const people = new C.Tracker('P', 3500);
const objects = new C.Tracker('O', 4500);
const peopleCounter = new C.PeopleCounter(1400);
let groundOffset = 0;
const labels = {
  person:'Người',chair:'Ghế','dining table':'Bàn',desk:'Bàn làm việc',couch:'Sofa',
  laptop:'Laptop',bottle:'Chai',cup:'Cốc',tv:'Màn hình',book:'Sách','cell phone':'Điện thoại',
  'potted plant':'Cây',bed:'Giường',backpack:'Ba lô',keyboard:'Bàn phím',mouse:'Chuột',
  refrigerator:'Tủ lạnh',cabinet:'Tủ',shelf:'Kệ',door:'Cửa',windowpane:'Cửa sổ'
};

let renderer, stream, worker, pending, initTask, socket, socketTask, socketInit;
let generation=0, seq=0, running=false, paused=false, busy=false, sourceKind='none';
let serverAvailable=false, objectReady=false, snapshotAt=null, poseMs=0, objectMs=0, latestObjects=[], items=[], field=null, cloud=null;
let aiTimes=[], inferenceLog=[], lastCompleted=0, depthWorker, depthTask, depthBusy=false;
let width=640, height=480, selection=null, latestCount=null, poseBackend='', observedPeople=[];

const frame=$('frame'), ctx=frame.getContext('2d',{willReadFrequently:true});
const config=()=>({width,height,fov:Number($('fov').value),humanHeight:1.7,cameraHeight:1.3,groundOffset,snapFloor:true});

function status(message,error=false){$('status').textContent=message;$('status').classList.toggle('error',error);}
function current(token){return token===generation;}
function clearDepth(){
  field=cloud=null;renderer?.setDepthScene(null);
  $('clear-depth').disabled=true;
  $('depth-note').textContent='Chưa có bề mặt phòng. Bấm Dựng bề mặt khung này để khớp mặt phẳng phòng & lấp vùng khuất.';
}
function controls(){
  $('start').disabled=running;
  $('stop').disabled=!running&&!busy&&!initTask&&!depthBusy;
  $('pause').disabled=!running||depthBusy;
  $('pause').textContent=paused?'▶ Tiếp tục':'Ⅱ Giữ khung';
  $('depth').disabled=!snapshotAt||busy||depthBusy;
  $('cancel-depth').hidden=!depthBusy;
  $('export').disabled=!snapshotAt;
}
function cancelDepth(){
  depthWorker?.terminate();depthWorker=null;depthBusy=false;
  if(depthTask){clearTimeout(depthTask.timer);depthTask.reject(new Error('Đã hủy dựng bề mặt'));depthTask=null;}
  controls();
}
function shutdown(message='Đã dừng camera. Kết quả trên màn hình là khung cuối.'){
  generation++;running=false;paused=false;busy=false;
  stream?.getTracks().forEach(t=>t.stop());stream=null;$('video').srcObject=null;$('video').hidden=true;
  worker?.terminate();worker=null;
  for(const task of [pending,initTask,socketTask,socketInit]){if(task){clearTimeout(task.timer);task.reject(new Error('Đã dừng phiên'));}}
  pending=initTask=socketTask=socketInit=null;
  socket?.close();socket=null;cancelDepth();
  $('source-tag').textContent=snapshotAt?'KHUNG ĐÃ GIỮ':'CHƯA CHẠY';
  $('scene-label').textContent=snapshotAt?'ĐÃ DỪNG / KHUNG CUỐI':'CHƯA CÓ NGUỒN';
  controls();status(message);
}
function reset(){
  people.clear();objects.clear();peopleCounter.clear();groundOffset=0;observedPeople=[];latestObjects=[];items=[];inferenceLog=[];aiTimes=[];latestCount=null;snapshotAt=null;lastCompleted=0;
  poseMs=objectMs=0;clearDepth();
  for(const id of ['count','joints','latency','ai-fps'])$(id).textContent='—';
  $('observations').replaceChildren();$('empty').hidden=false;
  ctx.clearRect(0,0,frame.width,frame.height);$('overlay').getContext('2d').clearRect(0,0,$('overlay').width,$('overlay').height);
  updateScene();controls();
}

async function discoverServer(){
  try{
    const response=await fetch('api/health',{signal:AbortSignal.timeout(2500),cache:'no-store'});
    if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))throw Error('Không có server');
    const data=await response.json();if(data.service!=='spatial-yolo-lab')throw Error('Sai dịch vụ');
    serverAvailable=true;$('engine').options[1].disabled=false;$('engine').value='server';
    $('connection').textContent='Đã thấy server YOLO26';$('connection-dot').classList.add('connected');
    $('connection-note').textContent=`${data.device} (${data.model}) · sẵn sàng phân đoạn instance thời gian thực.`;
  }catch{
    $('connection').textContent='Chế độ thử trên Antigravity / Trình duyệt';
    $('connection-note').textContent='Chạy trực tiếp GHUM 3D đa góc nhìn + MobileNetV2 + Room RANSAC tại trình duyệt.';
  }
}

function ensureWorker(token){
  if(worker)return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const w=new Worker('inference-worker.js');worker=w;
    const timer=setTimeout(()=>{if(worker===w){w.terminate();worker=null;}initTask=null;reject(Error('Tải AI quá 3 phút. Kiểm tra Internet và thử lại.'));},180000);
    initTask={reject,timer};controls();
    w.onerror=event=>{
      clearTimeout(timer);initTask=null;worker=null;w.terminate();reject(Error(event.message||'Luồng AI gặp lỗi'));
      if(pending){clearTimeout(pending.timer);pending.reject(Error('Luồng AI bị dừng'));pending=null;}
    };
    w.onmessage=({data:m})=>{
      if(!current(token)||worker!==w)return;
      if(m.type==='progress')status(m.phase);
      else if(m.type==='pose-ready')poseBackend=m.backend;
      else if(m.type==='ready'){clearTimeout(timer);initTask=null;poseBackend=m.backend;objectReady=m.objects;resolve();controls();}
      else if(m.type==='warning')status(m.message,true);
      else if(m.type==='error'&&m.fatal){clearTimeout(timer);initTask=null;worker=null;w.terminate();reject(Error(m.message));}
      else if((m.type==='result'||m.type==='error')&&pending?.id===m.requestId){
        const task=pending;pending=null;clearTimeout(task.timer);
        m.type==='result'?task.resolve(m):task.reject(Error(m.message));
      }
    };
    w.postMessage({type:'init',engine:'body3d',profile:$('quality').value,poseOnly:$('engine').value==='server'});
  });
}

async function infer(kind,token){
  if(pending)throw Error('AI đang bận');
  const bitmap=await createImageBitmap(frame);
  if(!current(token)){bitmap.close();throw Error('Đã đổi nguồn');}
  return new Promise((resolve,reject)=>{
    const id=++seq;
    const timer=setTimeout(()=>{if(pending?.id===id){pending=null;worker?.terminate();worker=null;reject(Error('AI quá thời gian. Dừng rồi thử cấu hình Nhanh.'));}},60000);
    pending={id,resolve,reject,timer};
    const personBoxes=latestObjects.filter(o=>o.class==='person'&&o.score>.32).map(o=>o.bbox);
    worker.postMessage({type:'infer',kind,bitmap,personBoxes,requestId:id,session:token,timestamp:performance.now(),still:sourceKind==='image'},[bitmap]);
  });
}

async function connectSocket(token){
  if(!serverAvailable)throw Error('Hãy mở trang bằng bộ server cục bộ để dùng YOLO26.');
  const response=await fetch('api/session',{method:'POST',headers:{'X-Spatial-Lab':'1'}});
  if(!response.ok)throw Error('Không mở được phiên server');
  const data=await response.json();if(!current(token))throw Error('Đã đổi nguồn');
  return new Promise((resolve,reject)=>{
    const url=new URL('api/live',location.href);url.protocol=location.protocol==='https:'?'wss:':'ws:';url.searchParams.set('token',data.token);
    const ws=new WebSocket(url);socket=ws;
    const timer=setTimeout(()=>{ws.close();socketInit=null;reject(Error('Không mở được WebSocket'));},15000);
    socketInit={reject,timer};
    ws.onopen=()=>{clearTimeout(timer);socketInit=null;resolve();};
    ws.onmessage=event=>{
      if(!current(token)||ws!==socket)return;
      let m;try{m=JSON.parse(event.data);}catch{return;}
      if(m.type==='progress'){status(m.message);return;}
      if(socketTask){const task=socketTask;socketTask=null;clearTimeout(task.timer);m.type==='result'?task.resolve(m):task.reject(Error(m.message||'Server trả lỗi'));}
    };
    ws.onerror=()=>{clearTimeout(timer);socketInit=null;reject(Error('Không kết nối được YOLO server'));};
    ws.onclose=()=>{
      clearTimeout(timer);socketInit=null;reject(Error('Kết nối server đã đóng'));
      if(socketTask){clearTimeout(socketTask.timer);socketTask.reject(Error('Server bị ngắt; không có kết quả YOLO mới.'));socketTask=null;}
      if(current(token)&&running){paused=true;$('video').hidden=true;status('Server bị ngắt. Khung đã giữ; dừng rồi mở lại camera để kết nối.',true);controls();}
    };
  });
}

async function serverInfer(token){
  const blob=await new Promise(resolve=>frame.toBlob(resolve,'image/jpeg',.84));
  if(!blob||!current(token))throw Error('Không chụp được khung');
  return new Promise((resolve,reject)=>{
    if(socket?.readyState!==WebSocket.OPEN){reject(Error('Server chưa kết nối'));return;}
    const timer=setTimeout(()=>{socketTask=null;socket?.close();reject(Error('YOLO quá thời gian; xem cửa sổ server.'));},180000);
    socketTask={resolve,reject,timer};socket.send(blob);
  });
}

function capture(source){
  const sw=source.videoWidth||source.naturalWidth||source.width,sh=source.videoHeight||source.naturalHeight||source.height;
  if(!sw||!sh)throw Error('Camera chưa có hình');
  const scale=Math.min(1,640/Math.max(sw,sh));width=Math.round(sw*scale);height=Math.round(sh*scale);
  frame.width=width;frame.height=height;ctx.drawImage(source,0,0,width,height);
  $('overlay').width=width;$('overlay').height=height;
  document.querySelector('.feed').style.aspectRatio=`${width}/${height}`;
  snapshotAt=new Date().toISOString();$('empty').hidden=true;
}

function recordPose(result,detPersons,now){
  const cfg=config();
  const ps=result.filter(p=>(p.score??1)>=.20).map(p=>{
    for(const set of [p.keypoints,p.landmarks33])set?.forEach(k=>k.inFrame=k.x>=0&&k.y>=0&&k.x<=width&&k.y<=height);
    const rawBbox=C.bboxFromPose(p.keypoints);
    if(!rawBbox)return null;
    const temp={bbox:rawBbox,keypoints:p.keypoints};
    const matchedDet=detPersons.find(d=>C.samePerson(temp,d));
    const bbox=C.expandedPersonBox(p.keypoints,p.landmarks33,matchedDet?.bbox||null,cfg)||rawBbox;
    return {...p,class:'person',rawBbox,bbox,polygon:matchedDet?.polygon||null};
  }).filter(Boolean);
  const psDedup=C.dedupePeople(ps);
  people.ttl=Math.max(3500,poseMs*4+objectMs*2);
  people.update(psDedup,now,{still:sourceKind==='image',smooth:.65});
  return C.dedupePeople(people.tracks.filter(p=>p.seen===now&&!p.missed));
}

async function processFrame(token){
  if(busy||!current(token))return;
  busy=true;controls();const started=performance.now();
  try{
    let pose,det;
    if($('engine').value==='server'){
      [pose,det]=await Promise.all([infer('pose',token),serverInfer(token)]);
      objectMs=det.inference_ms;latestObjects=det.detections;
      $('detector-name').textContent=`${det.model} · ${det.device} / GHUM 3D · ${poseBackend}`;
    }else{
      det=objectReady?await infer('object',token):{latency:0,result:[]};
      objectMs=det.latency;latestObjects=C.wbf(det.result,.40);
      pose=await infer('pose',token);
      $('detector-name').textContent=`${objectReady?'MobileNetV2 / GHUM 3D':'Chỉ GHUM 3D'} · ${poseBackend.toUpperCase()} · Antigravity Mode`;
    }
    if(!current(token))return;
    poseMs=pose.latency;
    const now=performance.now();
    const userThresh=Number($('confidence').value)/100;
    const filtered=C.filterObjects(latestObjects,userThresh);
    const detPersons=filtered.filter(o=>o.class==='person');
    observedPeople=recordPose(pose.result,detPersons,now);
    objects.update(filtered,now,{still:sourceKind==='image',smooth:.65});

    const extraDetPeople=detPersons.filter(o=>!observedPeople.some(p=>C.samePerson(p,o)||C.duplicatePerson(p,o)));
    const rawCount=C.dedupePeople([...observedPeople,...extraDetPeople]).length;
    latestCount=peopleCounter.push(rawCount,now,sourceKind==='image');

    aiTimes.push(now);aiTimes=aiTimes.slice(-12);
    const latency=now-started;
    inferenceLog.push({
      frame_id:seq,captured_at:snapshotAt,completed_at:new Date().toISOString(),
      people_detected:latestCount,pose_ms:poseMs,object_ms:objectMs,analysis_ms:latency,
      detector:$('engine').value==='server'?'YOLO26':'MobileNetV2',
      pose_source:observedPeople.some(p=>p.has3D)?'GHUM33':'2D fallback'
    });
    inferenceLog=inferenceLog.slice(-300);lastCompleted=now;
    $('count').textContent=latestCount;
    const best=observedPeople[0];
    $('joints').textContent=best?(best.landmarks33?'33':'17'):'—';
    $('pose-source').textContent=best?.has3D?`GHUM 3D (${observedPeople.filter(p=>p.has3D).length} người)`:best?'Khớp 2D dự phòng':'Chưa lấy được khớp';
    $('latency').textContent=`${Math.round(latency)} ms`;
    $('ai-fps').textContent=aiTimes.length>1?((aiTimes.length-1)*1000/(now-aiTimes[0])).toFixed(1):'—';
    $('scene-label').textContent=sourceKind==='image'?'ẢNH THẬT / PHÂN TÍCH':paused?'KHUNG ĐÃ GIỮ':'CAMERA / TRỰC TIẾP';
    updateScene();drawOverlay();
    status(sourceKind==='image'?'Đã phân tích ảnh đa góc nhìn. Có thể dựng bề mặt phòng 3D.':paused?'Đã giữ khung gần nhất.':'Đang phân tích camera thời gian thực · đa góc nhìn.');
  }finally{
    if(current(token)){busy=false;controls();}
  }
}

function updateScene(){
  const cfg=config();
  const userThresh=Number($('confidence').value)/100;
  const detFiltered=C.filterObjects(objects.tracks.filter(o=>!o.missed),userThresh);
  const detObjs=detFiltered.filter(o=>o.class!=='person');
  const detExtraPeople=detFiltered.filter(o=>o.class==='person'&&!observedPeople.some(p=>C.samePerson(p,o)||C.duplicatePerson(p,o)));
  const allPeople=C.dedupePeople([...observedPeople,...detExtraPeople]);

  const gEst=C.estimateGround(observedPeople,detObjs,cfg,field);
  if(gEst)groundOffset=sourceKind==='camera'&&!paused?groundOffset*.82+gEst.g*.18:gEst.g;
  const gCfg={...cfg,groundOffset};

  const liftedObjs=detObjs.map(t=>{
    const o=C.lift(t,gCfg,groundOffset,field);
    o.name=labels[o.class]||o.class;
    return o;
  });
  const floorReliable=Boolean(gEst?.reliable||cloud?.roomShell?.confirmed?.floor);
  const liftedPeople=allPeople.map(t=>{
    let o=C.lift(t,gCfg,groundOffset,field);
    o.name=labels.person;
    if(!o.keypoints){
      const nearSeat=C.findSeat(o,liftedObjs);
      const aspect=o.bbox[3]/Math.max(1,o.bbox[2]);
      o=Reconstruction.proxySkeleton(o,gCfg,Boolean(nearSeat)||(aspect<1.55&&o.bbox[1]+o.bbox[3]<height-8));
      o.name=labels.person;
    }
    o.posture=C.contextualPosture(o,{objects:liftedObjs,floorReliable,headY:o.points?.[0]?.world?.[1],humanHeight:cfg.humanHeight});
    o.occlusion=o.keypoints?C.analyzeOcclusion(o,liftedObjs):null;
    return o;
  });

  items=Reconstruction.placeInRoom([...liftedPeople,...liftedObjs],gCfg,cloud?.roomShell||null);
  for(const o of items){
    if(o.class==='person')o.surface=Reconstruction.humanMesh(o,gCfg);
    else o.outlineOnly=!o.points&&o.bbox[2]*o.bbox[3]>width*height*.38;
  }

  renderer?.update(items,{
    config:gCfg,selected:selection,grid:true,models:true,background:false,
    wire:false,depthMode:cloud?'surface':'off',predicted:true
  });
  $('scene-type').textContent=cloud?'Phòng 3D & vùng khuất · người đặt đúng ghế/sàn':'Người, dáng ngồi & vật thể 3D thời gian thực';
  const root=$('observations');root.replaceChildren();
  const ps=items.filter(o=>o.class==='person');
  if(!ps.length){
    const p=document.createElement('p');p.className='muted';
    p.textContent=snapshotAt?'Chưa phát hiện người đủ rõ trong khung này.':'Bật camera hoặc tải ảnh để bắt đầu.';
    root.append(p);
  }
  for(const o of ps){
    const row=document.createElement('div');row.className='person';
    const title=document.createElement('b');
    title.textContent=`${o.id} · ${o.proxy?'hộp người (khung thay thế)':o.landmarks33?'33 khớp 3D':'17 khớp 2D'}${o.viewpoint?' · '+o.viewpoint.facing:''}`;
    const pose=document.createElement('span');pose.className='posture';pose.textContent=o.posture?.label||'Chưa rõ';
    const reason=document.createElement('small');
    const placeInfo=o.placement?`Vị trí: ${o.placement}. `:'';
    const vpDetail=o.viewpoint?`Khung: ${o.viewpoint.framing} · Đầu: ${o.viewpoint.headLabel}. `:'';
    reason.textContent=placeInfo+vpDetail+(o.posture?.reason||o.occlusion?.description||'');
    row.append(title,pose,reason);root.append(row);
  }
}

function drawOverlay(){
  const canvas=$('overlay'),c=canvas.getContext('2d');c.clearRect(0,0,width,height);c.lineWidth=2;
  const userThresh=Number($('confidence').value)/100;
  for(const o of C.filterObjects(latestObjects,userThresh)){
    const [x,y,w,h]=o.bbox;c.strokeStyle=o.class==='person'?'#cfeea0':'#bca7ef';c.strokeRect(x,y,w,h);
    if(o.polygon?.length){
      c.beginPath();o.polygon.forEach((p,i)=>i?c.lineTo(...p):c.moveTo(...p));c.closePath();
      c.fillStyle=o.class==='person'?'#cfeea020':'#bca7ef20';c.fill();
    }
    c.font='12px sans-serif';c.fillStyle=c.strokeStyle;
    c.fillText(`${labels[o.class]||o.class} ${Math.round(o.score*100)}%`,Math.max(0,x),Math.max(13,y-5));
  }
  for(const p of items.filter(x=>x.class==='person'&&x.keypoints)){
    const [bx,by,bw,bh]=p.bbox;
    c.strokeStyle='#78e3df';c.strokeRect(bx,by,bw,bh);
    const k=p.landmarks33||p.keypoints,edges=p.landmarks33?C.EDGES33:C.EDGES;
    c.fillStyle='#78e3df';
    for(const [a,b] of edges)if(C.valid(k[a],.40)&&C.valid(k[b],.40)){c.beginPath();c.moveTo(k[a].x,k[a].y);c.lineTo(k[b].x,k[b].y);c.stroke();}
    for(const point of k)if(C.valid(point,.40)){c.beginPath();c.arc(point.x,point.y,2.5,0,Math.PI*2);c.fill();}
  }
}

async function loop(token){
  if(!current(token)||!running)return;
  if(!paused&&!depthBusy&&!document.hidden){
    try{capture($('video'));await processFrame(token);}
    catch(error){if(current(token)){paused=true;$('video').hidden=true;status(error.message,true);controls();}}
  }
  if(current(token)&&running)setTimeout(()=>loop(token),95);
}

$('start').onclick=async()=>{
  shutdown();reset();const token=generation;sourceKind='camera';running=true;controls();status('Đang xin quyền camera…');
  try{
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera cần localhost hoặc HTTPS. Hãy tải ảnh để thử.');
    const media=await navigator.mediaDevices.getUserMedia({audio:false,video:{width:{ideal:960},height:{ideal:720},frameRate:{ideal:24,max:30}}});
    if(!current(token)){media.getTracks().forEach(t=>t.stop());return;}
    stream=media;$('video').srcObject=media;await $('video').play();if(!current(token))return;
    $('video').hidden=false;capture($('video'));$('source-tag').textContent='CAMERA THẬT';
    if($('engine').value==='server'){status('Mở phiên YOLO…');await connectSocket(token);}
    await ensureWorker(token);if(current(token)){controls();loop(token);}
  }catch(error){
    if(current(token)){
      shutdown();
      status(error.name==='NotAllowedError'?'Chưa được cấp quyền camera. Cho phép trên thanh địa chỉ hoặc thử bằng ảnh.':error.name==='NotFoundError'?'Không tìm thấy webcam. Dùng nút Thử bằng ảnh.':error.message,true);
    }
  }
};
$('stop').onclick=()=>shutdown();
$('pause').onclick=()=>{
  paused=!paused;$('video').hidden=paused;
  $('source-tag').textContent=paused?'KHUNG ĐÃ GIỮ':'CAMERA THẬT';
  if(!paused)clearDepth();
  status(paused?'Đã giữ khung. Có thể bấm Dựng bề mặt khung này.':'Tiếp tục camera.');
  controls();
};
$('upload').onclick=()=>$('file').click();
async function loadImage(file){
  if(!file)return;
  if(file.size>20*1024*1024||!file.type.startsWith('image/')){status('Chọn ảnh JPG, PNG hoặc WebP dưới 20 MB.',true);return;}
  shutdown();reset();const token=generation;sourceKind='image';busy=true;controls();
  try{
    const image=await createImageBitmap(file);if(!current(token)){image.close();return;}
    capture(image);image.close();$('source-tag').textContent='ẢNH THẬT';
    if($('engine').value==='server')await connectSocket(token);
    await ensureWorker(token);busy=false;if(current(token))await processFrame(token);
  }catch(error){if(current(token)){busy=false;status(error.message,true);controls();}}
}
$('file').onchange=event=>{const file=event.target.files[0];event.target.value='';loadImage(file);};
$('sample').onclick=async()=>{
  const sel=$('sample-select');
  const url=sel?sel.value:'samples/office-meeting.jpg';
  const title=sel?sel.selectedOptions[0]?.text:'Ảnh kiểm thử';
  $('sample').disabled=true;status(`Đang nạp ${title}…`);
  try{
    const r=await fetch(url,{signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw Error('Không tải được ảnh kiểm thử. Hãy dùng Thử bằng ảnh.');
    const blob=await r.blob();
    const fname=url.split('/').pop()||'sample.jpg';
    await loadImage(new File([blob],fname,{type:blob.type||'image/jpeg'}));
  }catch(e){status(e.message,true);}finally{$('sample').disabled=false;}
};
$('engine').onchange=$('quality').onchange=()=>{
  shutdown('Đã đổi cấu hình. Bật camera hoặc tải ảnh để chạy phiên mới.');reset();
  status('Đã đổi cấu hình. Bật camera hoặc tải ảnh để chạy phiên mới.');
};
$('confidence').oninput=()=>{
  $('confidence-value').textContent=$('confidence').value+'%';
  if(snapshotAt){
    const ps=C.filterObjects(latestObjects,Number($('confidence').value)/100).filter(o=>o.class==='person');
    latestCount=$('engine').value==='server'?Math.max(observedPeople.length,ps.length):observedPeople.length+ps.filter(o=>!observedPeople.some(p=>C.samePerson(p,o))).length;
    $('count').textContent=latestCount;
  }
  updateScene();drawOverlay();
};
$('fov').oninput=()=>{$('fov-value').textContent=$('fov').value+'°';if(cloud)clearDepth();updateScene();};
document.querySelectorAll('[data-view]').forEach(button=>button.onclick=()=>{
  renderer?.view(button.dataset.view);
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('selected',b===button));
});

$('depth').onclick=async()=>{
  if(!snapshotAt||busy||depthBusy)return;
  paused=true;$('video').hidden=true;const token=generation;depthBusy=true;controls();
  status('Khung đã giữ. Đang dựng không gian phòng 3D & nội suy vùng khuất…');
  try{
    const result=await new Promise(async(resolve,reject)=>{
      const w=new Worker('depth-worker.js',{type:'module'});depthWorker=w;
      const timer=setTimeout(()=>{w.terminate();depthWorker=null;depthTask=null;reject(Error('Dựng cảnh quá 3 phút.'));},180000);
      depthTask={resolve,reject,timer};
      w.onmessage=({data:m})=>{
        if(!current(token)||depthWorker!==w)return;
        if(m.type==='progress')$('depth-note').textContent=m.text;
        else if(m.type==='depth'||m.type==='error'){clearTimeout(timer);depthTask=null;m.type==='depth'?resolve(m):reject(Error(m.message));}
      };
      w.onerror=e=>{clearTimeout(timer);depthTask=null;reject(Error(e.message));};
      try{
        const bitmap=await createImageBitmap(frame);if(!current(token)||depthWorker!==w){bitmap.close();return;}
        w.postMessage({type:'depth',bitmap,id:++seq,session:token,resolution:252},[bitmap]);
      }catch(e){clearTimeout(timer);reject(e);}
    });
    if(!current(token))return;
    field=C.normalizeDepth(result.values,result.width,result.height,.75,3.6);
    C.denoiseDepthField(field);
    cloud=C.buildCloud(field,ctx.getImageData(0,0,width,height).data,width,height,config(),132);
    for(let i=0;i<cloud.count;i++)cloud.colors.set([.38,.49,.55],i*3);
    const personBoxes=items.filter(o=>o.class==='person').map(o=>({bbox:o.bbox,depth:o.depth}));
    Reconstruction.sceneGeometry(cloud,null,null,{...config(),inferRoomPlanes:true,completeRoom:true,personBoxes});
    renderer?.setDepthScene(cloud);updateScene();$('clear-depth').disabled=false;
    const occCells=cloud.occludedMesh?.inpaintedCells||0;
    $('depth-note').textContent=`${cloud.count.toLocaleString('vi-VN')} điểm · ${Math.round(result.inferenceMs)} ms · đã phẳng hóa tường/sàn & nội suy ${occCells} ô vùng khuất sau người.`;
    status('Đã dựng phòng 3D liền mạch. Chuyển sang Xoay tự do hoặc Từ trên để kiểm tra.');
  }catch(error){
    if(current(token)){status(error.message,true);$('depth-note').textContent=error.message;}
  }finally{
    if(current(token)){depthWorker?.terminate();depthWorker=null;depthTask=null;depthBusy=false;controls();}
  }
};
$('cancel-depth').onclick=()=>{cancelDepth();status('Đã hủy dựng bề mặt. Khung ảnh vẫn được giữ.');};
$('clear-depth').onclick=()=>{clearDepth();updateScene();};
$('export').onclick=()=>{
  const data={
    format:'spatial-lab-experiment/2',
    created_at:new Date().toISOString(),
    source_kind:sourceKind,
    captured_at:snapshotAt,
    detector:$('engine').value==='server'?'YOLO26-seg local server':'MobileNetV2 browser',
    pose:'GHUM33 multi-view + multi-person ROI',
    coordinate_frame:'camera, Y up, Z negative forward',
    metric:false,
    camera_assumptions:config(),
    room:cloud?.roomShell?{bounds:cloud.roomShell.bounds,confirmed:cloud.roomShell.confirmed,inpainted_cells:cloud.occludedMesh?.inpaintedCells||0}:null,
    people_detected:latestCount,
    objects:items.map(({surface,...o})=>({...o,mesh_vertices:surface?.vertices||0})),
    measurements:inferenceLog,
    depth:field?{width:field.width,height:field.height,metric:false}:null
  };
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='spatial-camera-experiment-v11.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};

createRenderer($('viewport'),id=>{selection=id;updateScene();},(fps,type)=>{$('render-rate').textContent=`${fps} Hz vẽ · khác nhịp AI`;$('render-type').textContent=type;})
  .then(r=>{renderer=r;observedPeople=[];updateScene();r.view('camera');})
  .catch(e=>status('Chưa khởi tạo được bộ vẽ: '+e.message,true));

setInterval(()=>{
  if(lastCompleted){
    $('frame-age').textContent=`Trễ dữ liệu ${((performance.now()-lastCompleted)/1000).toFixed(1)} s · người ${Math.round(poseMs)} ms · vật ${Math.round(objectMs)} ms.`;
  }
},500);
document.addEventListener('visibilitychange',()=>{if(document.hidden&&running)status('Tab đang ẩn: tạm ngừng đưa khung mới vào AI.');});
window.addEventListener('pagehide',()=>shutdown());
discoverServer();
