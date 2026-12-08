/* Pure geometry, multi-angle human analysis, tracking, object fusion and scene geometry; no browser dependencies. */
(function(root){
const EDGES=[[5,6],[5,7],[7,9],[6,8],[8,10],[5,11],[6,12],[11,12],[11,13],[13,15],[12,14],[14,16]];
const EDGES33=[[0,1],[1,2],[2,3],[3,7],[0,4],[4,5],[5,6],[6,8],[9,10],[11,12],[11,13],[13,15],[15,17],[15,19],[15,21],[17,19],[12,14],[14,16],[16,18],[16,20],[16,22],[18,20],[11,23],[12,24],[23,24],[23,25],[25,27],[27,29],[29,31],[27,31],[24,26],[26,28],[28,30],[30,32],[28,32]];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const valid=(p,t=.35)=>Boolean(p)&&p.inFrame!==false&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.score??0)>=t;
const finite3=p=>Boolean(p)&&[p.x,p.y,p.z].every(Number.isFinite);
const vector=(a,b)=>[a.x-b.x,a.y-b.y,a.z-b.z];
const length=v=>Math.hypot(...v);
const mean3=ps=>({x:ps.reduce((s,p)=>s+p.x,0)/ps.length,y:ps.reduce((s,p)=>s+p.y,0)/ps.length,z:ps.reduce((s,p)=>s+p.z,0)/ps.length});

function angle(a,b,c){
  if(![a,b,c].every(p=>valid(p)))return null;
  const u=[a.x-b.x,a.y-b.y],v=[c.x-b.x,c.y-b.y];
  const d=Math.hypot(...u)*Math.hypot(...v);
  return d<1e-6?null:Math.acos(clamp((u[0]*v[0]+u[1]*v[1])/d,-1,1))*180/Math.PI;
}

function angle3(a,b,c){
  if(![a,b,c].every(p=>valid(p,.45)&&finite3(p.local3D)))return null;
  const u=vector(a.local3D,b.local3D),v=vector(c.local3D,b.local3D);
  return Math.acos(clamp(u.reduce((s,n,i)=>s+n*v[i],0)/(length(u)*length(v)||1),-1,1))*180/Math.PI;
}

function trunk2D(k){
  if(![5,6,11,12].every(i=>valid(k[i],.4)))return null;
  const sx=(k[5].x+k[6].x)/2,sy=(k[5].y+k[6].y)/2,hx=(k[11].x+k[12].x)/2,hy=(k[11].y+k[12].y)/2;
  return {len:Math.hypot(sx-hx,sy-hy),tilt:Math.round(Math.atan2(Math.abs(sx-hx),Math.max(1,hy-sy))*180/Math.PI)};
}
function posture2D(k){
  const legs=[],thighOnly=[];
  const tr=trunk2D(k),torso=tr?.len||null;
  for(const [s,h,n,a] of [[5,11,13,15],[6,12,14,16]]){
    if([k[s],k[h],k[n]].every(p=>valid(p,.4))&&!valid(k[a],.4)){
      const thigh=dist(k[h],k[n]);
      // Frontal seated: the thigh points at the camera and becomes very short in the image.
      const foreshort=torso&&thigh<torso*.5&&k[n].y>=k[h].y-torso*.15;
      const flat=Math.abs(k[n].y-k[h].y)<thigh*.6&&thigh>8;
      thighOnly.push({seated:foreshort||flat});
      continue;
    }
    if(![k[s],k[h],k[n],k[a]].every(p=>valid(p,.4)))continue;
    const knee=angle(k[h],k[n],k[a]);
    const hip=angle(k[s],k[h],k[n]);
    const thigh=dist(k[h],k[n]);
    const shin=dist(k[n],k[a]);
    const upright=k[h].y>k[s].y&&Math.abs(k[h].x-k[s].x)<Math.abs(k[h].y-k[s].y)*1.45;
    const down=k[a].y>k[n].y&&k[n].y>=k[h].y-thigh*.35;
    const foreshort=Boolean(torso)&&thigh<torso*.5&&shin>torso*.35;
    const horizontal=Math.abs(k[n].y-k[h].y)<thigh*.75||foreshort;
    const longThigh=!torso||thigh>=torso*.62;
    const reliable=thigh>6&&shin>8;
    legs.push({knee,hip,upright,down,horizontal,foreshort,longThigh,reliable});
  }
  if(!legs.length&&thighOnly.length&&thighOnly.every(t=>t.seated)&&(!tr||tr.tilt<45)){
    return {label:'Có vẻ ngồi',reason:'Đùi co ngắn hoặc nằm ngang trong ảnh (hướng về camera); cẳng chân bị che.',angles:[],support:'sitting',occluded:true,style:{trunk:'',legs:'cẳng chân bị che',seat:'chair'}};
  }
  if(!legs.length){
    // Upper-body 2D trunk orientation fallback when legs are outside frame or occluded.
    if([5,6,11,12].every(i=>valid(k[i],.4))){
      const sx=(k[5].x+k[6].x)/2,sy=(k[5].y+k[6].y)/2,hx=(k[11].x+k[12].x)/2,hy=(k[11].y+k[12].y)/2;
      const tilt2d=Math.round(Math.atan2(Math.abs(sx-hx),Math.max(1,hy-sy))*180/Math.PI);
      if(hy>sy+12&&tilt2d>=20){
        return {label:`Nghiêng thân · chân chưa rõ`,reason:'Thấy vai–hông 2D nghiêng nhưng thiếu gối/cổ chân để kết luận đứng hay ngồi.',angles:[],support:'unknown',occluded:true,tilt:tilt2d};
      }
    }
    return {label:'Chưa rõ',reason:'Cần thấy vai, hông, gối và cổ chân đủ rõ.',angles:[],support:'unknown',occluded:true};
  }
  const stand=legs.filter(l=>l.reliable&&l.upright&&l.down&&l.knee>150&&l.hip>145&&l.longThigh);
  const crouch=legs.filter(l=>l.reliable&&l.down&&l.knee<102&&l.hip<118&&!l.horizontal);
  const sit=legs.filter(l=>l.reliable&&l.upright&&l.down&&((l.knee>50&&l.knee<138&&l.hip>42&&l.hip<135&&l.horizontal)||l.foreshort));
  const angles=legs.map(l=>Math.round(l.knee));
  if(stand.length&&sit.length)return{label:'Chưa rõ',reason:'Hai chân cho dấu hiệu khác nhau (có thể đang bước hoặc chùng chân).',angles,support:'unknown'};
  if(stand.length===legs.length)return{label:'Đứng',reason:'Thân tương đối thẳng, gối và hông duỗi.',angles,support:'standing'};
  if(sit.length===legs.length)return{label:'Có vẻ ngồi',reason:'Đùi gần ngang, hông và gối gập. Có thể nhầm với ngồi xổm/nhấc chân.',angles,support:'sitting'};
  if(crouch.length===legs.length)return{label:'Có vẻ ngồi xổm',reason:'Gối và hông gập sâu trong ảnh 2D.',angles,support:'crouching'};
  return{label:'Chưa rõ',reason:'Góc chiếu hoặc tư thế chưa đủ để kết luận đứng/ngồi.',angles,support:'unknown'};
}

function bboxFromPose(k){
  const ps=k.filter(p=>valid(p,.25));
  if(ps.length<4)return null;
  // Require >=5 points unless it is a valid close-up head/shoulder cluster (4 face/shoulder keypoints).
  const faceOrShoulder=ps.filter((_,idx)=>idx<=6).length;
  if(ps.length<5&&faceOrShoulder<4)return null;
  const xs=ps.map(p=>p.x),ys=ps.map(p=>p.y);
  return[Math.min(...xs),Math.min(...ys),Math.max(8,Math.max(...xs)-Math.min(...xs)),Math.max(8,Math.max(...ys)-Math.min(...ys))];
}

// Expand raw keypoint bounds using anatomical proportions (crown, chin, shoulders, detector box)
// so close-up webcam frames cover the full visible head, shoulders and upper torso.
function expandedPersonBox(k,landmarks33,detBox,cfg){
  const raw=bboxFromPose(landmarks33||k)||bboxFromPose(k);
  if(!raw)return detBox?[...detBox]:null;
  let minX=raw[0],minY=raw[1],maxX=raw[0]+raw[2],maxY=raw[1]+raw[3];
  const W=cfg?.width||640,H=cfg?.height||480;
  const face=[0,1,2,3,4].map(i=>k?.[i]).filter(p=>valid(p,.3));
  let headScale=0;
  if(valid(k?.[3],.3)&&valid(k?.[4],.3))headScale=dist(k[3],k[4]);
  else if(valid(k?.[1],.3)&&valid(k?.[2],.3))headScale=dist(k[1],k[2])*2.15;
  else if(face.length>=2){
    const fxs=face.map(p=>p.x),fys=face.map(p=>p.y);
    headScale=Math.max(18,Math.hypot(Math.max(...fxs)-Math.min(...fxs),Math.max(...fys)-Math.min(...fys))*1.45);
  }
  if(headScale>8&&face.length){
    const topFace=Math.min(...face.map(p=>p.y));
    const midFaceX=face.reduce((s,p)=>s+p.x,0)/face.length;
    minY=Math.min(minY,topFace-headScale*.75);
    minX=Math.min(minX,midFaceX-headScale*.78);
    maxX=Math.max(maxX,midFaceX+headScale*.78);
    maxY=Math.max(maxY,Math.max(...face.map(p=>p.y))+headScale*.65);
    // If person is in upper-body/close-up webcam framing without detected shoulders yet,
    // reserve observed upper-shoulder/collar region if head sits near lower half of frame.
    const shouldersValid=[5,6].some(i=>valid(k?.[i],.38));
    if(!shouldersValid&&maxY>H*.52){
      minX=Math.min(minX,midFaceX-headScale*1.55);
      maxX=Math.max(maxX,midFaceX+headScale*1.55);
      maxY=Math.max(maxY,Math.min(H,maxY+headScale*1.35));
    }
  }
  if(valid(k?.[5],.35)&&valid(k?.[6],.35)){
    const sw=Math.max(20,dist(k[5],k[6]));
    minX=Math.min(minX,Math.min(k[5].x,k[6].x)-sw*.24);
    maxX=Math.max(maxX,Math.max(k[5].x,k[6].x)+sw*.24);
    const hipsValid=[11,12].some(i=>valid(k?.[i],.38));
    if(!hipsValid){
      const sy=Math.max(k[5].y,k[6].y);
      if(sy>H*.42)maxY=Math.max(maxY,Math.min(H,sy+sw*1.1));
    }
  }
  if(detBox){
    const [dx,dy,dw,dh]=detBox;
    minX=Math.min(minX,dx);
    minY=Math.min(minY,dy);
    maxX=Math.max(maxX,dx+dw);
    maxY=Math.max(maxY,dy+dh);
  }
  minX=clamp(minX,0,W-8);
  minY=clamp(minY,0,H-8);
  maxX=clamp(maxX,minX+8,W);
  maxY=clamp(maxY,minY+8,H);
  return[minX,minY,maxX-minX,maxY-minY];
}

function iou(a,b){
  const w=Math.max(0,Math.min(a[0]+a[2],b[0]+b[2])-Math.max(a[0],b[0]));
  const h=Math.max(0,Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1]));
  return w*h/(a[2]*a[3]+b[2]*b[3]-w*h||1);
}

function overlapFraction(a,b){
  const w=Math.max(0,Math.min(a[0]+a[2],b[0]+b[2])-Math.max(a[0],b[0]));
  const h=Math.max(0,Math.min(a[1]+a[3],b[1]+b[3])-Math.max(a[1],b[1]));
  return w*h/Math.max(1,a[2]*a[3]);
}

function samePerson(p,b){
  if(!p?.bbox||!b?.bbox)return false;
    if(p.track_id!=null&&b.track_id!=null)return p.track_id===b.track_id;
  if(iou(p.bbox,b.bbox)<.08&&overlapFraction(p.bbox,b.bbox)<.45)return false;
  const head=p.keypoints?.[0],box=b.bbox;
  if(valid(head,.35)){
    return head.x>=box[0]-.12*box[2]&&head.x<=box[0]+box[2]*1.12&&head.y>=box[1]-.15*box[3]&&head.y<=box[1]+box[3]*.68;
  }
  // Handle top-cropped person (head out of frame, shoulders/hips inside detector box).
  const torsoPts=[5,6,11,12].map(i=>p.keypoints?.[i]).filter(pt=>valid(pt,.35));
  if(torsoPts.length>=2){
    const cx=torsoPts.reduce((s,pt)=>s+pt.x,0)/torsoPts.length;
    const cy=torsoPts.reduce((s,pt)=>s+pt.y,0)/torsoPts.length;
    if(cx>=box[0]&&cx<=box[0]+box[2]&&cy>=box[1]&&cy<=box[1]+box[3])return iou(p.bbox,box)>.25||overlapFraction(p.bbox,box)>.55;
  }
  return iou(p.bbox,box)>.55;
}

// Includes face landmarks [0..4] alongside upper-body [5..12] so close-up / seated poses
// are accurately cross-checked instead of returning Infinity when lower joints are out of frame.
function poseAgreement(a,b){
  if(!a||!b)return Infinity;
  const upperPairs=[0,1,2,3,4,5,6,7,8,9,10,11,12].filter(i=>valid(a[i],.42)&&valid(b[i],.38));
  if(upperPairs.length<2)return Infinity;
  const bb=bboxFromPose(b);
  if(!bb)return Infinity;
  const spans=[[5,6],[5,11],[6,12],[3,4],[1,2]].filter(([i,j])=>valid(b[i],.38)&&valid(b[j],.38)).map(([i,j])=>{
    const d=dist(b[i],b[j]);
    return i===1?d*3.0:i===3?d*1.8:d;
  });
  const scale=Math.max(22,Math.hypot(bb[2],bb[3])*.25,...spans);
  const errors=upperPairs.map(i=>dist(a[i],b[i])/scale).sort((x,y)=>x-y);
  return errors[Math.floor(errors.length/2)];
}

