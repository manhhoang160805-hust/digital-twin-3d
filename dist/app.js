import {createRenderer} from './renderer.js?v=30';
import {imageCanvas,personMask,maskedLayer,addBackgroundChanges,observedSurface,observedPLY,roomPoint,cameraRegistration,registeredImage} from './observed-room.js';
import {buildVolumeRoom} from './volume-room.js';
import {buildVolumePeople} from './volume-people.js';
import {sampleVolumeShirts} from './volume-appearance.js';
import {fusePersonObservations} from './volume-observations.js';
import {fitVisibleFloor,alignRoomDepth} from './volume-depth.js';
import {fuseRoomDetections,foregroundFillsRoom} from './room-scan.js';
import {volumeRows,volumeGraph,volumePLY,checkVolumeLayout,checkObservedFurniture} from './volume-state.js';
import {fitFloor,projectFloor,checkFloorLandmark,floorCameraFrame,anchorStandingPerson} from './floor-map.js?v=28';
const $=id=>document.getElementById(id),C=CVCore,TWIN=globalThis.TwinEngine,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const names={
  person:'Người',chair:'Ghế',computer:'Thiết bị máy tính',laptop:'Laptop',bottle:'Chai',cup:'Cốc','dining table':'Bàn',
  desk:'Bàn làm việc',couch:'Sofa',tv:'Màn hình',book:'Sách','cell phone':'Điện thoại',
  backpack:'Ba lô',handbag:'Túi xách','potted plant':'Cây',kite:'Diều',bed:'Giường',dog:'Chó',cat:'Mèo',
  tie:'Cà vạt',keyboard:'Bàn phím',mouse:'Chuột',clock:'Đồng hồ',refrigerator:'Tủ lạnh',
  cabinet:'Tủ',shelf:'Kệ',bookcase:'Giá sách',door:'Cửa',windowpane:'Cửa sổ',
  painting:'Tranh ảnh',screen:'Bảng / Màn chiếu',lamp:'Đèn',bench:'Ghế băng',vase:'Lọ hoa',pillow:'Gối',
  box:'Hộp / Khối đồ',partition:'Vách ngăn',unknown_obj:'Vật thể 3D',
  bus:'Xe buýt',car:'Ô tô',truck:'Xe tải',bicycle:'Xe đạp',motorcycle:'Xe máy'
};
const PROFILES={
  fast:{width:480,poseGap:14,objGap:480},
  balanced:{width:640,poseGap:20,objGap:360},
  detail:{width:960,poseGap:34,objGap:520}
};
const SAMPLE_CASES=[
  {id:'office-meeting',url:'samples/office-meeting.jpg',title:'Phòng họp 4 người',desc:'Chính diện + 2 góc nghiêng profile 90° quanh bàn',badges:['4 người ngồi','Đa góc nhìn','Bàn & Laptop'],cameraHeight:130},
  {id:'living-room-mixed',url:'samples/living-room-mixed.jpg',title:'Phòng khách đa tư thế',desc:'Ngồi ngả sofa, ngồi bệt bắt chéo sàn & đứng góc 2 tường',badges:['3 người','Sofa · Bệt · Đứng','Góc 2 tường'],cameraHeight:125},
  {id:'desk-side-profile',url:'samples/desk-side-profile.jpg',title:'Ngồi làm việc nghiêng 90°',desc:'Toàn thân profile bên, lưng cúi nhẹ gõ laptop',badges:['Profile 90°','Ngồi cúi','Ghế · Bàn'],cameraHeight:115},
  {id:'classroom-rows',url:'samples/classroom-rows.jpg',title:'Lớp học 5 người · 2 hàng sâu',desc:'2 hàng bàn che khuất nhau + giáo viên đứng bảng',badges:['5 người','Che khuất lớp','Đếm đủ người'],cameraHeight:145},
  {id:'high-angle-cctv',url:'samples/high-angle-cctv.jpg',title:'Góc camera trên cao (CCTV)',desc:'Góc trần ~35° nhìn xuống 2 tường vuông góc & 3 người',badges:['3 người','Góc trần 35°','Văn phòng'],cameraHeight:225},
  {id:'back-oblique-lounge',url:'samples/back-oblique-lounge.jpg',title:'Quay lưng 180° & chếch 45°',desc:'Đứng quay lưng, ngồi bắt chéo chân 45° & ngồi bàn',badges:['3 người','Quay lưng 180°','Bắt chéo chân'],cameraHeight:130}
];

const twinStore=new TWIN.TwinStateStore({thingId:'org.spatiallab:room-main'});

let mode='demo',stream=null,session=0,requestId=0;
let pendingPoseFrame=null,pendingRoomScan=null,lastPoseSourceFrame=null,lastDrawnPose=null;
let frameClock=new TWIN.SourceFrameClock(),lastObjectFrame=null,lastFullObjectFrame=null,lastSampleFrame=null,lastBodyFrame=null;
let roomScanView=null;
let roomDetectorOwner=null,liveObjectFlight=null;
let lastSceneUpdateAt=0;
let poseWorker=null,poseLoading=null,poseReady=false,posePending=null,abortPoseInit=null,workerBackend='';
let objWorker=null,objLoading=null,objReady=false,objectReady=false,objPending=null,abortObjInit=null,objBackend='';
let sourceW=640,sourceH=480,renderer=null,items=[],lastSceneGraph={nodes:[],edges:[]},selection=null,groundOffset=0,lastGroundInfo=null,lastList=0,uiTab='studio',activeSampleId=null,floorplanHits=[];
let lastPoseAt=0,lastObjAt=0,lastTileAt=0,tileIndex=0,rawFull=[],tiles=[],poseLatency=0,objLatency=0,e2eLatency=0,poseTimes=[],poseRateNum=0,statusText='';
let frozen=false,snapshot=null,depthField=null,depthCloud=null,depthRaw=null,depthWorker=null,depthTask=null,analyzing=false,sourceBusy=false,snapshotTime=null;
let bgRoomBusy=false,bgRoomTimer=null,videoPreviewTimer=null,lastLiveSampleAt=0,lastDriftCheckAt=0,liveSampleCanvas=null,liveSampleData=null,cleanPlateCanvas=null,lastTelemetryUiAt=0;
let replayActive=false,replayIndex=-1;
let cameraKind='webcam',preferredFacing=((window.matchMedia?.('(pointer:coarse)')?.matches||navigator.maxTouchPoints>0)&&window.innerWidth<=960)?'environment':'user';
let selectedDeviceId='',darkFrameStreak=0,camStartedAt=0;
let phoneRoom='studio1',phoneSeq=0,phoneFeedReady=false,phoneModalTimer=null,phoneUrlKind='bridge',lanInfoCache=null,videoObjectUrl=null;
let serverAvailable=false,serverInfo=null,serverSocket=null,serverPending=null;
let liveDepth=false,liveGeneration=0,semanticWorker=null,semanticTask=null,semanticResult=null;
let bodyWorker=null,bodyTask=null,bodyId=0,bodyMask=null,bodyMaskAt=0,lastBodyAt=0,bodyLatency=0,bodyMaskPoses=[],liveSceneBusy=false;

const people=new C.Tracker('P',1350),things=new C.Tracker('O',3200);
const tileRegions=[{x:0,y:0,w:.62,h:.62},{x:.38,y:0,w:.62,h:.62},{x:0,y:.38,w:.62,h:.62},{x:.38,y:.38,w:.62,h:.62}];
const stillHalfRegions=[{x:0,y:0,w:.58,h:1},{x:.42,y:0,w:.58,h:1},{x:.14,y:.26,w:.72,h:.54}];
const cfg=()=>({width:sourceW,height:sourceH,fov:+$('fov').value,humanHeight:+$('height').value/100,cameraHeight:+$('camera-height').value/100,groundOffset,snapFloor:true});

function getLiveFeedSource(){
  if(mode!=='camera'||frozen)return null;
  if(cameraKind==='phone'){
    const c=$('phone-feed');
    return c&&phoneFeedReady&&c.width>0&&c.height>0?c:null;
  }
  const v=$('video');
  return v&&v.videoWidth>0&&v.videoHeight>0?v:null;
}

function liveFeedDimensions(src){
  if(!src)return [0,0];
  return [src.videoWidth||src.naturalWidth||src.width||0,src.videoHeight||src.naturalHeight||src.height||0];
}

function sampleSourceFrame(src,now=performance.now()){
  if(!src)return null;
  const id=cameraKind==='phone'?phoneSeq:(src.getVideoPlaybackQuality?.().totalVideoFrames||src.currentTime);
  return frameClock.sample(id,now,cameraKind==='videofile'?src.currentTime:null);
}

function getSnapshotImageData(){
  if(snapshot&&mode!=='demo'&&(mode==='image'||frozen)){
    if(!snapshot._imageData){
      try{snapshot._imageData=snapshot.getContext('2d').getImageData(0,0,snapshot.width,snapshot.height);}catch{return null;}
    }
    return snapshot._imageData;
  }
  if(mode==='camera'&&!frozen&&liveSampleData)return liveSampleData;
  if(snapshot&&snapshot._imageData)return snapshot._imageData;
  return null;
}

function sampleLiveVideoFrame(now){
  const v=getLiveFeedSource();
  const [vw,vh]=liveFeedDimensions(v);
  if(!v||!vw||!vh||now-lastLiveSampleAt<550)return liveSampleData;
  const frame=sampleSourceFrame(v,now);
  if(frame&&frame===lastSampleFrame)return liveSampleData;
  lastSampleFrame=frame;
  lastLiveSampleAt=now;
  try{
    const w=192,h=Math.max(96,Math.round(192*vh/vw));
    if(!liveSampleCanvas){liveSampleCanvas=document.createElement('canvas');}
    if(liveSampleCanvas.width!==w||liveSampleCanvas.height!==h){liveSampleCanvas.width=w;liveSampleCanvas.height=h;}
    const ctx=liveSampleCanvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(v,0,0,w,h);
    liveSampleData=ctx.getImageData(0,0,w,h);
    const recentBoxes=volumeExposure?.room===depthCloud&&volumeExposure?.frame&&
      (cameraKind==='videofile'?Math.abs(v.currentTime-volumeExposure.frame.mediaTimeS)<1.2:
        now-volumeExposure.frame.observedAtMs<1200)?volumeExposure.rows:[];
    const pBoxesNow=[...people.tracks,...recentBoxes].map(p=>p.bbox?p.bbox.map((val,idx)=>idx%2===0?val/sourceW*w:val/sourceH*h):null).filter(Boolean);
    if(roomScanView){
      const change=roomScanView.detector.evaluate(liveSampleData.data,w,h,pBoxesNow);
      if(change.recalibrate||Math.abs(vw/vh/roomScanView.aspect-1)>.015)roomScanView.moved=true;
    }
    if(twinStore.roomLocked&&!bgRoomBusy){
      twinStore.cleanPlate.update(liveSampleData.data,w,h,pBoxesNow);
      if(twinStore.cleanPlate.frames<=3||twinStore.cleanPlate.frames%2===0){
        if(!cleanPlateCanvas)cleanPlateCanvas=document.createElement('canvas');
        if(twinStore.cleanPlate.renderToCanvas(cleanPlateCanvas))renderer?.updateCleanPlate(cleanPlateCanvas);
      }
    }

    // Check background drift / coherent pan / scene-cut every ~1.8s when RoomTwin is locked
    const confirmingDrift=twinStore.drift.streak===1;
    if(confirmingDrift||now-lastDriftCheckAt>1800){
      lastDriftCheckAt=now;
      const pBoxes=pBoxesNow;
      const driftRes=twinStore.drift.evaluate(liveSampleData.data,w,h,pBoxes);
      if(driftRes.recalibrate&&(surveyModel||surveyPoints))resetFloorSurvey('Góc nhìn đã thay đổi. Chụp và chọn lại mốc sàn.');
      // A foreground person or a seek can change much of the image while
      // the same windows, ceiling and screen rows are still in view.
      const driftNeedsRoom=twinStore.roomLocked&&(driftRes.recalibrate||driftRes.sceneCut)&&
        $('auto-twin-room')?.checked&&!pendingRoomScan&&!bgRoomBusy&&!analyzing&&!liveDepth&&
        !(snapshot?.roomEvidence?.prepared&&cameraRegistration(v,snapshot));
      if(driftNeedsRoom&&driftRes.sceneCut){
        people.tracks=[];things.tracks=[];
        twinStore.cleanPlate.reset();twinStore.staticMap.clear();
        twinStore.pushEvent('room',`Phát hiện chuyển cảnh video (lệch ${Math.round(driftRes.drift*100)}%) · tự dựng lại phòng 3D`);
        calibrateRoomInBackground(session,'scene-cut');
      }else if(driftNeedsRoom){
        const kindLabel=driftRes.motionKind==='pan'?'lia camera':'đổi góc camera';
        twinStore.pushEvent('room',`Phát hiện ${kindLabel} (lệch nền ${Math.round(driftRes.drift*100)}%) · tự cập nhật lại phòng 3D ngầm`);
        calibrateRoomInBackground(session,driftRes.motionKind==='pan'?'camera-pan':'camera-drift');
      }
    }
  }catch{}
  return liveSampleData;
}

