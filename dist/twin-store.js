/* Real-Time 3D Digital Twin State Store (Eclipse Ditto Schema), Contact Anchor, Camera Drift Detector,
 * Semantic Event Stream, 20s Edge Ring-Buffer Time-Machine, and Metrological Uncertainty Profiler. */
(function(root){
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const round=(v,d=3)=>{const m=10**d;return Number.isFinite(v)?Math.round(v*m)/m:0;};

// Monotonic time at which the application first sampled this source frame.
class SourceFrameClock{
  constructor(){this.frame=null;}
  sample(sourceFrame,nowMs,mediaTimeS=null){
    if(sourceFrame==null)return null;
    if(this.frame?.sourceFrame!==sourceFrame){
      this.frame={sourceFrame,observedAtMs:nowMs,mediaTimeS};
    }
    return this.frame;
  }
}

// Contact-Aware 3D World Grounding (inspired by WHAM CVPR 2024):
// Prevents monocular depth "breathing" when a person sits stably on a chair or stands with stationary feet.
class ContactAnchor{
  constructor(){this.anchors=new Map();}
  clear(){this.anchors.clear();}
  stabilize(items,now,enabled=true,roomBounds=null){
    if(!enabled)return items;
    const seen=new Set();
    const byId=new Map(items.map(o=>[o.id,o]));
    const clampXZ=(x,z)=>roomBounds?[
      clamp(x,roomBounds.leftX+.24,roomBounds.rightX-.24),
      clamp(z,roomBounds.backZ+.24,roomBounds.frontZ-.24)
    ]:[x,z];
    for(const o of items){
      if(o.class!=='person')continue;
      seen.add(o.id);
      let st=this.anchors.get(o.id);
      if(!st){
        st={x:o.x,y:o.y,z:o.z,seatId:null,footLock:false,lastAnkle2D:null,t:now};
        this.anchors.set(o.id,st);
        continue;
      }
      const dt=clamp((now-st.t)/1000,1/120,1.0);
      st.t=now;
      const isSeated=o.posture?.support==='sitting'&&o.seatedOn&&byId.has(o.seatedOn);
      const motion=o.viewpoint?.motionState||'';
      const veryQuiet=motion==='Tĩnh / ổn định';
      const quiet=veryQuiet||motion==='Cử động nhẹ tại chỗ';
      if(isSeated){
        const seat=byId.get(o.seatedOn);
        // Ultra-steady seat cushion lock while allowing natural torso lean & limb motion
        const alpha=st.seatId===o.seatedOn?(veryQuiet?.07:.12):.45;
        const targetX=clamp(o.x,seat.x-seat.w*.32,seat.x+seat.w*.32);
        const targetZ=clamp(o.z,seat.z-seat.d*.32,seat.z+seat.d*.32);
        const dRaw=Math.hypot(targetX-st.x,targetZ-st.z);
        let nx=veryQuiet&&dRaw<.005?st.x:(st.x*(1-alpha)+targetX*alpha);
        let nz=veryQuiet&&dRaw<.005?st.z:(st.z*(1-alpha)+targetZ*alpha);
        [nx,nz]=clampXZ(nx,nz);
        const dx=nx-o.x,dz=nz-o.z;
        o.x=nx;o.z=nz;
        shiftPersonWorld(o,dx,0,dz);
        dampStationaryJoints(o,st,veryQuiet);
        st.x=nx;st.y=o.y;st.z=nz;st.seatId=o.seatedOn;st.footLock=false;
        continue;
      }
      st.seatId=null;
      // Standing / close-up stationary Z-depth anti-breathing lock
      const jumpXZ=Math.hypot(o.x-st.x,o.z-st.z);
      if(quiet&&jumpXZ<.42&&dt<.6){
        const ax=veryQuiet?.12:.24,az=veryQuiet?.07:.14;
        let nx=veryQuiet&&Math.abs(o.x-st.x)<.004?st.x:(st.x*(1-ax)+o.x*ax);
        let nz=veryQuiet&&Math.abs(o.z-st.z)<.004?st.z:(st.z*(1-az)+o.z*az);
        [nx,nz]=clampXZ(nx,nz);
        const dx=nx-o.x,dz=nz-o.z;
        o.x=nx;o.z=nz;
        shiftPersonWorld(o,dx,0,dz);
        dampStationaryJoints(o,st,veryQuiet);
        st.x=nx;st.y=o.y;st.z=nz;st.footLock=true;
      }else{
        const a=jumpXZ>.75?1:.62;
        let nx=st.x*(1-a)+o.x*a;
        let nz=st.z*(1-a)+o.z*a;
        [nx,nz]=clampXZ(nx,nz);
        shiftPersonWorld(o,nx-o.x,0,nz-o.z);
        st.prevJoints=null;
        o.x=nx;o.z=nz;
        st.x=nx;st.y=o.y;st.z=nz;st.footLock=false;
      }
    }
    for(const id of [...this.anchors.keys()])if(!seen.has(id))this.anchors.delete(id);
    return items;
  }
}

function dampStationaryJoints(o,st,veryQuiet){
  if(!o.points?.length)return;
  if(!veryQuiet||!st.prevJoints||st.prevJoints.length!==o.points.length){
    st.prevJoints=o.points.map(p=>p?.world?[...p.world]:null);
    return;
  }
  for(let i=0;i<o.points.length;i++){
    const cur=o.points[i]?.world,prv=st.prevJoints[i];
    if(!cur||!prv)continue;
    const d=Math.hypot(cur[0]-prv[0],cur[1]-prv[1],cur[2]-prv[2]);
    // Micro-tremor (<3.5cm) damped heavily for <3mm RMS stillness; real limb motion (>=3.5cm) passes through immediately!
    if(d<.035){
      const a=d<.004?0:.14;
      cur[0]=prv[0]+(cur[0]-prv[0])*a;
      cur[1]=prv[1]+(cur[1]-prv[1])*a;
      cur[2]=prv[2]+(cur[2]-prv[2])*a;
    }
    st.prevJoints[i]=[cur[0],cur[1],cur[2]];
  }
}

function shiftPersonWorld(o,dx,dy,dz){
  if(Math.abs(dx)<1e-5&&Math.abs(dy)<1e-5&&Math.abs(dz)<1e-5)return;
  for(const set of [o.points,o.landmarks]){
    if(!set)continue;
    for(const p of set){
      if(p?.world){p.world[0]+=dx;p.world[1]+=dy;p.world[2]+=dz;}
    }
  }
}

// Background-only thumbnail comparator (24x18) to detect camera pan/tilt vs people moving inside a fixed room.
class CameraDriftDetector{
  constructor(gridW=24,gridH=18){
    this.gridW=gridW;this.gridH=gridH;
    this.ref=null;this.streak=0;this.lastScore=0;
  }
  reset(){this.ref=null;this.streak=0;this.lastScore=0;}
  extractSignature(rgba,width,height,personBoxes=[]){
    if(!rgba||!width||!height)return null;
    const W=this.gridW,H=this.gridH;
    const sig=new Float32Array(W*H*3);
    const validMask=new Uint8Array(W*H);
    const padX=width*.025,padY=height*.025;
    for(let gy=0;gy<H;gy++){
      for(let gx=0;gx<W;gx++){
        const px=((gx+.5)/W)*width,py=((gy+.5)/H)*height;
        const insidePerson=personBoxes.some(b=>b&&px>=b[0]-padX&&px<=b[0]+b[2]+padX&&py>=b[1]-padY&&py<=b[1]+b[3]+padY);
        const idx=gy*W+gx;
        if(insidePerson){validMask[idx]=0;continue;}
        const ix=clamp(Math.floor(px),0,width-1),iy=clamp(Math.floor(py),0,height-1);
        const p=(iy*width+ix)*4;
        sig[idx*3]=rgba[p]/255;
        sig[idx*3+1]=rgba[p+1]/255;
        sig[idx*3+2]=rgba[p+2]/255;
        validMask[idx]=1;
      }
    }
    return {sig,validMask};
  }
  lockReference(rgba,width,height,personBoxes=[]){
    this.ref=this.extractSignature(rgba,width,height,personBoxes);
    this.streak=0;this.lastScore=0;
  }
  // Compare the same background cells with and without a small translation.
  // Demand agreement across the image so a single moving object cannot vote alone.
  hasSmallShift(rgba,width,height,cur,meanShift){
    const W=this.gridW,H=this.gridH;
    const stepX=Math.max(1,Math.round(width/(2*W))),stepY=Math.max(1,Math.round(height/(2*H)));
    for(const [dx,dy] of [[stepX,0],[-stepX,0],[0,stepY],[0,-stepY]]){
      const base=[0,0,0,0],shifted=[0,0,0,0],counts=[0,0,0,0];
      for(let y=1;y<H-1;y++)for(let x=1+(y%2);x<W-1;x+=2){
        const i=y*W+x;
        if(!this.ref.validMask[i]||!cur.validMask[i]||!cur.validMask[i+Math.sign(dx)+Math.sign(dy)*W])continue;
        const px=Math.floor((x+.5)*width/W)+dx,py=Math.floor((y+.5)*height/H)+dy;
        if(px<0||px>=width||py<0||py>=height)continue;
        const p=(py*width+px)*4,q=Number(x>=W/2)+2*Number(y>=H/2);
        for(let c=0;c<3;c++){
          const expected=clamp(this.ref.sig[3*i+c]+meanShift[c],0,1);
          base[q]+=Math.abs(cur.sig[3*i+c]-expected);
          shifted[q]+=Math.abs(rgba[p+c]/255-expected);
        }
        counts[q]++;
      }
      if(base.filter((b,q)=>counts[q]>=6&&b>counts[q]*3*.035&&shifted[q]<b*.55).length>=3)return true;
    }
    return false;
  }
  evaluate(rgba,width,height,personBoxes=[]){
    const cur=this.extractSignature(rgba,width,height,personBoxes);
    if(!cur)return {drift:0,recalibrate:false};
    if(!this.ref){this.ref=cur;return {drift:0,recalibrate:false};}
    const offsets=[0,0,0],sumRef=[0,0,0],sumCur=[0,0,0];
    let count=0;
    for(let i=0;i<this.gridW*this.gridH;i++){
      if(!this.ref.validMask[i]||!cur.validMask[i])continue;
      for(let c=0;c<3;c++){
        const rVal=this.ref.sig[i*3+c],cVal=cur.sig[i*3+c];
        offsets[c]+=cVal-rVal;
        sumRef[c]+=rVal;
        sumCur[c]+=cVal;
      }
      count++;
    }
    if(count<Math.max(8,Math.floor(this.gridW*this.gridH*.10))){
      this.streak=0;
      return {drift:this.lastScore,recalibrate:false};
    }
    const meanShift=[offsets[0]/count,offsets[1]/count,offsets[2]/count];
    const gain=[1,1,1];
    for(let c=0;c<3;c++){
      const mr=sumRef[c]/count,mc=sumCur[c]/count;
      gain[c]=mr>.04?clamp(mc/mr,.45,2.2):1;
    }
    // Compensate both additive exposure offset and multiplicative lighting gain across mutually visible cells.
    let addResidual=0,mulResidual=0;
    for(let i=0;i<cur.validMask.length;i++){
      if(!this.ref.validMask[i]||!cur.validMask[i])continue;
      for(let c=0;c<3;c++){
        const refC=this.ref.sig[i*3+c],curC=cur.sig[i*3+c];
        addResidual+=Math.abs(curC-clamp(refC+meanShift[c],0,1));
        mulResidual+=Math.abs(curC-clamp(refC*gain[c],0,1));
      }
    }
    const score=Math.min(addResidual,mulResidual)/(3*count);
    this.lastScore=score;
    let panDx=0,panDy=0,sceneCut=false,motionKind=score<.05?'static':'drift';
    if(score>=.10){
      let bestShiftScore=score,bestDx=0,bestDy=0;
      const W=this.gridW,H=this.gridH;
      for(let dy=-2;dy<=2;dy++)for(let dx=-3;dx<=3;dx++){
        if(dx===0&&dy===0)continue;
        let sRes=0,ov=0;
        for(let gy=0;gy<H;gy++){
          const ny=gy+dy;if(ny<0||ny>=H)continue;
          for(let gx=0;gx<W;gx++){
            const nx=gx+dx;if(nx<0||nx>=W)continue;
            const i0=gy*W+gx,i1=ny*W+nx;
            if(!this.ref.validMask[i0]||!cur.validMask[i1])continue;
            ov++;
            for(let c=0;c<3;c++){
              sRes+=Math.abs(cur.sig[i1*3+c]-clamp(this.ref.sig[i0*3+c]*gain[c],0,1));
            }
          }
        }
        if(ov>=12){
          const sh=sRes/(3*ov);
          if(sh<bestShiftScore){bestShiftScore=sh;bestDx=dx;bestDy=dy;}
        }
      }
      if(bestShiftScore<score*.72&&bestShiftScore<.13&&(bestDx!==0||bestDy!==0)){
        motionKind='pan';
        panDx=bestDx/W;
        panDy=bestDy/H;
      }else if(score>=.24){
        motionKind='scene-cut';
        sceneCut=true;
      }
    }
    if(score>=.135||(score>.035&&this.hasSmallShift(rgba,width,height,cur,meanShift))){
      this.streak++;
    }else{
      this.streak=Math.max(0,this.streak-1);
    }
    return {drift:score,recalibrate:this.streak>=2,sceneCut:sceneCut&&this.streak>=2,panDx,panDy,motionKind};
  }
}

// Metrological Uncertainty & Latency Profiler (Type A SD, 95% CI k=2, P50/P95, Static Jitter RMS in mm).
class MetrologicalProfiler{
  constructor(maxSamples=180){
    this.maxSamples=maxSamples;
    this.clear();
  }
  clear(){
    this.poseMs=[];this.objMs=[];this.e2eMs=[];
    this.jitterDeltasMm=[];this.prevJoints=new Map();
    this.idSwitches=0;this.prevCentroids=[];
  }
  pushLatency({poseMs,objMs,e2eMs}){
    if(Number.isFinite(poseMs)&&poseMs>0){this.poseMs.push(poseMs);if(this.poseMs.length>this.maxSamples)this.poseMs.shift();}
    if(Number.isFinite(objMs)&&objMs>0){this.objMs.push(objMs);if(this.objMs.length>this.maxSamples)this.objMs.shift();}
    if(Number.isFinite(e2eMs)&&e2eMs>0){this.e2eMs.push(e2eMs);if(this.e2eMs.length>this.maxSamples)this.e2eMs.shift();}
  }
  recordFramePeople(peopleItems){
    const activeIds=new Set();
    for(const p of peopleItems){
      activeIds.add(p.id);
      const quiet=(p.viewpoint?.motionState||'')==='Tĩnh / ổn định';
      if(!quiet||p.poseHeld||p.proxy||p.predicting||p.stale){this.prevJoints.delete(p.id);continue;}
      const prev=this.prevJoints.get(p.id);
      const anchor=p.points?.[5]?.world&&p.points?.[6]?.world
        ?[(p.points[5].world[0]+p.points[6].world[0])/2,(p.points[5].world[1]+p.points[6].world[1])/2,(p.points[5].world[2]+p.points[6].world[2])/2]
        :[p.x,p.y+p.h*.7,p.z];
      if(prev){
        const dMm=Math.hypot(anchor[0]-prev[0],anchor[1]-prev[1],anchor[2]-prev[2])*1000;
        if(Number.isFinite(dMm)){
          this.jitterDeltasMm.push(dMm);
          if(this.jitterDeltasMm.length>this.maxSamples)this.jitterDeltasMm.shift();
        }
      }
      this.prevJoints.set(p.id,anchor);
    }
    // Check if a newly minted ID appeared right on top of a just-vanished centroid (< 0.35m) -> ID switch
    const nextCentroids=peopleItems.map(p=>({id:p.id,x:p.x,z:p.z}));
    for(const cur of nextCentroids){
      if(!this.prevCentroids.some(pr=>pr.id===cur.id)){
        const swapped=this.prevCentroids.find(pr=>!activeIds.has(pr.id)&&Math.hypot(pr.x-cur.x,pr.z-cur.z)<.35);
        if(swapped)this.idSwitches++;
      }
    }
    this.prevCentroids=nextCentroids;
    for(const id of [...this.prevJoints.keys()])if(!activeIds.has(id))this.prevJoints.delete(id);
  }
  static stats(arr){
    if(!arr||!arr.length)return {n:0,mean:0,sd:0,ci95:0,p50:0,p95:0};
    const n=arr.length;
    const mean=arr.reduce((s,v)=>s+v,0)/n;
    const variance=n>1?arr.reduce((s,v)=>s+(v-mean)**2,0)/(n-1):0;
    const sd=Math.sqrt(variance);
    const ci95=n>1?2*sd/Math.sqrt(n):0;
    const sorted=[...arr].sort((a,b)=>a-b);
    const p50=sorted[Math.floor((n-1)*.50)];
    const p95=sorted[Math.ceil(n*.95)-1];
    return {n,mean:round(mean,1),sd:round(sd,1),ci95:round(ci95,2),p50:round(p50,1),p95:round(p95,1)};
  }
  summary(){
    const pose=MetrologicalProfiler.stats(this.poseMs);
    const obj=MetrologicalProfiler.stats(this.objMs);
    const e2e=MetrologicalProfiler.stats(this.e2eMs);
    const jit=this.jitterDeltasMm;
    const rmsMm=jit.length?Math.sqrt(jit.reduce((s,v)=>s+v*v,0)/jit.length):0;
    return {
      pose,object:obj,e2e,
      staticJitterMm:round(rmsMm,2),
      staticDisplacement:{unit:'0.001 scene-unit',samples:jit.length,rms:jit.length?round(rmsMm,2):null,
        stepsAtLeast120:jit.filter(d=>d>=120).length},
      idSwitches:this.idSwitches,
      idConsistencyPct:null, // Identity accuracy requires annotated tracks.
      idSwitchMethod:'centroid-proximity heuristic'
    };
  }
}

// Multi-frame Temporal Clean-Plate Accumulator: progressively recovers clean room walls & floor
// behind moving people so planar room projection has zero person holes or ghost duplicates.
class TemporalCleanPlate{
  constructor(maxW=320,maxH=180){
    this.maxW=maxW;this.maxH=maxH;
    this.reset();
  }
  reset(){
    this.width=0;this.height=0;
    this.rgb=null;this.weights=null;this.fallback=null;
    this.frames=0;this.coverage=0;
  }
  ensureSize(srcW,srcH){
    const scale=Math.min(1,this.maxW/Math.max(1,srcW),this.maxH/Math.max(1,srcH));
    const w=Math.max(16,Math.round(srcW*scale)),h=Math.max(12,Math.round(srcH*scale));
    if(this.width===w&&this.height===h&&this.rgb)return;
    this.width=w;this.height=h;
    this.rgb=new Float32Array(w*h*3);
    this.weights=new Float32Array(w*h);
    this.fallback=new Uint8ClampedArray(w*h*3);
    this.frames=0;this.coverage=0;
  }
  update(rgba,srcW,srcH,personBoxes=[]){
    if(!rgba||!srcW||!srcH)return 0;
    this.ensureSize(srcW,srcH);
    const W=this.width,H=this.height;
    const padX=srcW*.045,padY=srcH*.045;
    let cleanCells=0;
    for(let gy=0;gy<H;gy++){
      const py=((gy+.5)/H)*srcH;
      const iy=clamp(Math.floor(py),0,srcH-1);
      for(let gx=0;gx<W;gx++){
        const px=((gx+.5)/W)*srcW;
        const ix=clamp(Math.floor(px),0,srcW-1);
        const srcOff=(iy*srcW+ix)*4;
        const r=rgba[srcOff],g=rgba[srcOff+1],b=rgba[srcOff+2];
        const i=gy*W+gx,o3=i*3;
        const insidePerson=personBoxes.some(box=>box&&px>=box[0]-padX&&px<=box[0]+box[2]+padX&&py>=box[1]-padY&&py<=box[1]+box[3]+padY);
        if(!insidePerson){
          const wt=this.weights[i];
          if(wt<=0){
            this.rgb[o3]=r;this.rgb[o3+1]=g;this.rgb[o3+2]=b;
            this.weights[i]=1;
          }else{
            const a=wt<4?.38:.10;
            this.rgb[o3]+=(r-this.rgb[o3])*a;
            this.rgb[o3+1]+=(g-this.rgb[o3+1])*a;
            this.rgb[o3+2]+=(b-this.rgb[o3+2])*a;
            this.weights[i]=Math.min(32,wt+1);
          }
          cleanCells++;
        }else if(this.weights[i]>0){
          cleanCells++;
        }else{
          this.fallback[o3]=r;this.fallback[o3+1]=g;this.fallback[o3+2]=b;
        }
      }
    }
    this.frames++;
    this.coverage=cleanCells/(W*H);
    return this.coverage;
  }
  toRGBA(){
    if(!this.width||!this.height||!this.rgb)return null;
    const W=this.width,H=this.height,data=new Uint8ClampedArray(W*H*4);
    for(let gy=0;gy<H;gy++){
      for(let gx=0;gx<W;gx++){
        const i=gy*W+gx,o3=i*3,o4=i*4;
        if(this.weights[i]>0){
          data[o4]=Math.round(this.rgb[o3]);
          data[o4+1]=Math.round(this.rgb[o3+1]);
          data[o4+2]=Math.round(this.rgb[o3+2]);
          data[o4+3]=255;
        }else{
          // Fill still-occluded pixels from nearest 4-directional observed clean background pixel
          let sr=0,sg=0,sb=0,sw=0;
          for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]){
            let sx=gx+dx,sy=gy+dy,st=1;
            while(sx>=0&&sy>=0&&sx<W&&sy<H&&st<Math.max(W,H)){
              const si=sy*W+sx;
              if(this.weights[si]>0){
                const w=1/st;
                sr+=this.rgb[si*3]*w;sg+=this.rgb[si*3+1]*w;sb+=this.rgb[si*3+2]*w;sw+=w;
                break;
              }
              sx+=dx;sy+=dy;st++;
            }
          }
          if(sw>0){
            data[o4]=Math.round(sr/sw);data[o4+1]=Math.round(sg/sw);data[o4+2]=Math.round(sb/sw);data[o4+3]=255;
          }else{
            data[o4]=this.fallback[o3];data[o4+1]=this.fallback[o3+1];data[o4+2]=this.fallback[o3+2];data[o4+3]=255;
          }
        }
      }
    }
    return {width:W,height:H,data,coverage:this.coverage,frames:this.frames};
  }
  renderToCanvas(canvas){
    const img=this.toRGBA();
    if(!img||!canvas)return false;
    if(canvas.width!==img.width||canvas.height!==img.height){canvas.width=img.width;canvas.height=img.height;}
    const ctx=canvas.getContext('2d');
    const idata=ctx.createImageData(img.width,img.height);
    idata.data.set(img.data);
    ctx.putImageData(idata,0,0);
    return true;
  }
}