function nms(items,threshold=.45){
  const out=[];
  for(const item of [...items].sort((a,b)=>b.score-a.score)){
    if(!out.some(o=>o.class===item.class&&iou(o.bbox,item.bbox)>threshold))out.push(item);
  }
  return out;
}

// Weighted Box Fusion (WBF) merges overlapping tile + full-frame detections of the same object
// into a tighter, higher-confidence box instead of discarding tile refinements.
function wbf(items,iouThreshold=.42){
  const sorted=[...items].filter(o=>o?.bbox&&Number.isFinite(o.score)).sort((a,b)=>b.score-a.score);
  const clusters=[];
  for(const item of sorted){
    const match=clusters.find(c=>c.class===item.class&&
      (c.track_id==null||item.track_id==null||c.track_id===item.track_id)&&iou(c.bbox,item.bbox)>iouThreshold);
    if(!match){
      clusters.push({...item,items:[item],bbox:[...item.bbox],tile:!!item.tile,polygon:item.polygon||null});
    }else{
      match.items.push(item);
      if(item.track_id!=null)match.track_id=item.track_id;
      const totalW=match.items.reduce((s,x)=>s+x.score,0)||1;
      const x1=match.items.reduce((s,x)=>s+x.bbox[0]*x.score,0)/totalW;
      const y1=match.items.reduce((s,x)=>s+x.bbox[1]*x.score,0)/totalW;
      const x2=match.items.reduce((s,x)=>s+(x.bbox[0]+x.bbox[2])*x.score,0)/totalW;
      const y2=match.items.reduce((s,x)=>s+(x.bbox[1]+x.bbox[3])*x.score,0)/totalW;
      match.bbox=[x1,y1,Math.max(4,x2-x1),Math.max(4,y2-y1)];
      // Boost confidence slightly when both full-frame and tile agree on the same object.
      const multiSource=match.items.some(x=>x.tile)&&match.items.some(x=>!x.tile);
      match.score=Math.min(.99,match.items[0].score*(multiSource?1.08:1));
      match.tile=match.items.every(x=>x.tile);
      if(!match.polygon&&item.polygon)match.polygon=item.polygon;
    }
  }
  return clusters.map(({items:_i,...rest})=>rest);
}

// Class-adaptive multiplier relative to user threshold slider: indoor furniture & small desktop items
// often score lower in MobileNet/COCO-SSD when partially occluded.
const CLASS_FACTORS={
  person:.82,chair:.66,'dining table':.65,couch:.70,bed:.72,laptop:.64,tv:.66,
  keyboard:.60,mouse:.60,'cell phone':.66,book:.62,bottle:.64,cup:.62,backpack:.66,
  'potted plant':.68,refrigerator:.74,clock:.72,bench:.68,handbag:.68,vase:.66
};
function filterObjects(items,userThreshold=.45){
  return items.filter(o=>{
    const factor=CLASS_FACTORS[o.class]??1;
    const minScore=clamp(userThreshold*factor,.18,.88);
    return (o.score??0)>=minScore;
  });
}

function keypointSimilarity(a,b){
  if(!a?.keypoints||!b?.keypoints)return null;
  const ids=[0,1,2,3,4,5,6,11,12,13,14].filter(i=>valid(a.keypoints[i],.35)&&valid(b.keypoints[i],.35));
  if(ids.length<2)return null;
  const diag=Math.max(28,Math.hypot(b.bbox[2],b.bbox[3]));
  const meanDist=ids.reduce((s,i)=>s+dist(a.keypoints[i],b.keypoints[i]),0)/(ids.length*diag);
  return clamp(1-meanDist/.42,0,1);
}

// Match all candidate pairs before updating any track. Combines motion-predicted box IoU,
// normalized center distance, scale continuity, and anatomical keypoint similarity so side-turns
// and crossing trajectories keep stable IDs.
function matchTracks(items,tracks,now){
  const pairs=[];
  for(const item of items){
    for(const track of tracks){
      if(item.class!==track.class)continue;
      if(item.track_id!=null&&track.track_id!=null){
        if(item.track_id===track.track_id)pairs.push({item,track,score:10});
        continue;
      }
      const moving=item.class==='person'&&track.motion;
      const horizon=Math.min(550,Math.max(0,now-track.seen));
      const box=moving?[...track.motion.box]:[...track.bbox];
      if(moving){
        box[0]+=moving.vx*horizon;
        box[1]+=moving.vy*horizon;
      }
      const delta=[0,1].map(i=>item.bbox[i]+item.bbox[i+2]/2-box[i]-box[i+2]/2);
      const refDiag=Math.max(20,Math.hypot(box[2],box[3]));
      const distance=Math.hypot(...delta)/refDiag;
      const areaA=Math.max(64,item.bbox[2]*item.bbox[3]),areaB=Math.max(64,box[2]*box[3]);
      const scaleRatio=Math.min(areaA,areaB)/Math.max(areaA,areaB);
      const kpSim=item.class==='person'?keypointSimilarity(item,track):null;
      let score=iou(item.bbox,box)+Math.max(0,1-distance/.42)*.20+scaleRatio*.05;
      if(kpSim!=null)score+=kpSim*.18;
      if(score>.13)pairs.push({item,track,score});
    }
  }
  const matches=new Map(),used=new Set();
  for(const {item,track} of pairs.sort((a,b)=>b.score-a.score)){
    if(matches.has(item)||used.has(track))continue;
    matches.set(item,track);
    used.add(track);
  }
  return matches;
}

function updateMotion(track,box,keypoints,now){
  const previous=track.motion;
  const dt=now-track.seen;
  let vx=0,vy=0;
  if(previous&&dt>=10&&dt<=1200){
    const velocity=i=>(box[i]+box[i+2]/2-previous.box[i]-previous.box[i+2]/2)/dt;
    vx=.78*velocity(0)+.22*previous.vx;
    vy=.78*velocity(1)+.22*previous.vy;
  }
  const history=track.history?track.history.filter(h=>now-h.t<=1400):[];
  const lWrist=valid(keypoints?.[9],.4)?{x:keypoints[9].x,y:keypoints[9].y}:null;
  const rWrist=valid(keypoints?.[10],.4)?{x:keypoints[10].x,y:keypoints[10].y}:null;
  const hipMid=valid(keypoints?.[11],.4)&&valid(keypoints?.[12],.4)?{x:(keypoints[11].x+keypoints[12].x)/2,y:(keypoints[11].y+keypoints[12].y)/2}:null;
  const headPt=valid(keypoints?.[0],.4)?{x:keypoints[0].x,y:keypoints[0].y}:null;
  history.push({t:now,cx:box[0]+box[2]/2,cy:box[1]+box[3]/2,diag:Math.hypot(box[2],box[3]),lWrist,rWrist,hipMid,headPt});
  track.history=history.slice(-14);
  track.motion={box:[...box],vx,vy};
}

function detectWaveGesture(history,side){
  if(!history||history.length<5)return false;
  const pts=history.map(h=>({p:side==='left'?h.lWrist:h.rWrist,diag:h.diag})).filter(x=>x.p);
  if(pts.length<5)return false;
  let flips=0,prevSign=0,amp=0;
  for(let i=1;i<pts.length;i++){
    const dx=(pts[i].p.x-pts[i-1].p.x)/Math.max(30,pts[i].diag);
    if(Math.abs(dx)<.018)continue;
    const sign=dx>0?1:-1;
    if(prevSign&&sign!==prevSign)flips++;
    prevSign=sign;
    amp+=Math.abs(dx);
  }
  return flips>=2&&amp>.12;
}

function detectTemporalAction(track){
  const h=track.history;
  if(!h||h.length<4)return 'Đang ổn định';
  const first=h[0],last=h[h.length-1],dt=Math.max(1,last.t-first.t)/1000;
  const scale=Math.max(40,last.diag);
  const speed=Math.hypot(last.cx-first.cx,last.cy-first.cy)/scale/dt;
  const dy=(last.cy-first.cy)/scale;
  if(dy>.14&&dt<1.5)return 'Đang hạ thấp / ngồi xuống';
  if(dy<-.14&&dt<1.5)return 'Đang đứng lên / vươn cao';
  if(speed>.28)return 'Đang di chuyển';
  if(speed>.09)return 'Cử động nhẹ tại chỗ';
  return 'Tĩnh / ổn định';
}

class Tracker{
  constructor(prefix,ttl){this.prefix=prefix;this.ttl=ttl;this.next=1;this.tracks=[];}
  clear(){this.tracks=[];this.next=1;}
  update(items,now,{still=false,smooth=.55,partial=false,watchdogMs=0}={}){
    this.expire(now);
    const used=new Set();
    const matches=matchTracks(items,this.tracks,now);
    const snap=still||smooth>=.999;
    const resp=clamp(smooth,.15,.98);
    const minCutoff=.55+resp*.65;
    const beta=2.0+resp*3.8;
    for(const item of items){
      let best=matches.get(item);
      if(!best){
        best={
          ...item,
          bbox:[...item.bbox],
          rawBbox:item.rawBbox?[...item.rawBbox]:[...item.bbox],
          keypoints:item.keypoints?.map(p=>({...p})),
          landmarks33:item.landmarks33?.map(p=>({...p})),
          id:this.prefix+this.next++,
          seen:now,
          count:0,
          predicting:false,
          filterBank17:[],
          filterBank33:[],
          bboxFilters:null,
          depthFilter:snap?null:new OneEuroFilter1D(.72,1.9,1.0),
          posture:item.keypoints?{label:'Chưa rõ',reason:'Đang xác nhận tư thế.',angles:[]}:undefined
        };
        this.tracks.push(best);
      }else{
        const diag=Math.max(28,Math.hypot(item.bbox[2],item.bbox[3]));
        if(snap){
          best.bbox=[...item.bbox];
          best.bboxFilters=null;
          best.depthFilter=null;
          best.filterBank17=[];
          best.filterBank33=[];
          if(item.keypoints)best.keypoints=item.keypoints.map(p=>({...p}));
          best.landmarks33=item.landmarks33?.map(p=>({...p}));
        }else{
          if(!best.bboxFilters)best.bboxFilters=[0,1,2,3].map(i=>{const f=new OneEuroFilter1D(minCutoff,beta*.85,1.0);f.reset(best.bbox[i],best.seen);return f;});
          best.bbox=item.bbox.map((v,i)=>{
            const f=best.bboxFilters[i];
            f.minCutoff=minCutoff;f.beta=beta*.85;
            return f.filter(v,now,diag);
          });
          if(!best.filterBank17)best.filterBank17=[];
          if(!best.filterBank33)best.filterBank33=[];
          if(item.keypoints){
            best.keypoints=item.keypoints.map((p,i)=>filterPointOneEuro(best.filterBank17,i,best.keypoints?.[i],p,now,diag,minCutoff,beta,best.seen));
          }
          if(item.landmarks33){
            best.landmarks33=item.landmarks33.map((p,i)=>filterPointOneEuro(best.filterBank33,i,best.landmarks33?.[i],p,now,diag,minCutoff,beta,best.seen));
          }else{
            best.landmarks33=undefined;
          }
        }
        best.rawBbox=item.rawBbox?[...item.rawBbox]:[...item.bbox];
        best.score=item.score;
        if(item.track_id!=null)best.track_id=item.track_id;
        best.tile=item.tile;
        best.has3D=item.has3D;
        best.engine=item.engine;
        best.validation=item.validation||null;
        best.polygon=item.polygon||best.polygon||null;
        best.semanticSource=item.semanticSource||false;
      }
      if(item.class==='person')updateMotion(best,item.bbox,best.keypoints,now);
      best.seen=now;
      best.count++;
      best.missed=false;
      best.predicting=false;
      best.anchorBbox=[...best.bbox];
      best.anchorKeypoints=best.keypoints?.map(p=>({...p}));
      best.anchorLandmarks33=best.landmarks33?.map(p=>({...p}));
      used.add(best.id);
      if(item.keypoints){
        const vote=posture(best.keypoints);
        if(vote.label==='Chưa rõ'||vote.support==='unknown'){
          best.candidate='';
          best.votes=0;
          best.posture=vote;
        }else{
          if(best.candidate===vote.label)best.votes++;
          else{best.candidate=vote.label;best.votes=1;}
          best.posture=still||best.votes>=3?vote:{label:'Chưa rõ',reason:'Đang xác nhận tư thế qua nhiều khung hình.',angles:vote.angles,support:vote.support};
        }
      }
    }
    if(!partial){
      for(const t of this.tracks){
        if(used.has(t.id))continue;
        const dt=now-t.seen;
        // Kalman/kinematic Watchdog: smoothly dead-reckon occluded person for up to watchdogMs (<600ms)
        if(!still&&watchdogMs>0&&t.class==='person'&&t.count>=2&&dt>0&&dt<=watchdogMs&&t.anchorBbox){
          const vx=t.motion?.vx||0,vy=t.motion?.vy||0;
          const effDt=dt*Math.exp(-dt/420);
          const dx=clamp(vx*effDt,-t.anchorBbox[2]*.55,t.anchorBbox[2]*.55);
          const dy=clamp(vy*effDt,-t.anchorBbox[3]*.35,t.anchorBbox[3]*.35);
          t.bbox=[t.anchorBbox[0]+dx,t.anchorBbox[1]+dy,t.anchorBbox[2],t.anchorBbox[3]];
          if(t.anchorKeypoints)t.keypoints=t.anchorKeypoints.map(p=>valid(p,.2)?{...p,x:p.x+dx,y:p.y+dy}:({...p}));
          if(t.anchorLandmarks33)t.landmarks33=t.anchorLandmarks33.map(p=>valid(p,.2)?{...p,x:p.x+dx,y:p.y+dy}:({...p}));
          t.predicting=true;
          t.missed=false;
        }else{
          t.predicting=false;
          t.missed=true;
        }
      }
    }
    if(still&&!partial)this.tracks=this.tracks.filter(t=>used.has(t.id));
    return this.tracks;
  }
  expire(now){this.tracks=this.tracks.filter(t=>now-t.seen<=this.ttl);}
}

