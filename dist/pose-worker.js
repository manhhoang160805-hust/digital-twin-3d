/* Dedicated real-time 3D human pose Digital Twin worker (WebGL-first + sticky close-up tracking + multi-person ROI). */
importScripts('cv-core.js');

let pose=null,fallbackPose=null,profile='balanced',engine='body3d',backendUsed='wasm';
let lastPeopleCount=0,poseFrameCount=0,closeUpSticky=0,rrCursor=0,roi3DCache=[],ready=false;

const profiles={
  fast:{dim:224,poseEdge:512,liveEdge:320},
  balanced:{dim:256,poseEdge:640,liveEdge:352},
  detail:{dim:320,poseEdge:768,liveEdge:448}
};
const INDICES17=[0,2,5,7,8,11,12,13,14,15,16,23,24,25,26,27,28];
const report=phase=>postMessage({type:'progress',phase});

async function setupBackend(preferWasm=true){
  if(preferWasm){
    try{
      tf.wasm.setWasmPaths('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@4.22.0/dist/');
      tf.wasm.setThreadsCount(self.crossOriginIsolated?Math.min(4,navigator.hardwareConcurrency||2):1);
      await tf.setBackend('wasm');
      await tf.ready();
      backendUsed=tf.getBackend();
      return backendUsed;
    }catch{}
  }
  if(typeof OffscreenCanvas!=='undefined'){
    try{
      await tf.setBackend('webgl');
      await tf.ready();
      backendUsed=tf.getBackend();
      return backendUsed;
    }catch{}
  }
  await tf.setBackend('cpu');
  await tf.ready();
  backendUsed=tf.getBackend();
  return backendUsed;
}

async function createMainDetector(){
  return engine==='body3d'
    ?poseDetection.createDetector(poseDetection.SupportedModels.BlazePose,{
      runtime:'tfjs',
      enableSmoothing:false,
      modelType:profile==='detail'?'full':'lite'
    })
    :poseDetection.createDetector(poseDetection.SupportedModels.MoveNet,{
      modelType:poseDetection.movenet.modelType.MULTIPOSE_LIGHTNING,
      multiPoseMaxDimension:profiles[profile].dim,
      minPoseScore:.18,
      enableSmoothing:false,
      enableTracking:true
    });
}

async function init(p,kind){
  profile=profiles[p]?p:'balanced';
  engine=kind||'body3d';
  closeUpSticky=0;
  report('Đang khởi tạo luồng Bản sao số Người 3D (WebGL / WASM)…');
  importScripts(
    'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
    'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@4.22.0/dist/tf-backend-wasm.min.js',
    'https://cdn.jsdelivr.net/npm/@tensorflow-models/pose-detection@2.1.3/dist/pose-detection.min.js'
  );
  await setupBackend(true);
  report(engine==='body3d'?'Đang nạp BlazePose GHUM 33 khớp 3D thời gian thực…':'Đang nạp MoveNet đa người tốc độ cao…');
  try{
    pose=await createMainDetector();
  }catch{
    await setupBackend(false);
    pose=await createMainDetector();
  }
  ready=true;
  postMessage({type:'pose-ready',backend:backendUsed,engine});
  postMessage({type:'ready',backend:backendUsed,engine});
}

let canvas,ctx,padCanvas,padCtx,roiCanvas,roiCtx;