// Persistent Multi-Frame 3D Static Object Map: accumulates and fuses furniture & wall fixtures
// across video frames so desks, chairs, monitors, and clocks stay solid in 3D without flickering.
const STATIC_FURNITURE_CLASSES=new Set([
  'chair','bench','couch','dining table','desk','bed','cabinet','shelf','bookcase',
  'potted plant','windowpane','door','screen','painting','clock','refrigerator','lamp','partition'
]);
function staticObjGroup(cls){
  if(cls==='dining table'||cls==='desk')return 'table';
  return cls;
}
function staticMergeRadius(grp){
  if(grp==='table'||grp==='couch'||grp==='bed'||grp==='windowpane'||grp==='door'||grp==='screen'||grp==='painting')return .92;
  if(grp==='cabinet'||grp==='shelf'||grp==='bookcase'||grp==='partition')return .82;
  if(grp==='laptop'||grp==='keyboard'||grp==='mouse'||grp==='vase'||grp==='clock')return .48;
  return .62;
}
function blendAngle(a,b,alpha){
  let d=b-a;
  while(d>Math.PI)d-=Math.PI*2;
  while(d<-Math.PI)d+=Math.PI*2;
  return a+d*alpha;
}

class StaticObjectMap{
  constructor(opts={}){
    this.maxObjects=opts.maxObjects||42;
    this.ttlMs=opts.ttlMs||35000;
    this.clear();
  }
  clear(){
    this.entries=[];
    this.nextId=1;
  }
  ingest(items,nowMs=Date.now()){
    const matched=new Set();
    for(const o of items||[]){
      if(!o||o.class==='person'||o.semanticSource||o.inferredSeat||o.inferredTable||o.unknownObject||o.stale||o.persisted)continue;
      if(!this.accepts(o)||!Number.isFinite(o.seen)||!o.bbox)continue;
      if(!Number.isFinite(o.x)||!Number.isFinite(o.y)||!Number.isFinite(o.z))continue;
      const grp=staticObjGroup(o.class);
      const rad=staticMergeRadius(grp);
      let best=null,bestD=rad;
      for(const e of this.entries){
        if(e.group!==grp||matched.has(e)||root.CVCore.iou(o.bbox,e.bbox)<.38)continue;
        const d=Math.hypot(e.x-o.x,e.z-o.z);
        if(d<bestD){bestD=d;best=e;}
      }
      if(!best&&o.id!=null){
        const previous=this.entries.find(e=>e.hits>=3&&e.group===grp&&e.trackId===o.id&&!matched.has(e));
        if(previous){
          matched.add(previous);
          const candidate=previous.move;
          if(o.seen<=Math.max(previous.lastSeen,candidate?.seen??-Infinity))continue;
          // Require image motion as well as a new room position. A noisy depth
          // estimate at the same pixels is insufficient to relocate furniture.
          if(root.CVCore.iou(o.bbox,previous.bbox)>=.38||Math.hypot(o.x-previous.x,o.z-previous.z)<rad*.4){
            previous.move=null;
            continue;
          }
          const consistent=candidate&&o.seen-candidate.seen<5500&&
            root.CVCore.iou(o.bbox,candidate.bbox)>=.38&&Math.hypot(o.x-candidate.x,o.z-candidate.z)<rad;
          const hits=consistent?candidate.hits+1:1;
          previous.move={seen:o.seen,bbox:[...o.bbox],x:o.x,z:o.z,hits};
          if(hits===3){
            for(const key of ['x','y','z','w','h','d','yaw','wallSide','supportedBy','placement']){
              previous[key]=o[key];
            }
            previous.bbox=[...o.bbox];previous.depth=Math.max(.2,-o.z);
            previous.lastSeen=o.seen;previous.move=null;
          }
          continue;
        }
      }
      if(best){
        matched.add(best);
        if(o.seen<=Math.max(best.lastSeen,best.move?.seen??-Infinity))continue;
        best.lastSeen=o.seen;
        best.trackId=o.id;
        best.move=null;
        if(best.hits>=3)continue;
        const a=best.hits<4?.30:.10;
        best.x+=(o.x-best.x)*a;
        best.y+=(o.y-best.y)*a;
        best.z+=(o.z-best.z)*a;
        best.w+=(o.w-best.w)*a;
        best.h+=(o.h-best.h)*a;
        best.d+=(o.d-best.d)*a;
        best.depth=Math.max(.2,-best.z);
        if(Number.isFinite(o.yaw))best.yaw=blendAngle(best.yaw||0,o.yaw,a);
        if(o.sampledColor&&best.sampledColor){
          best.sampledColor=best.sampledColor.map((v,k)=>v*(1-a)+o.sampledColor[k]*a);
          best.sampledHex=o.sampledHex||best.sampledHex;
        }else if(o.sampledColor){
          best.sampledColor=[...o.sampledColor];
          best.sampledHex=o.sampledHex||null;
        }
        if(!o.semanticSource){best.semanticSource=false;best.score=Math.max(best.score,o.score||.6);}
        if(o.bbox)best.bbox=[...o.bbox];
        if(o.wallSide)best.wallSide=o.wallSide;
        if(o.supportedBy)best.supportedBy=o.supportedBy;
        if(o.placement)best.placement=o.placement;
        best.hits++;
      }else if(this.entries.length<this.maxObjects){
        this.entries.push({
          id:'M'+(this.nextId++),
          trackId:o.id,
          class:o.class,
          group:grp,
          name:o.name||o.class,
          score:o.score||.55,
          semanticSource:Boolean(o.semanticSource),
          x:o.x,y:o.y,z:o.z,w:o.w,h:o.h,d:o.d,
          yaw:o.yaw||0,
          depth:Math.max(.2,-o.z),
          bbox:o.bbox?[...o.bbox]:[0,0,20,20],
          sampledColor:o.sampledColor?[...o.sampledColor]:null,
          sampledHex:o.sampledHex||null,
          wallSide:o.wallSide||null,
          supportedBy:o.supportedBy||null,
          placement:o.placement||'đặt trên sàn',
          depthMethod:'Bản đồ nội thất 3D tích lũy đa khung hình',
          hits:o.semanticSource?2:1,
          firstSeen:o.seen,
          lastSeen:o.seen
        });
        matched.add(this.entries[this.entries.length-1]);
      }
    }
    this.entries=this.entries.filter(e=>{
      const age=nowMs-e.lastSeen;
      return e.hits>=3||age<5500;
    });
  }
  accepts(o){return STATIC_FURNITURE_CLASSES.has(o.class)&&!o.semanticSource;}
  getPersistedMissing(currentItems,nowMs=Date.now()){
    const curObjs=(currentItems||[]).filter(o=>o&&o.class!=='person'&&!o.inferredSeat&&!o.inferredTable&&!o.unknownObject);
    const out=[];
    for(const e of this.entries){
      if(e.hits<3)continue;
      const rad=staticMergeRadius(e.group)*.95;
      const covered=curObjs.some(o=>staticObjGroup(o.class)===e.group&&Math.hypot(o.x-e.x,o.z-e.z)<rad);
      if(covered)continue;
      out.push({
        id:e.id,class:e.class,name:e.name,score:e.score,
        semanticSource:e.semanticSource,
        x:e.x,y:e.y,z:e.z,w:e.w,h:e.h,d:e.d,yaw:e.yaw,depth:e.depth,
        bbox:[...e.bbox],
        sampledColor:e.sampledColor?[...e.sampledColor]:null,
        sampledHex:e.sampledHex,
        wallSide:e.wallSide,supportedBy:e.supportedBy,placement:e.placement,
        depthMethod:e.depthMethod,
        lastObservedAtMs:e.lastSeen,
        layoutPlaced:true,persisted:true,approximate:true,stale:false
      });
    }
    return out;
  }
}