function toast(t){$('toast').textContent=t;$('toast').style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').style.display='none',6500);}
function status(t){statusText=t;$('status').textContent=t;}
function tab(id){
  uiTab=id;
  document.querySelectorAll('.page').forEach(e=>e.hidden=e.id!==id);
  document.querySelectorAll('nav button').forEach(e=>e.classList.toggle('active',e.dataset.tab===id));
  $('crumb').textContent={studio:'Không gian 3D',system:'Mô hình hệ thống',learn:'Kiến thức & thực tiễn'}[id];
  renderer?.setActive(id==='studio');
  drawOverlay();
}
document.querySelectorAll('[data-tab]').forEach(e=>e.onclick=()=>tab(e.dataset.tab));

let surveyModel=null,surveyPoints=null,surveyAspect=0;
let pendingLandmark=null;
const floorSteps=['gần trái','gần phải','xa phải','xa trái','giao hai đường chéo'];
function resetFloorSurvey(message='Bật camera hoặc mở ảnh để hiệu chuẩn.'){
  surveyModel=null;surveyPoints=null;surveyAspect=0;
  pendingLandmark=null;$('floor-checks').hidden=true;$('check-result').textContent='';
  $('check-x').value='';$('check-z').value='';
  $('floor-plan-metric').hidden=true;
  $('floor-note').textContent=message;$('floor-pick').hidden=true;$('floor-readings').textContent='';
}
$('floor-clear').onclick=()=>{resetFloorSurvey();refresh(true);};
for(const id of ['floor-width','floor-depth'])$(id).oninput=()=>{resetFloorSurvey('Kích thước đã đổi. Chụp và chọn lại mốc.');refresh(true);};
$('floor-start').onclick=()=>{
  const src=getLiveFeedSource()||snapshot||(mode==='image'?$('photo'):null);
  if(!src||mode==='demo'||replayActive){resetFloorSurvey('Cần ảnh hoặc khung camera hiện tại.');return;}
  const [w,h]=liveFeedDimensions(src);
  if(!w||!h||!['floor-width','floor-depth'].every(id=>$(id).valueAsNumber>=.1)){
    resetFloorSurvey('Kiểm tra khung hình và hai kích thước sàn đã đo.');return;
  }
  resetFloorSurvey('Chọn góc gần trái trên ảnh.');
  const canvas=$('floor-pick');
  canvas.width=w;canvas.height=h;canvas.getContext('2d').drawImage(src,0,0,w,h);
  surveyAspect=w/h;surveyPoints=[];canvas.hidden=false;
};
$('check-start').onclick=()=>{
  if(!surveyModel)return;
  const x=$('check-x').valueAsNumber,z=$('check-z').valueAsNumber;
  pendingLandmark=null;
  if(!Number.isFinite(x)||!Number.isFinite(z)||x<0||z<0||x>surveyModel.width||z>surveyModel.depth){
    $('check-result').textContent='Nhập tọa độ nằm trong vùng sàn đã đo.';return;
  }
  pendingLandmark={x,z};$('floor-pick').hidden=false;
  $('check-result').textContent='Bấm vị trí mốc trên ảnh bên dưới.';
};
$('floor-pick').onclick=event=>{
  if(!surveyPoints&&!pendingLandmark)return;
  const canvas=$('floor-pick'),rect=canvas.getBoundingClientRect();
  const u=(event.clientX-rect.left)/rect.width,v=(event.clientY-rect.top)/rect.height;
  if(pendingLandmark){
    const {x,z}=pendingLandmark;
    const check=checkFloorLandmark(surveyModel,x,z,u,v,canvas.width,canvas.height);
    if(!check){$('check-result').textContent='Điểm ảnh nằm ngoài vùng hiệu chuẩn. Chọn lại.';return;}
    pendingLandmark=null;
    const checks=surveyModel.checks;
    const previous=checks.findIndex(p=>p.x===x&&p.z===z);
    if(previous>=0)checks[previous]=check;else checks.push(check);
    const rms=Math.sqrt(checks.reduce((sum,p)=>sum+p.errorM**2,0)/checks.length);
    $('check-result').textContent=`Mốc (${x}, ${z}) lệch ${(check.errorM*100).toFixed(1)} cm · ${check.errorPx.toFixed(1)} px ảnh gốc. RMS ${checks.length} mốc: ${(rms*100).toFixed(1)} cm.`;
    canvas.hidden=true;updateFloorReadings();return;
  }
  surveyPoints.push([u,v]);
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#ffc400';ctx.beginPath();ctx.arc(u*canvas.width,v*canvas.height,Math.max(3,canvas.width*.006),0,2*Math.PI);ctx.fill();
  if(surveyPoints.length<5){$('floor-note').textContent='Chọn mốc '+floorSteps[surveyPoints.length]+'.';return;}
  const model=fitFloor(surveyPoints.slice(0,4),$('floor-width').valueAsNumber,$('floor-depth').valueAsNumber);
  const center=model&&projectFloor(model,u,v);
  const error=center?Math.hypot(center.x-model.width/2,center.z-model.depth/2):Infinity;
  if(error>Math.min(.2,Math.min(model?.width??1,model?.depth??1)*.1)){
    resetFloorSurvey('Các mốc chưa khớp. Kiểm tra thứ tự góc và chọn đúng tâm thực trên sàn.');return;
  }
  surveyModel={...model,corners:surveyPoints.slice(0,4),aspect:surveyAspect,centerCheckErrorM:error,checks:[]};
  $('floor-checks').hidden=false;
  surveyModel.cameraFrame=floorCameraFrame(model,surveyAspect,cfg().fov);
  surveyPoints=null;canvas.hidden=true;
  $('floor-note').textContent=`Sai số tại mốc tâm: ${(error*100).toFixed(1)} cm. Tọa độ tính từ góc gần trái.`;
  if(!surveyModel.cameraFrame)$('floor-note').textContent+=' Chỉ dùng mặt bằng 2D. Kiểm tra FOV, kích thước và góc hình chữ nhật trước khi neo 3D.';
  refresh(true);
};
function updateFloorReadings(){
  if(!surveyModel)return;
  if(Math.abs(sourceW/sourceH-surveyAspect)>surveyAspect*.015){
    resetFloorSurvey('Tỷ lệ khung hình đã đổi. Chụp và chọn lại mốc sàn.');return;
  }
  const readings=[];
  for(const o of items){
    if(o.class!=='person')continue;
    const p=o.floorPositionM;
    if(p)readings.push(`${o.id}: ngang ${p.x.toFixed(2)} m, sâu ${p.z.toFixed(2)} m`);
  }
  $('floor-readings').textContent=readings.join(' · ')||'Chưa thấy người đứng có mắt cá chân rõ trong vùng mốc.';
  const canvas=$('floor-plan-metric');
  canvas.hidden=false;
  if(!$('floor-survey').open)return;
  const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
  const scale=Math.min((w-64)/surveyModel.width,(h-40)/surveyModel.depth);
  const left=(w-scale*surveyModel.width)/2,bottom=(h+scale*surveyModel.depth)/2;
  ctx.fillStyle='#101a21';ctx.fillRect(0,0,w,h);
  ctx.strokeStyle='#688592';ctx.strokeRect(left,bottom-scale*surveyModel.depth,scale*surveyModel.width,scale*surveyModel.depth);
  ctx.fillStyle='#afc4cc';ctx.fillText('Gần trái (0, 0)',left,bottom+15);
  for(const check of surveyModel.checks){
    const p=projectFloor(surveyModel,check.u,check.v);
    if(!p)continue;
    const x=left+check.x*scale,y=bottom-check.z*scale;
    ctx.strokeStyle='#ffc65a';ctx.strokeRect(x-3,y-3,6,6);
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(left+p.x*scale,bottom-p.z*scale);ctx.stroke();
  }
  for(const o of items){
    const p=o.floorPositionM;if(!p)continue;
    const x=left+p.x*scale,y=bottom-p.z*scale;
    ctx.fillStyle='#a7ecba';ctx.beginPath();ctx.arc(x,y,4,0,2*Math.PI);ctx.fill();
    ctx.fillText(o.id,x+6,y-4);
  }
}

let activeVideo=null;
let foregroundStamp=null,observedRoomKind=null;
let volumePeople={entities:[],parts:[],unplaced:[]},volumeExposure=null;
let volumeMeasurements=null;
const volumeTracker=new C.Tracker('V',2400);
function currentVolumeRoom(){
  if(replayActive)return twinStore.history[replayIndex]?.volumeRoom||null;
  return depthCloud?.volumeRoom||null;
}
function showObservedPeople(canvas,mask,frame){
  if(observedMode()==='volume'||!depthCloud?.observed||!mask||!canvas)return;
  if(foregroundStamp&&frame?.observedAtMs<foregroundStamp.observedAtMs)return;
  let registration=null;
  if(snapshot?.roomEvidence?.prepared){
    const v=$('video');
    const allowedLag=v.paused ? .08 : 2;
    if(v.seeking||frame?.mediaTimeS!=null&&Math.abs(frame.mediaTimeS-v.currentTime)>allowedLag)return;
    registration=cameraRegistration(canvas,snapshot);
    if(!registration)return;
    canvas=registeredImage(canvas,registration);mask=registeredImage(mask,registration);
    addBackgroundChanges(canvas,snapshot,mask);
  }
  const layer=maskedLayer(canvas,mask,true);
  const surface=observedSurface(layer,depthField,cfg(),depthCloud.camPitch||0,true);
  depthCloud.foreground=surface;depthCloud.registration=registration;
  renderer?.setObservedPeople(surface,registration);
  foregroundStamp=frame||null;
}
function observedMode(){
  const value=$('depth-mode').value;
  if(value==='volume'&&replayActive&&!currentVolumeRoom())return 'architectural';
  if(value==='observed'&&(mode==='demo'||replayActive||(!depthCloud&&mode==='camera'&&!$('auto-twin-room').checked)))return 'architectural';
  return value;
}
function waitingForRoom(){
  return mode==='camera'&&!frozen&&!liveDepth&&$('auto-twin-room').checked&&!twinStore.roomLocked;
}

let personRangeSample=null,rangeStartedAt=-Infinity,rangePending=false;
async function updatePersonRanges(exposure,canvas,token){
  if(rangePending||depthTask||bgRoomBusy||analyzing||liveDepth||!canvas||!exposure.rows.length||
    exposure.room?.volumeRoom?.source!=='relative-depth'||observedMode()!=='volume')return;
  const now=performance.now();
  if(now-rangeStartedAt<1250&&!$('video').paused)return;
  rangeStartedAt=now;rangePending=true;
  const ref=depthField,plate=snapshot,config={width:canvas.width,height:canvas.height};
  try{
    const m=cameraRegistration(canvas,plate);
    if(!m)return;
    const bitmap=await createImageBitmap(canvas);
    if(depthTask||bgRoomBusy||exposure.room!==depthCloud||token!==session){bitmap.close();return;}
    const raw=await depthRequest(bitmap,token,true);
    if(token!==session||ref!==depthField||exposure.room!==depthCloud)return;
    const field=alignRoomDepth(C.normalizeDepth(raw.values,raw.width,raw.height),ref,m,exposure.rows,config);
    if(!field)return;
    const rows=exposure.rows.map(o=>({id:o.id,bbox:o.bbox,depth:C.sampleObjectDepth(field,o,config)}));
    personRangeSample={room:exposure.room,frame:exposure.frame,rows,registration:m};
    refresh(true);
  }catch{}finally{
    rangePending=false;
    if(token===session&&cameraKind==='videofile'&&$('video').paused&&volumeExposure?.room===depthCloud&&volumeExposure.frame!==exposure.frame)
      updatePersonRanges(volumeExposure,volumeExposure.canvas,token);
  }
}

function collectVolumeExposure(message,frame,room){
  if(frame?.sourceFrame==null||room!==depthCloud)return;
  const video=cameraKind==='videofile'?$('video'):null;
  if(video&&(video.seeking||Math.abs(video.currentTime-frame.mediaTimeS)>(video.paused ? .09 : 2)))return;
  const detections=C.nms(message.result.filter(o=>o.class==='person'&&o.score>=.30&&o.bbox?.length===4),.52);
  volumeTracker.update(detections,frame.observedAtMs,{still:true});
  const rows=volumeTracker.tracks.filter(o=>o.seen===frame.observedAtMs&&!o.missed).map(o=>({
    id:o.id,class:'person',bbox:[...o.bbox],polygon:o.polygon,score:o.score,track_id:o.track_id
  }));
  if(message.imageCanvas&&rows.length&&$('toggle-sampled-color').checked){
    const c=message.imageCanvas,scale=Math.min(1,320/Math.max(c.width,c.height));
    const thumb=imageCanvas(c,Math.max(1,Math.round(c.width*scale)),Math.max(1,Math.round(c.height*scale)));
    const pixels=thumb.getContext('2d').getImageData(0,0,thumb.width,thumb.height);
    const colors=sampleVolumeShirts(detections,pixels,c.width,c.height);
    for(const row of rows)row.sampledPalette=colors.get(row.polygon);
  }
  const registration=room?.volumeRegistered&&message.imageCanvas?cameraRegistration(message.imageCanvas,snapshot):null;
  volumeExposure={room,frame,rows,registration,canvas:message.imageCanvas};
  if(room)updatePersonRanges(volumeExposure,message.imageCanvas,session);
}

function volumeObservations(now){
  const video=cameraKind==='videofile'&&mode==='camera'&&!frozen;
  const sameExposure=(frame,ttl)=>Boolean(frame&&(video
    ?!$('video').seeking&&Math.abs($('video').currentTime-frame.mediaTimeS)<($('video').paused ? .09 : ttl/1000)
    :now-frame.observedAtMs<ttl));
  const live=mode==='camera'&&!frozen&&!liveDepth;
  const poseFrame=pendingPoseFrame||lastDrawnPose;
  const poses=(!live||sameExposure(poseFrame,1500))?people.tracks.filter(p=>!p.missed&&!p.predicting&&
    (!live||video&&$('video').paused||now-p.seen<1500)):[];
  const exposure=volumeExposure;
  if(!live||exposure?.room!==depthCloud||!sameExposure(exposure?.frame,2000)){
    const boxes=live?[]:rawFull.length?C.wbf([...rawFull,...tiles.flatMap(t=>t.result)],.40)
      .filter(d=>d.class==='person'&&d.score>=.30).map((d,i)=>({...d,id:'D'+(i+1)})):
      things.tracks.filter(d=>d.class==='person'&&!d.missed);
    if(!live&&boxes.length&&snapshot&&$('toggle-sampled-color').checked){
      const cache=snapshot._volumeShirts;
      if(cache?.full!==rawFull||cache.tileCount!==tiles.length){
        const w=Math.min(320,snapshot.width),thumb=imageCanvas(snapshot,w,Math.round(w*snapshot.height/snapshot.width));
        const image=thumb.getContext('2d').getImageData(0,0,thumb.width,thumb.height);
        snapshot._volumeShirts={full:rawFull,tileCount:tiles.length,colors:sampleVolumeShirts(boxes,image,snapshot.width,snapshot.height)};
      }
      for(const o of boxes)o.sampledPalette=snapshot._volumeShirts.colors.get(o.polygon);
    }
    return {rows:fusePersonObservations(poses,boxes,C),detectionCount:live?null:boxes.length,
      frame:live&&sameExposure(poseFrame,1500)?poseFrame:null,registration:poseFrame?.volumeRegistration};
  }
  const rows=fusePersonObservations(poses,exposure.rows,C);
  return {rows,frame:exposure.frame,registration:exposure.registration,detectionCount:exposure.rows.length};
}

function rebuildVolumeRoom(config,manifest,objects){
  depthCloud.volumeRegistered=Boolean(manifest?.volumeLayout);
  depthCloud.volumeRoom=buildVolumeRoom({field:depthField,config,cloud:depthCloud,
    manifest,semantic:semanticResult,imageData:snapshot?._imageData,objects});
  depthCloud.volumeRoom.fit=checkVolumeLayout(depthCloud.volumeRoom,manifest?.volumeLayout,depthField);
  if(!manifest?.volumeLayout)depthCloud.volumeRoom.observedFit=checkObservedFurniture(depthCloud.volumeRoom,config.width,config.height);
  volumeMeasurements=null;
}

function refreshVolume(now,force){
  const config=cfg(),room=depthCloud?.volumeRoom;
  const observationSet=volumeObservations(now);
  if(room?.source==='relative-depth'){
    const still=mode==='image'||frozen;
    const recent=personRangeSample?.room===depthCloud&&observationSet.frame&&
      (cameraKind==='videofile'?Math.abs(personRangeSample.frame.mediaTimeS-observationSet.frame.mediaTimeS)<1.4:
        Math.abs(personRangeSample.frame.observedAtMs-observationSet.frame.observedAtMs)<1400);
    observationSet.rows=observationSet.rows.map(o=>{
      const prior=recent&&personRangeSample.rows.find(p=>p.id===o.id&&C.iou(p.bbox,o.bbox)>.65);
      const d=still?(o.polygon?.length?C.sampleObjectDepth(depthField,o,config):
        C.samplePersonDepth(depthField,o.keypoints,config)):prior?.depth;
      return {...o,foregroundDepth:d||null,viewpoint:o.viewpoint||(o.keypoints?C.analyzeHuman360(o,config):null)};
    });
    if(!still&&recent)observationSet.registration??=personRangeSample.registration;
  }
  const requireRegistration=depthCloud?.volumeRegistered&&mode==='camera'&&!frozen&&!liveDepth;
  volumePeople=room?buildVolumePeople({room,items:observationSet.rows,config:{...config,
    registration:observationSet.registration,requireRegistration}}):{entities:[],parts:[],unplaced:observationSet.rows.map(o=>({id:o.id,reason:'room-pending'}))};
  const observedById=new Map(observationSet.rows.map(o=>[o.id,o]));
  for(const p of volumePeople.unplaced){
    const o=observedById.get(p.id);
    if(o)Object.assign(p,{class:'person',name:'Người',bbox:o.bbox,score:o.score});
  }
  volumePeople.observationTimeS=observationSet.frame?.mediaTimeS??null;
  volumePeople.detectedBoxes=observationSet.detectionCount??null;
  volumePeople.registrationSupport=observationSet.registration?.support??null;
  items=volumeRows(room,volumePeople,config,observationSet.rows);
  if(surveyModel&&Math.abs(config.width/config.height-surveyAspect)<=surveyAspect*.015){
    for(const o of items)if(o.class==='person'&&o.support==='standing'&&o.keypoints){
      const p={...o,posture:{support:'standing'}};
      anchorStandingPerson(p,surveyModel,null,config);
      o.floorPositionM=p.floorPositionM;
    }
  }
  lastSceneGraph=volumeGraph(items);
  if(!items.some(o=>o.id===selection))selection=items.find(o=>o.class==='desk'||o.class==='monitor')?.id||items[0]?.id||null;
  const live=mode==='camera'&&!frozen&&!liveDepth;
  const observation=live?poseObservation(now):null;
  twinStore.updateFrame(items,lastSceneGraph,now,{live:live&&Boolean(lastPoseSourceFrame!=null||lastObjectFrame),
    observation,poseMs:poseLatency,poseRate:poseRateNum});
  const record=twinStore.history.at(-1);
  if(record?.t===now){record.volumeRoom=room;record.volumePeople=volumePeople;}
  renderer?.update(items,{selected:selection,depthMode:'volume',volumeRoom:room,volumePeople,config,
    background:false,models:$('models').checked,roomShell:$('toggle-room').checked,
    grid:$('grid').checked,wire:$('wire').checked,isolate:$('isolate').checked,
    labels:$('toggle-labels').checked,liveInterpolate:live,onDrawn:live?pendingPoseFrame?.onDrawn:null});
  if(mode!=='demo')$('scene-type').textContent=sceneDescription();
  updateFloorReadings();updateList(force);drawOverlay();drawFloorplan();renderTwinTelemetry(force);
}

function stop(){
  activeVideo=null;foregroundStamp=null;observedRoomKind=null;
  volumePeople={entities:[],parts:[],unplaced:[]};volumeExposure=null;personRangeSample=null;volumeMeasurements=null;volumeTracker.clear();
  resetFloorSurvey();
  pendingPoseFrame=null;pendingRoomScan=null;lastPoseSourceFrame=null;lastDrawnPose=null;
  frameClock=new TWIN.SourceFrameClock();lastObjectFrame=lastFullObjectFrame=lastSampleFrame=lastBodyFrame=null;
  roomScanView=null;roomDetectorOwner=null;liveObjectFlight=null;
  poseLatency=objLatency=e2eLatency=0;
  liveSceneBusy=false;bgRoomBusy=false;clearTimeout(bgRoomTimer);bgRoomTimer=null;
  clearInterval(videoPreviewTimer);videoPreviewTimer=null;
  replayActive=false;replayIndex=-1;liveSampleData=null;lastLiveSampleAt=0;lastDriftCheckAt=0;
  darkFrameStreak=0;camStartedAt=0;
  if($('feed-warning'))$('feed-warning').hidden=true;
  if($('camera-device'))$('camera-device').hidden=true;
  phoneFeedReady=false;phoneSeq=0;
  if(videoObjectUrl){URL.revokeObjectURL(videoObjectUrl);videoObjectUrl=null;}
  bodyMaskPoses=[];cancelBody();bodyMask=null;$('body-map').hidden=true;bodyMaskAt=0;lastBodyAt=0;
  stopLive();clearSemantic();session++;cancelDepth();closeServerSocket();
  frozen=false;snapshot=null;depthField=depthCloud=depthRaw=null;sourceBusy=false;snapshotTime=null;
  renderer?.setDepthScene(null);
  $('depth-preview').hidden=true;
  $('depth-info').textContent='Bật Tự khóa phòng 3D ngầm khi mở camera hoặc bấm Chụp & dựng phòng chi tiết.';
  if($('scene-geometry-info'))$('scene-geometry-info').textContent='Tự động khớp mặt phẳng phòng và nội suy bề mặt khuất sau người.';
  $('export-ply').disabled=true;
  stream?.getTracks().forEach(t=>t.stop());stream=null;$('video').pause?.();$('video').srcObject=null;$('video').removeAttribute('src');$('video').controls=false;$('video').loop=false;
  $('camera').textContent='◉ Bật camera';
  if($('sim-camera'))$('sim-camera').classList.remove('selected');
  if($('phone-cam-btn'))$('phone-cam-btn').classList.remove('selected');
  if($('flip-cam'))$('flip-cam').hidden=true;
  $('stop').hidden=true;$('camera').disabled=false;$('upload').disabled=false;
  cameraKind='webcam';
  lastPoseAt=lastObjAt=lastTileAt=0;people.clear();things.clear();rawFull=[];tiles=[];poseTimes=[];poseRateNum=0;selection=null;groundOffset=0;lastGroundInfo=null;
  twinStore.reset();
  poseWorker?.postMessage({type:'reset'});
  renderer?.setBackground(null,cfg());
  renderTwinTelemetry(true);
}

function activeSource(){
  const isPhoneCam=mode==='camera'&&cameraKind==='phone';
  const isVideoFile=mode==='camera'&&cameraKind==='videofile';
  ['demo','camera','upload'].forEach(id=>$(id).classList.toggle('selected',id===(mode==='image'||isVideoFile?'upload':isPhoneCam?'_none':mode)));
  if($('phone-cam-btn'))$('phone-cam-btn').classList.toggle('selected',isPhoneCam);
  if($('flip-cam'))$('flip-cam').hidden=!(mode==='camera'&&cameraKind==='webcam'&&stream&&!frozen);
  if($('camera-device'))$('camera-device').hidden=!(mode==='camera'&&cameraKind==='webcam'&&stream&&!frozen&&$('camera-device').options.length>0);
  if($('feed-warning')&&!(mode==='camera'&&!frozen))$('feed-warning').hidden=true;
  $('video').hidden=mode!=='camera'||frozen||isPhoneCam;
  if($('phone-feed'))$('phone-feed').hidden=!isPhoneCam||frozen;
  $('photo').hidden=mode!=='image'&&!frozen;
  $('photo').closest('.feed').classList.toggle('frozen',frozen);
  $('feed-empty').hidden=mode!=='demo';
  $('demo-pose-row').hidden=mode!=='demo';
  $('source-tag').textContent=mode==='demo'?'DEMO':mode==='image'?'IMAGE':replayActive?'REPLAY':isPhoneCam?'PHONE CAM':isVideoFile?'VIDEO FILE':'LIVE TWIN';
  $('scene-label').textContent=mode==='demo'?'ROOM & POSE / DEMO':replayActive?'DIGITAL TWIN / REPLAY':frozen?'ROOM SNAPSHOT / 3D':mode==='image'?'IMAGE / 3D ROOM':isPhoneCam?'PHONE CAM / DIGITAL TWIN':twinStore.roomLocked?'DIGITAL TWIN / LIVE 3D':'CAMERA / CALIBRATING';
  $('scene-type').textContent=mode==='demo'?'Mô phỏng đa góc nhìn người + phòng 3D lấp vùng khuất':sceneDescription();
  $('stop').hidden=mode==='demo';
  $('analyze-depth').disabled=mode==='demo'||analyzing||sourceBusy;
  if($('recalibrate-room'))$('recalibrate-room').disabled=mode!=='camera'||frozen||sourceBusy||analyzing||bgRoomBusy;
  $('live-depth').disabled=mode!=='camera'||frozen||sourceBusy||analyzing;
  $('live-depth').classList.toggle('active',liveDepth);
  $('live-depth').textContent=liveDepth?'■ Dừng đồng bộ phòng':'◉ Đồng bộ phòng liên tục';
  $('semantic-run').disabled=!depthField||!snapshot||liveDepth||analyzing||!!semanticTask;
  $('resume').hidden=mode!=='camera'||!frozen;
  $('cancel-depth').hidden=!analyzing&&!bgRoomBusy;
  $('snapshot-note').textContent=analyzing
    ?'Đang đồng bộ người, vật thể, mặt phẳng phòng và vùng bị khuất…'
    :bgRoomBusy
      ?'Đang dựng phòng từ khung hình đã lấy…'
      :mode==='camera'&&!frozen&&twinStore.roomLocked
        ?'Bản sao số 3D đang chạy: Phòng 3D đã khóa nền · Người và vật đang cập nhật.'
        :depthField
          ?'Đã dựng không gian phòng 3D liền mạch. Chọn Phối cảnh hoặc Từ trên để kiểm tra.'
          :frozen
            ?'Đã giữ khung hình. Có thể phân tích lại hoặc tiếp tục camera.'
            :'Bật camera để kích hoạt Bản sao số 3D thời gian thực (tự dựng phòng ngầm + bám người trên camera).';
}

// Synthetic multi-angle, multi-sitting-style & multi-person 3D human pose generator
function demoPose(kind='stand',offsetX=0,offsetZ=0,yawOverride=null){
  const floorSit=kind==='sit_floor';
  const seated=['sit','lean','occluded','sit_forward','sit_cross','sit_floor'].includes(kind);
  const pts=Array.from({length:33},()=>({x:0,y:-.74,z:0}));
  let yawDeg=yawOverride??0,headExtraYaw=0;
  if(yawOverride==null){
    if(kind==='oblique'){yawDeg=-42;headExtraYaw=-18;}
    else if(kind==='side'){yawDeg=-86;headExtraYaw=-4;}
    else if(kind==='back'){yawDeg=178;}
    else if(kind==='crop'){yawDeg=-28;headExtraYaw=-26;}
    else if(kind==='sit_forward'){yawDeg=-18;}
    else if(kind==='sit_cross'){yawDeg=22;}
  }
  const cy=Math.cos(yawDeg*Math.PI/180),sy=Math.sin(yawDeg*Math.PI/180);
  const rotY=({x,y,z})=>({x:x*cy+z*sy,y,z:-x*sy+z*cy});

  for(const [s,h,n,a,sign] of [[11,23,25,27,1],[12,24,26,28,-1]]){
    const zSho=kind==='lean'?.30:(kind==='bend'||kind==='sit_forward')?-.26:0;
    const baseS={x:sign*.20,y:-.50,z:zSho};
    const baseH={x:sign*.12,y:0,z:0};
    let baseN={x:sign*.12,y:seated?.06:.43,z:seated?-.43:0};
    let baseA={x:sign*.12,y:seated?.50:.86,z:seated?-.43:0};
    if(kind==='sit_cross'){
      if(sign===-1){baseN={x:.04,y:.02,z:-.43};baseA={x:.16,y:.44,z:-.40};}
      else{baseN={x:.10,y:.08,z:-.43};baseA={x:.04,y:.50,z:-.44};}
    }else if(floorSit){
      baseN={x:sign*.32,y:-.02,z:-.36};
      baseA={x:-sign*.06,y:.04,z:-.44};
    }
    let elb={x:sign*.28,y:-.24,z:seated?-.16:0};
    let wri={x:sign*.24,y:seated?-.06:.02,z:seated?-.40:-.04};
    if(kind==='sit_forward'){elb={x:sign*.26,y:-.22,z:-.28};wri={x:sign*.16,y:-.14,z:-.50};}
    if((kind==='oblique'||kind==='crop')&&sign===1){elb={x:.34,y:-.62,z:-.12};wri={x:.40,y:-.88,z:-.18};}
    pts[s]=rotY(baseS);pts[h]=rotY(baseH);pts[n]=rotY(baseN);pts[a]=rotY(baseA);
    pts[s+2]=rotY(elb);pts[s+4]=rotY(wri);
  }
  const headYaw=(yawDeg+headExtraYaw)*Math.PI/180;
  const hcy=Math.cos(headYaw),hsy=Math.sin(headYaw);
  const rotHead=({x,y,z})=>({x:x*hcy+z*hsy,y,z:-x*hsy+z*hcy});
  const headCenter=rotY({x:0,y:-.74,z:(kind==='bend'||kind==='sit_forward')?-.32:kind==='lean'?.35:0});
  const headOffsets={
    0:{x:0,y:0,z:-.09},
    1:{x:.02,y:-.03,z:-.08},2:{x:.035,y:-.03,z:-.078},3:{x:.05,y:-.03,z:-.074},
    4:{x:-.02,y:-.03,z:-.08},5:{x:-.035,y:-.03,z:-.078},6:{x:-.05,y:-.03,z:-.074},
    7:{x:.075,y:-.015,z:-.01},8:{x:-.075,y:-.015,z:-.01},
    9:{x:.025,y:.035,z:-.075},10:{x:-.025,y:.035,z:-.075}
  };
  for(let i=0;i<=10;i++){
    const o=rotHead(headOffsets[i]);
    pts[i]={x:headCenter.x+o.x,y:headCenter.y+o.y,z:headCenter.z+o.z};
  }
  for(const [hand,wrist] of [[17,15],[18,16],[19,15],[20,16],[21,15],[22,16]]){
    pts[hand]={...pts[wrist],y:pts[wrist].y+((kind==='oblique'||kind==='crop')&&wrist===15?-.05:.05),x:pts[wrist].x+(hand%2?.025:-.025)};
  }
  for(const [foot,ankle,dz] of [[29,27,.03],[30,28,.03],[31,27,-.14],[32,28,-.14]]){
    const rf=rotY({x:0,y:.04,z:dz});
    pts[foot]={x:pts[ankle].x+rf.x,y:pts[ankle].y+rf.y,z:pts[ankle].z+rf.z};
  }
  if(kind==='lie')for(const p of pts){const y=p.y;p.y=.12;p.z=y;}

  const baseScale=185;
  const cx=320+offsetX;
  const cyPx=kind==='crop'?465:floorSit?345:seated?265:215;
  const all=pts.map((p,i)=>{
    const zCam=Math.max(.6,2.8+offsetZ+p.z);
    const x=cx+p.x*baseScale*(2.8/zCam),y=cyPx+p.y*baseScale*(2.8/zCam);
    let score=.96;
    if(kind==='occluded'&&i>=25)score=.10;
    if(kind==='back'&&i<=6&&i!==7&&i!==8)score=.15;
    if(kind==='side'&&[4,5,6,8].includes(i))score=.18;
    const inFrame=x>=0&&x<=640&&y>=0&&y<=480;
    return{x,y,inFrame,score:inFrame?score:.08,local3D:p};
  });
  const map=[0,2,5,7,8,11,12,13,14,15,16,23,24,25,26,27,28];
  const keypoints=map.map(i=>all[i]);
  const rawBbox=C.bboxFromPose(keypoints);
  const bbox=C.expandedPersonBox(keypoints,all,null,{width:640,height:480})||rawBbox;
  return {class:'person',score:.97,keypoints,landmarks33:all,has3D:true,engine:'demo',rawBbox,bbox};
}

function buildDemoRoom(demoPeople,demoObjs,roomOpts={}){
  const W=96,H=72,depths=new Float32Array(W*H),relative=new Float32Array(W*H),semMap=new Uint16Array(W*H);
  const semLabels=['Không rõ','wall','floor','ceiling','person'];
  const f=640/(2*Math.tan(60*Math.PI/360)),camH=roomOpts.camH??(+$('camera-height').value/100);
  const backZ=roomOpts.backZ||3.8,leftX=roomOpts.leftX||-2.4,rightX=roomOpts.rightX||2.4,ceilH=roomOpts.ceilH||2.75;
  for(let y=0;y<H;y++){
    for(let x=0;x<W;x++){
      const u=(x/(W-1))*640,v=(y/(H-1))*480;
      const rx=(u-320)/f,ry=-(v-240)/f;
      let bestT=backZ,semId=1;
      if(roomOpts.corner&&rx<-.02){const tCorner=Math.min(backZ,(-1.65)/rx);if(tCorner>0&&tCorner<bestT){bestT=tCorner;semId=1;}}
      if(ry<-1e-3){const tFloor=-camH/ry;if(tFloor>0&&tFloor<bestT){bestT=tFloor;semId=2;}}
      if(ry>1e-3){const tCeil=(ceilH-camH)/ry;if(tCeil>0&&tCeil<bestT){bestT=tCeil;semId=3;}}
      if(!roomOpts.corner&&rx<-1e-3){const tLeft=leftX/rx;if(tLeft>0&&tLeft<bestT){bestT=tLeft;semId=1;}}
      if(rx>1e-3){const tRight=rightX/rx;if(tRight>0&&tRight<bestT){bestT=tRight;semId=1;}}
      for(const o of demoObjs||[]){
        const b=o.bbox;
        if(o.demoDepth&&u>=b[0]&&u<=b[0]+b[2]&&v>=b[1]&&v<=b[1]+b[3])bestT=Math.min(bestT,o.demoDepth);
      }
      for(const p of demoPeople){
        const b=p.bbox;
        if(u>=b[0]+b[2]*.15&&u<=b[0]+b[2]*.85&&v>=b[1]+b[3]*.06&&v<=b[1]+b[3]*.96){
          bestT=Math.min(bestT,p.demoDepth||2.6);
          semId=4;
        }
      }
      depths[y*W+x]=Math.max(.55,bestT);
      relative[y*W+x]=clamp((1/depths[y*W+x]-1/(backZ+.4))/(1/.7-1/(backZ+.4)),0,1);
      semMap[y*W+x]=semId;
    }
  }
  const field={width:W,height:H,relative,depths,near:.7,far:backZ+.2,metric:true};
  const sem={width:W,height:H,map:semMap,labels:semLabels,areas:[{label:'wall',ratio:.58},{label:'floor',ratio:.24},{label:'ceiling',ratio:.10}]};
  const rgba=new Uint8ClampedArray(640*480*4);
  const cloud=C.buildCloud(field,rgba,640,480,cfg(),120);
  for(let i=0;i<cloud.count;i++)cloud.colors.set([.40,.50,.56],i*3);
  Reconstruction.sceneGeometry(cloud,sem,null,{...cfg(),inferRoomPlanes:true,completeRoom:$('predicted').checked});
  return {field,cloud,sem};
}

function demo(){
  stop();mode='demo';activeSampleId=null;updateSampleCards();sourceW=640;sourceH=480;
  const kind=$('demo-posture').value;
  const now=performance.now();
  let pList=[],demoObjs=[],roomOpts={};
  if(kind==='high_angle_cctv'){
    $('camera-height').value='220';$('camera-height-value').textContent='2.20 m';
    roomOpts={camH:2.20,backZ:4.5,leftX:-2.65,rightX:2.65,ceilH:2.95};
    const p1=demoPose('sit_forward',-175,-.35,-30);p1.demoDepth=2.55;
    const p2=demoPose('sit',-20,.55,15);p2.demoDepth=3.45;
    const p3=demoPose('lean',145,.25,38);p3.demoDepth=3.15;
    const p4=demoPose('stand',195,-.45,-55);p4.demoDepth=2.45;
    pList=[p1,p2,p3,p4];
    demoObjs=[
      {class:'chair',score:.95,bbox:[95,250,95,140],demoDepth:2.60},
      {class:'dining table',score:.93,bbox:[28,280,150,105],demoDepth:2.30},
      {class:'laptop',score:.92,bbox:[65,245,58,36],demoDepth:2.30},
      {class:'chair',score:.94,bbox:[255,250,90,130],demoDepth:3.50},
      {class:'couch',score:.93,bbox:[405,245,130,130],demoDepth:3.20}
    ];
  }else{
    if(+$('camera-height').value>200){$('camera-height').value='130';$('camera-height-value').textContent='1.30 m';}
    if(kind==='room_group'){
      const p1=demoPose('sit_forward',-175,-.3,-22);p1.demoDepth=2.5;
      const p2=demoPose('lean',-45,.15,12);p2.demoDepth=2.9;
      const p3=demoPose('sit_floor',75,-.2,18);p3.demoDepth=2.6;
      const p4=demoPose('stand',190,.35,-25);p4.demoDepth=3.1;
      pList=[p1,p2,p3,p4];
      demoObjs=[
        {class:'chair',score:.95,bbox:[95,240,100,150],demoDepth:2.55},
        {class:'dining table',score:.93,bbox:[28,275,155,115],demoDepth:2.25},
        {class:'laptop',score:.92,bbox:[62,235,64,40],demoDepth:2.25},
        {class:'couch',score:.94,bbox:[210,235,135,140],demoDepth:2.95}
      ];
    }else if(kind==='meeting_table'){
      roomOpts={backZ:4.2,leftX:-2.6,rightX:2.6};
      const p1=demoPose('sit_forward',-190,-.25,-84);p1.demoDepth=2.55;
      const p2=demoPose('sit_forward',-65,.30,-10);p2.demoDepth=3.10;
      const p3=demoPose('sit_cross',70,.30,14);p3.demoDepth=3.10;
      const p4=demoPose('sit',190,-.25,84);p4.demoDepth=2.55;
      pList=[p1,p2,p3,p4];
      demoObjs=[
        {class:'chair',score:.95,bbox:[80,245,95,145],demoDepth:2.60},
        {class:'chair',score:.94,bbox:[208,242,92,138],demoDepth:3.18},
        {class:'chair',score:.94,bbox:[345,242,92,138],demoDepth:3.18},
        {class:'chair',score:.95,bbox:[462,245,95,145],demoDepth:2.60},
        {class:'dining table',score:.96,bbox:[165,275,310,115],demoDepth:2.72},
        {class:'laptop',score:.92,bbox:[225,235,66,38],demoDepth:2.75},
        {class:'laptop',score:.91,bbox:[360,235,66,38],demoDepth:2.75}
      ];
    }else if(kind==='classroom_rows'){
      roomOpts={backZ:4.6,leftX:-2.7,rightX:2.7};
      const p1=demoPose('sit_forward',-175,-.50,-14);p1.demoDepth=2.25;
      const p2=demoPose('sit_forward',-45,-.45,-8);p2.demoDepth=2.30;
      const p3=demoPose('sit',-130,.50,-10);p3.demoDepth=3.25;
      const p4=demoPose('sit',15,.55,10);p4.demoDepth=3.30;
      const p5=demoPose('stand',195,.35,62);p5.demoDepth=3.10;
      pList=[p1,p2,p3,p4,p5];
      demoObjs=[
        {class:'chair',score:.94,bbox:[95,245,92,145],demoDepth:2.32},
        {class:'dining table',score:.93,bbox:[65,278,135,112],demoDepth:2.08},
        {class:'chair',score:.94,bbox:[230,245,92,145],demoDepth:2.36},
        {class:'dining table',score:.93,bbox:[205,278,135,112],demoDepth:2.12},
        {class:'chair',score:.91,bbox:[148,242,84,128],demoDepth:3.32},
        {class:'chair',score:.91,bbox:[292,242,84,128],demoDepth:3.36},
        {class:'laptop',score:.90,bbox:[95,240,60,36],demoDepth:2.08},
        {class:'laptop',score:.90,bbox:[240,240,60,36],demoDepth:2.12}
      ];
    }else if(kind==='corner_camera'){
      roomOpts={corner:true,backZ:4.2,leftX:-1.95,rightX:2.55};
      const p1=demoPose('back',-155,-.20,176);p1.demoDepth=2.55;
      const p2=demoPose('sit_cross',5,.10,44);p2.demoDepth=2.85;
      const p3=demoPose('sit_forward',165,.20,-68);p3.demoDepth=3.00;
      pList=[p1,p2,p3];
      demoObjs=[
        {class:'chair',score:.95,bbox:[270,242,110,148],demoDepth:2.90},
        {class:'chair',score:.94,bbox:[435,245,98,145],demoDepth:3.05},
        {class:'dining table',score:.93,bbox:[468,272,145,115],demoDepth:2.78},
        {class:'laptop',score:.91,bbox:[495,232,64,38],demoDepth:2.78}
      ];
    }else if(kind==='multi'){
      const p1=demoPose('oblique',-115,-.2);p1.demoDepth=2.4;
      const p2=demoPose('sit_cross',115,.25);p2.demoDepth=2.8;
      pList=[p1,p2];
      demoObjs=[
        {class:'chair',score:.94,bbox:[380,240,115,155],demoDepth:2.85},
        {class:'dining table',score:.93,bbox:[20,265,155,115],demoDepth:2.35},
        {class:'laptop',score:.91,bbox:[55,222,74,42],demoDepth:2.35}
      ];
    }else{
      const p1=demoPose(kind,0,kind==='crop'?-1.55:0);
      p1.demoDepth=kind==='crop'?1.15:2.5;
      pList=[p1];
      const seatedUnder=['sit','lean','sit_forward','sit_cross','occluded'].includes(kind);
      demoObjs=kind==='crop'
        ?[{class:'laptop',score:.92,bbox:[430,360,160,105],demoDepth:1.05},{class:'cup',score:.89,bbox:[95,390,52,72],demoDepth:1.05}]
        :[
          ...(kind==='sit_floor'?[]:[{class:'chair',score:.95,bbox:seatedUnder?[265,245,115,155]:[145,245,98,145],demoDepth:2.55}]),
          {class:'dining table',score:.93,bbox:kind==='sit_forward'?[250,275,190,115]:[425,250,175,115],demoDepth:kind==='sit_forward'?2.2:2.65},
          {class:'laptop',score:.91,bbox:kind==='sit_forward'?[300,235,80,42]:[455,206,80,42],demoDepth:kind==='sit_forward'?2.2:2.65},
          {class:'bottle',score:.88,bbox:[552,202,20,48],demoDepth:2.65}
        ];
    }
  }
  people.update(pList,now,{still:true});
  things.update(demoObjs,now,{still:true});

  const demoScene=buildDemoRoom(pList,demoObjs,roomOpts);
  depthField=demoScene.field;
  depthCloud=demoScene.cloud;
  semanticResult=demoScene.sem;
  rebuildVolumeRoom(cfg(),null,demoObjs.map(o=>C.lift(o,cfg(),groundOffset,depthField)));
  snapshotTime=new Date().toISOString();
  renderer?.setDepthScene(depthCloud);
  $('export-ply').disabled=false;
  $('latency').textContent='Cảnh mẫu 3D (không chạy AI)';
  $('pose-ms').textContent='—';$('object-ms').textContent='—';$('pose-rate').textContent='—';
  $('engine').textContent=`Mô phỏng ${pList.length} người · Dáng ngồi + Phòng 3D`;
  activeSource();
  status(`● Cảnh mẫu · ${pList.length} người · ${$('demo-posture').selectedOptions[0]?.text||'kiểm tra phòng 3D'}`);
  refresh(true);
}
$('demo').onclick=demo;$('demo-posture').onchange=demo;$('stop').onclick=demo;

function updateList(force){
  if(!force&&performance.now()-lastList<220)return;
  lastList=performance.now();
  const displayedPeople=items.filter(x=>x.class==='person');
  const held=displayedPeople.filter(p=>p.stale||p.predicting).length;
  const observed=replayActive?twinStore.history[replayIndex]?.observation:twinStore.observation;
  const unplaced=observedMode()==='volume'?volumePeople.unplaced.length:0;
  $('people-count').textContent=observed?.occupancyAvailable===false&&!(observedMode()==='volume'&&volumePeople.detectedBoxes!=null)?'—':String(displayedPeople.length-held+unplaced);
  $('held-count').textContent=held?`Giữ dấu ${held}`:'';
  const ids=new Set(items.map(o=>o.id));
  for(const row of [...$('object-list').children])if(!ids.has(row.dataset.id))row.remove();
  for(const o of items){
    let row=[...$('object-list').children].find(e=>e.dataset.id===o.id);
    if(!row){
      row=document.createElement('button');row.className='object-row';row.dataset.id=o.id;
      row.innerHTML='<span class="object-icon"></span><span class="object-name"><b></b><small></small></span><span class="score"></span>';
      row.onclick=()=>{selection=o.id;refresh(true);};
      $('object-list').append(row);
    }
    row.classList.toggle('active',o.id===selection);
    row.classList.toggle('stale',o.stale);
    row.querySelector('.object-icon').textContent=o.class==='person'?'♙':'◇';
    row.querySelector('.object-icon').classList.toggle('other',o.class!=='person');
    const nameEl=row.querySelector('.object-name b');
    nameEl.textContent=`${o.name} ${o.id}`;
    const swHex=o.sampledHex||o.sampledPalette?.topHex;
    if(swHex){
      const sw=document.createElement('i');sw.className='swatch';sw.style.background=swHex;sw.title='Màu lấy mẫu từ ảnh/camera: '+swHex;
      nameEl.append(sw);
    }
    const subText=o.class==='person'
      ?`${o.posture?.label||'Chưa rõ'}${o.placement?' · '+o.placement:''}`
      :(o.inferredSeat?'Ghế suy từ dáng ngồi':o.inferredTable?'Bàn suy đỡ vật thể':o.unknownObject?'Khối 3D từ độ sâu':o.semanticSource?'Nội thất ngữ nghĩa':'Vật thể')+(o.placement?' · '+o.placement:'')+(o.tile?' · quét vùng':'');
    const lastSeen=o.persisted&&Number.isFinite(o.lastObservedAtMs)
      ?` · thấy cách đây ${(Math.max(0,(replayActive?twinStore.history[replayIndex]?.t:performance.now())-o.lastObservedAtMs)/1000).toFixed(1)} s`:'';
    row.querySelector('small').textContent=o.volumeEntity?(o.class==='person'?(o.seatId?'Ngồi · '+o.seatId:o.support==='standing'?'Đứng trên sàn':'Phần thân thấy được · chưa rõ điểm tựa'):(o.deskId?'Thuộc bàn '+o.deskId:'Mô hình thể tích')):o.roomAnchor?o.depthMethod:subText+lastSeen+(o.predicting?' · dự đoán động học':o.stale?' · tạm mất dấu':'');
    row.querySelector('.score').textContent=o.volumeEntity&&o.class!=='person'?'3D':Math.round((o.score||0)*100)+'%';
  }
  $('empty-objects').hidden=items.length>0;

  const o=items.find(x=>x.id===selection);
  if($('details').contains(document.activeElement)&&!force)return;
  $('details').replaceChildren();
  if(o?.volumeEntity){
    renderVolumeDetails(o);updateAnalysis();return;
  }
  if(o){
    const h=document.createElement('b');
    h.textContent=`${o.name} ${o.id} · ${o.posture?.label||(o.inferredSeat?'Ghế hỗ trợ suy luận':o.inferredTable?'Bàn ước lượng suy luận':o.unknownObject?'Khối vật 3D nội suy từ độ sâu':o.semanticSource?'Khối nội thất ngữ nghĩa':'Mô hình vật thể 3D')}`;
    const p=document.createElement('p');
    p.textContent=o.posture
      ?o.posture.reason+(o.posture.angles?.length?' Góc gối: '+o.posture.angles.join('° / ')+'°.':'')
      :o.roomAnchor?'Vị trí lấy từ vùng ảnh lặp lại ở cùng chỗ qua nhiều thời điểm.':'Định vị 3D từ chiều sâu tiền cảnh, bám mặt sàn phòng.';
    const stats=document.createElement('p');
    stats.textContent=`Vị trí phòng: ${o.placement||'tọa độ tương đối'} · X ${o.x.toFixed(2)} · Y ${o.y.toFixed(2)} · Z ${o.z.toFixed(2)} (${o.w.toFixed(2)}×${o.h.toFixed(2)}×${o.d.toFixed(2)}). ${o.depthMethod||''}.`;
    $('details').append(h,p,stats);

    if(o.sampledPalette||o.sampledHex){
      const sp=document.createElement('p');
      sp.textContent='Màu lấy mẫu thực tế: ';
      const addSw=(lbl,hex)=>{
        if(!hex)return;
        const s=document.createElement('i');s.className='swatch';s.style.background=hex;s.style.margin='0 4px 0 6px';
        sp.append(s,document.createTextNode(`${lbl} (${hex})`));
      };
      if(o.sampledPalette){
        addSw('Áo',o.sampledPalette.topHex);
        addSw('Quần',o.sampledPalette.bottomHex);
        addSw('Tóc',o.sampledPalette.hairHex);
      }else{
        addSw('Bề mặt',o.sampledHex);
      }
      $('details').append(sp);
    }

    const myLinks=lastSceneGraph.edges.filter(e=>e.from===o.id||e.to===o.id);
    if(myLinks.length){
      const wrap=document.createElement('div');wrap.className='link-chips';
      for(const e of myLinks){
        const chip=document.createElement('span');chip.className='link-chip '+(e.kind||'');
        const otherId=e.from===o.id?e.to:e.from;
        const otherObj=items.find(x=>x.id===otherId);
        const otherName=otherObj?`${otherObj.name} ${otherObj.id}`:otherId.replace('ROOM:','');
        chip.textContent=e.from===o.id?`${e.label} → ${otherName}`:`${otherName} → ${e.label}`;
        wrap.append(chip);
      }
      $('details').append(wrap);
    }

    if(o.viewpoint||o.class==='person'){
      const vp=o.viewpoint;
      const styleText=o.posture?.support==='sitting'
        ?[o.posture.style?.trunk,o.posture.style?.legs,o.posture.style?.seat==='floor'?'ngồi bệt sàn':o.seatedOn?'trên '+o.seatedOn:''].filter(Boolean).join(' · ')||'ngồi cơ bản'
        :'—';
      const grid=document.createElement('div');grid.className='pose-grid';
      const cells=[
        ['Dáng ngồi / Tựa',styleText],
        ['Vị trí trong phòng',o.placement||'—'],
        ['Góc nhìn cơ thể',vp?`${vp.facing} (${vp.bodyYaw}°)`:'Ước lượng theo hộp'],
        ['Hướng đầu 3D',vp?vp.headLabel:'—'],
        ['Khung quan sát',vp?vp.framing:'Hộp người'],
        ['Động học / Cử chỉ',vp?(vp.gestures[0]||vp.motionState):'—'],
        ['Trạng thái Twin',o.predicting?'Dự đoán bù khuất':o.stale?'Tạm giữ':'Trực tiếp (1€ Filter)'],
        ['Nguồn khớp',!o.keypoints?'Chưa có khớp':o.proxy?'Khung thay thế theo hộp':o.has3D?'GHUM 3D':'MoveNet 2D']
      ];
      for(const [lbl,val] of cells){
        const cell=document.createElement('div'),sm=document.createElement('small'),bEl=document.createElement('b');
        sm.textContent=lbl;bEl.textContent=val;cell.append(sm,bEl);grid.append(cell);
      }
      $('details').append(grid);
    }
    if(o.surface){
      const meshNote=document.createElement('p');
      meshNote.textContent=`Lưới 3D: ${o.surface.vertices} đỉnh · ${o.surface.silhouette?'khối đường viền cận cảnh':o.bodyShape?'bề rộng cơ thể BodyPix + hướng 3D':'giải phẫu đa góc nhìn 3D'}.`;
      $('details').append(meshNote);
    }
    if(o.validation){
      const warning=document.createElement('p');warning.className='warning';
      warning.textContent='Bộ khớp 3D chồng lấn nhiều người; đã chuyển sang khớp tách riêng từng người.';
      $('details').append(warning);
    }
    if(o.occlusion){
      const note=document.createElement('p');note.className='warning';
      note.textContent=o.occlusion.description;$('details').append(note);
    }
    if(o.class!=='person'&&!depthField){
      const label=document.createElement('label');label.textContent='Chiều cao vật đã biết (m) ';
      const input=document.createElement('input');input.type='number';input.min='.03';input.max='5';input.step='.01';
      input.value=String(o.heightOverride||C.HEIGHTS[o.class]||.5);
      input.onchange=()=>{
        const v=Number(input.value);if(!Number.isFinite(v)||v<.03||v>5)return;
        const track=things.tracks.find(t=>t.id===o.id);if(track)track.heightOverride=v;refresh(true);
      };
      label.append(input);$('details').append(label);
    }
  }else{
    $('details').textContent='Chọn người hoặc vật thể để xem góc nhìn 360°, hướng đầu, cử chỉ tay, tư thế và tọa độ 3D.';
  }
  updateAnalysis();
}

function renderVolumeDetails(o){
  const host=$('details'),add=(tag,value)=>{const el=document.createElement(tag);el.textContent=value;host.append(el);return el;};
  add('b',o.name+' · '+o.id);
  add('p',`Rộng × cao × sâu: ${o.size.map(v=>v.toFixed(2)).join(' × ')} đv. Tâm vật: (${o.center.map(v=>v.toFixed(2)).join(', ')}).`);
  if(Number.isFinite(o.depth))add('p',`Độ sâu theo trục camera: ${o.depth.toFixed(2)} đv.`);
  if(o.seatId||o.deskId)add('p',[o.seatId&&'Ghế '+o.seatId,o.deskId&&'Bàn '+o.deskId].filter(Boolean).join(' · '));
  if(o.class==='person'){
    add('p',o.support==='unknown'?'Phần cơ thể nhìn thấy được định vị bằng độ sâu trong vùng người. Chưa thấy đủ để xác định điểm tựa.':o.seatId?'Thân người ước lượng theo vị trí ghế và vùng người trong ảnh. Các chi khuất dùng tư thế ngồi.':
      'Tư thế đứng dùng sàn và các khớp nhìn thấy hoặc tỉ lệ cơ thể ước lượng.');
    add('p',o.headingEvidence==='workstation'?'Hướng thân giả định theo vị trí trạm máy.':
      o.headingEvidence==='pose'?'Hướng thân ước lượng từ các khớp quan sát.':'Chưa xác định hướng thân từ khung hình này.');
  }else if(o.evidence)add('p',o.evidence);
  const ref=items.find(item=>item.id===volumeMeasurements);
  if(ref&&ref.id!==o.id)add('p',`Khoảng cách tâm ${ref.id} ↔ ${o.id}: ${Math.hypot(...o.center.map((v,i)=>v-ref.center[i])).toFixed(2)} đv.`);
  if(ref?.id===o.id)add('p','Chọn vật khác trong cảnh hoặc danh sách để đo khoảng cách giữa hai tâm.');
  const button=add('button',ref?.id===o.id?'Bỏ mốc đo':'Đo từ vật này');
  button.type='button';button.onclick=()=>{volumeMeasurements=ref?.id===o.id?null:o.id;refresh(true);};
}

function refresh(force=false){
  lastSceneUpdateAt=performance.now();
  if(liveSceneBusy)return;
  const now=performance.now();

  // If user is scrubbing the 20s Time-Machine Replay slider, render buffered historical state!
  if(replayActive&&twinStore.history.length){
    $('floor-plan-metric').hidden=true;
    if(surveyModel)$('floor-readings').textContent='Tạm dừng bản đồ sàn khi tua lại.';
    const idx=clamp(replayIndex,0,twinStore.history.length-1);
    const snapFrame=twinStore.history[idx];
    items=snapFrame.items;
    if(snapFrame.volumePeople)volumePeople=snapFrame.volumePeople;
    lastSceneGraph={nodes:[],edges:snapFrame.edges||[]};
    const config=cfg();
    renderer?.update(items,{
      selected:selection,
      wire:$('wire').checked,
      grid:$('grid').checked,
      background:false,
      config:{...config,groundOffset},
      predicted:$('predicted').checked,
      models:$('models').checked,
      depthMode:observedMode(),
      volumeRoom:snapFrame.volumeRoom,volumePeople:snapFrame.volumePeople,
      isolate:$('isolate').checked,
      labels:$('toggle-labels')?.checked!==false,
      sampledColors:$('toggle-sampled-color')?.checked!==false,
      hdTexture:$('toggle-hd-texture')?.checked!==false,
      semanticColor:!!$('semantic-color')?.checked,
      showLinks:$('toggle-links')?.checked!==false,
      links:lastSceneGraph.edges,
      skeleton3d:!!$('toggle-skeleton3d')?.checked,
      roomShell:$('toggle-room')?.checked!==false,
      occludedFill:$('toggle-occluded')?.checked!==false,
      liveInterpolate:false
    });
    updateList(force);
    drawOverlay();
    drawFloorplan();
    renderTwinTelemetry(force);
    return;
  }

  const isLiveCam=mode==='camera'&&!frozen&&!liveDepth;
  if(isLiveCam){
    people.expire(now);
    things.expire(now);
    sampleLiveVideoFrame(now);
  }
  if(observedMode()==='volume'){
    refreshVolume(now,force);return;
  }

  if(foregroundStamp&&isLiveCam){
    const current=sampleSourceFrame(getLiveFeedSource(),now);
    const stale=cameraKind==='videofile'&&current?.mediaTimeS!=null&&foregroundStamp.mediaTimeS!=null
      ?Math.abs(current.mediaTimeS-foregroundStamp.mediaTimeS)>2.5
      :now-foregroundStamp.observedAtMs>Math.max(2500,things.ttl);
    if(stale){if(depthCloud)depthCloud.foreground=null;renderer?.setObservedPeople(null);foregroundStamp=null;}
  }
  const config=cfg();
  if(mode!=='demo')$('scene-type').textContent=sceneDescription();

  const ps=waitingForRoom()?[]:C.dedupePeople(people.tracks.filter(t=>t.score>=.20));
  const userThresh=+$('threshold').value/100;
  const objThresh=(mode==='image'||frozen)?Math.min(userThresh,.30):userThresh;
  const detFiltered=waitingForRoom()?[]:C.filterObjects(things.tracks,objThresh);
  const detObjects=detFiltered.filter(t=>t.class!=='person');
  const association=C.associatePersonDetections(ps,C.dedupePeople(detFiltered.filter(t=>t.class==='person')));
  const allPeopleTracks=[...ps,...association.extra];

  const gEst=C.estimateGround(ps,detObjects,config,depthField);
  lastGroundInfo=gEst;
  if(depthCloud?.roomShell&&Number.isFinite(depthCloud.groundOffset)){
    groundOffset=depthCloud.groundOffset;
  }else if(gEst){
    groundOffset=mode==='camera'&&!frozen?groundOffset*.85+gEst.g*.15:gEst.g;
  }

  const objRows=[...detObjects];
  if(semanticResult&&depthField&&mode!=='demo'){
    const semObjs=Reconstruction.extractSemanticObjects(semanticResult,depthField,[...allPeopleTracks,...objRows],{...config,groundOffset});
    objRows.push(...semObjs);
  }

  const liftRoom=depthCloud?.roomShell||null;
  const liftCfg={...config,groundOffset,liveDynamic:isLiveCam,roomShell:liftRoom};
  const liftedObjs=objRows.map(t=>{
    const o=C.lift(t,liftCfg,groundOffset,depthField);
    return{
      ...o,
      name:names[o.class]||o.class,
      stale:mode==='camera'&&!frozen&&(t.missed||now-t.seen>2400)
    };
  });

  const layoutCfg={...liftCfg,observedLayout:mode!=='demo'};
  const map=twinStore.staticMap;
  const furniture=liftedObjs.filter(o=>map.accepts(o));
  const grounded=Reconstruction.placeInRoom(furniture,layoutCfg,liftRoom);
  const mapping=isLiveCam&&twinStore.roomLocked;
  if(mapping)map.ingest(grounded,now);
  const recorded=depthCloud?.roomAnchors||[];
  const matched=o=>recorded.some(a=>(a.class===o.class||a.class==='computer'&&['laptop','tv','screen'].includes(o.class))&&C.iou(a.bbox,o.bbox)>.42);
  const estimated=mapping?map.getPersistedMissing([],now):grounded.map(o=>({...o,layoutPlaced:true}));
  const fixed=[...recorded,...estimated.filter(o=>!matched(o))];
  const sceneObjects=[...fixed,...liftedObjs.filter(o=>!map.accepts(o)&&!matched(o))];
  const floorReliable=Boolean(gEst?.reliable||depthCloud?.roomShell?.confirmed?.floor);
  const staleMs=Math.max(980,poseLatency*2.6+200);
  const liftedPeople=allPeopleTracks.map(t=>{
    let o=C.lift(t,liftCfg,groundOffset,isLiveCam?null:depthField);
    o.name=names.person;
    o.predicting=Boolean(t.predicting);
    o.stale=mode==='camera'&&!frozen&&!t.predicting&&(t.missed||now-t.seen>staleMs);
    const confirmation=association.matches.get(t);
    if((o.stale||o.predicting)&&confirmation&&!confirmation.missed&&now-confirmation.seen<650){
      o.poseHeld=true;
      o.stale=false;o.predicting=false;
    }
    if(!o.keypoints){
      const nearSeat=C.findSeat(o,sceneObjects);
      const aspect=o.bbox[3]/Math.max(1,o.bbox[2]);
      const seatedProxy=Boolean(nearSeat)||(aspect<1.55&&o.bbox[1]+o.bbox[3]<config.height-8);
      o=Reconstruction.proxySkeleton(o,liftCfg,seatedProxy);
      o.name=names.person;
      o.stale=mode==='camera'&&!frozen&&(t.missed||now-t.seen>staleMs);
      return o;
    }
    o.posture=C.contextualPosture(o,{
      objects:sceneObjects,
      floorReliable,
      headY:o.points?.[0]?.world?.[1],
      humanHeight:config.humanHeight
    });
    o.occlusion=o.keypoints?C.analyzeOcclusion(o,liftedObjs):null;
    return o;
  });

  items=Reconstruction.placeInRoom(
    [...liftedPeople,...sceneObjects],
    {...layoutCfg,depthField:isLiveCam?null:depthField},
    liftRoom
  );
  const dMode=$('depth-mode')?.value||'architectural';
  const skipRawUnknown=dMode==='observed'||Boolean(depthCloud?.roomShell&&(dMode==='architectural'||dMode==='hybrid'||(dMode==='surface'&&$('toggle-hd-texture')?.checked!==false&&$('toggle-sampled-color')?.checked!==false&&!$('semantic-color')?.checked)));
  if(depthCloud?.roomShell&&mode!=='demo'&&!skipRawUnknown){
    const unknownObjs=Reconstruction.extractUnknownDepthObjects(depthCloud,semanticResult,items,depthCloud.roomShell,{...config,groundOffset});
    if(unknownObjs.length)items=[...items,...unknownObjs];
  }
  // Contact-Aware 3D Grounding stabilizes seated cushion & standing foot anchors strictly inside locked room
  if(isLiveCam){
    twinStore.contact.stabilize(items,now,true,depthCloud?.roomShell?.bounds||null);
  }
  if(surveyModel&&Math.abs(sourceW/sourceH-surveyAspect)<=surveyAspect*.015){
    for(const o of items){
      if(o.class==='person')anchorStandingPerson(o,surveyModel,surveyModel.cameraFrame,
        {...config,groundOffset},depthCloud?.roomShell?.camPitch||0);
    }
  }
  updateFloorReadings();

  const imgData=getSnapshotImageData();
  const useSampledColors=$('toggle-sampled-color')?.checked!==false;
  if(imgData){
    Reconstruction.sampleVisualAppearance(items,imgData,bodyMask,{...config,groundOffset});
  }
  if(mode==='camera'){
    twinStore.mergeAppearance(items);
  }

  for(const o of items){
    if(o.class!=='person'||observedMode()==='observed')continue;
    if(o.bodyShape&&mode==='camera'&&!frozen&&Date.now()-o.bodyShape.time>Math.max(12000,bodyLatency*4))o.bodyShape=null;
    const matched=!o.proxy&&bodyMask&&bodyMaskPoses.some(p=>{
      const b=C.expandedPersonBox(p.keypoints,p.landmarks33,null,config)||C.bboxFromPose(p.keypoints);
      return b&&o.bbox&&(C.iou(b,o.bbox)>.38||C.overlapFraction(b,o.bbox)>.55);
    });
    const maskFresh=(mode!=='camera'||frozen||liveDepth||liveSceneBusy||now-bodyMaskAt<Math.max(6000,bodyLatency*3));
    o.surface=Reconstruction.humanMesh(o,{
      ...config,groundOffset,
      floorY:depthCloud?.roomShell?.bounds?.floorY??0,
      sampledColors:useSampledColors,
      imageData:imgData,
      bodyMask:matched&&maskFresh?bodyMask:null,
      otherFaces:items.filter(p=>p.id!==o.id&&p.class==='person'&&C.valid(p.keypoints?.[0],.42)).map(p=>p.keypoints[0])
    });
  }

  lastSceneGraph=C.buildSceneGraph(items,depthCloud?.roomShell||null);

  twinStore.updateFrame(items,lastSceneGraph,now,{
    live:isLiveCam&&Boolean(lastPoseSourceFrame!=null||lastObjectFrame),
    observation:isLiveCam?poseObservation(now):null,
    poseMs:poseLatency,
    poseRate:poseRateNum
  });

  if(!items.some(o=>o.id===selection))selection=items[0]?.id||null;
  renderer?.update(items,{
    selected:selection,
    wire:$('wire').checked,
    grid:$('grid').checked,
    background:observedMode()!=='observed'&&!depthCloud&&isLiveCam,
    config:{...config,groundOffset},
    predicted:$('predicted').checked,
    models:$('models').checked,
    depthMode:observedMode(),
    isolate:$('isolate').checked,
    labels:$('toggle-labels')?.checked!==false,
    sampledColors:useSampledColors,
    hdTexture:$('toggle-hd-texture')?.checked!==false,
    semanticColor:!!$('semantic-color')?.checked,
    showLinks:$('toggle-links')?.checked!==false,
    links:lastSceneGraph.edges,
    skeleton3d:!!$('toggle-skeleton3d')?.checked,
    roomShell:$('toggle-room')?.checked!==false,
    occludedFill:$('toggle-occluded')?.checked!==false,
    liveInterpolate:mode==='camera'&&!frozen,
    onDrawn:isLiveCam?pendingPoseFrame?.onDrawn:null
  });
  updateList(force);
  drawOverlay();
  drawFloorplan();
  renderTwinTelemetry(force);
}

function poseObservation(now){
  const frame=pendingPoseFrame||lastDrawnPose;
  const source=sampleSourceFrame(getLiveFeedSource(),now);
  const inputAvailable=Boolean(source&&now-source.observedAtMs<=1500&&
    !(cameraKind==='videofile'&&$('video').paused));
  const occupancyAvailable=inputAvailable&&Boolean((frame&&now-frame.observedAtMs<=people.ttl)||
    (lastFullObjectFrame&&now-lastFullObjectFrame.observedAtMs<=things.ttl));
  return {source:cameraKind,inputAvailable,occupancyAvailable,sourceFrame:frame?.sourceFrame??null,mediaTimeS:frame?.mediaTimeS??null,
    sampledAt:frame?new Date(performance.timeOrigin+frame.observedAtMs).toISOString():null,
    ageMs:frame?Math.max(0,Math.round(now-frame.observedAtMs)):null};
}

function recordPoseDraw(frame){
  if(pendingPoseFrame!==frame||frame.session!==session||!liveStreamActive()||replayActive||liveDepth)return;
  e2eLatency=performance.now()-frame.capturedAt;
  lastDrawnPose={sourceFrame:frame.sourceFrame,observedAtMs:frame.observedAtMs,mediaTimeS:frame.mediaTimeS,
    capturedAtMs:frame.capturedAt,latencyMs:e2eLatency,volumeRegistration:frame.volumeRegistration};
  pendingPoseFrame=null;
  twinStore.profiler.pushLatency({e2eMs:e2eLatency});
  twinStore.profiler.recordFramePeople(items.filter(o=>o.class==='person'));
}

function renderTwinTelemetry(force=false){
  const now=performance.now();
  if(!force&&now-lastTelemetryUiAt<240)return;
  lastTelemetryUiAt=now;

  const badge=$('twin-state-badge');
  const obs=replayActive?twinStore.history[replayIndex]?.observation:
    mode==='camera'&&!frozen&&!liveDepth?poseObservation(now):null;
  $('metric-age').textContent=obs?.ageMs!=null?`${obs.ageMs} ms${obs.mediaTimeS==null?'':` · video ${obs.mediaTimeS.toFixed(1)} s`}`:'—';
  if(badge){
    badge.textContent=replayActive?'ĐANG TUA LẠI':mode==='camera'&&!frozen?(twinStore.roomLocked?'ĐANG BÁM NGƯỜI':'ĐANG HIỆU CHUẨN PHÒNG'):mode==='image'?'ẢNH TĨNH 3D':'SẴN SÀNG';
    if(!replayActive&&obs?.inputAvailable===false)badge.textContent='CHỜ KHUNG NGUỒN MỚI';
    else if(!replayActive&&obs?.occupancyAvailable===false)badge.textContent='CHỜ KẾT QUẢ NHẬN DIỆN';
  }
  const sum=twinStore.profiler.summary();
  const e2eEl=$('metric-e2e'),jitEl=$('metric-jitter'),roomEl=$('metric-room-lock');
  if(e2eEl){
    e2eEl.textContent=sum.e2e.n?`${sum.e2e.p50} / ${sum.e2e.p95} ms · n=${sum.e2e.n}`:'—';
  }
  if(jitEl){
    jitEl.textContent=sum.e2e.n?`${sum.idSwitches} lần nghi đổi ID`:'—';
  }
  if(roomEl){
    roomEl.removeAttribute('title');
    if(bgRoomBusy)roomEl.textContent='Đang quét ngầm…';
    else if(twinStore.roomLocked){
      const driftPct=Math.round((twinStore.drift.lastScore||0)*100);
      const room=twinStore.roomAttributes;
      const labels={floor:'sàn',ceiling:'trần',backWall:'tường sau',leftWall:'tường trái',rightWall:'tường phải'};
      const planes=Object.keys(labels).filter(k=>room?.confirmed?.[k]);
      const captured=Date.parse(room?.observedAt);
      const age=Number.isFinite(captured)?` · ảnh nền ${Math.max(0,(Date.now()-captured)/1000).toFixed(1)} s trước`:'';
      roomEl.textContent=`Đã khóa · khớp ${planes.length}/5 mặt${age}`;
      roomEl.title=`Mặt khớp với dữ liệu: ${planes.map(k=>labels[k]).join(', ')||'chưa có'}. Độ lệch nền ${driftPct}%. ${room?.inpaintedCells||0} ô được nội suy.`;
    }else if(depthCloud?.roomShell){
      roomEl.textContent='Khung phòng tĩnh';
    }else{
      roomEl.textContent='Chưa khóa';
    }
  }

  // Replay bar state
  const rBtn=$('replay-toggle'),rSlider=$('replay-slider'),rTime=$('replay-time');
  const histLen=twinStore.history.length;
  if(rBtn&&rSlider&&rTime){
    rBtn.disabled=histLen<2;
    rSlider.disabled=histLen<2;
    rBtn.classList.toggle('active',replayActive);
    rBtn.textContent=replayActive?'● Về trực tiếp':'⏪ Tua lại 20s';
    if(!replayActive){
      rSlider.max=String(Math.max(1,histLen-1));
      rSlider.value=String(Math.max(0,histLen-1));
      const spanSec=histLen>1?((twinStore.history[histLen-1].t-twinStore.history[0].t)/1000).toFixed(1):'0.0';
      rTime.textContent=histLen>1?`Trực tiếp (${spanSec}s đệm)`:'Trực tiếp (0s đệm)';
    }else{
      const idx=clamp(replayIndex,0,histLen-1);
      const age=((twinStore.history[histLen-1].t-twinStore.history[idx].t)/1000).toFixed(1);
      rTime.textContent=`-${age}s (${idx+1}/${histLen})`;
    }
  }

  // Draw dual Sparkline canvas (Pose Latency in cyan + Pose Hz in lime)
  const sp=$('twin-sparkline');
  if(sp){
    const rect=sp.getBoundingClientRect();
    const W=Math.max(220,Math.round(rect.width||460)),H=74;
    const dpr=Math.min(devicePixelRatio||1,1.5);
    if(sp.width!==Math.round(W*dpr)||sp.height!==Math.round(H*dpr)){sp.width=Math.round(W*dpr);sp.height=Math.round(H*dpr);}
    const c=sp.getContext('2d');
    c.setTransform(dpr,0,0,dpr,0,0);
    c.clearRect(0,0,W,H);
    c.strokeStyle='#1b2732';c.lineWidth=1;
    for(const y of [18,37,56]){c.beginPath();c.moveTo(0,y);c.lineTo(W,y);c.stroke();}
    const pts=twinStore.sparklines;
    if(pts.length>=2){
      const maxMs=Math.max(120,...pts.map(p=>p.poseMs));
      const maxFps=Math.max(30,...pts.map(p=>p.fps));
      // Latency area + line (cyan)
      c.beginPath();
      pts.forEach((p,i)=>{
        const x=(i/(pts.length-1))*(W-16)+8;
        const y=H-10-clamp(p.poseMs/maxMs,0,1)*(H-24);
        i?c.lineTo(x,y):c.moveTo(x,y);
      });
      c.strokeStyle='#74d9dd';c.lineWidth=1.6;c.stroke();
      // Pose FPS line (lime)
      c.beginPath();
      pts.forEach((p,i)=>{
        const x=(i/(pts.length-1))*(W-16)+8;
        const y=H-10-clamp(p.fps/maxFps,0,1)*(H-24);
        i?c.lineTo(x,y):c.moveTo(x,y);
      });
      c.strokeStyle='#c9f77a';c.lineWidth=1.5;c.stroke();
      const last=pts[pts.length-1];
      c.font='600 9px sans-serif';
      c.fillStyle='#74d9dd';c.fillText(`Suy luận: ${last.poseMs} ms`,10,13);
      c.fillStyle='#c9f77a';c.fillText(`Nhịp AI: ${last.fps.toFixed(1)} Hz · Người: ${last.people}`,122,13);
    }else{
      c.font='500 10px sans-serif';c.fillStyle='#627785';
      c.fillText('Biểu đồ chuỗi thời gian (Độ trễ ms & Nhịp AI Hz) sẽ chạy trực tiếp khi mở Camera…',12,41);
    }
  }

  // Event stream list
  const evHost=$('twin-events');
  if(evHost){
    const evs=twinStore.events;
    if(!evs.length){
      if(!evHost.querySelector('.twin-event-empty')){
        evHost.innerHTML='<div class="twin-event-empty">Bật camera để ghi nhận thời gian thực trạng thái người vào phòng, ngồi ghế, dùng laptop, vẫy tay…</div>';
      }
    }else if(evHost.dataset.topId!==String(evs[0].id)){
      evHost.dataset.topId=String(evs[0].id);
      evHost.replaceChildren();
      const labels={room:'PHÒNG',person:'NGƯỜI',posture:'TƯ THẾ',interact:'TƯƠNG TÁC',gesture:'CỬ CHỈ'};
      for(const ev of evs.slice(0,18)){
        const row=document.createElement('div');row.className='twin-event-row';
        const tm=document.createElement('time');tm.textContent=ev.time;
        const bd=document.createElement('span');bd.className='ev-badge '+ev.kind;bd.textContent=labels[ev.kind]||'TWIN';
        const tx=document.createElement('span');tx.textContent=ev.message;
        row.append(tm,bd,tx);
        evHost.append(row);
      }
    }
  }
}

function drawFloorplan(){
  const canvas=$('floorplan');if(!canvas)return;
  const rect=canvas.getBoundingClientRect();
  const W=Math.max(200,Math.round(rect.width||255)),H=Math.max(150,Math.round(rect.height||192));
  const dpr=Math.min(devicePixelRatio,1.5);
  if(canvas.width!==Math.round(W*dpr)||canvas.height!==Math.round(H*dpr)){
    canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr);
  }
  const ctx=canvas.getContext('2d');
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,W,H);

  const solid=observedMode()==='volume'?currentVolumeRoom():null;
  const b=solid?.bounds||depthCloud?.roomShell?.bounds||{leftX:-2.4,rightX:2.4,frontZ:-.15,backZ:-4.0};
  let minX=b.leftX,maxX=b.rightX,minZ=b.backZ,maxZ=Math.max(0.25,b.frontZ);
  for(const o of items){
    minX=Math.min(minX,o.x-o.w/2-.2);maxX=Math.max(maxX,o.x+o.w/2+.2);
    minZ=Math.min(minZ,o.z-o.d/2-.2);maxZ=Math.max(maxZ,o.z+o.d/2+.2);
  }
  const pad=22,spanX=Math.max(2.2,maxX-minX),spanZ=Math.max(2.2,maxZ-minZ);
  const scale=Math.min((W-pad*2)/spanX,(H-pad*2)/spanZ);
  const ox=W/2-((minX+maxX)/2)*scale,oz=H/2-((minZ+maxZ)/2)*scale;
  const toXY=(x,z)=>[ox+x*scale,oz+z*scale];

  const szEl=$('floorplan-size');
  if(szEl)szEl.textContent=`${(b.rightX-b.leftX).toFixed(1)}×${(b.frontZ-b.backZ).toFixed(1)} đv`;

  const [rx0,rz0]=toXY(b.leftX,b.backZ),[rx1,rz1]=toXY(b.rightX,b.frontZ);
  ctx.fillStyle='#131d26';
  ctx.fillRect(rx0,rz0,rx1-rx0,rz1-rz0);
  ctx.strokeStyle='#1f2e3a';ctx.lineWidth=1;
  for(let gx=Math.ceil(b.leftX);gx<=Math.floor(b.rightX);gx++){
    const [px]=toXY(gx,0);ctx.beginPath();ctx.moveTo(px,rz0);ctx.lineTo(px,rz1);ctx.stroke();
  }
  for(let gz=Math.ceil(b.backZ);gz<=Math.floor(b.frontZ);gz++){
    const [,pz]=toXY(0,gz);ctx.beginPath();ctx.moveTo(rx0,pz);ctx.lineTo(rx1,pz);ctx.stroke();
  }
  ctx.strokeStyle=twinStore.roomLocked?'#88c768':'#5d8c9e';ctx.lineWidth=1.6;
  ctx.strokeRect(rx0,rz0,rx1-rx0,rz1-rz0);

  const cam=solid?.camera,origin=cam?.position||[0,0,0],dir=cam?Math.atan2(cam.target[0]-origin[0],cam.target[2]-origin[2]):Math.PI;
  const [cx0,cz0]=toXY(origin[0],origin[2]);
  const halfFov=(cam?.horizontalFov||+$('fov').value||60)*Math.PI/360,rayLen=Math.min(1.1,(b.frontZ-b.backZ)*.32);
  const tip=a=>toXY(origin[0]+Math.sin(a)*rayLen,origin[2]+Math.cos(a)*rayLen);
  const [flx,flz]=tip(dir-halfFov),[frx,frz]=tip(dir+halfFov);
  ctx.fillStyle='rgba(201,247,122,0.08)';
  ctx.beginPath();ctx.moveTo(cx0,cz0);ctx.lineTo(flx,flz);ctx.lineTo(frx,frz);ctx.closePath();ctx.fill();
  ctx.fillStyle='#c9f77a';ctx.beginPath();ctx.arc(cx0,cz0,3.2,0,Math.PI*2);ctx.fill();
  ctx.font='600 8px sans-serif';ctx.fillStyle='#90a67c';ctx.textAlign='center';ctx.fillText('CAM',cx0,Math.min(H-4,cz0+11));

  floorplanHits=[];
  for(const o of items){
    if(o.class==='person'||solid&&o.boundary)continue;
    const [px,pz]=toXY(o.x,o.z);
    const pw=Math.max(8,o.w*scale),pd=Math.max(8,o.d*scale);
    ctx.fillStyle=o.inferredSeat?'rgba(110,168,186,0.22)':o.unknownObject?'rgba(242,183,107,0.22)':o.semanticSource?'rgba(142,197,182,0.28)':'rgba(183,161,245,0.28)';
    ctx.strokeStyle=o.id===selection?'#c9f77a':o.inferredSeat?'#6ea8ba':o.unknownObject?'#e8b26a':'#b7a1f5';
    ctx.lineWidth=o.id===selection?1.8:1;
    ctx.fillRect(px-pw/2,pz-pd/2,pw,pd);
    ctx.strokeRect(px-pw/2,pz-pd/2,pw,pd);
    ctx.font='600 8px sans-serif';ctx.fillStyle='#c8bee8';ctx.textAlign='center';
    ctx.fillText(o.id,px,pz+3);
    floorplanHits.push({id:o.id,x:px,y:pz,r:Math.max(pw,pd)/2+4});
  }

  if($('toggle-links')?.checked!==false&&lastSceneGraph.edges.length){
    const colMap={seat:'#74d9dd88',work:'#c9f77a88',use:'#ffe27a99',support:'#b7a1f588',gaze:'#ff9b6a88'};
    ctx.save();ctx.lineWidth=1.1;ctx.setLineDash([3,3]);
    for(const e of lastSceneGraph.edges){
      if(e.kind==='mount'||!e.fromPos||!e.toPos)continue;
      const [ax,az]=toXY(e.fromPos[0],e.fromPos[2]);
      const [bx,bz]=toXY(e.toPos[0],e.toPos[2]);
      ctx.strokeStyle=colMap[e.kind]||'#c9f77a88';
      ctx.beginPath();ctx.moveTo(ax,az);ctx.lineTo(bx,bz);ctx.stroke();
    }
    ctx.restore();
  }

  for(const o of items){
    if(o.class!=='person')continue;
    const [px,pz]=toXY(o.x,o.z);
    const isFloor=o.posture?.style?.seat==='floor';
    const isSit=o.support==='seated'||o.posture?.support==='sitting';
    const isStand=o.support==='standing'||o.posture?.support==='standing';
    const col=o.predicting?'#ffe27a':isFloor?'#c9f77a':isSit?'#74d9dd':isStand?'#f2b76b':'#9bb0be';
    const rad=o.id===selection?8.5:6.8;

    const yawRad=o.volumeEntity?o.yaw||0:((o.viewpoint?.bodyYaw)||0)*Math.PI/180;
    const dirX=Math.sin(yawRad),dirZ=Math.cos(yawRad);
    const ax=px+dirX*16,az=pz+dirZ*16;
    ctx.strokeStyle=col;ctx.lineWidth=1.8;
    ctx.beginPath();ctx.moveTo(px,pz);ctx.lineTo(ax,az);ctx.stroke();
    ctx.fillStyle=col;ctx.beginPath();ctx.arc(ax,az,2.2,0,Math.PI*2);ctx.fill();

    if(o.id===selection){
      ctx.strokeStyle='#c9f77a';ctx.lineWidth=1.8;
      ctx.beginPath();ctx.arc(px,pz,rad+3.2,0,Math.PI*2);ctx.stroke();
    }
    ctx.fillStyle='#101820';ctx.beginPath();ctx.arc(px,pz,rad,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle=col;ctx.lineWidth=2;ctx.beginPath();ctx.arc(px,pz,rad,0,Math.PI*2);ctx.stroke();
    ctx.font='700 8.5px sans-serif';ctx.fillStyle='#eef8fa';ctx.textAlign='center';
    ctx.fillText(o.id,px,pz+3);
    floorplanHits.push({id:o.id,x:px,y:pz,r:rad+6});
  }
}