const HEIGHTS={
  chair:.9,laptop:.32,bottle:.25,cup:.12,'dining table':.75,couch:.85,tv:.62,book:.24,
  'cell phone':.15,'potted plant':.55,backpack:.45,person:1.7,bus:3.1,car:1.5,truck:2.8,
  bicycle:1.1,motorcycle:1.1,dog:.5,cat:.3,bed:.65,refrigerator:1.72,oven:.82,keyboard:.04,
  mouse:.035,clock:.28,door:2.05,windowpane:1.2,cabinet:1.1,shelf:1.6,desk:.75,bookcase:1.75,
  painting:.70,screen:1.10,lamp:.55,bench:.48,vase:.30,pillow:.22,handbag:.35,box:.42,partition:1.55
};
const FLOOR_CLASSES=new Set(['chair','dining table','couch','bed','refrigerator','potted plant','cabinet','shelf','desk','bookcase','door','bench','lamp','backpack','box','partition']);
const TABLETOP_CLASSES=new Set(['laptop','bottle','cup','book','cell phone','keyboard','mouse','tv','vase','clock','pillow']);
const WALL_MOUNTED_CLASSES=new Set(['windowpane','door','painting','screen','clock']);

function estimateDepth(track,cfg){
  const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360));
  const box=track.rawBbox||track.bbox;
  let pixels=box[3],height=track.heightOverride||(track.class==='person'?cfg.humanHeight:HEIGHTS[track.class])||.5,method='Chiều cao loại vật giả định';
  if(track.keypoints){
    const k=track.keypoints;
    const torsos=[[5,11],[6,12]].filter(([a,b])=>valid(k[a])&&valid(k[b])).map(([a,b])=>dist(k[a],k[b]));
    const legs=[[11,13,15],[12,14,16]].filter(([h,n,a])=>valid(k[h],.45)&&valid(k[n],.45)&&valid(k[a],.45)).map(([h,n,a])=>dist(k[h],k[n])+dist(k[n],k[a]));
    if(torsos.length){
      pixels=torsos.reduce((a,b)=>a+b,0)/torsos.length;
      height=cfg.humanHeight*.29;
      method='Tỉ lệ thân vai–hông giả định';
    }else if([5,6].every(i=>valid(k[i],.42))&&dist(k[5],k[6])>14){
      // Account for 3D yaw foreshortening when turned sideways using local3D or head scale.
      let sw=dist(k[5],k[6]);
      if(finite3(k[5].local3D)&&finite3(k[6].local3D)){
        const dx3=k[6].local3D.x-k[5].local3D.x,dz3=k[6].local3D.z-k[5].local3D.z;
        const cosYaw=clamp(Math.abs(dx3)/Math.max(1e-4,Math.hypot(dx3,dz3)),.45,1);
        sw=Math.max(sw,dist(k[5],k[6])/cosYaw);
      }
      if(valid(k[3],.4)&&valid(k[4],.4))sw=Math.max(sw,dist(k[3],k[4])*2.2);
      else if(valid(k[0],.4)&&(valid(k[3],.4)||valid(k[4],.4))){
        const ear=valid(k[3],.4)?k[3]:k[4];
        sw=Math.max(sw,dist(k[0],ear)*2.9);
      }
      pixels=sw;
      height=cfg.humanHeight*.235;
      method='Bề rộng vai giả định · người trong khung một phần';
    }else if(legs.length){
      pixels=legs.reduce((a,b)=>a+b,0)/legs.length;
      height=cfg.humanHeight*.47;
      method='Chiều dài chân giả định · mất thân trên';
    }else if([3,4].every(i=>valid(k[i],.42))&&dist(k[3],k[4])>10){
      pixels=dist(k[3],k[4]);
      height=cfg.humanHeight*.09;
      method='Bề rộng đầu giả định · chỉ có mặt, độ sâu chưa đo';
    }else if([1,2].every(i=>valid(k[1],.42)&&valid(k[2],.42))&&dist(k[1],k[2])>8){
      pixels=dist(k[1],k[2]);
      height=cfg.humanHeight*.037;
      method='Khoảng mắt giả định · cận cảnh, độ sâu chưa đo';
    }else if(valid(k[0],.42)&&(valid(k[3],.42)||valid(k[4],.42))){
      const ear=valid(k[3],.42)?k[3]:k[4];
      pixels=Math.max(10,dist(k[0],ear)*1.35);
      height=cfg.humanHeight*.09;
      method='Bề rộng đầu nghiêng giả định · góc nhìn nghiêng';
    }else{
      height=cfg.humanHeight;
      method='Hộp người, độ sâu kém tin cậy';
    }
  }
  return {depth:clamp(f*height/Math.max(8,pixels),.38,15),f,method};
}

class OneEuroFilter1D{
  constructor(minCutoff=1.25,beta=3.2,dCutoff=1.0){
    this.minCutoff=minCutoff;this.beta=beta;this.dCutoff=dCutoff;
    this.x=null;this.dx=0;this.t=null;
  }
  reset(val=null,t=null){this.x=val;this.dx=0;this.t=t;}
  alpha(cutoff,dt){
    const tau=1/(2*Math.PI*Math.max(1e-3,cutoff));
    return 1/(1+tau/Math.max(1e-4,dt));
  }
  filter(val,tMs,scale=1){
    if(!Number.isFinite(val))return val;
    if(this.x===null||this.t===null||tMs<=this.t||tMs-this.t>1500){
      this.x=val;this.dx=0;this.t=tMs;
      return val;
    }
    const dt=clamp((tMs-this.t)/1000,1/120,.5);
    this.t=tMs;
    const rawDx=(val-this.x)/dt/Math.max(1e-4,scale);
    const aD=this.alpha(this.dCutoff,dt);
    this.dx=this.dx*(1-aD)+rawDx*aD;
    const cutoff=this.minCutoff+this.beta*Math.abs(this.dx);
    const a=this.alpha(cutoff,dt);
    this.x=this.x*(1-a)+val*a;
    return this.x;
  }
}

class OneEuroFilter3D{
  constructor(minCutoff=1.3,beta=2.8,dCutoff=1.0){
    this.fx=new OneEuroFilter1D(minCutoff,beta,dCutoff);
    this.fy=new OneEuroFilter1D(minCutoff,beta,dCutoff);
    this.fz=new OneEuroFilter1D(minCutoff,beta,dCutoff);
  }
  reset(){this.fx.reset();this.fy.reset();this.fz.reset();}
  filter(pt,tMs,scale=1){
    if(!pt)return pt;
    if(Array.isArray(pt)){
      return [
        this.fx.filter(pt[0],tMs,scale),
        this.fy.filter(pt[1],tMs,scale),
        this.fz.filter(pt[2],tMs,scale)
      ];
    }
    return {
      ...pt,
      x:this.fx.filter(pt.x,tMs,scale),
      y:this.fy.filter(pt.y,tMs,scale),
      z:this.fz.filter(pt.z,tMs,scale)
    };
  }
}

function smoothPoint(old,p,a){
  if(!old||!valid(p,.25)||!valid(old,.25))return {...p};
  return{
    ...p,
    x:old.x*(1-a)+p.x*a,
    y:old.y*(1-a)+p.y*a,
    local3D:finite3(p.local3D)&&finite3(old.local3D)?{
      x:old.local3D.x*(1-a)+p.local3D.x*a,
      y:old.local3D.y*(1-a)+p.local3D.y*a,
      z:old.local3D.z*(1-a)+p.local3D.z*a
    }:p.local3D
  };
}

function filterPointOneEuro(bank,idx,old,p,now,diag,minCutoff,beta,previousTime){
  if(!valid(p,.25)){
    if(bank[idx])bank[idx]=null;
    return {...p};
  }
  let slot=bank[idx];
  if(!slot||!old||!valid(old,.25)){
    slot={
      x:new OneEuroFilter1D(minCutoff,beta,1.0),
      y:new OneEuroFilter1D(minCutoff,beta,1.0),
      p3:new OneEuroFilter3D(minCutoff+.1,beta*.85,1.0)
    };
    const hasPrevious=valid(old,.25)&&Number.isFinite(previousTime)&&previousTime<now;
    const seed=hasPrevious?old:p;
    const seedTime=hasPrevious?previousTime:now;
    slot.x.reset(seed.x,seedTime);
    slot.y.reset(seed.y,seedTime);
    if(finite3(seed.local3D))slot.p3.filter(seed.local3D,seedTime,1);
    bank[idx]=slot;
    if(!hasPrevious)return {...p,local3D:finite3(p.local3D)?{...p.local3D}:p.local3D};
  }
  slot.x.minCutoff=slot.y.minCutoff=minCutoff;
  slot.x.beta=slot.y.beta=beta;
  slot.p3.fx.minCutoff=slot.p3.fy.minCutoff=slot.p3.fz.minCutoff=minCutoff+.1;
  slot.p3.fx.beta=slot.p3.fy.beta=slot.p3.fz.beta=beta*.85;
  const fx=slot.x.filter(p.x,now,diag);
  const fy=slot.y.filter(p.y,now,diag);
  let l3=p.local3D;
  if(finite3(p.local3D)){
    l3=finite3(old.local3D)?slot.p3.filter(p.local3D,now,1):({...p.local3D});
  }
  return {...p,x:fx,y:fy,local3D:l3};
}

function rotateVec3(v,axis,rad){
  const c=Math.cos(rad),s=Math.sin(rad),dotAV=axis[0]*v[0]+axis[1]*v[1]+axis[2]*v[2];
  const crossAV=[axis[1]*v[2]-axis[2]*v[1],axis[2]*v[0]-axis[0]*v[2],axis[0]*v[1]-axis[1]*v[0]];
  return v.map((val,i)=>val*c+crossAV[i]*s+axis[i]*dotAV*(1-c));
}

