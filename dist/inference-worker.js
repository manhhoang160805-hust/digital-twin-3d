/* One inference in flight; multi-view close-up recovery + multi-person 3D GHUM ROI + high-recall object detection. */
importScripts('cv-core.js');
let pose=null,fallbackPose=null,objects=null,profile='balanced',engine='body3d',lastPeopleCount=0,poseFrameCount=0,ready=false;
const profiles={
  fast:{dim:224,base:'lite_mobilenet_v2',poseEdge:512,objEdge:512},
  balanced:{dim:288,base:'mobilenet_v2',poseEdge:640,objEdge:640},
  detail:{dim:352,base:'mobilenet_v2',poseEdge:768,objEdge:800}
};
const INDICES17=[0,2,5,7,8,11,12,13,14,15,16,23,24,25,26,27,28];
const report=phase=>postMessage({type:'progress',phase});

async function init(p,kind,poseOnly=false){
  profile=profiles[p]?p:'balanced';
  engine=kind||'body3d';
  report('Đang tải TensorFlow và WebAssembly…');
  importScripts(
    'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
    'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@4.22.0/dist/tf-backend-wasm.min.js'
  );
  tf.wasm.setWasmPaths('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-wasm@4.22.0/dist/');
  tf.wasm.setThreadsCount(1);
  try{await tf.setBackend('wasm');await tf.ready();}catch{await tf.setBackend('cpu');await tf.ready();}

  report(engine==='body3d'?'Đang tải BlazePose GHUM: khớp người 3D đa góc nhìn…':'Đang tải MoveNet nhiều người…');
  importScripts('https://cdn.jsdelivr.net/npm/@tensorflow-models/pose-detection@2.1.3/dist/pose-detection.min.js');
  pose=engine==='body3d'
    ?await poseDetection.createDetector(poseDetection.SupportedModels.BlazePose,{
      runtime:'tfjs',enableSmoothing:false,
      modelType:profile==='fast'?'lite':profile==='detail'?'heavy':'full'
    })
    :await poseDetection.createDetector(poseDetection.SupportedModels.MoveNet,{
      modelType:poseDetection.movenet.modelType.MULTIPOSE_LIGHTNING,
      multiPoseMaxDimension:profiles[profile].dim,minPoseScore:.18,enableSmoothing:false,enableTracking:false
    });

  postMessage({type:'pose-ready',backend:tf.getBackend()});
  if(!poseOnly){
    report('Đang tải mô hình nhận diện vật thể…');
    try{
      importScripts('https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js');
      try{
        objects=await cocoSsd.load({base:profiles[profile].base});
      }catch{
        objects=await cocoSsd.load({base:'lite_mobilenet_v2'});
      }
    }catch(e){
      postMessage({type:'warning',message:'Chỉ nhận diện người: mô hình vật thể tải lỗi. '+e.message});
    }
  }
  ready=true;
  postMessage({type:'ready',backend:tf.getBackend(),objects:!!objects,engine});
}

let canvas,ctx,roiCanvas,roiCtx;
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

async function multiPose(input,timestamp){
  if(!fallbackPose){
    fallbackPose=await poseDetection.createDetector(poseDetection.SupportedModels.MoveNet,{
      modelType:poseDetection.movenet.modelType.MULTIPOSE_LIGHTNING,
      multiPoseMaxDimension:profiles[profile].dim,minPoseScore:.18,enableSmoothing:false,enableTracking:false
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
      const x=k.x*input.sx+input.x,y=k.y*input.sy+input.y;
      const inside=x>=0&&y>=0&&x<=bitmap.width&&y<=bitmap.height;
      return{...k,x,y,inFrame:inside,score:inside?(k.score||0):Math.min(k.score||0,.08),local3D:null};
    })
  }));
}