function drawOverlay(){
  const canvas=$('overlay'),r=canvas.getBoundingClientRect();if(!r.width)return;
  const d=Math.min(devicePixelRatio,1.5);
  if(canvas.width!==Math.round(r.width*d)||canvas.height!==Math.round(r.height*d)){
    canvas.width=Math.round(r.width*d);canvas.height=Math.round(r.height*d);
  }
  const ctx=canvas.getContext('2d');
  ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,r.width,r.height);
  if(mode==='demo')return;
  const s=Math.min(r.width/sourceW,r.height/sourceH),ox=(r.width-sourceW*s)/2,oy=(r.height-sourceH*s)/2;
  const maskCurrent=mode==='image'||frozen||liveDepth||performance.now()-bodyMaskAt<1200;
  if($('mask-overlay').checked&&bodyMask&&maskCurrent&&!$('body-map').hidden){
    ctx.globalAlpha=.38;ctx.drawImage($('body-map'),ox,oy,sourceW*s,sourceH*s);ctx.globalAlpha=1;
  }
  const overlayItems=observedMode()==='volume'?[...items,...volumePeople.unplaced]:items;
  for(const o of overlayItems){
    ctx.globalAlpha=o.stale?.4:o.predicting?.75:1;
    ctx.strokeStyle=o.predicting?'#ffe27a':o.class==='person'?'#78e5e9':o.semanticSource?'#8ec5b6':'#c5acf9';
    ctx.fillStyle=ctx.strokeStyle;ctx.lineWidth=1.6;
    const box=o.surface?.visibleBox||o.bbox;
    if(!box||o.volumeEntity&&o.class!=='person')continue;
    const [x,y,w,h]=box;
    if($('boxes').checked){
      ctx.strokeRect(ox+x*s,oy+y*s,w*s,h*s);
      const vpInfo=o.viewpoint?` · ${o.viewpoint.facing} · ${o.viewpoint.headLabel}`:'';
      const stateLbl=o.reason&&!o.volumeEntity?'Chưa định vị':o.predicting?'dự đoán':o.stale?'tạm mất':(o.posture?.label||Math.round((o.score||0)*100)+'%');
      const tag=`${o.id} ${o.name} · ${stateLbl}${vpInfo}`;
      ctx.font='600 11px sans-serif';
      const tw=Math.min(r.width-8,ctx.measureText(tag).width+10);
      const tx=clamp(ox+x*s,2,r.width-tw-2),ty=Math.max(15,oy+y*s-4);
      ctx.fillStyle='#0d1720cc';ctx.fillRect(tx-2,ty-12,tw,16);
      ctx.fillStyle=ctx.strokeStyle;ctx.fillText(tag,tx+2,ty,tw-6);
    }
    const pts=o.landmarks33||o.keypoints;
    const edges=o.landmarks33?C.EDGES33:C.EDGES;
    if(pts&&$('skeleton').checked){
      for(const [i,j] of edges){
        const a=pts[i],b=pts[j];if(!C.valid(a,.38)||!C.valid(b,.38))continue;
        ctx.beginPath();ctx.moveTo(ox+a.x*s,oy+a.y*s);ctx.lineTo(ox+b.x*s,oy+b.y*s);ctx.stroke();
      }
      for(const p of pts){
        if(!C.valid(p,.38))continue;
        ctx.beginPath();ctx.arc(ox+p.x*s,oy+p.y*s,2.3,0,Math.PI*2);ctx.fill();
      }
      if(o.viewpoint&&C.valid(o.keypoints?.[0],.4)){
        const nose=o.keypoints[0],hb=o.viewpoint.headBasis;
        const lenPx=Math.max(18,w*.22)*s;
        ctx.strokeStyle='#c9f77a';ctx.lineWidth=2;
        ctx.beginPath();
        ctx.moveTo(ox+nose.x*s,oy+nose.y*s);
        ctx.lineTo(ox+nose.x*s+hb.forward[0]*lenPx,oy+nose.y*s-hb.forward[1]*lenPx);
        ctx.stroke();
      }
    }
  }
  ctx.globalAlpha=1;
}