function pixels(bitmap,region,maxEdge=640,padSpec=null,isStill=false){
  let x=0,y=0,w=bitmap.width,h=bitmap.height;
  if(region){
    x=Math.max(0,Math.floor(region.x*w));
    y=Math.max(0,Math.floor(region.y*h));
    w=Math.min(bitmap.width-x,Math.ceil(region.w*bitmap.width));
    h=Math.min(bitmap.height-y,Math.ceil(region.h*bitmap.height));
  }
  const scale=Math.min(1,maxEdge/Math.max(w,h));
  const tw=Math.max(1,Math.round(w*scale)),th=Math.max(1,Math.round(h*scale));
  if(padSpec){
    const padX=Math.round(tw*padSpec.x),padTop=Math.round(th*padSpec.top),padBot=Math.round(th*padSpec.bot);
    const cw=tw+padX*2,ch=th+padTop+padBot;
    if(!padCanvas){padCanvas=new OffscreenCanvas(cw,ch);padCtx=padCanvas.getContext('2d',{willReadFrequently:true});}
    if(padCanvas.width!==cw||padCanvas.height!==ch){padCanvas.width=cw;padCanvas.height=ch;}
    padCtx.fillStyle='#7f7f7f';
    padCtx.fillRect(0,0,cw,ch);
    padCtx.drawImage(bitmap,x,y,w,h,padX,padTop,tw,th);
    const image=padCtx.getImageData(0,0,cw,ch);
    const luma=CVCore.analyzeFrameLuma(image.data,cw,ch,10);
    if(!isStill&&luma.isLowLight)CVCore.enhanceLowLightRGBA(image.data,luma.meanLuma);
    const tensor=tf.tidy(()=>tf.tensor3d(image.data,[ch,cw,4],'int32').slice([0,0,0],[ch,cw,3]));
    return{tensor,x,y,w,h,tw,th,sx:w/tw,sy:h/th,padX,padTop,luma};
  }
  if(!canvas){canvas=new OffscreenCanvas(tw,th);ctx=canvas.getContext('2d',{willReadFrequently:true});}
  if(canvas.width!==tw||canvas.height!==th){canvas.width=tw;canvas.height=th;}
  ctx.drawImage(bitmap,x,y,w,h,0,0,tw,th);
  const image=ctx.getImageData(0,0,tw,th);
  const luma=CVCore.analyzeFrameLuma(image.data,tw,th,10);
  if(!isStill&&luma.isLowLight)CVCore.enhanceLowLightRGBA(image.data,luma.meanLuma);
  const tensor=tf.tidy(()=>tf.tensor3d(image.data,[th,tw,4],'int32').slice([0,0,0],[th,tw,3]));
  return{tensor,x,y,w,h,tw,th,sx:w/tw,sy:h/th,padX:0,padTop:0,luma};
}

async function multiPose(input,timestamp){
  if(!fallbackPose){
    fallbackPose=await poseDetection.createDetector(poseDetection.SupportedModels.MoveNet,{
      modelType:poseDetection.movenet.modelType.MULTIPOSE_LIGHTNING,
      multiPoseMaxDimension:profiles[profile].dim,
      minPoseScore:.18,
      enableSmoothing:false,
      enableTracking:false
    });
  }
  return fallbackPose.estimatePoses(input.tensor,{flipHorizontal:false},timestamp);
}

function mapGhumPose(p,input,bitmap,padX=0,padY=0,usedEngine='body3d'){
  const all=p.keypoints.map((k,i)=>{
    const x=(k.x-padX)*input.sx+input.x,y=(k.y-padY)*input.sy+input.y;
    const inside=x>=-2&&y>=-2&&x<=bitmap.width+2&&y<=bitmap.height+2;
    return{
      ...k,x,y,
      inFrame:inside,
      score:inside?(k.score||0):Math.min(k.score||0,.08),
      local3D:p.keypoints3D?.[i]?{x:p.keypoints3D[i].x,y:p.keypoints3D[i].y,z:p.keypoints3D[i].z}:null
    };
  });
  const keypoints=usedEngine==='body3d'?INDICES17.map(i=>all[i]):all;
  const validInFrame=keypoints.filter(k=>k.inFrame&&k.score>=.42).length;
  return{
    score:p.score||keypoints.reduce((s,k)=>s+(k.score||0),0)/keypoints.length,
    keypoints,
    landmarks33:usedEngine==='body3d'?all:null,
    engine:usedEngine,
    has3D:!!p.keypoints3D,
    validInFrame
  };
}

function mapMulti(ps,input,bitmap){
  return ps.filter(p=>(p.score||0)>.18).map(p=>({
    score:p.score,
    engine:'fallback2d',
    has3D:false,
    landmarks33:null,
    keypoints:p.keypoints.map(k=>{
      const x=(k.x-(input.padX||0))*input.sx+input.x,y=(k.y-(input.padTop||0))*input.sy+input.y;
      const inside=x>=0&&y>=0&&x<=bitmap.width&&y<=bitmap.height;
      return{...k,x,y,inFrame:inside,score:inside?(k.score||0):Math.min(k.score||0,.08),local3D:null};
    })
  }));
}