// Run 3D GHUM on an expanded, edge-padded ROI for a secondary/edge-cropped person so multiple people get 33-joint 3D.
async function inferPersonROI(bitmap,bbox,timestamp){
  const [bx,by,bw,bh]=bbox;
  const mx=bw*.28,myTop=bh*.22,myBot=bh*(by+bh>bitmap.height*.82?.55:.28);
  const rx=Math.max(0,Math.floor(bx-mx)),ry=Math.max(0,Math.floor(by-myTop));
  const rw=Math.min(bitmap.width-rx,Math.ceil(bw+mx*2)),rh=Math.min(bitmap.height-ry,Math.ceil(bh+myTop));
  if(rw<20||rh<24)return null;
  const padLeft=bx<bitmap.width*.05?Math.round(bw*.45):0;
  const padRight=bx+bw>bitmap.width*.95?Math.round(bw*.45):0;
  const padBot=Math.round(myBot);
  const scale=Math.min(1,384/Math.max(rw+padLeft+padRight,rh+padBot));
  const tw=Math.max(32,Math.round(rw*scale)),th=Math.max(32,Math.round(rh*scale));
  const tpLeft=Math.round(padLeft*scale),tpRight=Math.round(padRight*scale),tpBot=Math.round(padBot*scale);
  const cw=tw+tpLeft+tpRight,ch=th+tpBot;
  if(!roiCanvas){roiCanvas=new OffscreenCanvas(cw,ch);roiCtx=roiCanvas.getContext('2d',{willReadFrequently:true});}
  if(roiCanvas.width!==cw||roiCanvas.height!==ch){roiCanvas.width=cw;roiCanvas.height=ch;}
  roiCtx.fillStyle='#7f7f7f';
  roiCtx.fillRect(0,0,cw,ch);
  roiCtx.drawImage(bitmap,rx,ry,rw,rh,tpLeft,0,tw,th);
  const im=roiCtx.getImageData(0,0,cw,ch);
  const t=tf.tidy(()=>tf.tensor3d(im.data,[ch,cw,4],'int32').slice([0,0,0],[ch,cw,3]));
  try{
    pose.reset?.();
    const ps=await pose.estimatePoses(t,{flipHorizontal:false},timestamp);
    if(!ps.length)return null;
    const mapped=mapGhumPose(ps[0],{x:rx,y:ry,sx:rw/tw,sy:rh/th},bitmap,tpLeft,0,'body3d');
    return mapped.validInFrame>=4?mapped:null;
  }finally{
    t.dispose();
    pose.reset?.();
  }
}