// ---------- Decoupled Dedicated Workers (Pose Worker + Object Worker + Optional GPU Server) ----------
function ensurePoseWorker(){
  if(poseReady&&poseWorker)return Promise.resolve();
  if(poseLoading)return poseLoading;
  poseLoading=new Promise((resolve,reject)=>{
    poseWorker=new Worker('pose-worker.js');
    const current=poseWorker;
    const timer=setTimeout(()=>{
      if(poseWorker===current){current.terminate();poseWorker=null;poseLoading=null;poseReady=false;reject(new Error('Tải mô hình người quá thời gian. Kiểm tra Internet rồi thử lại.'));}
    },180000);
    abortPoseInit=()=>{clearTimeout(timer);reject(new Error('Đã đổi mô hình AI.'));};
    current.onerror=e=>{
      clearTimeout(timer);poseLoading=null;poseReady=false;reject(new Error('Luồng AI Người gặp lỗi: '+e.message));
      posePending?.reject(new Error('Luồng AI Người bị dừng.'));posePending=null;
    };
    current.onmessage=({data:m})=>{
      if(poseWorker!==current)return;
      if(m.type==='progress'){if(mode!=='demo')status('◌ '+m.phase);}
      else if(m.type==='pose-ready'){workerBackend=m.backend;$('engine').textContent=m.backend.toUpperCase()+' · Pose Twin';}
      else if(m.type==='ready'){clearTimeout(timer);abortPoseInit=null;poseReady=true;poseLoading=null;workerBackend=m.backend;resolve();}
      else if(m.type==='warning'){toast(m.message);}
      else if(m.type==='error'&&m.fatal){clearTimeout(timer);poseLoading=null;poseReady=false;current.terminate();poseWorker=null;reject(new Error(m.message));}
      else if(m.type==='result'||m.type==='error'){
        if(posePending?.id===m.requestId){
          clearTimeout(posePending.timer);const task=posePending;posePending=null;
          m.type==='result'?task.resolve(m):task.reject(new Error(m.message));
        }
      }
    };
    current.postMessage({type:'init',profile:$('quality').value,engine:$('pose-engine').value});
  });
  return poseLoading;
}

function ensureObjWorker(){
  if($('human-only').checked){objReady=true;objectReady=false;return Promise.resolve();}
  if($('use-server-ai')?.checked&&serverAvailable){objReady=true;objectReady=true;return Promise.resolve();}
  if(objReady&&objWorker)return Promise.resolve();
  if(objLoading)return objLoading;
  objLoading=new Promise((resolve)=>{
    objWorker=new Worker('object-worker.js');
    const current=objWorker;
    const timer=setTimeout(()=>{
      if(objWorker===current){current.terminate();objWorker=null;objLoading=null;objReady=true;objectReady=false;resolve();}
    },120000);
    abortObjInit=()=>{clearTimeout(timer);resolve();};
    current.onerror=()=>{
      clearTimeout(timer);objLoading=null;objReady=true;objectReady=false;
      objPending?.reject(new Error('Luồng vật thể dừng'));objPending=null;resolve();
    };
    current.onmessage=({data:m})=>{
      if(objWorker!==current)return;
      if(m.type==='progress'){if(mode!=='demo'&&!poseReady)status('◌ '+m.phase);}
      else if(m.type==='warning'){toast(m.message);}
      else if(m.type==='ready'){clearTimeout(timer);abortObjInit=null;objReady=true;objectReady=!!m.objects;objBackend=m.backend||'';objLoading=null;resolve();}
      else if(m.type==='result'||m.type==='error'){
        if(objPending?.id===m.requestId){
          clearTimeout(objPending.timer);const task=objPending;objPending=null;
          m.type==='result'?task.resolve(m):task.reject(new Error(m.message));
        }
      }
    };
    current.postMessage({type:'init',profile:$('quality').value});
  });
  return objLoading;
}

async function ensureWorkers(){
  await Promise.all([ensurePoseWorker(),ensureObjWorker()]);
}

function inferPose(bitmap,token,stillOverride=null){
  return new Promise((resolve,reject)=>{
    if(posePending){bitmap.close();reject(new Error('Pose đang xử lý'));return;}
    const id=++requestId;
    const capturedAt=performance.now();
    const timer=setTimeout(()=>{
      if(posePending?.id===id){poseWorker?.terminate();poseWorker=null;poseReady=false;poseLoading=null;posePending=null;reject(new Error('AI Người quá thời gian. Chuyển chế độ Nhanh hoặc thử lại.'));}
    },45000);
    posePending={id,resolve,reject,timer};
    const still=stillOverride!==null?stillOverride:(mode!=='camera'||frozen);
    const personBoxes=things.tracks.filter(t=>t.class==='person'&&(t.score>.25||t.fromBodyPix)&&
      (still||(!t.missed&&capturedAt-t.seen<650))).map(t=>t.bbox);
    const objWorkerAlive=Boolean(objectReady&&objWorker&&!$('human-only').checked);
    poseWorker.postMessage({type:'infer',requestId:id,session:token,kind:'pose',bitmap,personBoxes,objWorkerAlive,timestamp:capturedAt,still},[bitmap]);
  });
}

async function inferObject(bitmap,region,token,stillOverride=null){
  if($('use-server-ai')?.checked&&serverAvailable&&(!region||observedMode()==='volume')){
    if(!region)return inferServerObject(bitmap,token);
    const w=bitmap.width,h=bitmap.height,x=Math.floor(region.x*w),y=Math.floor(region.y*h);
    const cw=Math.min(w-x,Math.ceil(region.w*w)),ch=Math.min(h-y,Math.ceil(region.h*h));
    let crop;
    try{crop=await createImageBitmap(bitmap,x,y,cw,ch);}finally{bitmap.close();}
    const message=await inferServerObject(crop,token);
    const result=[];
    for(const d of message.result){
      const [l,t,bw,bh]=d.bbox;
      // A part cut by the tile boundary cannot establish a second instance.
      if(x>0&&l<=2||y>0&&t<=2||x+cw<w&&l+bw>=cw-2||y+ch<h&&t+bh>=ch-2)continue;
      result.push({...d,track_id:null,tile:true,bbox:[x+l,y+t,bw,bh],
        polygon:d.polygon?.map(([u,v])=>[u+x,v+y])});
    }
    return {...message,imageCanvas:null,region,result};
  }
  return new Promise((resolve,reject)=>{
    if(!objectReady||!objWorker){bitmap.close();resolve({type:'result',session:token,kind:'object',result:[],region,latency:0});return;}
    if(objPending){bitmap.close();reject(new Error('Object đang bận'));return;}
    const id=++requestId;
    const timer=setTimeout(()=>{
      if(objPending?.id===id){objWorker?.terminate();objWorker=null;objReady=false;objLoading=null;objPending=null;reject(new Error('AI Vật thể quá thời gian.'));}
    },45000);
    objPending={id,resolve,reject,timer};
    const still=stillOverride!==null?stillOverride:(mode!=='camera'||frozen);
    objWorker.postMessage({type:'infer',requestId:id,session:token,kind:'object',region,bitmap,timestamp:performance.now(),still},[bitmap]);
  });
}

// Optional Local / Remote GPU Server Transport (?server=https://... supported for Static Cloud deploys)
function getServerApiBase(){
  try{
    const qs=new URLSearchParams(location.search).get('server');
    if(qs!==null){
      if(!qs||qs==='local'||qs==='none'){localStorage.removeItem('spatial_gpu_server');return '';}
      const u=new URL(qs,location.href);
      if(u.protocol==='http:'||u.protocol==='https:'){
        const clean=u.origin+u.pathname.replace(/\/+$/,'');
        localStorage.setItem('spatial_gpu_server',clean);
        return clean;
      }
    }
    const saved=localStorage.getItem('spatial_gpu_server');
    if(saved){const u=new URL(saved);if(u.protocol==='http:'||u.protocol==='https:')return u.origin+u.pathname.replace(/\/+$/,'');}
  }catch{}
  return '';
}

function serverEndpointUrl(path){
  const base=getServerApiBase();
  return base?new URL(path.replace(/^\/+/,''),base+'/').toString():path;
}

async function discoverGpuServer(){
  try{
    const res=await fetch(serverEndpointUrl('api/health'),{signal:AbortSignal.timeout(1800),cache:'no-store'});
    if(!res.ok)return;
    const data=await res.json();
    if(data?.service!=='spatial-yolo-lab')return;
    serverAvailable=true;serverInfo=data;
    const pill=$('server-badge'),wrap=$('server-toggle-wrap');
    if(pill){
      pill.classList.add('gpu');
      pill.textContent=`● YOLO · ${data.device} (${data.model})`;
    }
    if(wrap)wrap.hidden=false;
  }catch{}
}

function closeServerSocket(){
  if(serverPending){clearTimeout(serverPending.timer);serverPending.reject(new Error('Đóng phiên server'));serverPending=null;}
  if(serverSocket){try{serverSocket.close();}catch{}serverSocket=null;}
}