// Eclipse Ditto / OpenTwins Compatible Digital Twin State Store + Event Stream + 20s Time-Machine Buffer.
class TwinStateStore{
  constructor(opts={}){
    this.thingId=opts.thingId||'org.spatiallab:room-main';
    this.maxEvents=opts.maxEvents||60;
    this.maxHistory=opts.maxHistory||180; // ~22s at 8 Hz snapshot cadence
    this.contact=new ContactAnchor();
    this.drift=new CameraDriftDetector();
    this.profiler=new MetrologicalProfiler();
    this.cleanPlate=new TemporalCleanPlate();
    this.staticMap=new StaticObjectMap();
    this.reset();
  }
  reset(){
    this.revision=0;
    this.roomLocked=false;
    this.roomAttributes=null;
    this.appearanceCache=new Map(); // personId -> locked/EMA sampled palette
    this.personStates=new Map();    // personId -> debounced semantic state for event log
    this.events=[];
    this.history=[];
    this.sparklines=[]; // {t, people, poseMs, fps}
    this.lastHistoryAt=-Infinity;
    this.contact.clear();
    this.drift.reset();
    this.profiler.clear();
    this.cleanPlate.reset();
    this.staticMap.clear();
    this.latestItems=[];
    this.latestGraph={nodes:[],edges:[]};
    this.observation=null;
  }