onmessage=async({data:m})=>{
  if(m.type==='init'){
    try{await init(m.profile||'balanced',m.engine,m.poseOnly);}
    catch(e){postMessage({type:'error',fatal:true,message:'Không khởi tạo được AI: '+e.message});}
    return;
  }
  if(m.type!=='infer')return;
  const start=performance.now();
  let input;
  try{
    if(!pose)throw new Error('Mô hình người chưa sẵn sàng');
    const maxEdge=m.kind==='object'?profiles[profile].objEdge:profiles[profile].poseEdge;
    input=pixels(m.bitmap,m.region,maxEdge);
    let result=[];

    if(m.kind==='pose'||m.kind==='body'){
      poseFrameCount++;
      if(m.still&&engine==='body3d')pose.reset?.();
      let usedEngine=engine;
      let ps=await pose.estimatePoses(input.tensor,{flipHorizontal:false},m.timestamp);
      result=ps.map(p=>mapGhumPose(p,input,m.bitmap,0,0,usedEngine));

      // Smart close-up / partial-body padded retry:
      // Triggers when GHUM found 0 poses OR when a close-up face is found near lower/mid frame
      // while shoulders [5,6] were missed due to full-body ROI crop boundary clipping.
      const needsCloseUpPad=engine==='body3d'&&(!result.length||(
        result.length===1&&
        [0,1,2,3,4].filter(i=>CVCore.valid(result[0].keypoints[i],.45)).length>=2&&
        ![5,6].every(i=>CVCore.valid(result[0].keypoints[i],.40))
      ));
      if(needsCloseUpPad){
        const padX=Math.round(input.tw*.22),padTop=Math.round(input.th*.18),padBot=Math.round(input.th*.72);
        const padded=tf.pad(input.tensor,[[padTop,padBot],[padX,padX],[0,0]],127);
        try{
          pose.reset?.();
          const pps=await pose.estimatePoses(padded,{flipHorizontal:false},m.timestamp+.05);
          if(pps.length){
            const candidate=mapGhumPose(pps[0],input,m.bitmap,padX,padTop,'body3d');
            const oldShoulders=result[0]?[5,6].filter(i=>CVCore.valid(result[0].keypoints[i],.40)).length:0;
            const newShoulders=[5,6].filter(i=>CVCore.valid(candidate.keypoints[i],.40)).length;
            if(!result.length||newShoulders>oldShoulders||candidate.validInFrame>result[0].validInFrame+1){
              result=[candidate];
            }
          }
        }finally{
          padded.dispose();
          if(m.still)pose.reset?.();
        }
      }

      // Fallback to MoveNet if GHUM still found nothing.
      if(!result.length&&engine==='body3d'){
        const mps=await multiPose(input,m.timestamp+.15);
        result=mapMulti(mps,input,m.bitmap);
        usedEngine='fallback2d';
      }

      // Multi-person supplement & cross-check:
      // Run on still images, when multiple people were seen, or every 3rd live frame
      // so additional standing/seated people are counted promptly without double-running every frame.
      const checkMulti=usedEngine==='body3d'&&result.length&&(
        m.still||lastPeopleCount>1||(m.personBoxes?.length>1)||poseFrameCount%5===0
      );
      if(checkMulti){
        const candidates=mapMulti(await multiPose(input,m.timestamp+.25),input,m.bitmap);
        if(candidates.length){
          const primary=result[0];
          const scores=candidates.map(p=>CVCore.poseAgreement(primary.keypoints,p.keypoints));
          const best=Math.min(...scores),matchedIdx=scores.indexOf(best);
          const conflictingStrong=candidates.some(c=>c.keypoints.filter(k=>CVCore.valid(k,.45)).length>=6);
          if(best>.52&&conflictingStrong&&candidates.length>1){
            // GHUM mixed limbs across two people -> upgrade each person independently via ROI.
            const separated=[];
            for(let i=0;i<candidates.length;i++){
              const c=candidates[i],cb=CVCore.bboxFromPose(c.keypoints);
              if(cb&&(m.still||profile!=='fast')&&i<(m.still?5:3)){
                const roi3d=await inferPersonROI(m.bitmap,cb,m.timestamp+.30+i*.05);
                separated.push(roi3d||{...c,validation:'3D and multi-person joints disagree; showing 2D fallback'});
              }else{
                separated.push({...c,validation:'3D and multi-person joints disagree; showing 2D fallback'});
              }
            }
            result=separated;
            pose.reset?.();
          }else{
            const extras=candidates.filter((_,i)=>{
              if(i===matchedIdx&&best<=.52)return false;
              const bb=CVCore.bboxFromPose(candidates[i].keypoints),pb=CVCore.bboxFromPose(primary.keypoints);
              return !bb||!pb||CVCore.iou(bb,pb)<.42;
            });
            if(extras.length){
              lastPeopleCount=Math.max(lastPeopleCount,1+extras.length);
              const maxUpgrade=m.still?5:profile==='fast'?0:3;
              const upgraded=[];
              for(let e=0;e<extras.length;e++){
                const extra=extras[e];
                const eb=CVCore.bboxFromPose(extra.keypoints);
                if(eb&&e<maxUpgrade){
                  const roi3d=await inferPersonROI(m.bitmap,eb,m.timestamp+.35+e*.05);
                  upgraded.push(roi3d||extra);
                }else{
                  upgraded.push(extra);
                }
              }
              result=[primary,...upgraded];
            }
          }
        }
      }
      // Detector-driven completion: every person box from the object detector that no pose covers
      // gets its own GHUM pass on a crop, so seated/partially hidden people are not dropped from the count.
      const boxes=(m.personBoxes||[]).filter(b=>b[2]*b[3]>=750&&b[3]>=32);
      if(engine==='body3d'&&boxes.length&&(m.still||poseFrameCount%2===0)){
        const covered=b=>result.some(r=>{
          const rb=CVCore.bboxFromPose(r.keypoints);
          return rb&&(CVCore.iou(rb,b)>.28||CVCore.overlapFraction(rb,b)>.58);
        });
        let addedRoi=0;
        for(const b of boxes.sort((a,c)=>c[2]*c[3]-a[2]*a[3])){
          if(addedRoi>=(m.still?6:4))break;
          if(covered(b))continue;
          const roi=await inferPersonROI(m.bitmap,b,m.timestamp+.5+addedRoi*.05);
          if(roi&&!covered(b)){result.push({...roi,fromDetectorBox:true});addedRoi++;}
        }
      }
      // Deduplicate overlapping poses from GHUM + MoveNet + ROI passes so nobody is double-counted.
      result=CVCore.dedupePeople(result.map(r=>({...r,bbox:CVCore.bboxFromPose(r.keypoints)||[0,0,1,1]})));
    }else if(objects){
      const raw=await objects.detect(input.tensor,40,.18);
      result=raw.map(o=>({
        ...o,
        bbox:[o.bbox[0]*input.sx+input.x,o.bbox[1]*input.sy+input.y,o.bbox[2]*input.sx,o.bbox[3]*input.sy],
        tile:!!m.region
      }));
      if(!m.region)lastPeopleCount=result.filter(o=>o.class==='person'&&o.score>.36).length;
    }

    postMessage({
      type:'result',
      requestId:m.requestId,
      session:m.session,
      kind:m.kind,
      result,
      region:m.region,
      latency:performance.now()-start,
      tensors:tf.memory().numTensors
    });
  }catch(e){
    postMessage({type:'error',fatal:false,requestId:m.requestId,session:m.session,message:e.message});
  }finally{
    input?.tensor.dispose();
    m.bitmap?.close();
  }
};