// Comprehensive 360° viewpoint, head pose, framing, arm gesture, and temporal motion analyzer.
function analyzeHuman360(track,cfg){
  const k=track.keypoints;
  if(!k)return null;
  const all=track.landmarks33;
  const nose=k[0],lEye=k[1],rEye=k[2],lEar=k[3],rEar=k[4];
  const lSho=k[5],rSho=k[6],lElb=k[7],rElb=k[8],lWri=k[9],rWri=k[10];
  const lHip=k[11],rHip=k[12],lKne=k[13],rKne=k[14],lAnk=k[15],rAnk=k[16];

  // 1. Framing / Body coverage
  const hasHead=[nose,lEye,rEye,lEar,rEar].some(p=>valid(p,.4));
  const hasShoulders=valid(lSho,.4)&&valid(rSho,.4);
  const hasOneShoulder=valid(lSho,.4)||valid(rSho,.4);
  const hasHips=valid(lHip,.4)&&valid(rHip,.4);
  const hasKnees=valid(lKne,.4)||valid(rKne,.4);
  const hasAnkles=valid(lAnk,.4)||valid(rAnk,.4);
  let framing='Một phần cơ thể';
  if(hasHead&&hasShoulders&&hasHips&&hasAnkles)framing='Toàn thân';
  else if(hasHead&&hasShoulders&&hasHips&&hasKnees)framing='3/4 thân (tới gối)';
  else if(hasHead&&hasShoulders&&hasHips)framing='Nửa thân trên (vai–hông)';
  else if(hasHead&&(hasShoulders||hasOneShoulder))framing='Cận cảnh đầu–vai';
  else if(hasHead)framing='Cận cảnh mặt–đầu';
  else if(!hasHead&&(hasHips||hasKnees||hasAnkles))framing='Thân dưới (đầu ngoài khung)';

  // 2. 3D Head Pose (Yaw, Pitch, Roll)
  let headYaw=0,headPitch=0,headRoll=0,headConfidence='thấp';
  if(valid(lEye,.38)&&valid(rEye,.38)){
    headRoll=clamp(Math.atan2(lEye.y-rEye.y,Math.max(4,Math.abs(lEye.x-rEye.x)))*180/Math.PI,-45,45);
  }else if(valid(lEar,.38)&&valid(rEar,.38)){
    headRoll=clamp(Math.atan2(lEar.y-rEar.y,Math.max(6,Math.abs(lEar.x-rEar.x)))*180/Math.PI,-45,45);
  }

  let faceScale=32;
  if(valid(lEar,.38)&&valid(rEar,.38))faceScale=Math.max(14,dist(lEar,rEar));
  else if(valid(lEye,.38)&&valid(rEye,.38))faceScale=Math.max(14,dist(lEye,rEye)*2.2);
  else if(valid(nose,.38)&&(valid(lEar,.38)||valid(rEar,.38)))faceScale=Math.max(14,dist(nose,valid(lEar,.38)?lEar:rEar)*1.4);

  if(valid(nose,.38)){
    if(valid(lEar,.38)&&valid(rEar,.38)){
      const midX=(lEar.x+rEar.x)/2,half=Math.max(6,Math.abs(lEar.x-rEar.x)/2);
      headYaw=clamp((nose.x-midX)/half*52,-80,80);
      headConfidence='rõ';
    }else if(valid(lEar,.38)&&!valid(rEar,.38)){
      // Left ear exposed on screen-right while right ear hidden -> turned toward screen-left (user's right).
      const ratio=clamp((lEar.x-nose.x)/faceScale,.2,1.3);
      headYaw=-clamp(24+ratio*40,25,85);
      headConfidence='góc nghiêng';
    }else if(valid(rEar,.38)&&!valid(lEar,.38)){
      const ratio=clamp((nose.x-rEar.x)/faceScale,.2,1.3);
      headYaw=clamp(24+ratio*40,25,85);
      headConfidence='góc nghiêng';
    }else if(valid(lEye,.38)&&valid(rEye,.38)){
      const midX=(lEye.x+rEye.x)/2,span=Math.max(5,Math.abs(lEye.x-rEye.x));
      headYaw=clamp((nose.x-midX)/span*45,-65,65);
      headConfidence='trung bình';
    }
    if(finite3(lEar?.local3D)&&finite3(rEar?.local3D)){
      const yaw3=Math.atan2(lEar.local3D.z-rEar.local3D.z,lEar.local3D.x-rEar.local3D.x)*180/Math.PI;
      if(Math.abs(yaw3)>105){headYaw=yaw3;headConfidence='quay sau';}else headYaw=headConfidence==='rõ'?headYaw*.55+yaw3*.45:yaw3;
    }
    const eyeY=valid(lEye,.38)&&valid(rEye,.38)?(lEye.y+rEye.y)/2:null;
    const earY=valid(lEar,.38)&&valid(rEar,.38)?(lEar.y+rEar.y)/2:valid(lEar,.38)?lEar.y:valid(rEar,.38)?rEar.y:null;
    if(eyeY!=null&&earY!=null){
      headPitch=clamp((((nose.y-eyeY)/faceScale-.36)+((nose.y-earY)/faceScale-.08))*52,-50,50);
    }else if(eyeY!=null){
      headPitch=clamp(((nose.y-eyeY)/faceScale-.36)*90,-45,45);
    }else if(earY!=null){
      headPitch=clamp(((nose.y-earY)/faceScale-.08)*75,-45,45);
    }
  }else if((valid(lEar,.38)||valid(rEar,.38))&&hasShoulders&&(lSho.x-rSho.x)<0){
    headYaw=180;
    headConfidence='quay sau';
  }

  // 3. Body 360° Yaw & Facing Direction
  let bodyYaw=headYaw,facing='Chính diện';
  if(hasShoulders){
    const dx2D=lSho.x-rSho.x; // >0 front hemisphere, <0 back hemisphere
    if(finite3(lSho.local3D)&&finite3(rSho.local3D)){
      const dx3=lSho.local3D.x-rSho.local3D.x;
      const dz3=lSho.local3D.z-rSho.local3D.z;
      bodyYaw=Math.atan2(dz3,dx3)*180/Math.PI;
      // Reinforce front/back hemisphere with 2D chirality & face visibility when near profile.
      if(dx2D<-12&&!valid(nose,.45)&&Math.abs(bodyYaw)<105){
        bodyYaw=bodyYaw>=0?180-Math.abs(bodyYaw):-180+Math.abs(bodyYaw);
      }
    }else{
      const torsoLen=hasHips?((dist(lSho,lHip)+dist(rSho,rHip))/2):faceScale*2.6;
      const refSpan=Math.max(20,torsoLen*.62,faceScale*2.15);
      const absCos=clamp(Math.abs(dx2D)/refSpan,0,1);
      let mag=Math.acos(absCos)*180/Math.PI;
      if(dx2D<0&&!valid(nose,.45))mag=180-mag;
      const sign=headYaw!==0?Math.sign(headYaw):(valid(nose,.35)?Math.sign(nose.x-(lSho.x+rSho.x)/2)||1:1);
      bodyYaw=mag*sign;
    }
  }else if(hasOneShoulder&&hasHead){
    bodyYaw=valid(lSho,.4)?-75:75;
  }

  const absYaw=Math.abs(bodyYaw);
  if(absYaw<=24)facing='Chính diện';
  else if(absYaw<=65)facing=bodyYaw<0?'Chếch phải (cơ thể)':'Chếch trái (cơ thể)';
  else if(absYaw<=118)facing=bodyYaw<0?'Nghiêng phải (profile)':'Nghiêng trái (profile)';
  else if(absYaw<=155)facing=bodyYaw<0?'Chếch sau phải':'Chếch sau trái';
  else facing='Quay lưng';

  // If back-facing and head isn't seen in front, align headYaw to back hemisphere.
  const noseBehindEars=finite3(nose?.local3D)&&finite3(lEar?.local3D)&&finite3(rEar?.local3D)&&nose.local3D.z>(lEar.local3D.z+rEar.local3D.z)/2-.015;
  if(absYaw>135&&(!valid(nose,.72)||noseBehindEars))headYaw=bodyYaw;
  if(hasShoulders){
    let relHead=headYaw-bodyYaw;
    while(relHead>180)relHead-=360;
    while(relHead<-180)relHead+=360;
    if(Math.abs(relHead)>84){headYaw=bodyYaw+Math.sign(relHead)*84;while(headYaw>180)headYaw-=360;while(headYaw<-180)headYaw+=360;}
  }

  // Orthonormal 3D head basis in world coordinates (X right, Y up, +Z toward camera).
  const yawRad=headYaw*Math.PI/180,pitchRad=headPitch*Math.PI/180,rollRad=-headRoll*Math.PI/180;
  let hRight=rotateVec3([1,0,0],[0,1,0],yawRad);
  let hUp=[0,1,0];
  let hForward=rotateVec3([0,0,1],[0,1,0],yawRad);
  hUp=rotateVec3(hUp,hRight,pitchRad);
  hForward=rotateVec3(hForward,hRight,pitchRad);
  hRight=rotateVec3(hRight,hForward,rollRad);
  hUp=rotateVec3(hUp,hForward,rollRad);

  let headLabel='Đầu thẳng';
  const headParts=[];
  if(Math.abs(headYaw)>135)headParts.push('Quay sau');
  else if(Math.abs(headYaw)>=20)headParts.push(headYaw<0?`Quay phải ${Math.round(Math.abs(headYaw))}°`:`Quay trái ${Math.round(Math.abs(headYaw))}°`);
  if(headPitch>=16)headParts.push(`Cúi ${Math.round(headPitch)}°`);
  else if(headPitch<=-16)headParts.push(`Ngửa ${Math.round(Math.abs(headPitch))}°`);
  if(Math.abs(headRoll)>=14)headParts.push(`Nghiêng đầu ${Math.round(Math.abs(headRoll))}°`);
  if(headParts.length)headLabel=headParts.join(' · ');

  // 4. Torso Twist (shoulder yaw vs hip yaw)
  let twistDeg=null;
  if(hasShoulders&&hasHips&&finite3(lSho.local3D)&&finite3(rSho.local3D)&&finite3(lHip.local3D)&&finite3(rHip.local3D)){
    const sYaw=Math.atan2(lSho.local3D.z-rSho.local3D.z,lSho.local3D.x-rSho.local3D.x)*180/Math.PI;
    const pYaw=Math.atan2(lHip.local3D.z-rHip.local3D.z,lHip.local3D.x-rHip.local3D.x)*180/Math.PI;
    let diff=sYaw-pYaw;
    while(diff>180)diff-=360;
    while(diff<-180)diff+=360;
    twistDeg=Math.round(diff);
  }

  // 5. Arm states & Gestures
  function armState(sho,elb,wri,sideName){
    if(!valid(sho,.4)||!valid(elb,.4))return null;
    if(!valid(wri,.38))return elb.y<sho.y?'Nâng khuỷu':'Thấy bắp tay';
    if(detectWaveGesture(track.history,sideName)&&wri.y<sho.y+faceScale*.5)return 'Đang vẫy tay';
    const elbowAngle=angle3(sho,elb,wri)??angle(sho,elb,wri)??160;
    const armLen=Math.max(12,dist(sho,elb)+dist(elb,wri));
    if(hasHead&&valid(nose,.35)&&dist(wri,nose)<faceScale*1.15)return 'Đưa tay lên đầu/mặt';
    if(wri.y<sho.y-armLen*.25)return 'Giơ tay cao';
    if(Math.abs(wri.y-sho.y)<armLen*.28&&Math.abs(wri.x-sho.x)>armLen*.55)return 'Dang tay ngang';
    if(finite3(wri.local3D)&&finite3(sho.local3D)&&sho.local3D.z-wri.local3D.z>.24)return 'Vươn tay ra trước';
    if(elbowAngle<122&&wri.y>=sho.y-armLen*.15)return 'Gập tay phía trước';
    return 'Buông tay';
  }
  const leftArm=armState(lSho,lElb,lWri,'left');
  const rightArm=armState(rSho,rElb,rWri,'right');
  const gestures=[];
  if(leftArm==='Đang vẫy tay'||rightArm==='Đang vẫy tay')gestures.push('Đang vẫy tay');
  else if(leftArm==='Giơ tay cao'&&rightArm==='Giơ tay cao')gestures.push('Giơ cả hai tay');
  else if(leftArm==='Giơ tay cao')gestures.push('Giơ tay trái');
  else if(rightArm==='Giơ tay cao')gestures.push('Giơ tay phải');
  if(leftArm==='Dang tay ngang'&&rightArm==='Dang tay ngang')gestures.push('Dang rộng hai tay');
  if(leftArm==='Đưa tay lên đầu/mặt'||rightArm==='Đưa tay lên đầu/mặt')gestures.push('Tay chạm vùng đầu/mặt');
  if(!gestures.length&&(leftArm==='Gập tay phía trước'||rightArm==='Gập tay phía trước'))gestures.push('Tay thao tác phía trước');

  // 6. Camera vertical angle cue
  let cameraAngle='Ngang tầm';
  if(cfg){
    const cy=hasShoulders?(lSho.y+rSho.y)/2:valid(nose,.4)?nose.y:cfg.height/2;
    if(cy<cfg.height*.24)cameraAngle='Góc thấp / người ở cao';
    else if(cy>cfg.height*.74&&!hasHips)cameraAngle='Cận thấp khung hình';
  }

  // 7. Zone visibility summary
  const zones={
    head:[0,1,2,3,4].filter(i=>valid(k[i],.4)).length>=2,
    shoulders:hasShoulders,
    arms:Boolean(leftArm||rightArm),
    torso:hasShoulders&&hasHips,
    legs:hasKnees&&hasAnkles,
    hands:Boolean(all&&([17,19,21].some(i=>valid(all[i],.42))||[18,20,22].some(i=>valid(all[i],.42)))),
    feet:Boolean(all&&([29,31].some(i=>valid(all[i],.42))||[30,32].some(i=>valid(all[i],.42))))
  };

  return {
    framing,
    facing,
    bodyYaw:Math.round(bodyYaw),
    headYaw:Math.round(headYaw),
    headPitch:Math.round(headPitch),
    headRoll:Math.round(headRoll),
    headLabel,
    headConfidence,
    headBasis:{right:hRight,up:hUp,forward:hForward},
    twistDeg,
    leftArm,
    rightArm,
    gestures,
    motionState:detectTemporalAction(track),
    cameraAngle,
    zones
  };
}

// Foreground-aware depth sampling for objects: avoids sampling through hollow chair backs
// or table legs onto the far wall behind the object.
function sampleObjectDepth(field,item,cfg){
  if(!field)return null;
  const [x,y,w,h]=item.bbox;
  const values=[];
  if(item.polygon?.length>=3){
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const [px,py] of item.polygon){minX=Math.min(minX,px);minY=Math.min(minY,py);maxX=Math.max(maxX,px);maxY=Math.max(maxY,py);}
    const pointInPoly=(px,py)=>{
      let inside=false;
      for(let i=0,j=item.polygon.length-1;i<item.polygon.length;j=i++){
        const [xi,yi]=item.polygon[i],[xj,yj]=item.polygon[j];
        if(((yi>py)!==(yj>py))&&(px<(xj-xi)*(py-yi)/(yj-yi||1e-6)+xi))inside=!inside;
      }
      return inside;
    };
    for(let j=0;j<7;j++)for(let i=0;i<7;i++){
      const px=minX+(maxX-minX)*(.15+i*.115),py=minY+(maxY-minY)*(.15+j*.115);
      if(!pointInPoly(px,py))continue;
      const u=clamp(Math.round(px/cfg.width*(field.width-1)),0,field.width-1);
      const v=clamp(Math.round(py/cfg.height*(field.height-1)),0,field.height-1);
      const d=field.depths[v*field.width+u];
      if(Number.isFinite(d))values.push(d);
    }
  }
  if(values.length<5){
    for(let j=0;j<6;j++)for(let i=0;i<6;i++){
      const u=clamp(Math.round((x+w*(.22+i*.112))/cfg.width*(field.width-1)),0,field.width-1);
      const v=clamp(Math.round((y+h*(.22+j*.112))/cfg.height*(field.height-1)),0,field.height-1);
      const d=field.depths[v*field.width+u];
      if(Number.isFinite(d))values.push(d);
    }
  }
  if(!values.length)return null;
  values.sort((a,b)=>a-b);
  // Use 30th percentile for non-solid furniture (chairs, tables, plants) so background wall leaks are rejected.
  const q=['chair','dining table','potted plant','bicycle','desk','shelf','bookcase'].includes(item.class)?.28:.42;
  return values[Math.min(values.length-1,Math.floor(values.length*q))];
}

// Intersect lowest visible ankle ray with rectified 3D room floor plane for zero-drift live video depth.
function floorRayDepthForAnkles(track,cfg,groundOffset=0){
  if(track.class!=='person'||!track.keypoints||cfg.roomShell?.bounds?.floorY==null)return null;
  const k=track.keypoints;
  const ankles=[15,16].filter(i=>valid(k[i],.42)&&Number.isFinite(k[i].x)&&Number.isFinite(k[i].y)&&k[i].y<cfg.height-6);
  if(!ankles.length)return null;
  const low=ankles.map(i=>k[i]).sort((a,b)=>b.y-a.y)[0];
  const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360));
  const rx=(low.x-cfg.width/2)/f,ry0=-(low.y-cfg.height/2)/f;
  const pitch=cfg.roomShell.camPitch||0,cp=Math.cos(-pitch),sp=Math.sin(-pitch);
  const ry=ry0*cp+sp,rz=ry0*sp-cp;
  if(ry>=-.02)return null;
  const cy=cfg.cameraHeight-(groundOffset||0);
  const yTarget=cfg.roomShell.bounds.floorY+.05*((cfg.humanHeight||1.7)/1.7);
  const t=(yTarget-cy)/ry;
  const zDepth=-t*rz;
  const maxBack=Math.max(6.5,Math.abs(cfg.roomShell.bounds.backZ||4)+.9);
  return t>.45&&t<12&&zDepth>=.45&&zDepth<=maxBack?zDepth:null;
}