  pushEvent(kind,message,at=new Date()){
    const timeStr=at.toTimeString().slice(0,8);
    // Avoid duplicate consecutive messages within 4s
    const last=this.events[0];
    if(last&&last.message===message&&at.getTime()-last.ts<4000)return last;
    const ev={id:++this.revision,ts:at.getTime(),time:timeStr,kind,message};
    this.events.unshift(ev);
    if(this.events.length>this.maxEvents)this.events.length=this.maxEvents;
    return ev;
  }

  lockRoom(roomShell,occludedMesh,meta={}){
    if(!roomShell)return;
    const wasLocked=this.roomLocked;
    this.staticMap.clear();
    this.roomLocked=true;
    this.roomAttributes={
      bounds:{...roomShell.bounds},
      confirmed:{...(roomShell.confirmed||{})},
      inpaintedCells:occludedMesh?.inpaintedCells||0,
      calibratedAt:new Date().toISOString(),
      observedAt:meta.observedAt??null,
      sourceFrame:meta.sourceFrame??null,
      mediaTimeS:meta.mediaTimeS??null,
      source:meta.source||'auto-camera'
    };
    const b=roomShell.bounds;
    this.pushEvent(
      'room',
      `${wasLocked?'Đã cập nhật':'Đã khóa'} khung Bản sao số Phòng 3D (${b.width.toFixed(1)}×${b.depth.toFixed(1)}×${b.height.toFixed(1)} đv)`
    );
  }