async function ensureServerSocket(token){
  // The volumetric scene tracks the full detector observations locally. The
  // server's confirmed tracks can omit entrants, especially after a video seek.
  const endpoint=observedMode()==='volume'||!serverInfo?.twin_protocol?'api/live':'api/twin/live';
  if(serverSocket?.readyState===WebSocket.OPEN&&new URL(serverSocket.url).pathname.endsWith('/'+endpoint))return;
  closeServerSocket();
  const res=await fetch(serverEndpointUrl('api/session'),{method:'POST',headers:{'X-Spatial-Lab':'1'}});
  if(!res.ok)throw new Error('Không mở được phiên GPU Server');
  const {token:wsToken}=await res.json();
  if(token!==session)return;
  await new Promise((resolve,reject)=>{
    const url=new URL(serverEndpointUrl(endpoint),location.href);
    url.protocol=url.protocol==='https:'?'wss:':'ws:';
    url.searchParams.set('token',wsToken);
    const ws=new WebSocket(url);serverSocket=ws;
    const timer=setTimeout(()=>{ws.close();reject(new Error('WebSocket GPU Server quá hạn'));},10000);
    ws.onopen=()=>{
      clearTimeout(timer);
      if(ws!==serverSocket||token!==session){ws.close();reject(new Error('Phiên camera đã đổi'));return;}
      for(const t of [...things.tracks,...people.tracks])delete t.track_id;
      resolve();
    };
    ws.onmessage=ev=>{
      if(ws!==serverSocket)return;
      let m;try{m=JSON.parse(ev.data);}catch{return;}
      if(m.type==='progress')return;
      if(serverPending){
        const task=serverPending;serverPending=null;clearTimeout(task.timer);
        m.type==='result'||m.type==='twin_delta'?task.resolve(m):task.reject(new Error(m.message||'Lỗi GPU Server'));
      }
    };
    ws.onerror=()=>{clearTimeout(timer);reject(new Error('Lỗi kết nối GPU Server'));};
    ws.onclose=()=>{if(ws===serverSocket&&serverPending){clearTimeout(serverPending.timer);serverPending.reject(new Error('Ngắt kết nối GPU Server'));serverPending=null;}};
  });
}

async function inferServerObject(bitmap,token){
  try{
    await ensureServerSocket(token);
    const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;
    c.getContext('2d').drawImage(bitmap,0,0);bitmap.close();
    const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.82));
    if(!blob||token!==session)return {type:'result',session:token,kind:'object',result:[],latency:0};
    const m=await new Promise((resolve,reject)=>{
      if(serverSocket?.readyState!==WebSocket.OPEN)return reject(new Error('Socket chưa mở'));
      if(serverPending)return reject(new Error('YOLO đang xử lý khung trước'));
      const timer=setTimeout(()=>{serverPending=null;closeServerSocket();reject(new Error('GPU Server quá hạn'));},15000);
      serverPending={resolve,reject,timer};
      serverSocket.send(blob);
    });
    if(m.device&&$('server-badge'))$('server-badge').textContent=`● YOLO · ${m.device} (${m.model})`;
    return {
      type:'result',
      session:token,
      kind:'object',
      imageCanvas:c,
      result:(m.detections||[]).map(d=>({...d,tile:false})),
      poseHints:m.poses||null,
      latency:m.inference_ms||m.server_ms||0
    };
  }catch(e){
    bitmap?.close?.();
    throw e;
  }
}

async function capture(source){
  if(!source)throw new Error('Chưa có ảnh hoặc khung camera để phân tích.');
  if(source instanceof HTMLImageElement&&!source.naturalWidth){
    await source.decode().catch(()=>{throw new Error('Không đọc được ảnh. Hãy thử ảnh JPG hoặc PNG khác.');});
  }
  if(source instanceof HTMLVideoElement&&(source.readyState<2||!source.videoWidth||!source.videoHeight)){
    throw new Error('Video hoặc camera chưa có khung hình. Đợi hình xuất hiện rồi thử lại.');
  }
  const w=source.videoWidth||source.naturalWidth||source.width,h=source.videoHeight||source.naturalHeight||source.height;
  if(!w||!h)throw new Error('Khung hình đang trống. Hãy chọn lại nguồn ảnh hoặc video.');
  const max=PROFILES[$('quality').value].width,scale=Math.min(1,max/w);
  sourceW=Math.max(1,Math.round(w*scale));sourceH=Math.max(1,Math.round(h*scale));
  return createImageBitmap(source,{resizeWidth:sourceW,resizeHeight:sourceH,resizeQuality:'low'});
}

function accept(m,still=false){
  if(m.session!==session)return;
  const now=performance.now();
  if(m.kind==='body'){elseBody(m,still);return;}
  if(m.kind==='pose'){
    for(const person of m.result){
      for(const ps of [person.keypoints,person.landmarks33]){
        ps?.forEach(p=>p.inFrame=p.x>=0&&p.y>=0&&p.x<=sourceW&&p.y<=sourceH);
      }
    }
    poseLatency=m.latency;
    if(!still&&m.frame){
      pendingPoseFrame=m.frame;
      twinStore.profiler.pushLatency({poseMs:m.latency});
    }
    if(!still){
      darkFrameStreak=m.darkFrame?darkFrameStreak+1:0;
      if($('feed-warning'))$('feed-warning').hidden=!(mode==='camera'&&!frozen&&darkFrameStreak>=3);
    }
    if(m.backend)workerBackend=m.backend;
    poseTimes.push(now);poseTimes=poseTimes.filter(t=>now-t<3000);
    poseRateNum=still?0:(poseTimes.length>1?(1000*(poseTimes.length-1)/(now-poseTimes[0])):0);
    $('pose-rate').textContent=still?'Ảnh':(poseRateNum>0?poseRateNum.toFixed(1):'—');
    $('pose-ms').textContent=Math.round(m.latency)+' ms';

    const detPersonBoxes=things.tracks.filter(t=>t.class==='person'&&t.score>.32&&(still||(!t.missed&&now-t.seen<650)));
    const ps=m.result.filter(p=>(p.score??1)>=.20).map(p=>{
      const rawBbox=C.bboxFromPose(p.keypoints);
      if(!rawBbox)return null;
      const temp={bbox:rawBbox,keypoints:p.keypoints};
      const candidates=detPersonBoxes.filter(d=>C.samePerson(temp,d));
      const matchedDet=candidates.length===1?candidates[0]:null;
      const bbox=C.expandedPersonBox(p.keypoints,p.landmarks33,matchedDet?.bbox||null,cfg())||rawBbox;
      return{
        class:'person',
        track_id:matchedDet?.track_id,
        score:p.score??p.keypoints.reduce((a,k)=>a+(k.score||0),0)/17,
        keypoints:p.keypoints,
        landmarks33:p.landmarks33,
        has3D:p.has3D,
        engine:p.engine,
        validation:p.validation,
        rawBbox,
        bbox
      };
    }).filter(Boolean);

    // Ambiguous poses must not both inherit the same box identity at a crossing.
    const idCounts=new Map();
    for(const p of ps)if(p.track_id!=null)idCounts.set(p.track_id,(idCounts.get(p.track_id)||0)+1);
    for(const p of ps)if(idCounts.get(p.track_id)>1)delete p.track_id;
    const psDedup=C.dedupePeople(ps);
    people.ttl=Math.min(2600,Math.max(1200,poseLatency*3.5+450));
    people.update(psDedup,m.frame?.observedAtMs??now,{
      still,
      smooth:+$('smoothing').value/100,
      watchdogMs:still?0:620
    });
  }else{
    objLatency=m.latency;
    $('object-ms').textContent=m.latency?Math.round(m.latency)+' ms':'—';
    if(still){
      if(m.region)tiles.push({result:m.result});
      else{rawFull=m.result;tiles=[];}
      things.update(C.wbf([...rawFull,...tiles.flatMap(t=>t.result)],.40),now,{still:true});
    }else{
      const observedAt=m.capturedAt??now;
      if((!m.region||$('scan').checked)&&now-observedAt<things.ttl){
        // A tile observes only its own region. Feeding cached boxes back here
        // would reset the last-seen clock of people who have left the camera.
        things.update(C.wbf(m.result,.40),observedAt,{partial:Boolean(m.region),smooth:+$('smoothing').value/100});
        things.expire(now);
      }
      twinStore.profiler.pushLatency({objMs:m.latency});
    }
  }
  $('latency').textContent=darkFrameStreak>=3&&mode==='camera'&&!frozen
    ?'Khung đen · đang chờ ánh sáng / mở nắp cam'
    :`Người ${Math.round(poseLatency)} ms${objLatency?` · Vật ${Math.round(objLatency)} ms`:''}${twinStore.roomLocked?' · Phòng 3D đã khóa':''}`;
  const c3d=people.tracks.filter(p=>p.has3D).length;
  const srvTag=$('use-server-ai')?.checked&&serverAvailable?' + YOLO26 local':'';
  $('engine').textContent=workerBackend.toUpperCase()+srvTag+' · '+(c3d?`GHUM 33 khớp 3D (${c3d} người)`:people.tracks.length?'MoveNet 17 khớp 2D':'Đang quét người');
  // Pose drives the live scene. Auxiliary results are included with the next pose
  // or the heartbeat if pose inference stalls.
  if(still||m.kind==='pose'||observedMode()==='volume'&&!m.region||now-lastSceneUpdateAt>180)refresh(still);
}

// ---------- Dual-Loop Real-Time Digital Twin Camera Engine ----------
// Loop 1: Dedicated High-Frequency 3D Human Pose Loop (never blocked by object, semantic, or room depth!)
function liveStreamActive(){
  return mode==='camera'&&!frozen&&(Boolean(stream)||cameraKind==='phone'||cameraKind==='videofile');
}

async function cameraPoseLoop(token){
  if(token!==session||!liveStreamActive())return;
  if(liveDepth||liveSceneBusy){setTimeout(()=>cameraPoseLoop(token),100);return;}
  if(document.hidden||uiTab!=='studio'){setTimeout(()=>cameraPoseLoop(token),220);return;}
  const src=getLiveFeedSource();
  if(!src||src.seeking){setTimeout(()=>cameraPoseLoop(token),45);return;}
  if(waitingForRoom()&&observedMode()!=='volume'&&(bgRoomBusy||!pendingRoomScan)){setTimeout(()=>cameraPoseLoop(token),90);return;}
  if(posePending){setTimeout(()=>cameraPoseLoop(token),8);return;}
  const now=performance.now(),p=PROFILES[$('quality').value];
  const waitMs=Math.max(0,p.poseGap-(now-lastPoseAt));
  if(waitMs>4){setTimeout(()=>cameraPoseLoop(token),waitMs);return;}
  lastPoseAt=performance.now();
  try{
    const stamp=sampleSourceFrame(src);
    const sourceFrame=stamp?.sourceFrame;
    if(!pendingRoomScan&&sourceFrame!=null&&sourceFrame===lastPoseSourceFrame){
      setTimeout(()=>cameraPoseLoop(token),16);return;
    }
    const frame={...stamp,session:token,sourceFrame,capturedAt:performance.now()};
    frame.onDrawn=()=>recordPoseDraw(frame);
    const bitmap=await capture(src);
    if(token!==session||frozen){bitmap.close();return;}
    if(depthCloud?.volumeRegistered&&observedMode()==='volume'&&
      ($('human-only').checked||!objectReady&&!serverAvailable))
      frame.volumeRegistration=cameraRegistration(bitmap,snapshot);
    const reason=pendingRoomScan;
    let roomFrame=null;
    if(reason&&!bgRoomBusy){
      roomFrame=document.createElement('canvas');
      roomFrame.width=bitmap.width;roomFrame.height=bitmap.height;
      roomFrame.getContext('2d').drawImage(bitmap,0,0);
    }
    if(roomFrame&&waitingForRoom()){
      pendingRoomScan=null;bitmap.close();
      buildBackgroundRoom(roomFrame,[],token,reason,frame);
      setTimeout(()=>cameraPoseLoop(token),90);return;
    }
    const m=await inferPose(bitmap,token,false);
    if(token!==session||!liveStreamActive()||liveDepth)return;
    lastPoseSourceFrame=sourceFrame;
    m.frame=frame;
    if(!waitingForRoom()||observedMode()==='volume')accept(m,false);
    if(roomFrame&&pendingRoomScan===reason&&!bgRoomBusy){
      pendingRoomScan=null;
      buildBackgroundRoom(roomFrame,m.result,token,reason,frame);
    }
    if(token===session&&!bgRoomBusy){
      const camTag=cameraKind==='phone'?`Camera ĐT (${phoneRoom})`:cameraKind==='videofile'?'Video quay':'Camera trực tiếp';
      status(`● Bản sao số ${camTag} · ${workerBackend.toUpperCase()} · ${twinStore.roomLocked?'Phòng 3D đã khóa':'Đang bám người'}`);
    }
  }catch(e){
    if(token===session&&liveStreamActive()){
      setTimeout(()=>cameraPoseLoop(token),60);return;
    }
  }
  if(token===session&&liveStreamActive())setTimeout(()=>cameraPoseLoop(token),4);
}

// Loop 2: Parallel Non-Blocking Object & BodyPix Silhouette Loop
async function cameraAuxLoop(token){
  if(token!==session||!liveStreamActive())return;
  const pendingRoom=waitingForRoom();
  if((pendingRoom&&observedMode()!=='volume')||liveDepth||liveSceneBusy||document.hidden||uiTab!=='studio'){setTimeout(()=>cameraAuxLoop(token),180);return;}
  const src=getLiveFeedSource();
  if(!src||src.seeking){setTimeout(()=>cameraAuxLoop(token),120);return;}
  const now=performance.now(),p=PROFILES[$('quality').value];

  const isCloseUpLive=people.tracks.some(t=>t.viewpoint&&/Cận cảnh/.test(t.viewpoint.framing));
  const frame=sampleSourceFrame(src,now);
  const bodyGap=Math.max(isCloseUpLive?2400:5200,bodyLatency*3);
  if(frame!==lastBodyFrame&&!bodyTask&&!bgRoomBusy&&darkFrameStreak===0&&$('body-shape').checked&&people.tracks.length&&now-camStartedAt>3200&&now-lastBodyAt>bodyGap){
    lastBodyAt=now;
    try{
      const bFrame=await capture(src);
      if(token!==session||frozen){bFrame.close();return;}
      lastBodyFrame=frame;
      const posesSnap=people.tracks.map(t=>({keypoints:t.keypoints,landmarks33:t.landmarks33}));
      const room=depthCloud;
      const sourceImage=room?.observed&&(!$('use-server-ai').checked||!serverAvailable||$('human-only').checked)?imageCanvas(bFrame):null;
      launchBody(bFrame,posesSnap,token,false).then(mask=>{
        if(mask&&token===session&&room===depthCloud&&sourceImage&&!frozen)
          showObservedPeople(sourceImage,personMask(sourceImage.width,sourceImage.height,{body:mask}),frame);
      }).catch(()=>{});
    }catch{}
  }

  if((frame!==lastObjectFrame||frame!==lastFullObjectFrame)&&darkFrameStreak<3&&!$('human-only').checked&&
    (objectReady||($('use-server-ai')?.checked&&serverAvailable))&&!objPending&&!serverPending&&!roomDetectorOwner&&!liveObjectFlight){
    let runObj=false,region=null;
    if(frame!==lastFullObjectFrame&&now-lastObjAt>p.objGap){
      runObj=true;lastObjAt=now;
    }else if(!pendingRoom&&frame!==lastObjectFrame&&$('scan').checked&&now-lastTileAt>1400){
      runObj=true;region=tileRegions[tileIndex++%4];lastTileAt=now;
    }
    if(runObj){
      try{
        const capturedAt=frame.observedAtMs,room=depthCloud;
        const bmp=await capture(src);
        if(token!==session||frozen){bmp.close();return;}
        if(roomDetectorOwner||liveObjectFlight){bmp.close();setTimeout(()=>cameraAuxLoop(token),90);return;}
        const clientImage=!region&&room?.volumeRoom&&observedMode()==='volume'&&
          !($('use-server-ai').checked&&serverAvailable)?imageCanvas(bmp):null;
        const flight=inferObject(bmp,region,token,false);
        liveObjectFlight=flight;
        let om;
        try{om=await flight;}finally{if(liveObjectFlight===flight)liveObjectFlight=null;}
        if(clientImage)om.imageCanvas=clientImage;
        if(token!==session||!liveStreamActive()||liveDepth)return;
        lastObjectFrame=room===depthCloud?frame:null;
        if(!region)lastFullObjectFrame=lastObjectFrame;
        om.capturedAt=capturedAt;
        if(!region)collectVolumeExposure(om,frame,room);
        if(observedMode()==='observed'&&!region&&om.imageCanvas&&room===depthCloud&&room?.observed&&performance.now()-capturedAt<things.ttl){
          const c=om.imageCanvas;
          if(!om.result.some(d=>d.class==='person'&&!d.polygon?.length))
            showObservedPeople(c,personMask(c.width,c.height,{detections:om.result}),frame);
        }
        if(room===depthCloud)accept(om,false);
      }catch{}
    }
  }
  if(token===session&&liveStreamActive())setTimeout(()=>cameraAuxLoop(token),90);
}

// Loop 3: Zero-Freeze Background Environment Twin Calibration!
function calibrateRoomInBackground(token,reason='initial'){
  if(token!==session||!liveStreamActive()||bgRoomBusy||analyzing||liveDepth)return;
  if(['scene-cut','camera-pan','camera-drift'].includes(reason)){
    twinStore.roomLocked=false;foregroundStamp=null;observedRoomKind=null;
    snapshot=null;depthCloud=depthField=depthRaw=null;clearSemantic();renderer?.setDepthScene(null);
    volumeExposure=null;volumeMeasurements=null;volumeTracker.clear();lastObjectFrame=lastFullObjectFrame=null;
    people.clear();things.clear();twinStore.staticMap.clear();twinStore.drift.reset();
  }
  const src=getLiveFeedSource();
  if(!twinStore.roomLocked&&src&&!src.seeking){
    const [width,height]=liveFeedDimensions(src);
    const scale=Math.min(1,PROFILES[$('quality').value].width/width);
    if(width&&height){
      const frame={...sampleSourceFrame(src),capturedAt:performance.now()};
      const exposure=imageCanvas(src,Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)));
      pendingRoomScan=null;
      buildBackgroundRoom(exposure,[],token,reason,frame);return;
    }
  }
  pendingRoomScan=reason;
}

async function collectRoomFrames(reference,stamp,isCurrent){
  const frames=[{canvas:reference,frame:stamp,registration:null}];
  const seen=new Set([stamp.sourceFrame]);
  const src=getLiveFeedSource();
  for(let i=0;i<4&&frames.length<3;i++){
    if(!isCurrent()||!src||src.paused||src.seeking)break;
    await new Promise(r=>setTimeout(r,230));
    if(!isCurrent()||src!==getLiveFeedSource()||src.seeking)break;
    const current=sampleSourceFrame(src);
    if(current?.sourceFrame==null||seen.has(current.sourceFrame))continue;
    seen.add(current.sourceFrame);
    const [w,h]=liveFeedDimensions(src);
    if(!w||!h||Math.abs(w/h-reference.width/reference.height)>.02)break;
    const canvas=imageCanvas(src,reference.width,reference.height);
    const registration=cameraRegistration(canvas,reference);
    if(registration)frames.push({canvas,frame:current,registration});
  }
  return frames;
}

async function buildBackgroundRoom(bgCanvas,poses,token,reason,frame){
  const generation=liveGeneration;
  const isCurrent=()=>token===session&&generation===liveGeneration&&liveStreamActive()&&!liveDepth;
  const scanTime=new Date(performance.timeOrigin+frame.capturedAt).toISOString();
  bgRoomBusy=true;
  activeSource();
  renderTwinTelemetry(true);
  try{
    const bgImgData=bgCanvas.getContext('2d').getImageData(0,0,bgCanvas.width,bgCanvas.height);
    const bgLuma=C.analyzeFrameLuma(bgImgData.data,bgCanvas.width,bgCanvas.height,8);
    if(bgLuma.isBlack&&reason!=='manual-force'){
      $('depth-info').textContent='Đang chờ hình ảnh đủ sáng từ camera để khóa phòng 3D ngầm…';
      clearTimeout(bgRoomTimer);
      bgRoomTimer=setTimeout(()=>{
        if(token===session&&mode==='camera'&&!frozen&&!twinStore.roomLocked)calibrateRoomInBackground(token,'auto-bright-retry');
      },1800);
      return;
    }
    const roomPeople=poses.map(p=>({...p,class:'person',bbox:C.bboxFromPose(p.keypoints)})).filter(p=>p.bbox);
    const view={detector:new TWIN.CameraDriftDetector(),aspect:bgCanvas.width/bgCanvas.height,moved:false};
    view.detector.lockReference(bgImgData.data,bgCanvas.width,bgCanvas.height,roomPeople.map(p=>p.bbox));
    roomScanView=view;
    $('depth-info').textContent='Đang lấy các khung cùng góc để xác nhận bàn ghế và ước lượng chiều sâu.';
    const [depthRes,scanFrames]=await Promise.all([
      createImageBitmap(bgCanvas).then(b=>depthRequest(b,token,true)),collectRoomFrames(bgCanvas,frame,isCurrent)
    ]);
    if(token!==session||generation!==liveGeneration||!liveStreamActive()||liveDepth)return;
    const semRes=$('auto-semantic').checked?await requestSemantic(bgCanvas,token).catch(()=>null):null;
    if(token!==session||generation!==liveGeneration||!liveStreamActive()||liveDepth)return;
    sampleLiveVideoFrame(performance.now());
    if(view.moved){
      $('depth-info').textContent='Góc máy đã đổi trong lúc quét. Giữ camera cố định để khóa phòng.';
      twinStore.pushEvent('room','Bỏ lượt quét nền vì góc máy đã thay đổi trong lúc dựng phòng.');
      if($('auto-twin-room').checked){
        clearTimeout(bgRoomTimer);
        bgRoomTimer=setTimeout(()=>calibrateRoomInBackground(token,'retry-camera-motion'),1800);
      }
      return;
    }
    // Use the client detector as well when a camera has no local AI server.
    // Each bitmap is captured once. Results never come from the current live frame.
    if(!$('human-only').checked){
      await ensureObjWorker();
      if(!isCurrent())return;
      const owner={};
      roomDetectorOwner=owner;
      try{
        // Depth and segmentation can take seconds. Reserve the detector only
        // for this short acquisition, after any live full-frame request finishes.
        if(liveObjectFlight)await liveObjectFlight.catch(()=>{});
        for(const s of scanFrames){
          if(!isCurrent())return;
          if(!objectReady||objPending||serverPending)break;
          try{s.detections=(await inferObject(await createImageBitmap(s.canvas),null,token,true)).result;}catch{break;}
        }
      }finally{if(roomDetectorOwner===owner)roomDetectorOwner=null;}
    }
    const fused=fuseRoomDetections(scanFrames,bgCanvas.width,bgCanvas.height);
    const detections=fused.detectorFrames?[...fused.objects,...fused.people]:null;
    for(const d of fused.people)if(!roomPeople.some(p=>C.samePerson(p,d)))roomPeople.push(d);
    if(!semRes&&!detections&&!roomPeople.length&&!posePending){
      await ensurePoseWorker();
      if(token!==session||generation!==liveGeneration||!liveStreamActive()||liveDepth)return;
      const fallback=await inferPose(await createImageBitmap(bgCanvas),token,true);
      for(const p of fallback.result){
        const bbox=C.bboxFromPose(p.keypoints);if(bbox)roomPeople.push({...p,class:'person',bbox});
      }
    }
    if(token!==session||generation!==liveGeneration||!liveStreamActive()||liveDepth)return;
    sampleLiveVideoFrame(performance.now());
    if(view.moved||foregroundFillsRoom(roomPeople,fused.objects,bgCanvas.width,bgCanvas.height,semRes)||
      !semRes&&!fused.detectorFrames&&!roomPeople.length){
      $('depth-info').textContent=view.moved?'Đang chờ góc máy ổn định để dựng phòng.':
        'Chưa đủ mốc để dựng phòng. Đưa mặt sàn hoặc bàn ghế vào khung; các vùng người vẫn được theo dõi.';
      if($('auto-twin-room').checked){
        clearTimeout(bgRoomTimer);
        bgRoomTimer=setTimeout(()=>calibrateRoomInBackground(token,'retry-room-view'),2200);
      }
      return;
    }
    const boxes=(detections||[]).filter(d=>d.class==='person'&&!d.polygon?.length).map(d=>d.bbox);
    if(!semRes&&!detections)boxes.push(...roomPeople.map(p=>p.bbox));
    const roomMask=personMask(bgCanvas.width,bgCanvas.height,{semantic:semRes,detections,boxes});
    const scan={alignedFrames:scanFrames.length,detectorFrames:fused.detectorFrames,
      confirmedObjects:fused.objects.filter(d=>d.scanHits>1).length,
      objectEvidence:fused.objects.map(d=>({class:d.class,bbox:d.bbox,hits:d.scanHits}))};
    bgCanvas.roomEvidence={people:roomPeople,detections,scan,mask:null,cutout:roomMask,segmented:Boolean(semRes||detections?.some(d=>d.class==='person'&&d.polygon?.length)),frame,sourceFrame:frame.sourceFrame};
    observedRoomKind='single';foregroundStamp=null;
    snapshot=bgCanvas;
    snapshot._imageData=bgImgData;
    snapshotTime=scanTime;
    semanticResult=semRes;
    if(semRes)renderSemanticLegend(semRes);
    else clearSemantic();
    depthRaw=depthRes;
    depthField=C.normalizeDepth(depthRes.values,depthRes.width,depthRes.height);
    rebuildDepth();
    showDepthMap();
    if(depthCloud?.roomShell){
      twinStore.lockRoom(depthCloud.roomShell,depthCloud.occludedMesh,{source:reason,
        observedAt:scanTime,sourceFrame:frame.sourceFrame,mediaTimeS:frame.mediaTimeS});
      const im=snapshot._imageData;
      twinStore.drift.lockReference(im.data,im.width,im.height,roomPeople.map(p=>p.bbox));
    }
    $('export-ply').disabled=false;$('semantic-run').disabled=false;
    $('depth-info').textContent=`Phòng đã dựng từ ${scan.alignedFrames} khung cùng góc. ${scan.confirmedObjects} vật lặp lại qua nhiều khung · độ sâu tương đối.`;
    status(`● Bản sao số 3D hoạt động · Phòng 3D đã khóa · Đang bám người`);
  }catch(err){
    if(token===session&&mode==='camera'){
      $('depth-info').textContent='Quét phòng tạm hoãn: '+err.message;
      if(waitingForRoom()){clearTimeout(bgRoomTimer);bgRoomTimer=setTimeout(()=>calibrateRoomInBackground(token,'retry-room'),5000);}
    }
  }finally{
    if(token===session){
      roomScanView=null;
      bgRoomBusy=false;
      activeSource();
      refresh(true);
    }
  }
}

async function refreshCameraDevices(activeStream){
  const sel=$('camera-device');
  if(!navigator.mediaDevices?.enumerateDevices)return [];
  try{
    const devs=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput');
    const activeId=activeStream?.getVideoTracks?.()[0]?.getSettings?.()?.deviceId||'';
    if(activeId)selectedDeviceId=activeId;
    if(sel){
      sel.replaceChildren();
      devs.forEach((d,i)=>{
        const opt=document.createElement('option');
        opt.value=d.deviceId;
        opt.textContent=d.label||`Camera ${i+1}`;
        if(d.deviceId===selectedDeviceId)opt.selected=true;
        sel.append(opt);
      });
      sel.hidden=!(mode==='camera'&&cameraKind==='webcam'&&stream&&!frozen&&devs.length>0);
    }
    return devs;
  }catch{return [];}
}

function testVideoFrameBlack(videoEl){
  try{
    const c=document.createElement('canvas');c.width=64;c.height=48;
    const cx=c.getContext('2d',{willReadFrequently:true});
    cx.drawImage(videoEl,0,0,64,48);
    return C.analyzeFrameLuma(cx.getImageData(0,0,64,48).data,64,48,4);
  }catch{return {isBlack:false};}
}