function lift(track,cfg,groundOffset=0,field=null){
  const estimate=estimateDepth(track,cfg),f=estimate.f,b=track.bbox;
  const reliableAnat=track.class==='person'&&Number.isFinite(estimate.depth)&&/chiều cao|thân|vai/.test(estimate.method||'');
  let depth=estimate.depth,method=estimate.method;
  if(cfg.liveDynamic){
    if(track.class==='person'){
      const floorD=floorRayDepthForAnkles(track,cfg,groundOffset);
      if(floorD!=null){
        depth=reliableAnat?clamp(floorD,estimate.depth*.62,estimate.depth*1.48):floorD;
        method='Tia sàn 3D · trực tiếp';
      }else{
        method=estimate.method+' · trực tiếp';
      }
    }else{
      const sampledObj=sampleObjectDepth(field,track,cfg);
      const maxRoomZ=Math.max(7.5,Math.abs(cfg.roomShell?.bounds?.backZ||5)+.9);
      if(sampledObj!=null&&sampledObj>=.45&&sampledObj<=maxRoomZ){
        depth=sampledObj;
        method='Depth Anything V2 · đo sâu từ ảnh';
      }
    }
  }else{
    const sampled=track.class==='person'?(samplePersonDepth(field,track.keypoints,cfg)||sampleDepth(field,b,cfg)):sampleObjectDepth(field,track,cfg);
    if(sampled){
      depth=sampled;
      method='Depth Anything V2 · sâu tương đối';
      if(reliableAnat)depth=clamp(sampled,estimate.depth*.62,estimate.depth*1.48);
    }
  }
  if(track.depthFilter&&Number.isFinite(track.seen)&&!track.predicting){
    depth=clamp(track.depthFilter.filter(depth,track.seen,1),.38,15);
  }
  const project=(p,z=depth)=>[(p.x-cfg.width/2)*z/f,cfg.cameraHeight-(p.y-cfg.height/2)*z/f-groundOffset,-z];
  let points,landmarks;
  const scale=cfg.humanHeight/1.7;
  if(track.has3D&&track.keypoints){
    const k=track.keypoints;
    const anchorIds=[11,12].every(i=>valid(k[i],.35))?[11,12]:[5,6].every(i=>valid(k[i],.35))?[5,6]:[0,1,2,3,4].filter(i=>valid(k[i],.35));
    const anchors=anchorIds.map(i=>k[i]).filter(p=>finite3(p?.local3D));
    if(anchors.length){
      const pixel={x:anchors.reduce((s,p)=>s+p.x,0)/anchors.length,y:anchors.reduce((s,p)=>s+p.y,0)/anchors.length};
      const local=mean3(anchors.map(p=>p.local3D));
      if(field&&!cfg.liveDynamic){
        const ptDepth=sampleDepth(field,[pixel.x-8,pixel.y-8,16,16],cfg);
        if(ptDepth){
          let dUse=reliableAnat?clamp(ptDepth,estimate.depth*.62,estimate.depth*1.48):ptDepth;
          if(track.depthFilter&&Number.isFinite(track.seen)&&!track.predicting){
            dUse=clamp(track.depthFilter.filter(dUse,track.seen,1),.38,15);
          }
          depth=dUse;
        }
      }
      const place=p=>({...p,inferred:(p.score||0)<.45,world:project(p,finite3(p.local3D)?Math.max(.2,depth+(p.local3D.z-local.z)*scale):depth)});
      points=k.map(place);
      landmarks=track.landmarks33?.map(place);
      method+=' + khớp GHUM 3D';
    }
  }
  if(!points)points=track.keypoints?.map(p=>({...p,world:project(p),inferred:(p.score||0)<.45}));
  const bottom=project({x:b[0]+b[2]/2,y:b[1]+b[3]});
  let x=bottom[0],y=bottom[1],z=bottom[2];
  let w=clamp(b[2]*depth/f,.06,5),h=clamp(b[3]*depth/f,.05,4),d=track.class==='person'?.32:clamp(w*(track.class==='tv'||WALL_MOUNTED_CLASSES.has(track.class)?.14:.68),.04,1.8);
  // Snap floor-standing furniture to ground plane when close to floor level so chairs/tables don't float.
  if(track.class!=='person'&&FLOOR_CLASSES.has(track.class)&&cfg.snapFloor&&Math.abs(y)<.45){
    const topY=project({x:b[0]+b[2]/2,y:b[1]})[1];
    y=0;
    h=clamp(Math.max(h,topY),.25,3.2);
  }
  if(track.has3D&&points){
    const ps=points.filter(p=>valid(p,.45)).map(p=>p.world);
    if(ps.length){
      const low=[0,1,2].map(i=>Math.min(...ps.map(p=>p[i]))),high=[0,1,2].map(i=>Math.max(...ps.map(p=>p[i])));
      x=(low[0]+high[0])/2;y=low[1];z=(low[2]+high[2])/2;
      w=Math.max(.14,high[0]-low[0]);h=Math.max(.16,high[1]-low[1]);d=Math.max(.16,high[2]-low[2]);
    }
  }
  for(const ps of [points,landmarks]){
    ps?.forEach(p=>p.inFrame=Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.y>=0&&p.x<=cfg.width&&p.y<=cfg.height);
  }
  const viewpoint=track.class==='person'&&track.keypoints?analyzeHuman360(track,cfg):null;
  return {...track,x,y,z,w,h,d,points,landmarks,depth,depthMethod:method,viewpoint,approximate:true};
}

const TRUNK_STYLE={'Thân thẳng':'thẳng lưng','Cúi người':'cúi về trước','Ngả sau':'ngả lưng','Nghiêng bên':'nghiêng người','Nghiêng/ngả':'hơi nghiêng'};
function bodyPosture(k){
  if(!k.some(p=>finite3(p.local3D)))return posture2D(k);
  const angles=[],hips=[],legs=[],thighs=[];
  let support='unknown',base='Chưa rõ',reason='Chưa đủ khớp rõ để xác định tư thế chân.',legStyle='',seatType='';
  for(const [s,h,n,a] of [[5,11,13,15],[6,12,14,16]]){
    if(valid(k[h],.45)&&valid(k[n],.45)&&finite3(k[h].local3D)&&finite3(k[n].local3D)){
      const H=k[h].local3D,N=k[n].local3D,thigh=length(vector(N,H));
      if(thigh>=.08)thighs.push({horizontal:Math.abs(N.y-H.y)/thigh<.62,kneeUp:N.y<H.y-.04,H,N});
    }
    const knee=angle3(k[h],k[n],k[a]),hip=angle3(k[s],k[h],k[n]);
    if(knee==null||hip==null)continue;
    const H=k[h].local3D,N=k[n].local3D,A=k[a].local3D;
    const thigh=length(vector(N,H)),shin=length(vector(A,N));
    if(thigh<.08||shin<.08)continue;
    legs.push({knee,hip,H,N,A,ankleScore:k[a].score||0,
      horizontal:Math.abs(N.y-H.y)/thigh<.68,
      shinHorizontal:Math.abs(A.y-N.y)/shin<.6,
      down:A.y>H.y+.1,
      low:Math.abs(A.y-H.y)<shin*.9,
      floorLevel:Math.abs(A.y-H.y)<.16});
    angles.push(Math.round(knee));
    hips.push(Math.round(hip));
  }
  // Torso first: lean decides seated style and rules out lying.
  const goodTorso=[5,6,11,12].every(i=>valid(k[i],.45)&&finite3(k[i].local3D));
  let tilt=null,trunk='Chưa rõ thân',signedLean=null,S=null;
  if(goodTorso){
    S=mean3([k[5].local3D,k[6].local3D]);
    const H=mean3([k[11].local3D,k[12].local3D]),v=vector(S,H);
    tilt=Math.round(Math.acos(clamp(-v[1]/(length(v)||1),-1,1))*180/Math.PI);
    const r=vector(k[6].local3D,k[5].local3D),rl=Math.hypot(r[0],r[2]);
    const forward=rl>.05?(-r[2]*v[0]+r[0]*v[2])/rl:0,side=rl>.05?(r[0]*v[0]+r[2]*v[2])/rl:0;
    signedLean=Math.round(Math.atan2(forward,Math.max(.01,-v[1]))*180/Math.PI);
    trunk=tilt<18?'Thân thẳng':Math.abs(side)>Math.abs(forward)*1.15?'Nghiêng bên':forward>.07?'Cúi người':forward<-.07?'Ngả sau':'Nghiêng/ngả';
  }
  const uprightish=tilt==null||tilt<55;
  if(legs.length){
    if(legs.every(l=>l.knee>151&&l.hip>145&&l.down)){
      support='standing';base='Đứng';reason='Gối và hông tương đối duỗi theo khớp 3D.';
    }else if(uprightish&&legs.every(l=>l.floorLevel&&l.knee<155)&&thighs.every(t=>t.horizontal||t.kneeUp)){
      support='sitting';seatType='floor';base='Ngồi bệt';reason='Hông gần ngang mức cổ chân, đùi nằm ngang: ngồi trên sàn/thảm.';
    }else if(legs.every(l=>l.knee<100&&l.hip<115&&l.low)){
      support='crouching';base='Có vẻ ngồi xổm';reason='Hông thấp gần cổ chân và đầu gối gập mạnh; chưa xác nhận điểm tựa.';
    }else if(legs.every(l=>l.knee>50&&l.knee<148&&l.hip>45&&l.hip<155&&l.horizontal)){
      support='sitting';seatType='chair';base='Ngồi';reason='Đùi gần ngang, gối và hông gập theo khớp 3D.';
    }else if(uprightish&&legs.some(l=>l.knee>45&&l.knee<148&&l.hip>40&&l.hip<155&&l.horizontal)&&legs.every(l=>l.knee<146&&l.hip<150)){
      support='sitting';seatType='chair';base='Ngồi';reason='Ít nhất một đùi nằm ngang và hai gối gập rõ (ngồi nghiêng hoặc vắt chân).';
    }else if(uprightish&&legs.every(l=>l.knee>=148&&l.horizontal&&l.shinHorizontal)){
      support='sitting';seatType='floor';base='Ngồi';legStyle='duỗi thẳng chân';reason='Thân thẳng, cả đùi và cẳng chân duỗi ngang về phía trước.';
    }else if(legs.every(l=>l.knee<75)&&thighs.some(t=>t.kneeUp)){
      support='sitting';seatType='chair';base='Ngồi';legStyle='co gối';reason='Đầu gối cao hơn hông và gập sâu (co chân / ôm gối).';
    }
  }
  if(support==='unknown'&&!legs.length&&thighs.length&&thighs.every(t=>t.horizontal)&&uprightish){
    support='sitting';seatType='chair';base='Ngồi';legStyle='cẳng chân bị che';
    reason='Đùi nằm ngang theo khớp 3D; cẳng chân bị che (thường do bàn/ghế phía trước).';
  }
  if(support==='unknown'&&!legs.length&&![11,12].every(i=>valid(k[i],.45))&&[5,6].every(i=>valid(k[i],.42))){
    const shY=(k[5].y+k[6].y)/2,shW=Math.max(18,dist(k[5],k[6]));
    if([13,14].some(i=>valid(k[i],.48)&&k[i].inFrame!==false&&k[i].y>shY+shW*.18&&k[i].y<shY+shW*1.65)){
      support='sitting';seatType='chair';base='Ngồi';legStyle='co gối';
      reason='Thấy thân trên cận cảnh kèm đầu gối co cao trong khung hình.';
    }
  }
  if(goodTorso){
    const ankles=[15,16].filter(i=>valid(k[i],.5)&&finite3(k[i].local3D));
    if(tilt>68&&ankles.length&&legs.length){
      const A=mean3(ankles.map(i=>k[i].local3D)),axis=vector(S,A);
      if(Math.abs(axis[1])/(length(axis)||1)<.45&&legs.every(l=>l.knee>135)){
        support='lying';base='Có vẻ nằm';legStyle='';seatType='';reason='Trục từ vai đến cổ chân gần ngang trong hệ camera.';
      }
    }
  }else if([5,6].every(i=>valid(k[i],.45)&&finite3(k[i].local3D))&&valid(k[0],.45)&&finite3(k[0].local3D)){
    const Sh=mean3([k[5].local3D,k[6].local3D]);
    // Use ear midpoint (cervical axis) when visible; otherwise compensate natural ~9cm nose protrusion
    // so an upright webcam user facing straight ahead is NEVER misclassified as "đầu–cổ nghiêng".
    let headAnchor;
    if(valid(k[3],.4)&&valid(k[4],.4)&&finite3(k[3].local3D)&&finite3(k[4].local3D)){
      headAnchor=mean3([k[3].local3D,k[4].local3D]);
    }else{
      const r=vector(k[6].local3D,k[5].local3D),rl=Math.hypot(r[0],r[2])||1;
      const fwdX=-r[2]/rl,fwdZ=r[0]/rl;
      headAnchor={x:k[0].local3D.x-fwdX*.09,y:k[0].local3D.y,z:k[0].local3D.z-fwdZ*.09};
    }
    const v=vector(headAnchor,Sh);
    const vUp=Math.max(.08,-v[1]);
    const latDeg=Math.atan2(Math.abs(v[0]),vUp)*180/Math.PI;
    const fwdDeg=Math.atan2(Math.abs(v[2]),vUp)*180/Math.PI;
    trunk=(latDeg<22&&fwdDeg<34)?'Vai–cổ thẳng':'Đầu–cổ nghiêng';
    if(support==='unknown')reason='Thấy rõ đầu và hai vai 3D; hông và chân ở ngoài khung hoặc bị che.';
  }
  if(support==='sitting'&&!legStyle){
    const ok=i=>valid(k[i],.45)&&finite3(k[i].local3D);
    const hipOrder=ok(11)&&ok(12)?k[11].local3D.x-k[12].local3D.x:null;
    const crossed=(a,b)=>ok(a)&&ok(b)&&hipOrder!=null&&Math.abs(k[a].local3D.x-k[b].local3D.x)>.04&&Math.sign(k[a].local3D.x-k[b].local3D.x)!==Math.sign(hipOrder);
    const ankleOnKnee=(a,n)=>ok(a)&&ok(n)&&length(vector(k[a].local3D,k[n].local3D))<.30&&Math.abs(k[a].local3D.y-k[n].local3D.y)<.16;
    if(crossed(15,16)||crossed(13,14)||ankleOnKnee(15,14)||ankleOnKnee(16,13))legStyle='bắt chéo chân';
    else if(ok(13)&&ok(14)&&hipOrder!=null&&Math.abs(k[13].local3D.x-k[14].local3D.x)>Math.abs(hipOrder)*2.3)legStyle='dạng chân';
  }
  if(support==='unknown'&&legs.length===2){
    reason='Các góc chân chưa khớp mẫu đứng/ngồi; có thể đang bước hoặc chuyển tư thế.';
    if(Math.min(...angles)<135&&Math.max(...angles)>140&&legs.every(l=>l.down)){
      support='lunge';base='Có vẻ chùng chân';reason='Một gối gập rõ, chân còn lại duỗi hơn; có thể đang bước rộng hoặc chùng chân.';
    }
  }
  const visibleLower=[11,12,13,14,15,16].filter(i=>valid(k[i],.45)).length,occluded=visibleLower<5;
  const trunkStyle=TRUNK_STYLE[trunk]||'';
  let label=base;
  if(support==='sitting'){
    label=base+(trunkStyle?' '+trunkStyle:'')+(legStyle?' · '+legStyle:'');
  }else if(tilt!=null&&tilt>=18&&support!=='lying'){
    label=(support==='unknown'?'':base+' · ')+trunk.toLowerCase();
  }
  if(support==='unknown'&&occluded){
    if(tilt!=null)label=trunk+' · chân chưa rõ';
    else if([5,6].every(i=>valid(k[i],.45)))label='Bán thân · '+trunk.toLowerCase();
    else if([0,1,2,3,4].filter(i=>valid(k[i],.45)).length>=2)label='Cận cảnh đầu–mặt';
    else label='Nửa thân · chưa rõ';
  }
  return {
    label,reason,angles,hips,support,trunk,tilt,signedLean,occluded,visibleLower,
    style:{trunk:trunkStyle,legs:legStyle,seat:seatType},
    supportSource:support==='unknown'?'none':'joints',
    method:'3D joint geometry; heuristic, not ground truth',
    confidence:goodTorso&&legs.length===2?'khớp khá rõ':goodTorso?'một phần':[5,6].every(i=>valid(k[i],.45))?'thân trên rõ':'thấp'
  };
}