  // Persist & smoothly blend sampled clothing/hair/skin palette per PersonTwin so live video frames always have rich color!
  mergeAppearance(items){
    for(const o of items){
      if(o.class!=='person')continue;
      if(o.sampledPalette){
        const prev=this.appearanceCache.get(o.id);
        if(!prev){
          this.appearanceCache.set(o.id,structuredClonePalette(o.sampledPalette));
        }else{
          const blend=(a,b)=>a&&b?a.map((v,i)=>v*.72+b[i]*.28):(b||a);
          const merged={
            top:blend(prev.top,o.sampledPalette.top),
            bottom:blend(prev.bottom,o.sampledPalette.bottom),
            skin:blend(prev.skin,o.sampledPalette.skin),
            hair:blend(prev.hair,o.sampledPalette.hair),
            topHex:o.sampledPalette.topHex||prev.topHex,
            bottomHex:o.sampledPalette.bottomHex||prev.bottomHex,
            hairHex:o.sampledPalette.hairHex||prev.hairHex
          };
          this.appearanceCache.set(o.id,merged);
          o.sampledPalette=merged;
        }
      }else if(this.appearanceCache.has(o.id)){
        o.sampledPalette=structuredClonePalette(this.appearanceCache.get(o.id));
      }
    }
  }

  updateFrame(items,sceneGraph,nowMs,{live=false,poseMs=0,poseRate=0,observation=null}={}){
    this.revision++;
    this.latestItems=items;
    this.latestGraph=sceneGraph||{nodes:[],edges:[]};
    this.observation=observation;
    const people=items.filter(o=>o.class==='person');

    if(live&&observation?.occupancyAvailable!==false){
      this.detectSemanticTransitions(items,this.latestGraph,nowMs);
    }

    // Record compact telemetry & 20s Time-Machine snapshot at ~8 Hz
    if(nowMs-this.lastHistoryAt>=125){
      this.lastHistoryAt=nowMs;
      this.sparklines.push({
        t:nowMs,
        people:people.length,
        poseMs:Math.round(poseMs||0),
        fps:Number(poseRate)||0
      });
      if(this.sparklines.length>120)this.sparklines.shift();

      if(live){
        this.history.push({
          t:nowMs,
          iso:new Date().toISOString(),
          observation,
          items:items.map(cloneReplayItem),
          edges:(this.latestGraph.edges||[]).map(e=>({...e,fromPos:e.fromPos?[...e.fromPos]:null,toPos:e.toPos?[...e.toPos]:null}))
        });
        // Prune frames older than 24 seconds or exceeding maxHistory
        while(this.history.length>this.maxHistory||(this.history.length>1&&nowMs-this.history[0].t>24000)){
          this.history.shift();
        }
      }
    }
  }