async function startCameraWithStream(mediaStream,token,label='camera'){
  cameraKind='webcam';
  camStartedAt=performance.now();
  darkFrameStreak=0;
  stream=mediaStream;$('video').srcObject=mediaStream;await $('video').play();
  if(token!==session)return;
  await capture($('video')).then(b=>b.close());
  if(token!==session)return;
  $('camera').textContent='■ Dừng camera';
  $('camera').disabled=false;$('upload').disabled=false;sourceBusy=false;activeSource();
  refreshCameraDevices(mediaStream).catch(()=>{});
  twinStore.pushEvent('room',`Khởi động phiên Camera Bản sao số (${label})`);
  if($('auto-twin-room').checked)calibrateRoomInBackground(token,'auto-start');
  cameraAuxLoop(token);
  const [poseInit]=await Promise.allSettled([ensurePoseWorker(),ensureObjWorker()]);
  if(token!==session)return;
  $('camera').disabled=false;$('upload').disabled=false;sourceBusy=false;activeSource();
  if(poseInit.status==='fulfilled'&&poseReady){
    status(twinStore.roomLocked?'● Camera đã sẵn sàng · phòng đã khóa':'◌ Camera đang quét phòng');
    cameraPoseLoop(token);
  }else{
    status(objectReady?'● Camera đang chạy nhận diện vùng người và vật · chưa có khớp cơ thể':
      '● Camera đang phát · chưa tải được mô hình nhận diện');
  }
}

async function openLocalCamera(explicitDeviceId=null,_autoRetried=false){
  stop();const token=session;mode='camera';cameraKind='webcam';sourceBusy=true;activeSource();
  $('camera').disabled=true;$('upload').disabled=true;status('◌ Đang mở camera Bản sao số…');
  try{
    if(!navigator.mediaDevices?.getUserMedia){
      let lanHint='Camera cần mở qua localhost hoặc HTTPS.';
      try{
        const lr=await fetch('api/lan-info',{cache:'no-store'});
        const li=await lr.json();
        if(li?.httpsEnabled){
          const httpsUrl=`https://${li.hostIp||location.hostname}:${li.httpsPort||8443}/`;
          toast('Chuyển sang HTTPS để trình duyệt điện thoại cấp quyền camera…');
          setTimeout(()=>{location.href=httpsUrl;},800);
          lanHint=`Trình duyệt chặn camera trên HTTP LAN. Hãy mở: ${httpsUrl}`;
        }
      }catch{}
      throw new Error(lanHint);
    }
    const targetId=explicitDeviceId!==null?explicitDeviceId:selectedDeviceId;
    const videoCfg={facingMode:{ideal:preferredFacing},width:{ideal:960},height:{ideal:720},frameRate:{ideal:30,max:30}};
    if(targetId)videoCfg.deviceId={exact:targetId};
    let s;
    try{
      s=await navigator.mediaDevices.getUserMedia({video:videoCfg,audio:false});
    }catch(firstErr){
      if(targetId)selectedDeviceId='';
      try{
        s=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
      }catch(secondErr){
        const devs=(await navigator.mediaDevices.enumerateDevices().catch(()=>[])).filter(d=>d.kind==='videoinput'&&d.deviceId&&d.deviceId!==targetId);
        for(const d of devs){
          try{s=await navigator.mediaDevices.getUserMedia({video:{deviceId:{exact:d.deviceId}},audio:false});selectedDeviceId=d.deviceId;break;}catch{}
        }
        if(!s)throw secondErr||firstErr;
      }
    }
    if(token!==session){s.getTracks().forEach(t=>t.stop());return;}
    if(!explicitDeviceId&&!_autoRetried){
      const v=$('video');
      v.srcObject=s;await v.play();
      const vids=await refreshCameraDevices(s);
      await new Promise(r=>setTimeout(r,320));
      if(token!==session){s.getTracks().forEach(t=>t.stop());return;}
      const luma=testVideoFrameBlack(v);
      const curId=s.getVideoTracks?.()[0]?.getSettings?.()?.deviceId||'';
      if(luma.isBlack&&vids.length>1){
        const alt=vids.find(d=>d.deviceId&&d.deviceId!==curId&&!/\b(ir|infrared|hello|virtual|obs)\b/i.test(d.label||''))
          ||vids.find(d=>d.deviceId&&d.deviceId!==curId);
        if(alt){
          s.getTracks().forEach(t=>t.stop());
          v.srcObject=null;
          selectedDeviceId=alt.deviceId;
          toast('Đã tự chuyển sang camera RGB khả dụng.');
          return await openLocalCamera(alt.deviceId,true);
        }
      }
    }
    await startCameraWithStream(s,token,preferredFacing==='environment'?'cam sau ĐT':'webcam');
  }catch(e){
    if(token===session){
      demo();
      const msg=String(e?.message||'');
      const hint=e?.name==='NotAllowedError'
        ?'Chưa cấp quyền camera. Cho phép camera hoặc dùng Video mẫu / Tải Ảnh & Video.'
        :e?.name==='NotFoundError'
          ?'Không tìm thấy webcam trên máy. Hãy dùng Camera ĐT (QR) hoặc Video mẫu.'
          :(e?.name==='NotReadableError'||/could not start video source/i.test(msg))
            ?'Không mở được webcam (đang bị ứng dụng khác chiếm hoặc thiếu thiết bị thật). Bạn có thể chọn Video mẫu hoặc Camera ĐT (QR).'
            :msg;
      toast(hint);
    }
  }
}

$('camera').onclick=async()=>{
  if(mode==='camera'&&stream){demo();return;}
  await openLocalCamera();
};

if($('camera-device'))$('camera-device').onchange=async()=>{
  selectedDeviceId=$('camera-device').value;
  if(mode==='camera'&&cameraKind==='webcam')await openLocalCamera(selectedDeviceId,true);
};

if($('flip-cam'))$('flip-cam').onclick=async()=>{
  if(mode!=='camera'||cameraKind!=='webcam')return;
  preferredFacing=preferredFacing==='environment'?'user':'environment';
  toast(preferredFacing==='environment'?'Đang chuyển sang Camera Sau…':'Đang chuyển sang Camera Trước…');
  await openLocalCamera(selectedDeviceId||null,true);
};

// ---------- Wireless Phone Rear-Camera LAN Bridge (/api/cam/latest) ----------
async function phonePullLoop(token){
  const canvas=$('phone-feed');
  const pCtx=canvas?.getContext('2d');
  let autoCalScheduled=false;
  while(token===session&&mode==='camera'&&cameraKind==='phone'){
    if(frozen||document.hidden){await new Promise(r=>setTimeout(r,150));continue;}
    try{
      const res=await fetch(`api/cam/latest?room=${encodeURIComponent(phoneRoom)}&after=${phoneSeq}`,{cache:'no-store'});
      if(token!==session||cameraKind!=='phone')break;
      if(res.status===204){await new Promise(r=>setTimeout(r,20));continue;}
      if(!res.ok){await new Promise(r=>setTimeout(r,200));continue;}
      const nextSeq=Number(res.headers.get('X-Cam-Seq')||0);
      const isHd=res.headers.get('X-Cam-Hd')==='1';
      const blob=await res.blob();
      const bmp=await createImageBitmap(blob);
      if(token!==session||cameraKind!=='phone'){bmp.close();break;}
      if(canvas&&(canvas.width!==bmp.width||canvas.height!==bmp.height)){
        canvas.width=bmp.width;canvas.height=bmp.height;
      }
      if(pCtx)pCtx.drawImage(bmp,0,0);
      bmp.close();
      phoneSeq=Math.max(phoneSeq,nextSeq);
      if(!phoneFeedReady){
        phoneFeedReady=true;
        activeSource();
        drawOverlay();
        if($('auto-twin-room')?.checked&&!autoCalScheduled){
          autoCalScheduled=true;
          clearTimeout(bgRoomTimer);
          bgRoomTimer=setTimeout(()=>{if(token===session&&mode==='camera'&&!frozen)calibrateRoomInBackground(token,'phone-auto-start');},500);
        }
      }else if(isHd&&!bgRoomBusy&&!analyzing){
        twinStore.pushEvent('room','Điện thoại yêu cầu khóa lại khung phòng 3D ở góc mới');
        calibrateRoomInBackground(token,'phone-hd-trigger');
      }
    }catch{
      await new Promise(r=>setTimeout(r,220));
    }
  }
}

async function startPhoneBridge(roomId){
  stop();
  phoneRoom=(roomId||'studio1').replace(/[^a-zA-Z0-9_-]/g,'')||'studio1';
  const token=session;mode='camera';cameraKind='phone';sourceBusy=true;activeSource();
  closePhoneModal();
  $('camera').disabled=true;$('upload').disabled=true;
  status(`◌ Đang nạp AI để nhận Camera Điện Thoại (phòng ${phoneRoom})…`);
  twinStore.pushEvent('room',`Kết nối Camera Điện Thoại không dây (phòng ${phoneRoom})`);
  try{
    await ensureWorkers();
    if(token!==session)return;
    $('camera').disabled=false;$('upload').disabled=false;sourceBusy=false;activeSource();
    status(`● Đang chờ khung hình từ Camera ĐT (${phoneRoom})…`);
    phonePullLoop(token);
    cameraPoseLoop(token);
    cameraAuxLoop(token);
  }catch(e){
    if(token===session){demo();toast(e.message);}
  }
}

function generateRoomCode(){
  const chars='abcdefghjkmnpqrstuvwxyz23456789';
  let out='p';
  for(let i=0;i<5;i++)out+=chars[Math.floor(Math.random()*chars.length)];
  return out;
}

function renderPhoneQr(){
  if(!lanInfoCache)return;
  const host=lanInfoCache.hostIp||location.hostname;
  const port=lanInfoCache.httpsPort||8443;
  const proto=lanInfoCache.httpsEnabled?'https':'http';
  const actualPort=lanInfoCache.httpsEnabled?port:(lanInfoCache.httpPort||location.port||8000);
  const url=phoneUrlKind==='bridge'
    ?`${proto}://${host}:${actualPort}/phone-cam.html?room=${encodeURIComponent(phoneRoom)}`
    :`${proto}://${host}:${actualPort}/?room=${encodeURIComponent(phoneRoom)}`;

  if($('phone-room-code'))$('phone-room-code').textContent=phoneRoom;
  if($('phone-url-box'))$('phone-url-box').textContent=url;
  if($('phone-modal-desc'))$('phone-modal-desc').textContent=phoneUrlKind==='bridge'
    ?'Quét mã QR bằng Camera điện thoại (chung Wi-Fi). Máy tính xử lý ảnh từ điện thoại và hiển thị cảnh 3D.'
    :'Quét mã QR để mở trực tiếp toàn bộ Studio 3D Digital Twin ngay trên trình duyệt điện thoại (có nút Đổi Cam Sau/Trước).';

  if($('tab-qr-bridge'))$('tab-qr-bridge').classList.toggle('selected',phoneUrlKind==='bridge');
  if($('tab-qr-mobile'))$('tab-qr-mobile').classList.toggle('selected',phoneUrlKind==='mobile');

  const canvas=$('qr-canvas');
  if(canvas){
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
    if(typeof globalThis.qrcode==='function'){
      try{
        const qr=globalThis.qrcode(0,'M');
        qr.addData(url);qr.make();
        const count=qr.getModuleCount();
        const pad=10,cell=(canvas.width-pad*2)/count;
        ctx.fillStyle='#0d131a';
        for(let r=0;r<count;r++)for(let c=0;c<count;c++){
          if(qr.isDark(r,c))ctx.fillRect(pad+c*cell,pad+r*cell,Math.ceil(cell),Math.ceil(cell));
        }
      }catch{}
    }else{
      ctx.fillStyle='#14181f';ctx.font='600 12px sans-serif';ctx.textAlign='center';
      ctx.fillText('Mở link HTTPS bên phải',canvas.width/2,canvas.height/2);
    }
  }
}

function closePhoneModal(){
  clearInterval(phoneModalTimer);phoneModalTimer=null;
  const m=$('phone-modal');if(m)m.hidden=true;
}

async function openPhoneModal(){
  const m=$('phone-modal');if(!m)return;
  if(!phoneRoom||phoneRoom==='studio1')phoneRoom=generateRoomCode();
  m.hidden=false;
  try{
    const r=await fetch('api/lan-info',{cache:'no-store'});
    if(r.ok)lanInfoCache=await r.json();
  }catch{}
  if(!lanInfoCache){
    lanInfoCache={hostIp:location.hostname,httpsPort:8443,httpPort:location.port||8000,httpsEnabled:false};
  }
  renderPhoneQr();
  const st=$('phone-conn-status');
  if(st){st.className='phone-conn-status';st.textContent='○ Đang chờ tín hiệu từ điện thoại…';}
  clearInterval(phoneModalTimer);
  phoneModalTimer=setInterval(async()=>{
    if(m.hidden){clearInterval(phoneModalTimer);return;}
    try{
      const sr=await fetch(`api/cam/status?room=${encodeURIComponent(phoneRoom)}`,{cache:'no-store'});
      if(!sr.ok)return;
      const sd=await sr.json();
      if(sd.senderConnected&&st){
        st.className='phone-conn-status connected';
        st.textContent=`● Đã nhận Camera ĐT (${sd.width}×${sd.height} · khung #${sd.seq})! Tự động bật 3D…`;
        clearInterval(phoneModalTimer);phoneModalTimer=null;
        setTimeout(()=>{if(!m.hidden)startPhoneBridge(phoneRoom);},450);
      }
    }catch{}
  },650);
}

if($('phone-cam-btn'))$('phone-cam-btn').onclick=openPhoneModal;
if($('phone-modal-close'))$('phone-modal-close').onclick=closePhoneModal;
if($('phone-modal'))$('phone-modal').onclick=e=>{if(e.target===$('phone-modal'))closePhoneModal();};
if($('tab-qr-bridge'))$('tab-qr-bridge').onclick=()=>{phoneUrlKind='bridge';renderPhoneQr();};
if($('tab-qr-mobile'))$('tab-qr-mobile').onclick=()=>{phoneUrlKind='mobile';renderPhoneQr();};
if($('phone-copy-url'))$('phone-copy-url').onclick=async()=>{
  const text=$('phone-url-box')?.textContent;if(!text)return;
  try{await navigator.clipboard.writeText(text);toast('Đã sao chép link HTTPS để gửi qua Zalo/Telegram mở trên ĐT.');}
  catch{toast('Hãy bôi đen & copy link trong khung URL.');}
};
if($('phone-start-listen'))$('phone-start-listen').onclick=()=>startPhoneBridge(phoneRoom);

if($('sim-camera'))$('sim-camera').onclick=async()=>{
  const chosen=SAMPLE_CASES.find(s=>s.id===activeSampleId)||SAMPLE_CASES[2];
  try{
    $('sim-camera').disabled=true;
    await globalThis.__spatialLab.startSyntheticCamera(chosen.url);
    $('camera').classList.remove('selected');
    $('sim-camera').classList.add('selected');
  }catch(e){
    toast('Không mở được luồng mô phỏng: '+e.message);
  }finally{
    $('sim-camera').disabled=false;
  }
};

if($('recalibrate-room'))$('recalibrate-room').onclick=()=>{
  if(mode==='camera'&&!frozen&&!bgRoomBusy)calibrateRoomInBackground(session,'manual-refresh');
};
$('auto-twin-room').onchange=()=>{
  if(waitingForRoom())calibrateRoomInBackground(session,'auto-enabled');
  refresh(true);
};

if($('replay-toggle'))$('replay-toggle').onclick=()=>{
  if(!twinStore.history.length)return;
  replayActive=!replayActive;
  if(replayActive){
    replayIndex=Math.max(0,twinStore.history.length-1);
    $('replay-slider').value=String(replayIndex);
  }
  activeSource();
  refresh(true);
};

if($('replay-slider'))$('replay-slider').oninput=()=>{
  if(!twinStore.history.length)return;
  replayActive=true;
  replayIndex=clamp(+$('replay-slider').value,0,twinStore.history.length-1);
  activeSource();
  refresh(true);
};

if($('clear-events'))$('clear-events').onclick=()=>{
  twinStore.events=[];
  const evHost=$('twin-events');if(evHost)evHost.dataset.topId='';
  renderTwinTelemetry(true);
};

function updateSampleCards(){
  document.querySelectorAll('.sample-card').forEach(c=>c.classList.toggle('active',c.dataset.sample===activeSampleId));
}

function renderSampleGallery(){
  const host=$('sample-gallery');if(!host)return;
  host.replaceChildren();
  for(const s of SAMPLE_CASES){
    const btn=document.createElement('button');
    btn.type='button';btn.className='sample-card';btn.dataset.sample=s.id;
    btn.innerHTML=`<img src="${s.url}" alt="${s.title}" loading="lazy"><div class="sample-meta"><b>${s.title}</b><small>${s.desc}</small><div class="sample-badges">${s.badges.map(b=>`<span>${b}</span>`).join('')}</div></div>`;
    btn.onclick=()=>loadSampleCase(s);
    host.append(btn);
  }
  updateSampleCards();
}

async function analyzeImageUrl(url,label,opts={}){
  stop();const token=session;mode='image';sourceBusy=true;activeSource();
  $('camera').disabled=true;$('upload').disabled=true;status(`◌ Đang nạp ${label}…`);
  let loadedOk=false;
  try{
    await new Promise((resolve,reject)=>{$('photo').onload=resolve;$('photo').onerror=()=>reject(new Error('Không đọc được ảnh.'));$('photo').src=url;});
    if(token!==session)return;
    const bmp=await capture($('photo'));
    snapshot=document.createElement('canvas');snapshot.width=bmp.width;snapshot.height=bmp.height;
    snapshot.getContext('2d').drawImage(bmp,0,0);bmp.close();
    snapshotTime=new Date().toISOString();
    loadedOk=true;
    refresh(true);
    if(!opts.auto3D){
      await ensureWorkers();
      if(token!==session)return;
      status(`◌ ${label}: đang phân tích vật thể và người đa góc nhìn…`);
      if(objectReady){
        accept(await inferObject(await capture(snapshot),null,token,true),true);
        const scanList=$('scan').checked?tileRegions:stillHalfRegions;
        for(let i=0;i<scanList.length;i++){
          if(token!==session)return;
          accept(await inferObject(await capture(snapshot),scanList[i],token,true),true);
        }
      }
      if(token!==session)return;
      const pose=await inferPose(await capture(snapshot),token,true);
      if(token!==session)return;
      accept(pose,true);
      if($('body-shape').checked&&token===session){
        await analyzeBody(snapshot,pose.result,token);
        if(token!==session)return;
        await rescueMissedPeopleFromBody(snapshot,token);
      }
      if(token===session){
        status(`● Đã phân tích ${label} · bấm Chụp & dựng phòng chi tiết để dựng toàn phòng`);
      }
    }
  }catch(err){
    if(token===session){status('Phân tích ảnh chưa hoàn tất');toast(err.message);}
    return;
  }finally{
    if(opts.revoke)URL.revokeObjectURL(url);
    if(token===session){$('camera').disabled=false;$('upload').disabled=false;sourceBusy=false;activeSource();}
  }
  if(loadedOk&&opts.auto3D&&token===session&&mode==='image'){
    await runDepthAnalysis();
  }
}

async function loadSampleCase(s){
  if(analyzing||sourceBusy){toast('Đang xử lý khung hình hiện tại, vui lòng đợi xong hoặc bấm Hủy.');return;}
  activeSampleId=s.id;updateSampleCards();
  await analyzeImageUrl(s.url,`ảnh ví dụ "${s.title}"`,{auto3D:$('sample-auto-3d')?.checked});
}

$('upload').onclick=()=>$('file').click();
async function startVideo(source,name,resumeTime=0){
  stop();const token=session;mode='camera';cameraKind='videofile';sourceBusy=true;activeSource();
  activeVideo={source,name};
  $('camera').disabled=true;$('upload').disabled=true;status(`◌ Đang nạp video "${name}"…`);
  try{
    const url=typeof source==='string'?source:(videoObjectUrl=URL.createObjectURL(source));
    const v=$('video');
    v.srcObject=null;v.loop=true;v.muted=true;v.playsInline=true;v.controls=true;v.preload='auto';
    await new Promise((resolve,reject)=>{
      const finish=(error)=>{
        clearTimeout(timer);
        v.removeEventListener('loadeddata',ready);
        v.removeEventListener('error',failed);
        if(error)reject(error);else resolve();
      };
      const ready=()=>finish();
      const failed=()=>finish(new Error('Không giải mã được video. Thử MP4 mã hóa H.264 hoặc WebM.'));
      const timer=setTimeout(()=>finish(new Error('Chờ quá lâu mà video chưa có khung hình. Thử lại với MP4 (H.264) hoặc WebM.')),12000);
      v.addEventListener('loadeddata',ready);
      v.addEventListener('error',failed);
      v.src=url;
      if(v.readyState>=2)ready();
    });
    if(token!==session)return;
    if(resumeTime>0&&Number.isFinite(v.duration))v.currentTime=Math.min(resumeTime,Math.max(0,v.duration-.05));
    await v.play();
    if(token!==session)return;
    await capture(v).then(b=>b.close());
    if(token!==session)return;
    if(source==='samples/clip-2.mp4'&&$('auto-twin-room').checked){
      try{await loadRecordedRoom(token);}catch(e){if(token===session)$('depth-info').textContent='Đang quét lại phòng từ video · '+e.message;}
      if(token!==session)return;
    }
    // Render live video immediately in 3D viewport while WASM workers & depth lock warm up (<0.3s)
    renderer?.setBackground(v,cfg());
    refresh(true);
    clearInterval(videoPreviewTimer);
    videoPreviewTimer=setInterval(()=>{
      if(token===session&&mode==='camera'&&!frozen&&!liveDepth&&!replayActive&&observedMode()==='observed'&&snapshot?.roomEvidence?.prepared){
        if(v.seeking||v.readyState<2)return;
        const current=sampleSourceFrame(v);
        if(current&&(!foregroundStamp||current!==foregroundStamp&&
          (v.paused||current.observedAtMs-foregroundStamp.observedAtMs>250||Math.abs(current.mediaTimeS-foregroundStamp.mediaTimeS)>1))){
          const exposure=imageCanvas(v,sourceW,sourceH);
          showObservedPeople(exposure,personMask(sourceW,sourceH),current);
        }
        return;
      }
      if(token!==session||mode!=='camera'||frozen||depthCloud&&!snapshot?.roomEvidence?.prepared){
        clearInterval(videoPreviewTimer);videoPreviewTimer=null;return;
      }
      if(!depthCloud||observedMode()!=='volume')renderer?.setBackground(v,cfg());
    },120);
    twinStore.pushEvent('room',`Phát video thực tế "${name}" qua hệ thống Bản sao số`);
    if($('auto-twin-room').checked&&!twinStore.roomLocked)calibrateRoomInBackground(token,'video-auto-start');
    cameraAuxLoop(token);
    try{
      await ensureWorkers();
    }catch(error){
      if(token!==session)return;
      sourceBusy=false;activeSource();$('camera').disabled=false;$('upload').disabled=false;
      status('● Video đang phát · chưa nạp được mô hình AI');
      toast(error.message);
      return;
    }
    if(token!==session)return;
    $('camera').disabled=false;$('upload').disabled=false;sourceBusy=false;activeSource();
    status(`● Đang chạy Bản sao số trên video "${name}"`);
    cameraPoseLoop(token);
  }catch(e){
    if(token===session){
      stop();mode='camera';cameraKind='videofile';activeSource();refresh(true);
      $('scene-label').textContent='VIDEO / LỖI NGUỒN';
      $('snapshot-note').textContent=e.message;
      status(`Không phát được video "${name}" · ${e.message}`);
    }
  }
}

$('sample-video').onchange=e=>{
  const select=e.currentTarget,url=select.value,name=select.selectedOptions[0].textContent;
  if(!url)return;
  select.value='';activeSampleId=null;updateSampleCards();
  startVideo(url,name);
};
$('file').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;
  if(f.type.startsWith('video/')||/\.(mp4|m4v|mov|webm|ogv)$/i.test(f.name)){
    if(f.size>250*1024*1024)return toast('Vui lòng chọn video dưới 250 MB.');
    activeSampleId=null;updateSampleCards();
    await startVideo(f,f.name);
    return;
  }
  if(!f.type.startsWith('image/'))return toast('Chọn ảnh (JPG/PNG/WebP) hoặc video (MP4/MOV/WebM).');
  if(f.size>20*1024*1024)return toast('Vui lòng chọn ảnh dưới 20 MB.');
  activeSampleId=null;updateSampleCards();
  await analyzeImageUrl(URL.createObjectURL(f),'ảnh tải lên',{revoke:true,auto3D:false});
};

const changeEngine=()=>{
  const video=activeVideo,resumeTime=$('video').currentTime;
  const previous=mode;stop();
  abortPoseInit?.();abortPoseInit=null;poseWorker?.terminate();poseWorker=null;poseReady=false;poseLoading=null;
  if(posePending){clearTimeout(posePending.timer);posePending.reject(new Error('Đã đổi cấu hình'));posePending=null;}
  abortObjInit?.();abortObjInit=null;objWorker?.terminate();objWorker=null;objReady=false;objectReady=false;objLoading=null;
  if(objPending){clearTimeout(objPending.timer);objPending.reject(new Error('Đã đổi cấu hình'));objPending=null;}
  if(video){startVideo(video.source,video.name,resumeTime);return;}
  demo();
  toast(`Đã chọn ${$('pose-engine').selectedOptions[0].text}, ${$('quality').selectedOptions[0].text}. ${previous==='demo'?'':'Bật lại camera hoặc tải ảnh để áp dụng.'}`);
};
$('mask-overlay').onchange=drawOverlay;
$('human-only').onchange=changeEngine;$('quality').onchange=changeEngine;$('pose-engine').onchange=changeEngine;
if($('use-server-ai'))$('use-server-ai').onchange=()=>{
  toast($('use-server-ai').checked?'Đã chọn YOLO trên server để nhận diện vật thể.':'Đã chuyển về nhận diện trên trình duyệt.');
  if(mode==='camera')ensureObjWorker();
};

['threshold','height','fov','camera-height','smoothing'].forEach(id=>$(id).oninput=()=>{
  if((surveyModel||surveyPoints)&&['fov','camera-height'].includes(id))
    resetFloorSurvey('Thông số camera đã đổi. Chụp và chọn lại mốc sàn.');
  $('threshold-value').textContent=$('threshold').value+'%';
  $('height-value').textContent=(+$('height').value/100).toFixed(2)+' m';
  $('fov-value').textContent=$('fov').value+'°';
  $('camera-height-value').textContent=(+$('camera-height').value/100).toFixed(2)+' m';
  $('smoothing-value').textContent=$('smoothing').value+'%';
  if(mode==='demo'){demo();return;}
  refresh(true);
  if(depthField&&['height','fov','camera-height'].includes(id))rebuildDepth();
});

['grid','wire','background','boxes','skeleton','models','isolate','toggle-labels','toggle-links','toggle-skeleton3d','toggle-room','toggle-occluded'].forEach(id=>{
  const el=$(id);if(el)el.onchange=()=>refresh(true);
});
if($('toggle-hd-texture'))$('toggle-hd-texture').onchange=()=>{
  const dm=$('depth-mode');
  if(dm&&(dm.value==='architectural'||dm.value==='hybrid')){
    dm.value=$('toggle-hd-texture').checked?'hybrid':'architectural';
  }
  refresh(true);
};
if($('depth-mode'))$('depth-mode').onchange=()=>{
  const hd=$('toggle-hd-texture'),dm=$('depth-mode');
  if(hd&&dm){
    if(dm.value==='hybrid')hd.checked=true;
    else if(dm.value==='architectural')hd.checked=false;
  }
  refresh(true);
  if(dm.value==='volume')$('perspective').click();
  if(dm.value==='observed')$('camera-view').click();
};
if($('toggle-sampled-color'))$('toggle-sampled-color').onchange=()=>{if(depthField&&mode!=='demo')rebuildDepth();else refresh(true);};
$('predicted').onchange=()=>{if(mode==='demo')demo();else if(depthField)rebuildDepth();else refresh(true);};
$('scan').onchange=()=>{
  if(!$('scan').checked)tiles=[];
  toast($('scan').checked?'Đã bật quét 4 vùng để tìm vật nhỏ và người ở xa.':'Đã tắt quét vùng để ưu tiên tốc độ.');
};