async function inferPersonROI(bitmap,bbox,timestamp,isStill=false,detector=pose){
  const [bx,by,bw,bh]=bbox;
  const mx=bw*.28,myTop=bh*.22,myBot=bh*(by+bh>bitmap.height*.82?.55:.28);
  const rx=Math.max(0,Math.floor(bx-mx)),ry=Math.max(0,Math.floor(by-myTop));
  const rw=Math.min(bitmap.width-rx,Math.ceil(bw+mx*2)),rh=Math.min(bitmap.height-ry,Math.ceil(bh+myTop));
  if(rw<20||rh<24)return null;
  const padLeft=bx<bitmap.width*.05?Math.round(bw*.45):0;
  const padRight=bx+bw>bitmap.width*.95?Math.round(bw*.45):0;
  const padBot=Math.round(myBot);
  const roiMax=isStill?384:256;
  const scale=Math.min(1,roiMax/Math.max(rw+padLeft+padRight,rh+padBot));
  const tw=Math.max(32,Math.round(rw*scale)),th=Math.max(32,Math.round(rh*scale));
  const tpLeft=Math.round(padLeft*scale),tpRight=Math.round(padRight*scale),tpBot=Math.round(padBot*scale);
  const cw=tw+tpLeft+tpRight,ch=th+tpBot;
  if(!roiCanvas){roiCanvas=new OffscreenCanvas(cw,ch);roiCtx=roiCanvas.getContext('2d',{willReadFrequently:true});}
  if(roiCanvas.width!==cw||roiCanvas.height!==ch){roiCanvas.width=cw;roiCanvas.height=ch;}
  roiCtx.fillStyle='#7f7f7f';
  roiCtx.fillRect(0,0,cw,ch);
  roiCtx.drawImage(bitmap,rx,ry,rw,rh,tpLeft,0,tw,th);
  const im=roiCtx.getImageData(0,0,cw,ch);
  if(!isStill){
    const luma=CVCore.analyzeFrameLuma(im.data,cw,ch,8);
    if(luma.isLowLight)CVCore.enhanceLowLightRGBA(im.data,luma.meanLuma);
  }
  const t=tf.tidy(()=>tf.tensor3d(im.data,[ch,cw,4],'int32').slice([0,0,0],[ch,cw,3]));
  const det=detector||pose;
  try{
    det.reset?.();
    const ps=await det.estimatePoses(t,{flipHorizontal:false},timestamp);
    if(!ps.length)return null;
    const mapped=mapGhumPose(ps[0],{x:rx,y:ry,sx:rw/tw,sy:rh/th},bitmap,tpLeft,0,'body3d');
    return mapped.validInFrame>=4?mapped:null;
  }finally{
    t.dispose();
    det.reset?.();
  }
}

function fuse2DWithCached3D(live2D,cached){
  if(!cached||!cached.has3D||!cached.keypoints)return live2D;
  if(!live2D||!live2D.keypoints)return cached;
  const fused17=live2D.keypoints.map((k,i)=>{
    const c=cached.keypoints[i];
    if(CVCore.valid(k,.32)&&c?.local3D){
      return {...k,local3D:{...c.local3D}};
    }
    if(!CVCore.valid(k,.32)&&CVCore.valid(c,.45)){
      return {...c,score:Math.min(c.score,.72)};
    }
    return {...k};
  });
  // Shift cached landmarks33 cleanly by live torso/head delta so 33-joint mesh stays aligned to live motion
  let dx=0,dy=0,cnt=0;
  for(const i of [0,5,6,11,12]){
    if(CVCore.valid(live2D.keypoints[i],.38)&&CVCore.valid(cached.keypoints[i],.38)){
      dx+=live2D.keypoints[i].x-cached.keypoints[i].x;
      dy+=live2D.keypoints[i].y-cached.keypoints[i].y;
      cnt++;
    }
  }
  if(cnt>0){dx/=cnt;dy/=cnt;}
  const fused33=cached.landmarks33?cached.landmarks33.map(p=>({...p,x:p.x+dx,y:p.y+dy})):null;
  return {
    ...live2D,
    keypoints:fused17,
    landmarks33:fused33,
    has3D:true,
    engine:'body3d-rr'
  };
}

function upsertRoiCache(poseObj,now){
  const bb=CVCore.bboxFromPose(poseObj.keypoints);
  if(!bb)return;
  roi3DCache=roi3DCache.filter(e=>now-e.ts<2200);
  const idx=roi3DCache.findIndex(e=>CVCore.iou(e.bbox,bb)>.30||CVCore.overlapFraction(e.bbox,bb)>.55);
  const entry={bbox:bb,pose:poseObj,ts:now};
  if(idx>=0)roi3DCache[idx]=entry;
  else{
    roi3DCache.push(entry);
    if(roi3DCache.length>6)roi3DCache.shift();
  }
}