function posture(k){return bodyPosture(k);}

function analyzeOcclusion(person,objects){
  if(!person.keypoints)return null;
  const k=person.keypoints,hidden=[13,14,15,16].filter(i=>!valid(k[i],.45));
  if(!hidden.length)return null;
  const b=person.bbox,lower=[b[0],b[1]+b[3]*.4,b[2],b[3]*.6];
  const seat=objects.find(o=>['chair','couch','dining table','desk','bed'].includes(o.class)&&overlapFraction(lower,o.bbox)>.12);
  const labelMap={chair:'ghế',couch:'sofa','dining table':'bàn',desk:'bàn làm việc',bed:'giường'};
  return {
    hiddenJoints:hidden,
    overlapId:seat?.id||null,
    description:seat
      ?`Vùng chân chồng ảnh với ${labelMap[seat.class]||seat.class} ${seat.id}. Chân chưa rõ; chưa kết luận bị che hay ngồi.`
      :'Khớp chân thiếu rõ hoặc ngoài khung hình; không suy ra tư thế từ phần bị che.'
  };
}

function normalizeDepth(values,width,height,near=1.2,far=8){
  if(values.length!==width*height)throw Error('Kích thước bản đồ độ sâu không hợp lệ');
  const sorted=Array.from(values).filter(Number.isFinite).sort((a,b)=>a-b);
  if(sorted.length<values.length*.95)throw Error('Bản đồ độ sâu chứa quá nhiều giá trị không hợp lệ');
  const lo=sorted[Math.floor(sorted.length*.02)],hi=sorted[Math.floor(sorted.length*.98)],range=hi-lo;
  if(range<1e-6)throw Error('Ảnh không có đủ tương phản độ sâu để dựng cảnh');
  const relative=new Float32Array(values.length),depths=new Float32Array(values.length);
  for(let i=0;i<values.length;i++){
    const q=Number.isFinite(values[i])?clamp((values[i]-lo)/range,0,1):0;
    relative[i]=q;
    depths[i]=1/(1/far+q*(1/near-1/far));
  }
  return {width,height,relative,depths,near,far,rawMin:lo,rawMax:hi,metric:false};
}

// Edge-preserving 3x3 median denoising removes isolated quantization spikes in monocular depth.
function denoiseDepthField(field){
  if(!field||field.width<5||field.height<5)return field;
  const {width:W,height:H,depths}=field;
  const out=new Float32Array(depths.length);
  const buf=new Float32Array(9);
  for(let y=0;y<H;y++){
    for(let x=0;x<W;x++){
      if(x===0||y===0||x===W-1||y===H-1){out[y*W+x]=depths[y*W+x];continue;}
      let n=0;
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)buf[n++]=depths[(y+dy)*W+(x+dx)];
      buf.sort();
      const med=buf[4],center=depths[y*W+x];
      out[y*W+x]=Math.abs(center-med)>med*.08?med:center*.6+med*.4;
    }
  }
  field.depths=out;
  return field;
}

function sampleDepth(field,bbox,cfg){
  if(!field)return null;
  const [x,y,w,h]=bbox,values=[];
  for(let j=0;j<5;j++)for(let i=0;i<5;i++){
    const u=clamp(Math.round((x+w*(.3+i*.1))/cfg.width*(field.width-1)),0,field.width-1);
    const v=clamp(Math.round((y+h*(.3+j*.1))/cfg.height*(field.height-1)),0,field.height-1);
    values.push(field.depths[v*field.width+u]);
  }
  values.sort((a,b)=>a-b);
  return values[12];
}

function buildCloud(field,rgba,imageWidth,imageHeight,cfg,maxWidth=160){
  const scale=Math.min(1,maxWidth/Math.max(field.width,field.height));
  const w=Math.max(2,Math.round(field.width*scale)),h=Math.max(2,Math.round(field.height*scale));
  const positions=new Float32Array(w*h*3),colors=new Float32Array(w*h*3),uvs=new Float32Array(w*h*2),depths=new Float32Array(w*h),indices=[];
  const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=x/(w-1),v=y/(h-1);
    const fi=Math.round(v*(field.height-1))*field.width+Math.round(u*(field.width-1));
    const z=field.depths[fi],i=y*w+x;
    const ci=(Math.round(v*(imageHeight-1))*imageWidth+Math.round(u*(imageWidth-1)))*4;
    positions.set([(u*cfg.width-cfg.width/2)*z/f,cfg.cameraHeight-(v*cfg.height-cfg.height/2)*z/f-(cfg.groundOffset||0),-z],i*3);
    colors.set([rgba[ci]/255,rgba[ci+1]/255,rgba[ci+2]/255],i*3);
    uvs.set([u,v],i*2);
    depths[i]=z;
  }
  const tri=(a,b,c)=>{
    const ds=[depths[a],depths[b],depths[c]];
    if(Math.max(...ds)-Math.min(...ds)<Math.min(...ds)*.13)indices.push(a,b,c);
  };
  for(let y=0;y<h-1;y++)for(let x=0;x<w-1;x++){
    const a=y*w+x;
    tri(a,a+w,a+1);
    tri(a+1,a+w,a+w+1);
  }
  return{positions,colors,uvs,indices:new Uint32Array(indices),width:w,height:h,count:w*h,depths};
}

function cloudPLY(cloud,box=null,cfg=null){
  const ids=[];
  for(let i=0;i<cloud.count;i++){
    if(cloud.hidden?.[i])continue;
    const u=cloud.uvs[i*2],v=cloud.uvs[i*2+1];
    if(box&&cfg&&(u*cfg.width<box[0]||u*cfg.width>box[0]+box[2]||v*cfg.height<box[1]||v*cfg.height>box[1]+box[3]))continue;
    ids.push(i);
  }
  const extra=cloud.occludedMesh&&!box?cloud.occludedMesh:null;
  const totalVerts=ids.length+(extra?extra.count:0);
  const lines=[
    'ply','format ascii 1.0',
    'comment Spatial Lab relative monocular depth, not metric',
    'comment Observed surface + optional occluded room background estimate',
    `element vertex ${totalVerts}`,
    'property float x','property float y','property float z',
    'property uchar red','property uchar green','property uchar blue',
    'end_header'
  ];
  for(const i of ids){
    lines.push([...cloud.positions.slice(i*3,i*3+3)].map(n=>n.toFixed(5)).concat([...cloud.colors.slice(i*3,i*3+3)].map(n=>Math.round(n*255))).join(' '));
  }
  if(extra){
    for(let i=0;i<extra.count;i++){
      lines.push([...extra.positions.slice(i*3,i*3+3)].map(n=>n.toFixed(5)).concat([...extra.colors.slice(i*3,i*3+3)].map(n=>Math.round(n*255))).join(' '));
    }
  }
  return lines.join('\n');
}