for(const [id,view] of [['reset','orbit'],['perspective','orbit'],['top','top'],['camera-view','camera'],['left-view','left'],['right-view','right'],['back-view','back'],['auto-orbit','auto']]){
  const el=$(id);if(!el)continue;
  el.onclick=()=>{
    renderer?.view(view==='orbit'&&observedMode()==='volume'?'volume-default':view);
    document.querySelectorAll('.view-buttons button').forEach(b=>b.classList.toggle('selected',b.id===(id==='reset'?'perspective':id)));
  };
}
const focusSelected=()=>{
  const o=items.find(x=>x.id===selection)||items.find(x=>x.class==='person')||items[0];
  if(!o)return toast('Chưa có đối tượng để soi gần.');
  selection=o.id;refresh(true);renderer?.focusOn?.(o);
  document.querySelectorAll('.view-buttons button').forEach(b=>b.classList.remove('selected'));
};
const snap3D=()=>{
  const dataUrl=renderer?.screenshot?.();
  if(!dataUrl)return toast('Khung 3D chưa sẵn sàng để chụp.');
  const a=document.createElement('a');a.href=dataUrl;a.download=`spatial-lab-3d-${Date.now()}.png`;a.click();
  toast('Đã lưu ảnh chụp không gian 3D (PNG).');
};
if($('focus-selected'))$('focus-selected').onclick=focusSelected;
if($('btn-focus-person'))$('btn-focus-person').onclick=focusSelected;
if($('snap-3d'))$('snap-3d').onclick=snap3D;
if($('btn-snap-3d'))$('btn-snap-3d').onclick=snap3D;
if($('floorplan'))$('floorplan').onclick=e=>{
  const r=$('floorplan').getBoundingClientRect(),mx=e.clientX-r.left,my=e.clientY-r.top;
  let best=null,bestD=Infinity;
  for(const h of floorplanHits){const d=Math.hypot(mx-h.x,my-h.y);if(d<=h.r&&d<bestD){best=h.id;bestD=d;}}
  if(best){
    selection=best;refresh(true);
    const o=items.find(x=>x.id===best);if(o)renderer?.focusOn?.(o);
    document.querySelectorAll('.view-buttons button').forEach(b=>b.classList.remove('selected'));
  }
};
$('fullscreen').onclick=async()=>{try{document.fullscreenElement?await document.exitFullscreen():await $('viewport').requestFullscreen();}catch{toast('Trình duyệt không hỗ trợ toàn màn hình.');}};

function download(text,name,type){const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}

$('export').onclick=()=>{
  if(observedMode()==='volume'){
    const room=currentVolumeRoom();
    if(!room)return toast('Đang dựng mô hình phòng.');
    download(JSON.stringify({version:30,representation:'solid-room',metric:false,
      units:'relative scene units',coordinateSystem:'Y up, calibrated camera pose in room coordinates',
      time:new Date().toISOString(),source:cameraKind,mediaTimeS:volumePeople.observationTimeS??null,
      room,people:volumePeople,relations:lastSceneGraph},null,2),'spatial-volume-room.json','application/json');
    return;
  }
  download(JSON.stringify({
    version:18,
    time:new Date().toISOString(),
    source:mode,
    poseObservation:replayActive?twinStore.history[replayIndex]?.observation:liveStreamActive()&&!liveDepth?poseObservation(performance.now()):null,
    snapshotTime,
    representation:depthField?'Real-time 3D Digital Twin: interpolated human + OneEuroFilter + RANSAC room planes + 3D scene graph':'Multi-angle 3D human + object lifting + 3D scene graph',
    coordinateSystem:'X right, Y up, forward -Z; camera-relative units',
    calibration:{...cfg(),measured:false,floorMap:surveyModel},
    floorPositionsM:surveyModel&&!replayActive?items.filter(o=>o.floorPositionM).map(o=>({id:o.id,...o.floorPositionM})):[],
    metrology:twinStore.profiler.summary(),
    room:depthCloud?.roomShell?{
      locked:twinStore.roomLocked,
      bounds:depthCloud.roomShell.bounds,
      confirmedPlanes:depthCloud.roomShell.confirmed,
      structuralPlanes:depthCloud.structuralPlanes,
      observedBackground:snapshot?.roomEvidence?.manifest||null,
      inpaintedOccludedCells:depthCloud.occludedMesh?.inpaintedCells||0
    }:null,
    depth:depthField?{
      model:'Depth Anything V2 Small q8',metric:false,
      width:depthField.width,height:depthField.height,near:depthField.near,far:depthField.far,
      scaleFactor:depthField.scaleFactor||1,scaleReference:depthField.scaleReference||'display scale'
    }:null,
    semantic:semanticResult?{
      model:'SegFormer B0 ADE20K',width:semanticResult.width,height:semanticResult.height,
      labels:semanticResult.labels,areas:semanticResult.areas
    }:null,
    sceneGraph:lastSceneGraph,
    relations:C.sceneRelations(items,depthField,depthCloud?.roomShell||null),
    events:twinStore.events.slice(0,30),
    objects:items.map(({surface,...o})=>({
      ...o,
      mesh:surface?{vertices:surface.vertices,method:surface.method,hasSampledVertexColors:Boolean(surface.colors)}:null
    }))
  },null,2),'spatial-lab-v18.json','application/json');
  toast('Đã xuất dữ liệu cảnh 3D, đồ thị liên kết và thông số đo lường v18.');
};

if($('export-ditto'))$('export-ditto').onclick=()=>{
  const dittoDoc=twinStore.toDittoJSON({
    sourceMode:mode,
    poseBackend:workerBackend||'browser',
    calibration:{...cfg(),floorMap:surveyModel}
  });
  download(JSON.stringify(dittoDoc,null,2),'spatial-twin-ditto-v19.json','application/json');
  toast('Đã xuất trạng thái Bản sao số chuẩn Eclipse Ditto / OpenTwins (JSON).');
};

if($('export-benchmark-md'))$('export-benchmark-md').onclick=()=>{
  const md=twinStore.toBenchmarkMarkdown({
    sourceMode:cameraKind==='phone'?`phone-bridge (${phoneRoom})`:mode,
    poseBackend:workerBackend||'wasm',
    rendererType:renderer?.type||'WebGL'
  });
  download(md,'spatial-lab-benchmark-v19.md','text/markdown;charset=utf-8');
  toast('Đã xuất báo cáo đo kiểm khoa học chuẩn Measurement (.md).');
};

if($('export-benchmark-csv'))$('export-benchmark-csv').onclick=()=>{
  download(twinStore.toBenchmarkCSV(),'spatial-lab-telemetry-v19.csv','text/csv;charset=utf-8');
  toast('Đã xuất chuỗi dữ liệu đo độ trễ & nhịp AI (.csv).');
};

$('export-ply').onclick=()=>{
  if(!depthCloud)return;
  if(observedMode()==='volume'){
    const room=currentVolumeRoom();if(!room)return;
    const parts=[...($('toggle-room').checked?room.parts:[]),...($('models').checked?volumePeople.parts:[])];
    const visible=$('isolate').checked?parts.filter(p=>(p.entityId||p.id)===selection):parts;
    download(volumePLY(visible),'spatial-volume-room.ply','application/octet-stream');return;
  }
  const box=$('isolate').checked?items.find(o=>o.id===selection)?.bbox:null;
  if(observedMode()==='observed'&&depthCloud.observed){
    const layers=[$('toggle-room').checked&&depthCloud.observed,$('models').checked&&depthCloud.foreground];
    download(observedPLY(layers,box,cfg()),'spatial-lab-observed-room.ply','application/octet-stream');
    toast('Đã xuất các lớp bề mặt quan sát đang bật, với độ sâu tương đối.');return;
  }
  download(C.cloudPLY(depthCloud,box,cfg()),'spatial-lab-room-v18.ply','application/octet-stream');
  toast('Đã xuất mô hình PLY (bao gồm bề mặt phòng quan sát và vùng nền khuất đã nội suy).');
};

window.addEventListener('beforeunload',()=>{
  stream?.getTracks().forEach(t=>t.stop());
  closeServerSocket();
  poseWorker?.terminate();objWorker?.terminate();depthWorker?.terminate();semanticWorker?.terminate();bodyWorker?.terminate();
});
new ResizeObserver(()=>requestAnimationFrame(drawOverlay)).observe($('overlay'));
if($('floorplan'))new ResizeObserver(()=>requestAnimationFrame(drawFloorplan)).observe($('floorplan'));
if($('twin-sparkline'))new ResizeObserver(()=>requestAnimationFrame(()=>renderTwinTelemetry(true))).observe($('twin-sparkline'));
renderSampleGallery();

// Lightweight watchdog heartbeat: advances occlusion prediction ONLY when AI hasn't ticked in >140ms
setInterval(()=>{
  if(mode==='camera'&&!frozen&&(poseReady||volumeExposure)&&!document.hidden&&uiTab==='studio'&&!replayActive){
    if(performance.now()-lastSceneUpdateAt>360)refresh();
  }
},180);

createRenderer($('viewport'),id=>{selection=id;refresh(true);},(fps,type)=>{$('ui-rate').textContent=fps+' Hz';$('renderer-type').textContent=type;})
  .then(r=>{
    renderer=r;
    if(mode==='demo')demo();
    else{
      if(depthCloud){renderer.setDepthScene(depthCloud,snapshot);renderer.setObservedPeople(depthCloud.foreground,depthCloud.registration);}
      refresh(true);
    }
    renderer.view(observedMode()==='volume'?'volume-default':'camera');
  })
  .catch(e=>toast('Không mở được cảnh: '+e.message));

function updateAnalysis(){
  const host=$('scene-analysis');host.replaceChildren();
  const paragraph=text=>{const p=document.createElement('p');p.textContent=text;host.append(p);};
  if(observedMode()==='volume'){
    const room=currentVolumeRoom();
    if(!room){paragraph('Đang ước lượng cấu trúc phòng từ nguồn hình.');return;}
    const b=room.bounds;
    paragraph(`Khung phòng ước lượng: rộng ${(b.rightX-b.leftX).toFixed(2)}, sâu ${(b.frontZ-b.backZ).toFixed(2)}, cao ${(b.ceilY-b.floorY).toFixed(2)} đơn vị mô hình.`);
    paragraph('Chọn bàn, màn hình hoặc ghế để xem kích thước, độ sâu và khoảng cách. Tỷ lệ tuyệt đối cần mốc đo thực địa.');
    if(room.fit?.endpointCount){
      const f=room.fit;
      paragraph(`Kiểm tra lại ${f.endpointCount} đầu mép màn hình dùng để dựng phòng: sai số tái chiếu RMS ${f.reprojectionRmsPx.toFixed(1)} px. Thứ tự gần–xa đồng thuận với bản đồ độ sâu ở ${f.depthOrderAgree}/${f.depthOrderCompared} cặp màn hình.`);
    }
    if(room.observedFit){
      const f=room.observedFit;
      paragraph(`Chiếu lại ${f.count} đồ nội thất về ảnh ${f.width} × ${f.height}: tâm lệch trung vị ${f.medianCenterErrorPx.toFixed(1)} px, độ chồng lấp vùng ảnh trung vị ${Math.round(100*f.medianIoU)}%.`);
    }
    if(volumePeople.unplaced.length)paragraph(`${volumePeople.unplaced.length} người có quan sát nhưng chưa đủ căn cứ để đặt vào phòng.`);
    return;
  }
  if(mode==='demo'){
    paragraph('Cảnh mẫu Bản sao số V18 mô phỏng đồng thời: nhận diện người trên mọi góc nhìn (chính diện, chếch 45°, profile 90°, quay lưng, cận cảnh webcam, đa người) và tái tạo phòng 3D lấp đầy vùng khuất phía sau người.');
  }else if(mode==='camera'&&!frozen){
    paragraph(`Chế độ Bản sao số 3D thời gian thực (Dual-Loop): Luồng người chạy độc lập trên ${workerBackend.toUpperCase()} kết hợp bộ lọc khử rung 1€ Filter và nội suy chuyển động.  ${twinStore.roomLocked?'Khung phòng 3D đã được khóa.':'đang chuẩn bị khung phòng 3D nền.'}`);
  }
  const peopleItems=items.filter(o=>o.class==='person');
  const seatedCount=peopleItems.filter(p=>p.posture?.support==='sitting').length;
  const standingCount=peopleItems.filter(p=>p.posture?.support==='standing').length;
  if(peopleItems.length){
    paragraph(`Tổng số người trong phòng: ${peopleItems.length} (ngồi: ${seatedCount} · đứng: ${standingCount}${peopleItems.length-seatedCount-standingCount>0?' · khác/chưa rõ: '+(peopleItems.length-seatedCount-standingCount):''})${lastGroundInfo?` · hiệu chuẩn sàn từ ${lastGroundInfo.source}`:''}.`);
  }
  for(const p of peopleItems.slice(0,6)){
    const vp=p.viewpoint;
    paragraph(`${p.name} ${p.id}: "${p.posture?.label||'chưa rõ'}"${p.placement?' · '+p.placement:''}${vp?` · hướng ${vp.facing} (${vp.bodyYaw}°) · đầu ${vp.headLabel}`:''}${p.predicting?' · [Đang dự đoán bù khuất]':''}.`);
  }
  if(depthCloud?.roomShell&&$('predicted').checked){
    const b=depthCloud.roomShell.bounds;
    const inpainted=depthCloud.occludedMesh?.inpaintedCells||0;
    paragraph(`Không gian phòng 3D ước lượng: rộng ~${b.width.toFixed(2)} đv × cao ~${b.height.toFixed(2)} đv × sâu ~${b.depth.toFixed(2)} đv. Đã nội suy lấp liền mạch ${inpainted.toLocaleString('vi-VN')} điểm nền bị che khuất phía sau người (không để lỗ trống hay chấm rời).`);
  }else if(!depthField){
    paragraph('Chưa dựng mặt phẳng căn phòng. Bật Tự khóa phòng 3D ngầm khi mở camera hoặc bấm Chụp & dựng phòng chi tiết.');
  }
  if(semanticResult){
    paragraph('Cấu trúc vùng cảnh: '+semanticResult.areas.slice(0,7).map(a=>translateRegion(a.label)+' '+Math.round(a.ratio*100)+'%').join(' · ')+'.');
  }
  const objItems=items.filter(o=>o.class!=='person');
  const inferredObjs=objItems.filter(o=>o.inferredSeat||o.inferredTable);
  const realObjs=objItems.length-inferredObjs.length;
  const linkCount=lastSceneGraph.edges.filter(e=>e.kind!=='mount').length;
  if(objItems.length||linkCount){
    paragraph(`Vật thể & liên kết 3D: ${realObjs} vật thể quan sát${inferredObjs.length?` + ${inferredObjs.length} vật suy luận ngữ cảnh`:''} · ${linkCount} liên kết Người ↔ Vật ↔ Phòng (ngồi trên, làm việc tại, đang dùng/cầm, đặt trên, hướng nhìn).`);
  }
  const rel=C.sceneRelations(items,depthField,depthCloud?.roomShell||null);
  if(rel.length){
    const ul=document.createElement('ul');
    for(const text of rel){const li=document.createElement('li');li.textContent=text;ul.append(li);}
    host.append(ul);
  }
}

function cancelDepth(forceKill=false){
  cancelBody(forceKill);
  bgRoomBusy=false;clearTimeout(bgRoomTimer);bgRoomTimer=null;
  if(depthTask){
    clearTimeout(depthTask.timer);const task=depthTask;depthTask=null;
    task.reject(new Error('Đã hủy phân tích chiều sâu.'));
    depthWorker?.terminate();depthWorker=null;
  }else if(forceKill){
    depthWorker?.terminate();depthWorker=null;
  }
  analyzing=false;
}

function depthRequest(bitmap,token,silent=false){
  if(depthTask?.finished)return depthTask.finished.then(()=>{
    if(token!==session){bitmap.close();throw new Error('Nguồn hình đã đổi.');}
    return depthRequest(bitmap,token,silent);
  });
  const request=new Promise((resolve,reject)=>{
    if(!depthWorker)depthWorker=new Worker('depth-worker.js',{type:'module'});
    const current=depthWorker,id=++requestId;
    const timer=setTimeout(()=>{
      if(depthTask?.id===id){depthTask=null;current.terminate();depthWorker=null;reject(new Error('Chiều sâu xử lý quá lâu. Thử 252 px.'));}
    },240000);
    depthTask={id,resolve,reject,timer};
    current.onerror=e=>{
      if(depthTask?.id!==id)return;clearTimeout(timer);depthTask=null;current.terminate();depthWorker=null;
      reject(new Error('Không mở được mô hình chiều sâu: '+e.message));
    };
    current.onmessage=({data:m})=>{
      if(current!==depthWorker||token!==session)return;
      if(m.type==='progress'){$('depth-info').textContent=m.text;if(!silent)status('◌ '+m.text);}
      else if(m.id===id&&depthTask?.id===id){clearTimeout(timer);depthTask=null;m.type==='depth'?resolve(m):reject(new Error(m.message));}
    };
    current.postMessage({type:'depth',id,session:token,bitmap,resolution:+$('depth-quality').value},[bitmap]);
  });
  if(depthTask)depthTask.finished=request.then(()=>{},()=>{});
  return request;
}

function requestSemantic(frame,token){
  return new Promise(async(resolve,reject)=>{
    try{
      if(!semanticWorker)semanticWorker=new Worker('semantic-worker.js',{type:'module'});
      const w=semanticWorker,id=++requestId;
      const timer=setTimeout(()=>{
        w.terminate();if(semanticWorker===w)semanticWorker=null;semanticTask=null;
        reject(new Error('Phân vùng quá thời gian.'));
      },180000);
      semanticTask={resolve,reject,timer};
      w.onerror=e=>{clearTimeout(timer);semanticTask=null;reject(new Error('Lỗi mô hình phân vùng: '+e.message));};
      w.onmessage=({data:m})=>{
        if(w!==semanticWorker||token!==session)return;
        if(m.type==='progress')$('semantic-info').textContent=m.text;
        else if(m.id===id){clearTimeout(timer);semanticTask=null;m.type==='segment'?resolve(m):reject(new Error(m.message));}
      };
      const bitmap=await createImageBitmap(frame);
      if(w!==semanticWorker){bitmap.close();return;}
      w.postMessage({type:'segment',id,session:token,bitmap},[bitmap]);
    }catch(e){
      if(semanticTask){clearTimeout(semanticTask.timer);semanticTask=null;}
      reject(e);
    }
  });
}

async function loadRecordedRoom(token){
  const load=async url=>{const img=new Image();img.src=url;await img.decode();return imageCanvas(img);};
  const [plate,manifest,layout]=await Promise.all([load('samples/clip-2-room.png'),
    fetch('samples/clip-2-room.json').then(r=>r.json()),fetch('samples/clip-2-layout.json').then(r=>r.json())]);
  if(token!==session)return;
  const video=$('video');
  if(video.videoWidth!==manifest.width||video.videoHeight!==manifest.height||
      !cameraRegistration(imageCanvas(video,plate.width,plate.height),plate))
    throw new Error('Góc máy hiện tại khác nền phòng đã lưu');
  let raw;
  const depth=manifest.plateSha256&&manifest.plateSha256===manifest.depthForPlateSha256
    ?await load('samples/clip-2-depth.png').catch(()=>null):null;
  if(token!==session)return;
  if(depth){
    const values=new Float32Array(depth.width*depth.height);
    const pixels=depth.getContext('2d').getImageData(0,0,depth.width,depth.height).data;
    for(let i=0;i<values.length;i++)values[i]=pixels[4*i];
    raw={width:depth.width,height:depth.height,values};
  }else{
    raw=await depthRequest(await createImageBitmap(plate),token,true);
    if(token!==session)return;
  }
  snapshot=plate;snapshotTime=null;
  plate.roomEvidence={people:[],prepared:true,manifest:{...manifest,volumeLayout:layout},sourceFrame:null};
  depthRaw=raw;
  depthField=C.normalizeDepth(raw.values,raw.width,raw.height);
  observedRoomKind='registered';
  rebuildDepth();
  twinStore.lockRoom(depthCloud.roomShell,depthCloud.occludedMesh,{source:'clip-2-room',observedAt:snapshotTime});
  const ref=plate.getContext('2d').getImageData(0,0,plate.width,plate.height);
  twinStore.drift.lockReference(ref.data,plate.width,plate.height,[]);
  $('depth-info').textContent=`Phòng máy · ${manifest.registered} khung đã căn chỉnh · ${(100*manifest.coverage).toFixed(1)}% nền có quan sát · độ sâu tương đối.`;
  $('export-ply').disabled=false;$('semantic-run').disabled=false;showDepthMap();refresh(true);
}

function rebuildDepth(){
  if(!depthField||!snapshot)return;
  const roomPeople=snapshot.roomEvidence?.people??(rawFull.length&&observedMode()==='volume'?
    C.wbf([...rawFull,...tiles.flatMap(t=>t.result)],.4).filter(o=>o.class==='person'):people.tracks);
  const lockedGround=mode==='camera'?0:clamp(groundOffset,-.55,.55);
  groundOffset=lockedGround;
  const roomConfig={...cfg(),width:snapshot.width,height:snapshot.height,groundOffset:lockedGround};
  const autoVolume=observedMode()==='volume'&&!snapshot.roomEvidence?.manifest;
  calibrateRelativeDepth(autoVolume||snapshot.roomEvidence?[]:roomPeople,roomConfig);
  if(autoVolume){
    const fit=fitVisibleFloor(depthField,semanticResult,roomConfig);
    if(fit){
      for(let i=0;i<depthField.depths.length;i++)depthField.depths[i]*=fit.scale;
      depthField.near*=fit.scale;depthField.far*=fit.scale;
      depthField.scaleReference='Mặt sàn quan sát và chiều cao camera giả định';
      depthField.floorFit=roomConfig.floorFit=fit;
    }
  }
  C.denoiseDepthField(depthField);
  const imgData=snapshot._imageData||(snapshot._imageData=snapshot.getContext('2d').getImageData(0,0,snapshot.width,snapshot.height));
  const useSampled=$('toggle-sampled-color')?.checked!==false;
  const rgba=imgData&&useSampled?imgData.data:new Uint8ClampedArray(snapshot.width*snapshot.height*4);
  depthCloud=C.buildCloud(depthField,rgba,snapshot.width,snapshot.height,roomConfig,renderer?.type==='Canvas'?116:180);
  if(!imgData||!useSampled){
    for(let i=0;i<depthCloud.count;i++)depthCloud.colors.set([.42,.51,.56],i*3);
  }
  applySemanticColors();
  const personBoxes=roomPeople.map(p=>({bbox:p.bbox,depth:C.estimateDepth(p,roomConfig).depth}));
  Reconstruction.sceneGeometry(
    depthCloud,
    semanticResult,
    $('body-shape').checked?(snapshot.roomEvidence?snapshot.roomEvidence.mask:bodyMask):null,
    {...roomConfig,inferRoomPlanes:true,completeRoom:$('predicted').checked||Boolean(snapshot.roomEvidence),personBoxes}
  );
  const canonicalGround=Number.isFinite(depthCloud.roomShell?.camOriginY)
    ?roomConfig.cameraHeight-depthCloud.roomShell.camOriginY
    :lockedGround;
  groundOffset=canonicalGround;
  depthCloud.groundOffset=canonicalGround;
  depthCloud.camConfig={width:roomConfig.width,height:roomConfig.height,fov:roomConfig.fov,cameraHeight:roomConfig.cameraHeight};
  if(imgData){
    twinStore.cleanPlate.reset();
    twinStore.cleanPlate.update(imgData.data,snapshot.width,snapshot.height,roomPeople.map(p=>p.bbox).filter(Boolean));
    if(!cleanPlateCanvas)cleanPlateCanvas=document.createElement('canvas');
    if(twinStore.cleanPlate.renderToCanvas(cleanPlateCanvas))renderer?.updateCleanPlate(cleanPlateCanvas);
  }
  const planeText=depthCloud.structuralPlanes.length
    ?depthCloud.structuralPlanes.map(p=>translateRegion(p.role||p.label)+': '+Math.round(p.inlierRatio*100)+'% phẳng').join(' · ')
    :'Đã làm mượt bề mặt cảnh';
  const occCount=depthCloud.occludedMesh?.inpaintedCells||0;
  $('scene-geometry-info').textContent=`${planeText}${occCount?` · Đã lấp ${occCount} ô vùng khuất sau người`:''}.`;
  const evidence=snapshot.roomEvidence;
  const cutout=evidence?.cutout||(!evidence?personMask(snapshot.width,snapshot.height,{
    semantic:semanticResult,body:bodyMask,detections:roomPeople,boxes:(!semanticResult&&!bodyMask)?roomPeople.filter(p=>!p.polygon).map(p=>p.bbox).filter(Boolean):[] }):null);
  const roomImage=cutout?maskedLayer(snapshot,cutout,false):snapshot;
  depthCloud.observed=observedSurface(roomImage,depthField,{...roomConfig,groundOffset},depthCloud.camPitch||0);
  if(evidence?.manifest){
    const m=evidence.manifest,config=cfg(),pitch=depthCloud.camPitch||0;
    const camera={y:config.cameraHeight-groundOffset,aspect:m.width/m.height,
      tanHalfFov:Math.tan(config.fov*Math.PI/360),sinPitch:Math.sin(pitch),cosPitch:Math.cos(pitch)};
    depthCloud.roomAnchors=m.anchors.map((a,i)=>{
      const [x,y,w,h]=a.bbox,u=(x+w/2)/m.width,v=(y+h/2)/m.height;
      const depth=depthField.depths[Math.round(v*(depthField.height-1))*depthField.width+Math.round(u*(depthField.width-1))];
      const [cx,cy,cz]=roomPoint(u,v,depth,camera);
      const scale=2*depth*camera.tanHalfFov/m.width;
      return {...a,id:'R'+(i+1),name:names[a.class]||a.class,depth,x:cx,y:cy-h*scale/2,z:cz,
        w:w*scale,h:h*scale,d:Math.max(.04,w*scale*.08),layoutPlaced:true,persisted:true,approximate:true,
        bbox:[x/m.width*config.width,y/m.height*config.height,w/m.width*config.width,h/m.height*config.height],
        roomAnchor:true,depthMethod:`Nền phòng · thấy trong ${a.hits}/${m.registered} khung · độ sâu tương đối`};
    });
  }
  const baseObjects=(evidence?.detections||things.tracks).filter(o=>o.class!=='person'&&o.bbox);
  const genericConfig={...roomConfig,groundOffset};
  const genericObjects=evidence?.manifest?[]:baseObjects.map((o,i)=>({...C.lift(o,genericConfig,groundOffset,depthField),id:o.id||'A'+(i+1)}));
  if(!evidence?.manifest&&semanticResult)
    genericObjects.push(...Reconstruction.extractSemanticObjects(semanticResult,depthField,[...roomPeople,...baseObjects],genericConfig));
  rebuildVolumeRoom(genericConfig,evidence?.manifest,genericObjects);
  if(depthField.floorFit)depthCloud.volumeRoom.floorFit=depthField.floorFit;
  if(evidence?.scan&&depthCloud.volumeRoom)depthCloud.volumeRoom.scan=evidence.scan;
  renderer?.setDepthScene(depthCloud,snapshot);foregroundStamp=null;
  if(observedMode()==='observed'&&cutout&&(evidence?.segmented||(!evidence&&(bodyMask||semanticResult))))
    showObservedPeople(snapshot,cutout,evidence?.frame);
  if(cleanPlateCanvas&&cleanPlateCanvas.width>0)renderer?.updateCleanPlate(cleanPlateCanvas);
  refresh(true);
}