  detectSemanticTransitions(items,graph,nowMs){
    const byId=new Map(items.map(o=>[o.id,o]));
    const activePeople=new Set();
    for(const p of items){
      if(p.class!=='person'||p.proxy||String(p.id||'').startsWith('O'))continue;
      activePeople.add(p.id);
      const sup=p.posture?.support||'unknown';
      const seatEdge=graph.edges.find(e=>e.from===p.id&&e.relation==='seated_on');
      const useEdge=graph.edges.find(e=>e.from===p.id&&(e.relation==='using'||e.relation==='held_by'));
      const curUse=useEdge?.to||null;
      const wave=(p.viewpoint?.gestures||[]).includes('Đang vẫy tay');

      let st=this.personStates.get(p.id);
      if(!st){
        if(p.poseHeld||p.stale||p.predicting)continue;
        st={support:sup,candSupport:sup,votes:2,seat:seatEdge?.to||null,use:useEdge?.to||null,useSeenAt:curUse?nowMs:0,useRel:useEdge?.relation||null,wave:false,seenAt:nowMs};
        st.lastPoseAt=p.seen;
        this.personStates.set(p.id,st);
        const facing=p.viewpoint?.facing?` · ${p.viewpoint.facing}`:'';
        this.pushEvent('person',`${p.id} xuất hiện trong không gian (${p.posture?.label||'Đang nhận diện'}${facing})`);
        continue;
      }
      st.seenAt=nowMs;
      if(p.poseHeld||p.stale||p.predicting)continue;
      if(Number.isFinite(p.seen)&&p.seen===st.lastPoseAt)continue;
      st.lastPoseAt=p.seen;
      if(sup!=='unknown'){
        if(st.candSupport===sup)st.votes++;
        else{st.candSupport=sup;st.votes=1;}
        if(st.votes>=2&&st.support!==sup){
          st.support=sup;
          if(sup==='sitting'){
            const seatObj=seatEdge?byId.get(seatEdge.to):null;
            this.pushEvent('posture',`${p.id} chuyển sang ${p.posture?.label||'Ngồi'}${seatObj?` trên ${seatObj.name} ${seatObj.id}`:''}`);
          }else if(sup==='standing'){
            this.pushEvent('posture',`${p.id} đứng dậy (${p.posture?.label||'Đứng'})`);
          }
        }
      }
      if(curUse){
        st.useSeenAt=nowMs;
        if(curUse!==st.use){
          st.use=curUse;st.useRel=useEdge.relation;
          const target=byId.get(curUse);
          if(target){
            const verb=useEdge.relation==='held_by'?'đang cầm':'bắt đầu dùng';
            this.pushEvent('interact',`${p.id} ${verb} ${target.name} ${target.id}`);
          }
        }
      }else if(st.use&&nowMs-(st.useSeenAt||0)>2500){
        st.use=null;
      }
      if(wave&&!st.wave){
        st.wave=true;
        this.pushEvent('gesture',`${p.id} thực hiện cử chỉ vẫy tay`);
      }else if(!wave){
        st.wave=false;
      }
    }
    for(const [id,st] of [...this.personStates.entries()]){
      if(!activePeople.has(id)&&nowMs-st.seenAt>2600){
        this.personStates.delete(id);
        this.pushEvent('person',`${id} rời khỏi vùng quan sát camera`);
      }
    }
  }