function findCached3D(bbox,now){
  if(!bbox)return null;
  let best=null,bestScore=0;
  for(const e of roi3DCache){
    if(now-e.ts>2200)continue;
    const sc=Math.max(CVCore.iou(e.bbox,bbox),CVCore.overlapFraction(e.bbox,bbox)*.75);
    if(sc>.24&&sc>bestScore){best=e.pose;bestScore=sc;}
  }
  return best;
}

onmessage=async({data:m})=>{
  if(m.type==='init'){
    try{await init(m.profile||'balanced',m.engine);}
    catch(e){postMessage({type:'error',fatal:true,message:'Không khởi tạo được AI Người: '+e.message});}
    return;
  }
  if(m.type==='reset'){
    closeUpSticky=0;lastPeopleCount=0;rrCursor=0;roi3DCache=[];pose?.reset?.();
    return;
  }
  if(m.type!=='infer')return;
  const start=performance.now();
  let input;
  try{
    if(!ready||!pose)throw new Error('Mô hình người chưa sẵn sàng');
    poseFrameCount++;
    const isStill=!!m.still;
    const maxEdge=isStill?profiles[profile].poseEdge:profiles[profile].liveEdge;
    const boxes=(m.personBoxes||[]).filter(b=>b[2]*b[3]>=750&&b[3]>=32);
    const activePose=pose;
    const multiHint=!isStill&&engine==='body3d'&&(boxes.length>1||lastPeopleCount>1);

    // FAST ROUND-ROBIN MULTI-PERSON LIVE PATH:
    // 1x MoveNet MultiPose (all 2-6 people in ~35ms) + 1x Round-Robin GHUM 33 ROI (~70ms) -> 5x faster than synchronous N-ROI!
    if(multiHint){
      closeUpSticky=0;
      input=pixels(m.bitmap,m.region,maxEdge,null,isStill);
      if(input.luma?.isBlack){
        input.tensor.dispose();input=null;
        lastPeopleCount=0;
        postMessage({
          type:'result',requestId:m.requestId,session:m.session,kind:'pose',
          result:[],darkFrame:true,backend:backendUsed,closeUpSticky:false,
          latency:performance.now()-start,tensors:tf.memory().numTensors
        });
        return;
      }
      const candidates=mapMulti(await multiPose(input,m.timestamp),input,m.bitmap);
      const targets=[];
      for(const c of candidates){
        const bb=CVCore.bboxFromPose(c.keypoints);
        if(bb)targets.push({kind:'pose2d',bbox:bb,pose:c});
      }
      for(const b of boxes.sort((a,c)=>c[2]*c[3]-a[2]*a[3])){
        const covered=targets.some(t=>CVCore.iou(t.bbox,b)>.28||CVCore.overlapFraction(t.bbox,b)>.58);
        if(!covered&&targets.length<6)targets.push({kind:'box',bbox:b,pose:null});
      }
      if(targets.length>=2){
        const rrIdx=(rrCursor++)%targets.length;
        const out=[];
        for(let i=0;i<targets.length;i++){
          const t=targets[i];
          if(i===rrIdx){
            const roi3d=await inferPersonROI(m.bitmap,t.bbox,m.timestamp+.05,false,activePose);
            if(roi3d){
              upsertRoiCache(roi3d,start);
              out.push(roi3d);
            }else if(t.pose){
              out.push(fuse2DWithCached3D(t.pose,findCached3D(t.bbox,start)));
            }
          }else{
            const cached=findCached3D(t.bbox,start);
            if(t.pose)out.push(fuse2DWithCached3D(t.pose,cached));
            else if(cached)out.push(cached);
          }
        }
        const deduped=CVCore.dedupePeople(out.map(r=>({...r,bbox:CVCore.bboxFromPose(r.keypoints)||[0,0,1,1]})));
        lastPeopleCount=deduped.length;
        postMessage({
          type:'result',requestId:m.requestId,session:m.session,kind:'pose',
          result:deduped,backend:backendUsed,closeUpSticky:false,multiRoundRobin:true,
          latency:performance.now()-start,tensors:tf.memory().numTensors
        });
        return;
      }else{
        lastPeopleCount=targets.length;
        input.tensor.dispose();
        input=null;
      }
    }

    // Sticky close-up padding on live webcam avoids running BlazePose 2x + pose.reset() every frame!
    const usePrePad=!isStill&&engine==='body3d'&&closeUpSticky>0&&boxes.length<=1;
    if(usePrePad)closeUpSticky--;

    input=pixels(m.bitmap,m.region,maxEdge,usePrePad?{x:.22,top:.18,bot:.72}:null,isStill);
    if(!isStill&&input.luma?.isBlack){
      input.tensor.dispose();input=null;
      closeUpSticky=0;lastPeopleCount=0;
      postMessage({
        type:'result',requestId:m.requestId,session:m.session,kind:'pose',
        result:[],darkFrame:true,backend:backendUsed,closeUpSticky:false,
        latency:performance.now()-start,tensors:tf.memory().numTensors
      });
      return;
    }
    if(isStill&&engine==='body3d')activePose.reset?.();

    let usedEngine=engine;
    let ps;
    try{
      ps=await activePose.estimatePoses(input.tensor,{flipHorizontal:false},m.timestamp);
    }catch(err){
      if(backendUsed!=='wasm'){
        input.tensor.dispose();
        await setupBackend(true);
        pose=await createMainDetector();
        fallbackPose=null;
        postMessage({type:'pose-ready',backend:backendUsed,engine});
        input=pixels(m.bitmap,m.region,maxEdge,usePrePad?{x:.22,top:.18,bot:.72}:null,isStill);
        ps=await pose.estimatePoses(input.tensor,{flipHorizontal:false},m.timestamp);
      }else throw err;
    }

    let result=ps.map(p=>mapGhumPose(p,input,m.bitmap,input.padX,input.padTop,usedEngine));

    // Smart close-up check if NOT pre-padded yet
    if(!usePrePad&&engine==='body3d'){
      const faceNoShoulders=result.length===1&&
        [0,1,2,3,4].filter(i=>CVCore.valid(result[0].keypoints[i],.45)).length>=2&&
        ![5,6].every(i=>CVCore.valid(result[0].keypoints[i],.40));
      const needsCloseUpPad=faceNoShoulders||(!result.length&&(isStill||poseFrameCount%3===0));
      if(needsCloseUpPad){
        const paddedInput=pixels(m.bitmap,m.region,maxEdge,{x:.22,top:.18,bot:.72},isStill);
        try{
          activePose.reset?.();
          const pps=await activePose.estimatePoses(paddedInput.tensor,{flipHorizontal:false},m.timestamp+.05);
          if(pps.length){
            const candidate=mapGhumPose(pps[0],paddedInput,m.bitmap,paddedInput.padX,paddedInput.padTop,'body3d');
            const oldShoulders=result[0]?[5,6].filter(i=>CVCore.valid(result[0].keypoints[i],.40)).length:0;
            const newShoulders=[5,6].filter(i=>CVCore.valid(candidate.keypoints[i],.40)).length;
            if(!result.length||newShoulders>oldShoulders||candidate.validInFrame>result[0].validInFrame+1){
              result=[candidate];
              // Activate sticky close-up mode on live camera when lower body hips/knees are out of frame
              if(!isStill&&![11,12,13,14].some(i=>CVCore.valid(candidate.keypoints[i],.45))){
                closeUpSticky=42;
              }
            }
          }
        }finally{
          paddedInput.tensor.dispose();
          if(isStill)activePose.reset?.();
        }
      }
    }else if(usePrePad&&result.length===1){
      // Keep renewing sticky close-up while hips remain cropped below webcam bottom edge
      const p0=result[0];
      const hasFaceOrSho=[0,5,6].some(i=>CVCore.valid(p0.keypoints[i],.40));
      const hasKnees=[13,14].some(i=>CVCore.valid(p0.keypoints[i],.45));
      if(hasFaceOrSho&&!hasKnees)closeUpSticky=Math.max(closeUpSticky,36);
      else if(hasKnees)closeUpSticky=0;
    }

    // Fallback to MoveNet if GHUM still found nothing (throttled on live empty frames to prevent 3x latency bursts)
    if(!result.length&&engine==='body3d'&&(isStill||poseFrameCount%3===1)){
      closeUpSticky=0;
      const mps=await multiPose(input,m.timestamp+.15);
      result=mapMulti(mps,input,m.bitmap);
      usedEngine='fallback2d';
    }

    // Multi-person supplement & cross-check:
    // Full precision on still images; on solo live camera with object-worker active, check MoveNet only every 30th frame to eliminate P95 spikes.
    const multiCadence=m.objWorkerAlive?30:14;
    const checkMulti=usedEngine==='body3d'&&result.length&&(
      isStill||boxes.length>1||poseFrameCount%multiCadence===0
    );
    if(checkMulti){
      let rawInput=input;
      let tempUnpadded=null;
      if(input.padX||input.padTop){
        tempUnpadded=pixels(m.bitmap,m.region,maxEdge,null,isStill);
        rawInput=tempUnpadded;
      }
      try{
        const candidates=mapMulti(await multiPose(rawInput,m.timestamp+.25),rawInput,m.bitmap);
        if(candidates.length){
          const primary=result[0];
          const scores=candidates.map(p=>CVCore.poseAgreement(primary.keypoints,p.keypoints));
          const best=Math.min(...scores),matchedIdx=scores.indexOf(best);
          const conflictingStrong=candidates.some(c=>c.keypoints.filter(k=>CVCore.valid(k,.45)).length>=6);
          if(best>.52&&conflictingStrong&&candidates.length>1){
            closeUpSticky=0;
            const separated=[];
            for(let i=0;i<candidates.length;i++){
              const c=candidates[i],cb=CVCore.bboxFromPose(c.keypoints);
              if(cb&&(isStill||profile!=='fast')&&i<(isStill?5:2)){
                const roi3d=await inferPersonROI(m.bitmap,cb,m.timestamp+.30+i*.05,isStill,activePose);
                if(roi3d)upsertRoiCache(roi3d,start);
                separated.push(roi3d||{...c,validation:'3D and multi-person joints disagree; showing 2D fallback'});
              }else{
                separated.push({...c,validation:'3D and multi-person joints disagree; showing 2D fallback'});
              }
            }
            result=separated;
            activePose.reset?.();
          }else{
            const extras=candidates.filter((_,i)=>{
              if(i===matchedIdx&&best<=.52)return false;
              const bb=CVCore.bboxFromPose(candidates[i].keypoints),pb=CVCore.bboxFromPose(primary.keypoints);
              return !bb||!pb||CVCore.iou(bb,pb)<.42;
            });
            if(extras.length){
              closeUpSticky=0;
              lastPeopleCount=Math.max(lastPeopleCount,1+extras.length);
              const maxUpgrade=isStill?5:profile==='fast'?0:1;
              const upgraded=[];
              for(let e=0;e<extras.length;e++){
                const extra=extras[e];
                const eb=CVCore.bboxFromPose(extra.keypoints);
                if(eb&&e<maxUpgrade){
                  const roi3d=await inferPersonROI(m.bitmap,eb,m.timestamp+.35+e*.05,isStill,activePose);
                  if(roi3d)upsertRoiCache(roi3d,start);
                  upgraded.push(roi3d||extra);
                }else{
                  upgraded.push(extra);
                }
              }
              result=[primary,...upgraded];
            }else if(!isStill&&candidates.length<=1&&boxes.length<=1){
              lastPeopleCount=1;
            }
          }
        }
      }finally{
        tempUnpadded?.tensor.dispose();
      }
    }

    // Detector-driven completion for seated/occluded people spotted by object-worker or server
    if(engine==='body3d'&&boxes.length&&(isStill||boxes.length>result.length)){
      const covered=b=>result.some(r=>{
        const rb=CVCore.bboxFromPose(r.keypoints);
        return rb&&(CVCore.iou(rb,b)>.28||CVCore.overlapFraction(rb,b)>.58);
      });
      let addedRoi=0;
      for(const b of boxes.sort((a,c)=>c[2]*c[3]-a[2]*a[3])){
        if(addedRoi>=(isStill?6:1))break;
        if(covered(b))continue;
        closeUpSticky=0;
        const roi=await inferPersonROI(m.bitmap,b,m.timestamp+.5+addedRoi*.05,isStill,activePose);
        if(roi&&!covered(b)){upsertRoiCache(roi,start);result.push({...roi,fromDetectorBox:true});addedRoi++;}
      }
    }

    result=CVCore.dedupePeople(result.map(r=>({...r,bbox:CVCore.bboxFromPose(r.keypoints)||[0,0,1,1]})));
    if(!isStill)lastPeopleCount=result.length;

    postMessage({
      type:'result',
      requestId:m.requestId,
      session:m.session,
      kind:'pose',
      result,
      backend:backendUsed,
      closeUpSticky:closeUpSticky>0,
      latency:performance.now()-start,
      tensors:tf.memory().numTensors
    });
  }catch(e){
    postMessage({type:'error',fatal:false,requestId:m.requestId,session:m.session,kind:'pose',message:e.message});
  }finally{
    input?.tensor.dispose();
    m.bitmap?.close();
  }
};