function showDepthMap(){
  const canvas=$('depth-map');canvas.width=depthField.width;canvas.height=depthField.height;
  const ctx=canvas.getContext('2d'),im=ctx.createImageData(canvas.width,canvas.height);
  for(let i=0;i<depthField.relative.length;i++){
    const q=depthField.relative[i];
    im.data.set([Math.round(20+q*235),Math.round(45+Math.sin(q*Math.PI*.85)*170),Math.round(130+Math.sin(q*Math.PI)*95-q*95),255],i*4);
  }
  ctx.putImageData(im,0,0);$('depth-preview').hidden=false;
}

function renderSemanticLegend(result){
  $('semantic-color').disabled=false;
  $('semantic-color').checked=false;
  const legend=$('semantic-info');legend.replaceChildren();
  if(!result.areas.length){legend.textContent='Chưa nhận diện được vùng đủ rõ.';return;}
  for(const a of result.areas.slice(0,10)){
    const line=document.createElement('span'),dotEl=document.createElement('i'),id=result.labels.indexOf(a.label);
    line.className='region-key';dotEl.style.color=`hsl(${(id*137.508)%360} 60% 62%)`;dotEl.textContent='● ';
    line.append(dotEl,document.createTextNode(translateRegion(a.label)+' '+Math.round(a.ratio*100)+'%'));
    legend.append(line);
  }
}

async function runDepthAnalysis(){
  if(mode==='demo'||analyzing||sourceBusy)return;
  stopLive();clearSemantic();cancelDepth();bodyMask=null;
  if(mode==='camera')snapshot=null;
  const token=session;analyzing=true;frozen=true;activeSource();
  $('camera').disabled=true;$('upload').disabled=true;
  status('◌ Giữ khung hình: phân tích người đa góc nhìn, vật thể, chiều sâu & mặt phẳng phòng…');
  try{
    while((posePending||objPending)&&token===session)await new Promise(r=>setTimeout(r,30));
    if(token!==session)return;
    if(!snapshot){
      const source=mode==='camera'?(getLiveFeedSource()||$('video')):$('photo');
      const bitmap=await capture(source);
      snapshot=document.createElement('canvas');snapshot.width=bitmap.width;snapshot.height=bitmap.height;
      snapshot.getContext('2d').drawImage(bitmap,0,0);bitmap.close();
      snapshotTime=new Date().toISOString();
      $('photo').src=snapshot.toDataURL('image/jpeg',.92);
    }
    people.clear();things.clear();rawFull=[];tiles=[];depthField=depthCloud=depthRaw=null;
    renderer?.setDepthScene(null);activeSource();

    // Collect masks on this exposure. Build the static world even if the
    // optional pose worker takes longer to initialise or is unavailable.
    const roomFirst=observedMode()==='volume';
    if(roomFirst)await ensureObjWorker();else await ensureWorkers();
    if(token!==session)return;

    if(objectReady){
      accept(await inferObject(await capture(snapshot),null,token,true),true);
      const scanList=$('scan').checked?tileRegions:stillHalfRegions;
      for(const region of scanList){
        if(token!==session)return;
        accept(await inferObject(await capture(snapshot),region,token,true),true);
      }
    }
    if(token!==session)return;

    let poseRes=null;
    if(!roomFirst){
      poseRes=await inferPose(await capture(snapshot),token,true);
      if(token!==session)return;
      accept(poseRes,true);
    }
    await new Promise(r=>setTimeout(r,40));
    if(token!==session)return;

    // Phase 2: Sequential Depth -> SegFormer -> BodyPix with yields so UI & WebView stay responsive
    const depthRes=await depthRequest(await createImageBitmap(snapshot),token);
    if(token!==session)return;
    await new Promise(r=>setTimeout(r,40));
    if(token!==session)return;

    const semRes=$('auto-semantic').checked
      ?await requestSemantic(snapshot,token).catch(err=>{if(token===session)$('semantic-info').textContent='Phân vùng tự động bỏ qua: '+err.message;return null;})
      :null;
    if(token!==session)return;

    if(semRes){semanticResult=semRes;renderSemanticLegend(semRes);}
    depthRaw=depthRes;
    depthField=C.normalizeDepth(depthRes.values,depthRes.width,depthRes.height);
    if(roomFirst){
      rebuildDepth();showDepthMap();
      if(depthCloud?.roomShell)twinStore.lockRoom(depthCloud.roomShell,depthCloud.occludedMesh,{source:'snapshot-3d'});
      $('export-ply').disabled=false;
      status('● Đã dựng phòng và nội thất · đang kiểm tra tư thế người');
      try{
        await ensurePoseWorker();
        if(token!==session)return;
        poseRes=await inferPose(await capture(snapshot),token,true);
        if(token!==session)return;
        accept(poseRes,true);
      }catch(e){if(token===session)$('body-info').textContent='Tư thế còn thiếu · '+e.message;}
    }
    if(poseRes&&$('body-shape').checked){
      await launchBody(await createImageBitmap(snapshot),poseRes.result,token,true).catch(err=>{if(token===session)$('body-info').textContent=err.message;});
      if(token!==session)return;
      await rescueMissedPeopleFromBody(snapshot,token);
      if(token!==session)return;
    }

    if(!roomFirst)rebuildDepth();
    showDepthMap();
    if(depthCloud?.roomShell)twinStore.lockRoom(depthCloud.roomShell,depthCloud.occludedMesh,{source:'snapshot-3d'});
    $('depth-info').textContent=`${depthRes.width} × ${depthRes.height} · ${depthCloud.count.toLocaleString('vi-VN')} điểm · ${(depthRes.inferenceMs/1000).toFixed(1)}s. Đã dựng phòng 3D & lấp vùng khuất.`;
    $('export-ply').disabled=false;$('semantic-run').disabled=false;
    status('● Hoàn tất dựng phòng 3D, người đa góc nhìn & vùng khuất');
    renderer?.view('orbit');
    document.querySelectorAll('.view-buttons button').forEach(b=>b.classList.toggle('selected',b.id==='perspective'));
  }catch(e){
    if(token===session){status('Cảnh sâu chưa hoàn tất · có thể thử lại');$('depth-info').textContent=e.message;toast(e.message);}
  }finally{
    if(token===session){analyzing=false;$('camera').disabled=false;$('upload').disabled=false;activeSource();refresh(true);}
  }
}
$('analyze-depth').onclick=runDepthAnalysis;

$('cancel-depth').onclick=()=>{
  session++;cancelDepth();$('camera').disabled=false;$('upload').disabled=false;
  $('depth-info').textContent='Đã hủy phân tích phòng.';
  status(liveStreamActive()?'● Tiếp tục camera trực tiếp':'Đã hủy · khung hình vẫn được giữ');
  activeSource();
  if(liveStreamActive()){
    if(cameraKind==='phone')phonePullLoop(session);
    cameraPoseLoop(session);cameraAuxLoop(session);
  }
};

$('resume').onclick=()=>{
  if(analyzing||mode!=='camera')return;
  if(!stream&&cameraKind==='webcam')return;
  stopLive();frozen=false;replayActive=false;
  // Keep the calibrated 3D Room Twin locked when resuming camera so user moves inside the 3D room!
  if(!$('auto-twin-room')?.checked){
    bodyMask=null;bodyMaskPoses=[];$('body-map').hidden=true;
    clearSemantic();snapshot=null;depthField=depthCloud=depthRaw=null;
    twinStore.roomLocked=false;
    renderer?.setDepthScene(null);$('depth-preview').hidden=true;$('export-ply').disabled=true;
  }
  people.clear();lastPoseAt=lastObjAt=0;
  activeSource();status('● Camera Bản sao số tiếp tục trực tiếp');
  if(cameraKind==='phone')phonePullLoop(session);
  cameraPoseLoop(session);cameraAuxLoop(session);
};

function calibrateRelativeDepth(roomPeople,roomConfig){
  if(!depthRaw)return;
  const W=depthRaw.width,H=depthRaw.height,vals=depthRaw.values;
  let min=Infinity,max=-Infinity;
  for(let i=0;i<vals.length;i++){const v=vals[i];if(Number.isFinite(v)){if(v<min)min=v;if(v>max)max=v;}}
  const span=Math.max(1e-6,max-min);
  const sampleInv=p=>{
    const k=p.keypoints;
    const ids=[11,12].every(i=>C.valid(k?.[i],.45))?[11,12]:[5,6].every(i=>C.valid(k?.[i],.42))?[5,6]:[0];
    const x=ids.reduce((a,i)=>a+k[i].x,0)/ids.length,y=ids.reduce((a,i)=>a+k[i].y,0)/ids.length;
    const u=clamp(Math.round(x/roomConfig.width*(W-1)),0,W-1),v=clamp(Math.round(y/roomConfig.height*(H-1)),0,H-1);
    return clamp((vals[v*W+u]-min)/span,0,1);
  };

  const refs=roomPeople.filter(p=>C.valid(p.keypoints?.[0],.42)||C.valid(p.keypoints?.[5],.42));
  const pairs=refs.map(ref=>{
    const est=C.estimateDepth(ref,roomConfig);
    return {ref,inv:sampleInv(ref),est:est.depth,method:est.method};
  }).filter(x=>Number.isFinite(x.est)&&x.est>=.45&&x.est<=10);

  let near=1.25,far=3.6,refLabel='tỉ lệ phòng chuẩn';
  if(pairs.length>=2){
    pairs.sort((a,b)=>a.inv-b.inv);
    const lo=pairs[0],hi=pairs[pairs.length-1];
    if(hi.inv-lo.inv>.08&&lo.est>hi.est*.92){
      const invZLo=1/lo.est,invZHi=1/hi.est;
      const A=(invZHi-invZLo)/(hi.inv-lo.inv);
      const B=invZLo-A*lo.inv;
      if(A>.05&&B>.06){
        const rawFar=clamp(1/B,2.8,6.2);
        const rawNear=clamp(1/(A+B),.75,rawFar*.68);
        near=rawNear;far=clamp(rawFar,near*1.55,near*2.85);
        refLabel=`khớp tuyến tính ${pairs.length} người`;
      }
    }
  }
  if(refLabel==='tỉ lệ phòng chuẩn'&&pairs.length>=1){
    const medEst=[...pairs].sort((a,b)=>a.est-b.est)[Math.floor(pairs.length/2)].est;
    const medInv=[...pairs].sort((a,b)=>a.inv-b.inv)[Math.floor(pairs.length/2)].inv;
    const ratio=2.25;
    const invZMid=1/medEst;
    const invZFar=invZMid/(1+medInv*(ratio-1));
    far=clamp(1/invZFar,2.4,5.8);
    near=clamp(far/ratio,.55,far*.65);
    refLabel=`${pairs[0].ref.id??'Người trong khung'} · ${pairs[0].method}`;
  }

  depthField=C.normalizeDepth(vals,W,H,near,far);
  depthField.scaleFactor=1;
  depthField.scaleReference=refLabel;
}

function sceneDescription(){
  if(replayActive)return 'Bản sao số 3D · Đang xem lại lịch sử chuyển động';
  if(observedMode()==='volume'){
    const room=currentVolumeRoom();
    if(!room)return 'Đang dựng cấu trúc phòng';
    const count=c=>room.entities.filter(e=>e.class===c).length;
    return `Mô hình khối · ${count('desk')} bàn · ${count('monitor')} màn hình · ${count('chair')} ghế · độ sâu ước lượng`;
  }
  if(observedMode()==='observed'&&mode!=='demo'){
    if(!depthCloud?.observed)return 'Đang dựng nền phòng từ camera';
    const evidence=snapshot?.roomEvidence?.manifest;
    return (evidence?`Nền từ ${evidence.registered} khung · ${evidence.anchors.length} vùng neo cố định`:'Bề mặt quan sát từ camera')+' · độ sâu tương đối';
  }
  if(mode==='camera'&&!frozen&&twinStore.roomLocked)return `Khung phòng ước lượng · ${twinStore.staticMap.entries.filter(e=>e.hits>=3).length} vật cố định đã neo`;
  return depthField
    ?(liveDepth?'Phòng 3D trực tiếp · đã lấp vùng khuất':'Phòng 3D & vùng khuất · khung đồng bộ')
    :people.tracks.some(p=>p.has3D)
      ?'GHUM 3D đa góc nhìn · nội suy chuyển động'
      :people.tracks.length?'MoveNet 2D → hình học xấp xỉ':'Đang tìm người & vật thể';
}

const regionNames={
  wall:'Tường',backwall:'Tường sau',leftwall:'Tường trái',rightwall:'Tường phải',
  floor:'Sàn',ceiling:'Trần',person:'Người',chair:'Ghế','swivel chair':'Ghế xoay',armchair:'Ghế bành',
  table:'Bàn','coffee table':'Bàn trà',sofa:'Sofa',bed:'Giường',
  door:'Cửa',windowpane:'Cửa sổ',cabinet:'Tủ',shelf:'Kệ',building:'Công trình',house:'Nhà',
  sky:'Bầu trời',tree:'Cây',plant:'Cây',rug:'Thảm',picture:'Tranh',painting:'Tranh',
  screen:'Bảng / Màn hình','bulletin board':'Bảng',desk:'Bàn làm việc',lamp:'Đèn',
  pillow:'Gối',cushion:'Gối',bookcase:'Giá sách',television:'Màn hình'
};
function translateRegion(label){return regionNames[label.toLowerCase()]||label;}

function clearSemantic(forceKill=false){
  if(semanticTask){
    clearTimeout(semanticTask.timer);semanticTask.reject(new Error('Đã hủy phân vùng'));semanticTask=null;
    semanticWorker?.terminate();semanticWorker=null;
  }else if(forceKill){
    semanticWorker?.terminate();semanticWorker=null;
  }
  semanticResult=null;
  const input=$('semantic-color');if(input){input.checked=false;input.disabled=true;}
  $('semantic-info').textContent='SegFormer ADE20K hỗ trợ tách tường, sàn, trần, cửa, bàn, tủ.';
}

function applySemanticColors(){
  if(!semanticResult||!$('semantic-color').checked||!depthCloud)return;
  const palette=new Map();
  for(let i=0;i<depthCloud.count;i++){
    const u=depthCloud.uvs[i*2],v=depthCloud.uvs[i*2+1];
    const x=Math.min(semanticResult.width-1,Math.floor(u*semanticResult.width));
    const y=Math.min(semanticResult.height-1,Math.floor(v*semanticResult.height));
    const id=semanticResult.map[y*semanticResult.width+x];
    if(!id)continue;
    const h=(id*137.508)%360;
    let rgb=palette.get(id);
    if(!rgb){
      const color=`hsl(${h} 58% 58%)`,canvas=applySemanticColors.canvas||(applySemanticColors.canvas=document.createElement('canvas')),ctx=canvas.getContext('2d');
      ctx.fillStyle=color;ctx.fillRect(0,0,1,1);rgb=ctx.getImageData(0,0,1,1).data;palette.set(id,rgb);
    }
    depthCloud.colors.set([rgb[0]/255,rgb[1]/255,rgb[2]/255],i*3);
  }
}

$('semantic-color').onchange=()=>{if(depthField)rebuildDepth();};
$('semantic-run').onclick=async()=>{
  if(!snapshot||!depthField||liveDepth||semanticTask)return;
  const token=session,frame=snapshot;clearSemantic();$('semantic-run').disabled=true;
  $('semantic-info').textContent='Đang phân vùng tường, sàn và đồ đạc…';
  try{
    const result=await requestSemantic(frame,token);
    if(token!==session||frame!==snapshot)return;
    semanticResult=result;renderSemanticLegend(result);rebuildDepth();updateAnalysis();
  }catch(e){
    if(token===session){$('semantic-info').textContent=e.message;toast(e.message);}
  }finally{
    if(token===session)activeSource();
  }
};

function stopLive(){
  pendingPoseFrame=null;pendingRoomScan=null;
  cancelBody();liveDepth=false;liveSceneBusy=false;liveGeneration++;
  if(depthTask&&!bgRoomBusy){
    const t=depthTask;depthTask=null;clearTimeout(t.timer);t.reject(new Error('Đã dừng cập nhật chiều sâu'));
    depthWorker?.terminate();depthWorker=null;
  }
  const b=$('live-depth');if(b){b.classList.remove('active');b.textContent='◉ Đồng bộ phòng liên tục';}
}

$('live-depth').onclick=()=>{
  if(liveDepth){
    stopLive();
    activeSource();
    if(cameraKind==='phone')phonePullLoop(session);
    cameraPoseLoop(session);cameraAuxLoop(session);
    return;
  }
  if(!liveStreamActive()||analyzing)return;
  clearSemantic();liveDepth=true;
  const generation=++liveGeneration,token=session;
  activeSource();liveLoop(token,generation);
};

async function liveLoop(token,generation){
  if(token!==session||generation!==liveGeneration||!liveDepth||mode!=='camera'||frozen)return;
  if(document.hidden||uiTab!=='studio'){setTimeout(()=>liveLoop(token,generation),500);return;}
  liveSceneBusy=true;
  try{
    while((posePending||objPending)&&token===session)await new Promise(resolve=>setTimeout(resolve,25));
    if(token!==session||generation!==liveGeneration)return;
    const src=getLiveFeedSource()||$('video');
    const bitmap=await capture(src);
    const frame=document.createElement('canvas');frame.width=bitmap.width;frame.height=bitmap.height;
    frame.getContext('2d').drawImage(bitmap,0,0);bitmap.close();
    const captured=Date.now();cancelBody();bodyMask=null;bodyMaskPoses=[];
    const [om,pm]=await Promise.all([
      objectReady?inferObject(await createImageBitmap(frame),null,token,true):Promise.resolve(null),
      inferPose(await createImageBitmap(frame),token,true)
    ]);
    if(token!==session||generation!==liveGeneration)return;
    if(om)accept(om,true);
    accept(pm,true);
    const silhouette=$('body-shape').checked
      ?launchBody(await createImageBitmap(frame),pm.result,token,true).catch(err=>{if(token===session)$('body-info').textContent=err.message;})
      :Promise.resolve();
    const result=await depthRequest(await createImageBitmap(frame),token,true);
    await silhouette;
    if(token!==session||generation!==liveGeneration)return;
    snapshot=frame;
    snapshot._imageData=frame.getContext('2d').getImageData(0,0,frame.width,frame.height);
    snapshotTime=new Date(captured).toISOString();liveSceneBusy=false;
    depthRaw=result;depthField=C.normalizeDepth(result.values,result.width,result.height);
    rebuildDepth();showDepthMap();
    if(depthCloud?.roomShell)twinStore.lockRoom(depthCloud.roomShell,depthCloud.occludedMesh,{source:'live-sync'});
    $('export-ply').disabled=false;
    $('depth-info').textContent=`Phòng 3D đồng bộ · trễ ${((Date.now()-captured)/1000).toFixed(1)}s · đã lấp vùng khuất sau người.`;
    activeSource();
  }catch(error){
    if(token!==session||generation!==liveGeneration)return;
    stopLive();$('depth-info').textContent=error.message;toast(error.message);activeSource();return;
  }finally{
    if(token===session&&generation===liveGeneration)liveSceneBusy=false;
  }
  if(token===session&&generation===liveGeneration)setTimeout(()=>liveLoop(token,generation),450);
}

function cancelBody(forceKill=false){
  if(bodyTask){
    clearTimeout(bodyTask.timer);bodyTask.reject(new Error('Đã dừng phân vùng'));bodyTask=null;
    bodyWorker?.terminate();bodyWorker=null;
  }else if(forceKill){
    bodyWorker?.terminate();bodyWorker=null;
  }
}

function elseBody(m,still){
  bodyLatency=m.latency;bodyMaskPoses=m.result.poses;bodyMask=m.result.mask;
  if(bodyMask&&!bodyMask.data.some(v=>v>=0))bodyMask=null;
  bodyMaskAt=performance.now();
  for(const raw of m.result.poses){
    const track=people.tracks.find(t=>C.poseAgreement(t.keypoints,raw.keypoints)<.32);
    if(track){
      const shape=Reconstruction.shapeFromMask(raw,bodyMask,cfg());
      if(shape)track.bodyShape=shape;
    }
  }
  $('body-info').textContent=bodyMask
    ?`BodyPix 24 vùng: hoàn tất trong ${Math.round(bodyLatency)} ms · hỗ trợ cận cảnh & tách người khỏi tường.`
    :'Chưa tách được mặt nạ người; đang dùng khung giải phẫu 3D.';
  drawBodyMask();refresh(still);
}

function launchBody(bitmap,poses,token,still,publish=true){
  return new Promise((resolve,reject)=>{
    if(bodyTask){bitmap.close();resolve();return;}
    if(!bodyWorker)bodyWorker=new Worker('body-worker.js');
    const w=bodyWorker,id=++bodyId;
    const timer=setTimeout(()=>{
      if(bodyTask?.id===id){bodyTask=null;w.terminate();bodyWorker=null;reject(new Error('Phân vùng cơ thể quá thời gian.'));}
    },150000);
    bodyTask={id,timer,reject};
    w.onerror=e=>{clearTimeout(timer);bodyTask=null;w.terminate();bodyWorker=null;reject(new Error(e.message));};
    w.onmessage=({data:m})=>{
      if(w!==bodyWorker||token!==session)return;
      if(m.type==='progress'){$('body-info').textContent=m.text;return;}
      if(m.id!==id)return;
      clearTimeout(timer);bodyTask=null;
      if(m.type==='error')reject(new Error(m.message));
      else{
        if(publish&&$('body-shape').checked)elseBody({latency:m.latency,result:{poses,mask:m.mask}},still);
        resolve(m.mask||null);
      }
    };
    w.postMessage({id,bitmap,quality:$('quality').value},[bitmap]);
  });
}

async function analyzeBody(source,poses,token){
  try{
    cancelBody();
    const bitmap=await createImageBitmap(source);
    if(token!==session){bitmap.close();return;}
    await launchBody(bitmap,poses,token,true);
  }catch(e){
    if(token===session){
      $('body-info').textContent='Chưa phân vùng được người: '+e.message;
      toast('Giữ mô hình người 3D theo khớp; phân vùng cơ thể chưa hoàn tất.');
    }
  }
}

$('body-shape').onchange=()=>{
  cancelBody();bodyMask=null;bodyMaskPoses=[];$('body-map').hidden=true;lastBodyAt=0;
  for(const t of people.tracks)t.bodyShape=null;
  $('body-info').textContent=$('body-shape').checked
    ?'Camera sẽ phân vùng ở lượt tiếp theo.'
    :'Đã tắt BodyPix; dùng lưới giải phẫu đa góc nhìn 3D.';
  if(depthField)rebuildDepth();else refresh(true);
};

async function rescueMissedPeopleFromBody(source,token){
  if(!bodyMask||token!==session)return;
  const userThresh=+$('threshold').value/100;
  const confirmedObjs=C.filterObjects(things.tracks,userThresh).filter(t=>t.class==='person');
  const rescued=Reconstruction.rescueBodyPixPeople(bodyMask,[...people.tracks,...confirmedObjs],cfg()).map(r=>({...r,score:.82}));
  if(!rescued.length)return;
  const now=performance.now();
  const merged=C.wbf([...rawFull,...tiles.flatMap(t=>t.result),...rescued],.40).map(o=>{
    const hit=rescued.find(r=>o.class==='person'&&(C.iou(o.bbox,r.bbox)>.35||C.overlapFraction(r.bbox,o.bbox)>.6));
    return hit?{...o,score:Math.max(o.score,.82),fromBodyPix:true}:o;
  });
  things.update(merged,now,{still:true,smooth:1});
  try{
    while(posePending&&token===session)await new Promise(r=>setTimeout(r,30));
    if(token!==session)return;
    const poseRes=await inferPose(await capture(source),token,true);
    if(token===session)accept(poseRes,true);
  }catch{}
}

function drawBodyMask(){
  const canvas=$('body-map');canvas.hidden=!bodyMask;if(!bodyMask)return;
  canvas.width=bodyMask.width;canvas.height=bodyMask.height;
  const ctx=canvas.getContext('2d'),im=ctx.createImageData(canvas.width,canvas.height);
  for(let i=0;i<bodyMask.data.length;i++){
    const id=bodyMask.data[i];if(id<0)continue;
    const ang=id*2.399;
    im.data.set([Math.round(140+95*Math.sin(ang)),Math.round(140+95*Math.sin(ang+2)),Math.round(140+95*Math.sin(ang+4)),255],i*4);
  }
  ctx.putImageData(im,0,0);
}

// Diagnostic & synthetic real-time camera stream helper for automated Digital Twin verification
globalThis.__spatialLab={
  twinStore,
  startPhoneBridge,
  getState:()=>({
    mode,cameraKind,phoneRoom,phoneSeq,frozen,bgRoomBusy,roomLocked:twinStore.roomLocked,
    observed2DCount:volumePeople.detectedBoxes,unlocalizedCount:volumePeople.unplaced.length,
    poseRateNum,poseLatency,objLatency,drawnPose:lastDrawnPose?{...lastDrawnPose}:null,
    roomSourceFrame:snapshot?.roomEvidence?.sourceFrame??null,
    volume:observedMode()==='volume'&&currentVolumeRoom()?{
      source:currentVolumeRoom().source,metric:false,staticParts:currentVolumeRoom().parts.length,
      classes:currentVolumeRoom().entities.reduce((counts,e)=>{counts[e.class]=(counts[e.class]||0)+1;return counts;},{}),
      people:volumePeople.entities.map(o=>({id:o.id,support:o.support,seatId:o.seatId,center:o.center})),
      unplaced:volumePeople.unplaced,detectedBoxes:volumePeople.detectedBoxes??null,
      registrationSupport:volumePeople.registrationSupport??null,
      mediaTimeS:volumePeople.observationTimeS??null}:null,
    observedRoom:depthCloud?.observed?{kind:observedRoomKind,cells:depthCloud.observed.cells.length,anchors:depthCloud.roomAnchors?.length||0,
      peopleFrame:foregroundStamp?.sourceFrame??null,peopleTimeS:foregroundStamp?.mediaTimeS??null}:null,
    groundOffset,
    cloudGroundOffset:depthCloud?.groundOffset??null,
    camPitch:depthCloud?.camPitch??0,
    roomBounds:depthCloud?.roomShell?.bounds??null,
    peopleCount:items.filter(x=>x.class==='person').length,
    observedPeopleCount:twinStore.observation?.occupancyAvailable===false?null:items.filter(x=>x.class==='person'&&!x.stale&&!x.predicting).length,
    itemCount:items.length,backend:workerBackend
  }),
  startSyntheticCamera:async(sampleUrl='samples/desk-side-profile.jpg')=>{
    stop();const token=session;mode='camera';sourceBusy=true;activeSource();
    const img=new Image();img.crossOrigin='anonymous';
    await new Promise((res,rej)=>{img.onload=res;img.onerror=rej;img.src=sampleUrl;});
    const simCanvas=document.createElement('canvas');simCanvas.width=640;simCanvas.height=480;
    const sctx=simCanvas.getContext('2d');
    let phase=0;
    const animTimer=setInterval(()=>{
      if(token!==session||mode!=='camera'){clearInterval(animTimer);return;}
      phase+=.12;
      const swayX=Math.sin(phase)*5;
      sctx.clearRect(0,0,640,480);
      sctx.drawImage(img,swayX,0,640,480);
    },33);
    sctx.drawImage(img,0,0,640,480);
    const media=simCanvas.captureStream(30);
    await startCameraWithStream(media,token,'synthetic-30fps');
    return true;
  },
  stop:()=>demo()
};

const serverDiscovery=discoverGpuServer();
try{
  const qp=new URLSearchParams(location.search);
  const watchRoom=qp.get('watchPhone');
  if(watchRoom)setTimeout(()=>startPhoneBridge(watchRoom),250);
  else if(qp.has('sample')){
    const option=[...$('sample-video').options].find(o=>o.value===`samples/${qp.get('sample')}.mp4`);
    if(option)serverDiscovery.then(()=>{
      if(mode!=='demo'||sourceBusy)return;
      if(serverAvailable&&!getServerApiBase())$('use-server-ai').checked=true;
      startVideo(option.value,option.textContent);
    });
  }
}catch{}