function buildSceneGraph(items,room=null){
  const list=items||[];
  const byId=new Map(list.map(o=>[o.id,o]));
  // A box confirms presence. A held or illustrative skeleton cannot confirm a new action.
  const people=list.filter(o=>o.class==='person'&&!o.proxy&&!o.poseHeld&&!o.stale&&!o.predicting);
  const objs=list.filter(o=>o.class!=='person');
  const tables=objs.filter(o=>o.class==='dining table'||o.class==='desk');
  const finitePt=p=>Array.isArray(p)&&p.length>=3&&p.every(Number.isFinite);
  const personHead=p=>{
    const h=p.points?.[0];
    return h&&h.score>=.4&&finitePt(h.world)?[...h.world]:[p.x,p.y+Math.max(.35,p.h*.88),p.z];
  };
  const personHip=p=>{
    const lh=p.points?.[11],rh=p.points?.[12];
    if(lh?.score>=.4&&rh?.score>=.4&&finitePt(lh.world)&&finitePt(rh.world)){
      return [(lh.world[0]+rh.world[0])/2,(lh.world[1]+rh.world[1])/2,(lh.world[2]+rh.world[2])/2];
    }
    return [p.x,p.y+Math.max(.22,p.h*.42),p.z];
  };
  const personChest=p=>{
    const ls=p.points?.[5],rs=p.points?.[6];
    if(ls?.score>=.4&&rs?.score>=.4&&finitePt(ls.world)&&finitePt(rs.world)){
      return [(ls.world[0]+rs.world[0])/2,(ls.world[1]+rs.world[1])/2,(ls.world[2]+rs.world[2])/2];
    }
    return [p.x,p.y+Math.max(.35,p.h*.66),p.z];
  };
  const personFwd=p=>{
    const y=Number.isFinite(p.yaw)?p.yaw:(Number.isFinite(p.viewpoint?.bodyYaw)?p.viewpoint.bodyYaw*Math.PI/180:0);
    return [Math.sin(y),0,Math.cos(y)];
  };

  const nodes=list.map(o=>({
    id:o.id,class:o.class,name:o.name||o.class,
    pos:[o.x,o.y+o.h*.5,o.z],
    inferred:Boolean(o.inferredSeat||o.inferredTable),
    sampledHex:o.sampledHex||o.sampledPalette?.topHex||null
  }));
  const edges=[];
  const seen=new Set();
  const pushEdge=e=>{
    const key=`${e.from}|${e.relation}|${e.to}`;
    if(seen.has(key))return;
    seen.add(key);
    edges.push(e);
  };

  // 1. Seated-on links (person -> chair/couch/bench/inferred seat)
  for(const p of people){
    if(p.seatedOn&&byId.has(p.seatedOn)){
      const s=byId.get(p.seatedOn);
      const seatTopY=s.y+s.h*(SEAT_FRAC[s.class]||.52);
      pushEdge({
        from:p.id,to:s.id,relation:'seated_on',label:'ngồi trên',kind:'seat',
        fromPos:personHip(p),toPos:[s.x,seatTopY,s.z],
        confidence:s.inferredSeat?.72:.95
      });
    }
  }

  // 2. Supported-by links (tabletop object / pillow -> table/desk/cabinet/sofa cushion)
  const supportClasses=new Set(['dining table','desk','cabinet','shelf','bookcase','couch','bed']);
  const surfaceTopY=t=>(t.class==='couch'||t.class==='bed'||t.class==='chair'||t.class==='bench')?t.y+t.h*(SEAT_FRAC[t.class]||.50):t.y+t.h;
  for(const o of objs){
    let sup=o.supportedBy&&byId.has(o.supportedBy)?byId.get(o.supportedBy):null;
    if(!sup&&TABLETOP_CLASSES.has(o.class)){
      sup=objs.find(t=>t.id!==o.id&&supportClasses.has(t.class)&&Math.abs(o.y-surfaceTopY(t))<.12&&Math.abs(o.x-t.x)<=Math.max(t.w,t.d)*.65&&Math.abs(o.z-t.z)<=Math.max(t.w,t.d)*.65)||null;
    }
    if(sup){
      pushEdge({
        from:o.id,to:sup.id,relation:'supported_by',label:'đặt trên',kind:'support',
        fromPos:[o.x,o.y+o.h*.45,o.z],toPos:[sup.x,surfaceTopY(sup),sup.z],
        confidence:sup.inferredTable?.75:.92
      });
    }
  }

  // 3. Working-at links (person -> desk/table they actually sit at or face closely)
  for(const p of people){
    const [fx, ,fz]=personFwd(p);
    const isSit=p.posture?.support==='sitting';
    let bestT=null,bestScore=0;
    for(const t of tables){
      const cy=Math.abs(Math.cos(t.yaw||0)),sy=Math.abs(Math.sin(t.yaw||0));
      const tw=cy*t.w+sy*t.d,td=sy*t.w+cy*t.d;
      const dx=Math.max(0,Math.abs(p.x-t.x)-tw*.5),dz=Math.max(0,Math.abs(p.z-t.z)-td*.5);
      const edgeDist=Math.hypot(dx,dz);
      const maxEdge=isSit?.75:.48;
      if(edgeDist>maxEdge)continue;
      const vx=t.x-p.x,vz=t.z-p.z,vLen=Math.hypot(vx,vz)||1;
      const dotF=(vx*fx+vz*fz)/vLen;
      const ov2d=p.bbox&&t.bbox?overlapFraction(p.bbox,t.bbox):0;
      if(isSit?(dotF<.12&&edgeDist>.38&&ov2d<.18):(dotF<.38||edgeDist>.45))continue;
      const sc=(1-edgeDist/maxEdge)+Math.max(0,dotF)*.9+ov2d*.5+(isSit?.35:0);
      if(sc>bestScore){bestScore=sc;bestT=t;}
    }
    if(bestT){
      pushEdge({
        from:p.id,to:bestT.id,relation:'working_at',label:isSit?'làm việc tại':'đứng cạnh',kind:'work',
        fromPos:personChest(p),toPos:[bestT.x,bestT.y+bestT.h,bestT.z],
        confidence:clamp(.58+bestScore*.16,.60,.95)
      });
    }
  }

  // 4. Using / Interacting links with strict physical exclusivity:
  // - Excludes decorative cushions/vases/clocks
  // - At most 1 primary computing device (laptop/keyboard/tv) + 1 secondary handheld/desktop item per person!
  const usedPairs=new Set();
  const primaryDev=new Set(['laptop','keyboard','tv']);
  const secondaryItem=new Set(['cup','bottle','book','cell phone','mouse']);
  const useCandidates=[];
  for(const o of objs){
    if(!primaryDev.has(o.class)&&!secondaryItem.has(o.class))continue;
    const oPos=[o.x,o.y+o.h*.5,o.z];
    for(const p of people){
      const wrists=[p.points?.[9],p.points?.[10]].filter(w=>w&&w.score>=.38&&finitePt(w.world));
      let wDist=Infinity,wAnchor=null;
      for(const w of wrists){
        const d=Math.hypot(w.world[0]-oPos[0],w.world[1]-oPos[1],w.world[2]-oPos[2]);
        if(d<wDist){wDist=d;wAnchor=w.world;}
      }
      const distXZ=Math.hypot(p.x-o.x,p.z-o.z);
      const [fx, ,fz]=personFwd(p);
      const vx=o.x-p.x,vz=o.z-p.z,vLen=Math.hypot(vx,vz)||1;
      const dotF=(vx*fx+vz*fz)/vLen;
      const isPrim=primaryDev.has(o.class);
      const nearWrist=wDist<Math.max(isPrim?.54:.44,Math.max(o.w,o.d)*.75);
      const nearFront=distXZ<(isPrim?1.08:.86)&&dotF>(isPrim?.35:.42);
      if(!nearWrist&&!nearFront)continue;
      const sc=(nearWrist?(1.35-wDist):0)+(nearFront?(1.15-distXZ)*.75+dotF*.55:0);
      useCandidates.push({p,o,isPrim,sc,wDist,anchor:wAnchor||personChest(p)});
    }
  }
  const claimedObj=new Set(),personPrim=new Set(),personSec=new Set();
  for(const c of useCandidates.sort((a,b)=>b.sc-a.sc)){
    if(claimedObj.has(c.o.id))continue;
    if(c.isPrim&&personPrim.has(c.p.id))continue;
    if(!c.isPrim&&personSec.has(c.p.id))continue;
    claimedObj.add(c.o.id);
    if(c.isPrim)personPrim.add(c.p.id);else personSec.add(c.p.id);
    const isHeld=!c.isPrim&&c.wDist<.24&&!c.o.supportedBy&&c.o.y>.42;
    pushEdge({
      from:c.p.id,to:c.o.id,
      relation:isHeld?'held_by':'using',
      label:isHeld?'đang cầm':'đang dùng',
      kind:'use',
      fromPos:[...c.anchor],toPos:[c.o.x,c.o.y+c.o.h*.5,c.o.z],
      confidence:clamp(.60+c.sc*.18,.62,.95)
    });
    usedPairs.add(`${c.p.id}->${c.o.id}`);
  }

  // 5. Gaze / Looking-at links (person 3D head ray -> another person, screen, tv, painting, laptop)
  // Suppress false cross-room gaze when a seated person is actively pitched down working at a laptop/desk!
  const gazeClasses=new Set(['person','screen','tv','laptop','painting','windowpane']);
  for(const p of people){
    const pitchedDownWorking=(p.viewpoint?.headPitch||0)>18&&personPrim.has(p.id);
    if(pitchedDownWorking)continue;
    const hp=personHead(p);
    let gDir=p.viewpoint?.headBasis?.forward;
    if(!finitePt(gDir)||length(gDir)<.1)gDir=personFwd(p);
    const gLen=length(gDir)||1;
    const gx=gDir[0]/gLen,gy=gDir[1]/gLen,gz=gDir[2]/gLen;
    const ghLen=Math.hypot(gx,gz)||1;
    let bestTarget=null,bestScore=0,bestPos=null;
    for(const t of list){
      if(t.id===p.id||!gazeClasses.has(t.class))continue;
      if(usedPairs.has(`${p.id}->${t.id}`))continue;
      const tp=t.class==='person'?personHead(t):[t.x,t.y+t.h*.55,t.z];
      const dx=tp[0]-hp[0],dy=tp[1]-hp[1],dz=tp[2]-hp[2];
      const d=Math.hypot(dx,dy,dz);
      if(d<.45||d>4.5)continue;
      const cos=(dx*gx+dy*gy+dz*gz)/d;
      if(cos<.87)continue;
      const dhLen=Math.hypot(dx,dz)||1;
      const cosXZ=(dx*gx+dz*gz)/(dhLen*ghLen);
      if(t.class==='person'&&cosXZ<.85)continue;
      const prio=t.class==='person'?1.18:t.class==='screen'||t.class==='tv'?1.12:.95;
      const sc=cos*prio*(1-d/6.0);
      if(sc>bestScore){bestScore=sc;bestTarget=t;bestPos=tp;}
    }
    if(bestTarget){
      pushEdge({
        from:p.id,to:bestTarget.id,relation:'looking_at',label:'hướng nhìn về',kind:'gaze',
        fromPos:hp,toPos:bestPos,
        confidence:clamp(bestScore,.58,.93)
      });
    }
  }

  // 6. Mounted-on room wall links (windows, doors, paintings, whiteboards/screens)
  if(room?.bounds){
    const B=room.bounds;
    const wallNames={leftWall:'tường trái',rightWall:'tường phải',backWall:'tường sau'};
    for(const o of objs){
      if(!WALL_MOUNTED_CLASSES.has(o.class))continue;
      let side=o.wallSide;
      if(!side){
        const dL=Math.abs(o.x-B.leftX),dR=Math.abs(o.x-B.rightX),dB=Math.abs(o.z-B.backZ);
        side=dL<=dR&&dL<=dB?'leftWall':dR<=dL&&dR<=dB?'rightWall':'backWall';
      }
      const wallPos=side==='leftWall'?[B.leftX,o.y+o.h*.5,o.z]:side==='rightWall'?[B.rightX,o.y+o.h*.5,o.z]:[o.x,o.y+o.h*.5,B.backZ];
      pushEdge({
        from:o.id,to:'ROOM:'+side,relation:'mounted_on',label:'gắn trên '+(wallNames[side]||'tường'),kind:'mount',
        fromPos:[o.x,o.y+o.h*.5,o.z],toPos:wallPos,
        confidence:.90
      });
    }
  }

  return {nodes,edges};
}

function sceneRelations(items,field,room=null){
  const list=[];
  const byId=new Map((items||[]).map(o=>[o.id,o]));
  const graph=buildSceneGraph(items,room);
  for(const e of graph.edges){
    if(e.kind==='mount')continue;
    const a=byId.get(e.from),b=byId.get(e.to);
    if(!a||!b)continue;
    const aLbl=`${a.name||a.class} ${a.id}`;
    const bLbl=`${b.name||b.class} ${b.id}`;
    list.push(`${aLbl} → ${e.label} → ${bLbl}.`);
  }
  const people=items.filter(o=>o.class==='person');
  for(const p of people){
    if(p.occlusion?.overlapId)list.push(`${p.id}: ${p.occlusion.description}`);
  }
  if(field&&items.length){
    const sorted=[...items].sort((a,b)=>a.depth-b.depth);
    list.push(`Thứ tự gần → xa ước lượng: ${sorted.slice(0,8).map(o=>`${o.id}(${o.depth.toFixed(1)})`).join(' → ')}.`);
  }
  return list.slice(0,12);
}

function cameraPlanes(cfg){
  const tx=Math.tan(cfg.fov*Math.PI/360),ty=tx*cfg.height/cfg.width,cy=cfg.cameraHeight-(cfg.groundOffset||0);
  return [p=>p[0]-p[2]*tx,p=>-p[0]-p[2]*tx,p=>p[1]-cy-p[2]*ty,p=>cy-p[1]-p[2]*ty,p=>-p[2]-.1];
}

function clipCameraPolygon(points,cfg){
  let out=points.map(p=>[...p]);
  for(const plane of cameraPlanes(cfg)){
    const input=out;out=[];
    for(let i=0;i<input.length;i++){
      const a=input[i],b=input[(i+1)%input.length],da=plane(a),db=plane(b);
      if(da>=0)out.push(a);
      if((da>=0)!==(db>=0)){
        const t=da/(da-db);
        out.push(a.map((v,j)=>v+(b[j]-v)*t));
      }
    }
  }
  return out;
}

function clipCameraBone(a,b,cfg){
  let lo=0,hi=1;
  for(const plane of cameraPlanes(cfg)){
    const da=plane(a),db=plane(b);
    if(da<0&&db<0)return null;
    if((da>=0)!==(db>=0)){
      const t=da/(da-db);
      if(da<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);
    }
  }
  return lo>hi?null:[lo,hi].map(t=>a.map((v,j)=>v+(b[j]-v)*t));
}

// ---------- People counting, seated context and ground calibration ----------
// Median depth on visible body keypoints; avoids sampling the wall/chair inside a loose person box.
function samplePersonDepth(field,k,cfg){
  if(!field||!k)return null;
  const vals=[];
  for(const i of [0,5,6,11,12]){
    const p=k[i];if(!valid(p,.4))continue;
    const u=clamp(Math.round(p.x/cfg.width*(field.width-1)),0,field.width-1);
    const v=clamp(Math.round(p.y/cfg.height*(field.height-1)),0,field.height-1);
    const d=field.depths[v*field.width+u];
    if(Number.isFinite(d))vals.push(d);
  }
  if(vals.length<2)return null;
  vals.sort((a,b)=>a-b);
  return vals[Math.floor(vals.length/2)];
}

function personQuality(p){
  return (p.has3D?1:0)+(p.keypoints?.filter(k=>valid(k,.4)).length||0)/17+(p.score||0)*.3;
}
// Two detections describe one human when heads/shoulders coincide or one box is nested in the other.
function duplicatePerson(a,b){
  if(!a?.bbox||!b?.bbox)return false;
  if(a.track_id!=null&&b.track_id!=null)return a.track_id===b.track_id;
  const diag=Math.max(30,Math.min(Math.hypot(a.bbox[2],a.bbox[3]),Math.hypot(b.bbox[2],b.bbox[3])));
  const ha=a.keypoints?.[0],hb=b.keypoints?.[0];
  if(valid(ha,.4)&&valid(hb,.4))return dist(ha,hb)<diag*.18;
  const sh=p=>[5,6].every(i=>valid(p.keypoints?.[i],.4))?{x:(p.keypoints[5].x+p.keypoints[6].x)/2,y:(p.keypoints[5].y+p.keypoints[6].y)/2}:null;
  const sa=sh(a),sb=sh(b);
  if(sa&&sb)return dist(sa,sb)<diag*.2;
  const [small,large]=a.bbox[2]*a.bbox[3]<b.bbox[2]*b.bbox[3]?[a,b]:[b,a];
  return overlapFraction(small.bbox,large.bbox)>.8&&iou(a.bbox,b.bbox)>.45;
}
// A detector observation can confirm at most one pose. Preserve additional
// detector tracks even when several people overlap a single pose box.
function associatePersonDetections(poses,detections){
  const pairs=[];
  for(const pose of poses)for(const box of detections){
    if(!samePerson(pose,box)&&!duplicatePerson(pose,box))continue;
    const exact=pose.track_id!=null&&pose.track_id===box.track_id;
    pairs.push({pose,box,score:(exact?4:0)+(pose.missed||pose.predicting?0:1)+iou(pose.bbox,box.bbox)});
  }
  const matches=new Map(),used=new Set();
  for(const {pose,box} of pairs.sort((a,b)=>b.score-a.score)){
    if(matches.has(pose)||used.has(box))continue;
    matches.set(pose,box);
    used.add(box);
  }
  return {matches,extra:detections.filter(box=>!used.has(box))};
}
function dedupePeople(list){
  const out=[];
  for(const p of [...list].sort((a,b)=>personQuality(b)-personQuality(a))){
    if(!out.some(q=>duplicatePerson(p,q)))out.push(p);
  }
  return out;
}