  // Export full Digital Twin state in Eclipse Ditto / OpenTwins compatible JSON schema!
  toDittoJSON(extra={}){
    const people=this.latestItems.filter(o=>o.class==='person');
    const objs=this.latestItems.filter(o=>o.class!=='person');
    const children={};
    for(const p of people){
      children[`person:${p.id}`]={
        thingId:`${this.thingId}:person-${p.id}`,
        definition:'org.spatiallab:PersonTwin:1.0.0',
        attributes:{
          role:'human',
          placement:p.placement||null,
          appearance:p.sampledPalette?{
            shirtHex:p.sampledPalette.topHex,
            pantsHex:p.sampledPalette.bottomHex,
            hairHex:p.sampledPalette.hairHex
          }:null
        },
        features:{
          kinematics:{
            properties:{
              position:[round(p.x),round(p.y),round(p.z)],
              positionUnit:'scene-unit',
              floorPositionM:p.floorPositionM?{...p.floorPositionM}:null,
              dimensions:[round(p.w),round(p.h),round(p.d)],
              bodyYaw:p.viewpoint?.bodyYaw??null,
              headYaw:p.viewpoint?.headYaw??null,
              headPitch:p.viewpoint?.headPitch??null,
              status:p.predicting?'predicting':p.stale?'stale':p.poseHeld?'held-pose':p.proxy?'box-only':'live'
            }
          },
          posture:{
            properties:{
              label:p.posture?.label||'Chưa rõ',
              support:p.posture?.support||'unknown',
              motionState:p.viewpoint?.motionState||'—',
              gestures:p.viewpoint?.gestures||[],
              seatedOn:p.seatedOn||null
            }
          }
        }
      };
    }
    for(const o of objs){
      children[`object:${o.id}`]={
        thingId:`${this.thingId}:object-${o.id}`,
        definition:'org.spatiallab:ObjectTwin:1.0.0',
        attributes:{
          class:o.class,
          name:o.name||o.class,
          sampledHex:o.sampledHex||null,
          inferred:Boolean(o.inferredSeat||o.inferredTable)
        },
        features:{
          spatial:{
            properties:{
              position:[round(o.x),round(o.y),round(o.z)],
              positionUnit:'scene-unit',
              lastObservedAtMs:o.lastObservedAtMs??o.seen??null,
              dimensions:[round(o.w),round(o.h),round(o.d)],
              yawDeg:Math.round((o.yaw||0)*180/Math.PI),
              supportedBy:o.supportedBy||null
            }
          }
        }
      };
    }
    return {
      thingId:this.thingId,
      policyId:'org.spatiallab:policy-local',
      definition:'org.spatiallab:RoomDigitalTwin:1.0.0',
      revision:this.revision,
      timestamp:new Date().toISOString(),
      attributes:{
        roomLocked:this.roomLocked,
        roomGeometry:this.roomAttributes,
        ...extra
      },
      features:{
        occupancy:{
          properties:{
            observation:this.observation,
            peopleCount:people.length,
            observedPeopleCount:this.observation?.occupancyAvailable===false?null:people.filter(p=>!p.stale&&!p.predicting).length,
            heldPeopleCount:people.filter(p=>p.stale||p.predicting).length,
            seatedCount:people.filter(p=>!p.proxy&&!p.poseHeld&&!p.stale&&!p.predicting&&p.posture?.support==='sitting').length,
            standingCount:people.filter(p=>!p.proxy&&!p.poseHeld&&!p.stale&&!p.predicting&&p.posture?.support==='standing').length,
            objectCount:objs.length
          }
        },
        sceneGraph:{
          properties:{
            edgeCount:this.latestGraph.edges?.length||0,
            edges:(this.latestGraph.edges||[]).map(e=>({from:e.from,relation:e.relation,to:e.to,confidence:round(e.confidence,2)}))
          }
        },
        metrology:{
          properties:this.profiler.summary()
        }
      },
      children,
      recentEvents:this.events.slice(0,25)
    };
  }

  // Phase 5 Scientific Benchmark Report (Elsevier Measurement / HUST Thesis format: Mean ± SD, 95% CI k=2, P50/P95)
  toBenchmarkMarkdown(meta={}){
    const s=this.profiler.summary();
    const row=(name,st)=>`| ${name} | ${st.n} | ${st.mean} ± ${st.sd} | ±${st.ci95} | ${st.p50} | ${st.p95} |`;
    const roomStr=this.roomAttributes?.bounds
      ?`${round(this.roomAttributes.bounds.width,2)} × ${round(this.roomAttributes.bounds.depth,2)} × ${round(this.roomAttributes.bounds.height,2)} đv`
      :'Chưa khóa';
    return [
      '# Báo Cáo Đo Kiểm Khoa Học — Spatial Lab 3D Digital Twin (V19)',
      '',
      `- **Thời điểm xuất**: \`${new Date().toISOString()}\``,
      `- **Thing ID (Eclipse Ditto)**: \`${this.thingId}\``,
      `- **Nguồn dữ liệu**: \`${meta.sourceMode||'camera'}\` · **Backend Pose**: \`${meta.poseBackend||'wasm'}\` · **Renderer**: \`${meta.rendererType||'WebGL'}\``,
      `- **Khung phòng 3D**: ${this.roomLocked?'Đã khóa nền':'Chưa khóa'} (${roomStr})`,
      '',
      '## 1. Độ trễ trên cửa sổ mẫu gần nhất',
      '',
      '| Giai đoạn xử lý | Số mẫu (N) | Mean ± SD (ms) | 2 × SD / √N (ms) | P50 (ms) | P95 (ms) |',
      '|---|---:|---:|---:|---:|---:|',
      row('Suy luận Người 3D (Pose Worker)',s.pose),
      row('Suy luận Vật thể (Object Worker)',s.object),
      row('Từ lấy khung tại ứng dụng đến gửi lệnh vẽ pose',s.e2e),
      '',
      '## 2. Độ Ổn Định Không Gian & Theo Dõi Bản Sao Số',
      '',
      `- **Dịch chuyển điểm neo giữa hai khung tĩnh** · RMS ${s.staticDisplacement.rms??'—'} phần nghìn đơn vị cảnh, ${s.staticDisplacement.samples} mẫu. Có ${s.staticDisplacement.stepsAtLeast120} bước từ 120 phần nghìn trở lên.`,
      `- **Số lần nghi đổi ID theo vị trí**: ${s.idSwitches}. Độ chính xác ID cần video có nhãn đối chiếu.`,
      `- **Tổng khung lịch sử tua lại (Edge Ring-Buffer)**: ${this.history.length} khung`,
      '',
      '## 3. Sự Kiện Ngữ Nghĩa Gần Nhất',
      '',
      ...(this.events.length
        ?this.events.slice(0,12).map(e=>`- \`${e.time}\` **[${e.kind.toUpperCase()}]** ${e.message}`)
        :['- *(Chưa có sự kiện nào được ghi nhận trong phiên)*'])
    ].join('\n');
  }

  toBenchmarkCSV(){
    const header='timestamp_ms,people_count,pose_ms,pose_hz';
    const rows=this.sparklines.map(p=>`${Math.round(p.t)},${p.people},${p.poseMs},${p.fps.toFixed(2)}`);
    return [header,...rows].join('\n');
  }
}

function structuredClonePalette(pal){
  if(!pal)return null;
  return {
    top:pal.top?[...pal.top]:null,
    bottom:pal.bottom?[...pal.bottom]:null,
    skin:pal.skin?[...pal.skin]:null,
    hair:pal.hair?[...pal.hair]:null,
    topHex:pal.topHex||null,
    bottomHex:pal.bottomHex||null,
    hairHex:pal.hairHex||null
  };
}

function cloneReplayItem(o){
  return {
    ...o,
    bbox:o.bbox?[...o.bbox]:[0,0,1,1],
    points:o.points?o.points.map(p=>({...p,world:p.world?[...p.world]:null})):null,
    landmarks:null,
    surface:o.surface?{
      positions:new Float32Array(o.surface.positions),
      indices:o.surface.indices,
      colors:o.surface.colors?new Float32Array(o.surface.colors):null,
      vertices:o.surface.vertices,
      method:o.surface.method,
      silhouette:o.surface.silhouette
    }:null
  };
}

root.TwinEngine={ContactAnchor,CameraDriftDetector,MetrologicalProfiler,TemporalCleanPlate,StaticObjectMap,TwinStateStore,SourceFrameClock};
if(typeof module!=='undefined')module.exports=root.TwinEngine;
})(typeof self!=='undefined'?self:globalThis);