// Temporal mode of the per-frame count: removes one-frame flicker without hiding a real new person for long.
class PeopleCounter{
  constructor(windowMs=1400){this.windowMs=windowMs;this.hist=[];}
  clear(){this.hist=[];}
  push(n,now,still=false){
    if(still){this.hist=[{t:now,n}];return n;}
    this.hist.push({t:now,n});
    this.hist=this.hist.filter(h=>now-h.t<=this.windowMs);
    const freq=new Map();
    for(const h of this.hist)freq.set(h.n,(freq.get(h.n)||0)+1);
    let best=n,bc=-1;
    for(const [v,c] of freq)if(c>bc||(c===bc&&v>best)){best=v;bc=c;}
    return best;
  }
}

const SEAT_CLASSES=new Set(['chair','couch','bed','bench','toilet']);
const DESK_CLASSES=new Set(['dining table','desk','laptop','keyboard','mouse','tv']);
const SEAT_FRAC={chair:.52,couch:.52,bed:.44,bench:.5,toilet:.5};

function findSeat(o,objects){
  const b=o.rawBbox||o.bbox;
  const lower=[b[0]-b[2]*.1,b[1]+b[3]*.45,b[2]*1.2,b[3]*.65];
  let best=null,bestScore=0;
  for(const x of objects||[]){
    if(!SEAT_CLASSES.has(x.class))continue;
    const ov=overlapFraction(lower,x.bbox)+overlapFraction(x.bbox,lower)*.5;
    const dz=Number.isFinite(x.depth)&&Number.isFinite(o.depth)?Math.abs(x.depth-o.depth):0;
    if(ov>.12&&dz<1.1&&ov>bestScore){best=x;bestScore=ov;}
  }
  return best;
}

// Combines joint evidence with scene evidence (seat under hips, desk in front, head height above floor).
// Joint-based conclusions are kept; context only fills in when legs are hidden.
function contextualPosture(o,ctx={}){
  const base=o.posture||{label:'Chưa rõ',reason:'',angles:[],support:'unknown'};
  if(o.class!=='person')return base;
  const seat=findSeat(o,ctx.objects);
  const b=o.rawBbox||o.bbox;
  const lower=[b[0]-b[2]*.1,b[1]+b[3]*.42,b[2]*1.2,b[3]*.68];
  const zone=[b[0]-b[2]*.6,b[1]+b[3]*.25,b[2]*2.2,b[3]*1.3];
  const desk=(ctx.objects||[]).find(x=>DESK_CLASSES.has(x.class)&&(overlapFraction(x.bbox,zone)>.25||overlapFraction(lower,x.bbox)>.22));
  const trunkStyle=TRUNK_STYLE[base.trunk]||'';
  if(base.support==='crouching'&&(seat||desk)){
    return {...base,
      label:'Ngồi'+(trunkStyle?' '+trunkStyle:'')+' · co gối',
      support:'sitting',supportSource:'context',seatId:seat?.id||null,
      reason:base.reason+' Kết hợp bối cảnh ghế/bàn xung quanh: dáng ngồi gập gối.',
      style:{trunk:trunkStyle,legs:'co gối',seat:'chair'}};
  }
  if(base.support==='sitting'){
    let adjStyle={...(base.style||{trunk:trunkStyle,legs:'',seat:'chair'})};
    let adjLabel=base.label;
    // A person seated behind a desk or directly on a single chair is chair-seated, never floor-sitting under a desk.
    // Promote sofa-lounging with stretched legs when hips are elevated inside couch cushion; never steal cross-legged floor-sitters!
    const strongChair=seat&&seat.class!=='couch'&&overlapFraction(lower,seat.bbox)>.35;
    const hipScreenY=o.keypoints?.[11]?.y??o.keypoints?.[12]?.y??(b[1]+b[3]*.55);
    const strongSofa=seat&&seat.class==='couch'&&overlapFraction(lower,seat.bbox)>.45&&adjStyle.legs!=='bắt chéo'&&adjStyle.legs!=='dạng chân'&&hipScreenY<seat.bbox[1]+seat.bbox[3]*.85;
    if(adjStyle.seat==='floor'&&(desk||strongChair||strongSofa)){
      adjStyle.seat='chair';
      adjLabel='Ngồi'+(adjStyle.trunk?' '+adjStyle.trunk:'')+(adjStyle.legs?' · '+adjStyle.legs:'');
    }
    // Looking down sharply (>22°) at a desk/laptop while seated indicates forward working posture.
    if(desk&&(o.viewpoint?.headPitch||0)>22&&(adjStyle.trunk==='thẳng lưng'||!adjStyle.trunk)){
      adjStyle.trunk='cúi về trước';
      adjLabel=(adjStyle.seat==='floor'?'Ngồi bệt':'Ngồi')+' cúi về trước'+(adjStyle.legs?' · '+adjStyle.legs:'');
    }
    return {...base,label:adjLabel,style:adjStyle,seatId:adjStyle.seat==='floor'?null:seat?.id||null};
  }
  const strong=['standing','sitting','crouching','lying','lunge'].includes(base.support);
  if(strong)return {...base,seatId:null};
  let sit=0,stand=0;const cues=[];
  if(seat){sit+=2;cues.push(`hông chồng với ${seat.name||seat.class} ${seat.id}`);}
  if(desk){sit+=1.2;cues.push(`có ${desk.name||desk.class} ${desk.id||''} phía trước`.replace(/\s+phía/,' phía'));}
  const vp=o.viewpoint;
  if(vp&&/Cận cảnh/.test(vp.framing)&&(o.depth??9)<1.5){sit+=1;cues.push('cận cảnh sát camera (bối cảnh bàn làm việc)');}
  if(ctx.floorReliable&&Number.isFinite(ctx.headY)){
    const r=ctx.headY/(ctx.humanHeight||1.7);
    if(r>.86){stand+=2.2;cues.push(`đỉnh đầu cao ~${ctx.headY.toFixed(2)} (dáng đứng)`);}
    else if(r>.48&&r<.8){sit+=2;cues.push(`đầu cao ~${ctx.headY.toFixed(2)} (dáng ngồi)`);}
    else if(r<=.48){sit+=1;cues.push('đầu rất thấp (ngồi bệt/cúi sâu)');}
  }
  if(sit>=2&&sit>stand+.5){
    return {...base,
      label:'Ngồi'+(trunkStyle?' '+trunkStyle:'')+' · chân khuất',
      support:'sitting',supportSource:'context',seatId:seat?.id||null,
      reason:'Ước lượng theo bối cảnh: '+cues.join(', ')+'.',
      confidence:'ước lượng theo bối cảnh',
      style:{trunk:trunkStyle,legs:'chân khuất',seat:'chair'}};
  }
  if(stand>=2&&stand>sit+.5){
    return {...base,label:'Đứng · chân khuất',support:'standing',supportSource:'context',
      reason:'Ước lượng theo bối cảnh: '+cues.join(', ')+'.',confidence:'ước lượng theo bối cảnh'};
  }
  // Reconcile upper-body posture label with 3D head orientation so a single line never contradicts itself
  // (e.g., never print "Bán thân · đầu–cổ nghiêng · Đầu thẳng" simultaneously!).
  if(base.label==='Bán thân · đầu–cổ nghiêng'&&vp?.headLabel==='Đầu thẳng'){
    const k=o.keypoints;
    const shLevel=k&&valid(k[5],.4)&&valid(k[6],.4)&&Math.abs(k[5].y-k[6].y)<Math.max(12,dist(k[5],k[6]))*.24;
    if(shLevel)return {...base,label:'Bán thân · vai–cổ thẳng',trunk:'Vai–cổ thẳng'};
  }
  return base;
}

// Ground calibration (camera height above floor) from the most reliable evidence in the frame.
// Returns g such that worldY = rawY - g puts the floor at y = 0.
function estimateGround(persons,objects,cfg,field){
  const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360)),s=cfg.humanHeight/1.7;
  const yRaw=(v,z)=>cfg.cameraHeight-(v-cfg.height/2)*z/f;
  const cands=[];
  for(const p of persons||[]){
    const k=p.keypoints;if(!k)continue;
    const z=samplePersonDepth(field,k,cfg)||estimateDepth(p,cfg).depth;
    const sup=p.posture?.support,src=p.posture?.supportSource||'joints';
    const ankles=[15,16].filter(i=>valid(k[i],.5));
    if(sup==='standing'&&src!=='context'&&ankles.length){
      cands.push({g:yRaw(Math.max(...ankles.map(i=>k[i].y)),z)-.06*s,w:3,source:`chân người đứng ${p.id}`,reliable:true,person:p.id});
      continue;
    }
    const hips=[11,12].filter(i=>valid(k[i],.45));
    if(sup==='sitting'&&src!=='context'&&hips.length){
      const v=hips.reduce((a,i)=>a+k[i].y,0)/hips.length;
      cands.push({g:yRaw(v,z)-(p.posture?.style?.seat==='floor'?.12:.52)*s,w:2,source:`hông người ngồi ${p.id}`,reliable:true,person:p.id});
      continue;
    }
    if(sup==='sitting'&&[5,6].every(i=>valid(k[i],.45))){
      cands.push({g:yRaw((k[5].y+k[6].y)/2,z)-1.08*s,w:.8,source:`vai người ngồi ${p.id} (bối cảnh)`,reliable:false,person:p.id});
    }
  }
  for(const o of objects||[]){
    if(!FLOOR_CLASSES.has(o.class)||o.semanticSource||o.inferredSeat)continue;
    const b=o.bbox;if(b[1]+b[3]>cfg.height-4||(o.score??0)<.5)continue;
    const z=(field?sampleObjectDepth(field,o,cfg):null)||estimateDepth(o,cfg).depth;
    cands.push({g:yRaw(b[1]+b[3],z),w:1.2,source:`chân ${o.class} ${o.id||''}`.trim(),reliable:true});
  }
  if(!cands.length)return null;
  const pool=cands.some(c=>c.reliable)?cands.filter(c=>c.reliable):cands;
  const W=pool.reduce((a,c)=>a+c.w,0);
  const g=pool.reduce((a,c)=>a+c.g*c.w,0)/W;
  const top=[...pool].sort((a,b)=>b.w-a.w)[0];
  return {g:clamp(g,-1.2,1.2),source:top.source,reliable:top.reliable,persons:pool.filter(c=>c.person).map(c=>c.person)};
}

function analyzeFrameLuma(rgba,width,height,stride=12){
  if(!rgba||!rgba.length||!width||!height)return {meanLuma:0,p95Luma:0,stdLuma:0,isBlack:true,isLowLight:false};
  const step=Math.max(1,Math.round(stride)),samples=[];
  let sum=0,sumSq=0;
  for(let y=0;y<height;y+=step){
    const row=y*width;
    for(let x=0;x<width;x+=step){
      const off=(row+x)*4;
      const lum=(0.299*rgba[off]+0.587*rgba[off+1]+0.114*rgba[off+2])/255;
      samples.push(lum);
      sum+=lum;
      sumSq+=lum*lum;
    }
  }
  if(!samples.length)return {meanLuma:0,p95Luma:0,stdLuma:0,isBlack:true,isLowLight:false};
  samples.sort((a,b)=>a-b);
  const meanLuma=sum/samples.length;
  const p95Luma=samples[Math.min(samples.length-1,Math.floor(samples.length*0.95))];
  const stdLuma=Math.sqrt(Math.max(0,sumSq/samples.length-meanLuma*meanLuma));
  const isBlack=p95Luma<0.048&&stdLuma<0.022;
  const isLowLight=!isBlack&&meanLuma<0.21&&p95Luma>=0.055;
  return {meanLuma,p95Luma,stdLuma,isBlack,isLowLight};
}

function enhanceLowLightRGBA(rgba,meanLuma){
  if(!rgba||!rgba.length||meanLuma>=0.21||meanLuma<0.015)return rgba;
  const gamma=clamp(meanLuma/0.26,0.55,0.82),gain=1.12;
  const lut=new Uint8Array(256);
  for(let i=0;i<256;i++){
    lut[i]=Math.min(255,Math.round(Math.pow(i/255,gamma)*255*gain));
  }
  for(let i=0;i<rgba.length;i+=4){
    rgba[i]=lut[rgba[i]];
    rgba[i+1]=lut[rgba[i+1]];
    rgba[i+2]=lut[rgba[i+2]];
  }
  return rgba;
}

root.CVCore={
  associatePersonDetections,
  clipCameraPolygon,clipCameraBone,EDGES,EDGES33,valid,angle,angle3,posture,
  bboxFromPose,expandedPersonBox,iou,overlapFraction,samePerson,poseAgreement,
  nms,wbf,filterObjects,CLASS_FACTORS,FLOOR_CLASSES,TABLETOP_CLASSES,WALL_MOUNTED_CLASSES,
  OneEuroFilter1D,OneEuroFilter3D,
  analyzeFrameLuma,enhanceLowLightRGBA,
  Tracker,lift,estimateDepth,HEIGHTS,analyzeHuman360,analyzeOcclusion,
  normalizeDepth,denoiseDepthField,sampleDepth,sampleObjectDepth,
  buildCloud,cloudPLY,buildSceneGraph,sceneRelations,
  samplePersonDepth,duplicatePerson,dedupePeople,PeopleCounter,
  SEAT_CLASSES,DESK_CLASSES,SEAT_FRAC,findSeat,contextualPosture,estimateGround
};
if(typeof module!=='undefined')module.exports=root.CVCore;
})(typeof self!=='undefined'?self:globalThis);
