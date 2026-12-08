import {projectVolumePoint,unprojectVolumeRay} from './volume-room.js';

const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
const add=(a,b)=>a.map((n,i)=>n+b[i]);
const sub=(a,b)=>a.map((n,i)=>n-b[i]);
const mul=(a,n)=>a.map(v=>v*n);
const length=a=>Math.hypot(...a);
const mid=(a,b)=>mul(add(a,b),.5);
const unit=a=>mul(a,1/(length(a)||1));
const dot=(a,b)=>a.reduce((sum,n,i)=>sum+n*b[i],0);
const offset=(point,direction,limit)=>add(point,mul(direction,Math.min(1,limit/(length(direction)||1))));
const finitePoint=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y);

// Object boxes and keypoints arrive in source pixels. Room geometry stays in the
// registered reference frame, even when a person moves across multiple stations.
function referenceUV(x,y,config){
  const {width,height,registration:m}=config;
  const u=x/width-.5,v=y/height-.5;
  if(!m)return [u+.5,v+.5];
  const ar=width/height,d=m.a*m.a+m.b*m.b;
  if(!(d>.01))return [u+.5,v+.5];
  return [.5+(m.a*(u-m.dx)+m.b*(v-m.dy)/ar)/d,
    .5+(-m.b*(u-m.dx)*ar+m.a*(v-m.dy))/d];
}

function readObservation(item,config){
  const b=item.bbox;
  if(item.class!=='person'||item.stale||item.predicting||item.missed&&!item.poseHeld||
    !b||b.length!==4||!b.every(Number.isFinite)||b[2]<=0||b[3]<=0)return null;
  const id=item.id??item.track_id;
  if(id==null)return null;
  const raw=item.proxy||item.poseHeld?[]:item.keypoints||[];
  const joints=Array.from({length:17},(_,i)=>{
    const p=raw[i];
    return finitePoint(p)&&(p.score??0)>=.45&&!p.inferred&&p.inFrame!==false&&
      p.x>=0&&p.x<=config.width&&p.y>=0&&p.y<=config.height?referenceUV(p.x,p.y,config):null;
  });
  let head=joints[0];
  if(!head&&joints[1]&&joints[2])head=mid(joints[1],joints[2]);
  if(!head&&joints[3]&&joints[4])head=mid(joints[3],joints[4]);
  if(!head&&joints[5]&&joints[6]){
    head=mid(joints[5],joints[6]);
    head[1]-=.52*Math.abs(joints[5][0]-joints[6][0])*config.width/config.height;
  }
  let crownWidth=0;
  if(Array.isArray(item.polygon)){
    // Behind a monitor the visible silhouette often extends far to one side
    // of the face. Estimate its center from the crown, before using box center.
    const crown=item.polygon.filter(([x,y])=>Number.isFinite(x)&&y<=b[1]+.18*b[3]);
    if(crown.length>=2){
      const xs=crown.map(p=>p[0]);
      const left=Math.min(...xs),right=Math.max(...xs);
      crownWidth=right-left;
      if(!head)head=referenceUV((left+right)/2,b[1]+Math.min(.16*b[3],.34*b[2]),config);
    }
  }
  if(!head)head=referenceUV(b[0]+b[2]*.5,b[1]+Math.min(.16*b[3],.34*b[2]),config);
  const ankles=[joints[15],joints[16]].filter(Boolean);
  const standing=item.posture?.support==='standing'&&item.posture?.supportSource==='joints'&&
    (ankles.length>0||Boolean(joints[13]&&joints[14]));
  return {id,item,joints,head,crownWidth,ankles,standing,boxHeight:b[3]/config.height};
}

function pointAtDepth(uv,depth,frame){
  const ray=unprojectVolumeRay(uv[0],uv[1],frame.camera,frame.aspect);
  return add(frame.camera.position,mul(ray,depth/Math.max(.01,dot(ray,frame.forward))));
}

function pointAtHeight(uv,height,frame){
  const ray=unprojectVolumeRay(uv[0],uv[1],frame.camera,frame.aspect);
  if(Math.abs(ray[1])<.012)return null;
  const d=(height-frame.camera.position[1])/ray[1];
  if(!(d>.2&&d<60))return null;
  return add(frame.camera.position,mul(ray,d));
}

function insideRoom(p,bounds){
  return p&&p[0]>=bounds.leftX-.15&&p[0]<=bounds.rightX+.15&&
    p[2]>=bounds.backZ-.15&&p[2]<=bounds.frontZ+.15;
}

function chairMatch(obs,chair,frame){
  if(obs.standing||obs.item.posture?.style?.seat==='floor')return null;
  const {height,camera,aspect,bounds}=frame;
  const support=chair.seatY;
  if(!Number.isFinite(support))return null;
  const seat=chair.seatCenter||chair.center;
  const nose=[seat[0],support+.45*height,seat[2]];
  const q=projectVolumePoint(nose,camera,aspect);
  if(!q||!(q[2]>.12))return null;
  const measured=obs.item.foregroundDepth;
  if(Number.isFinite(measured)&&Math.abs(q[2]-measured)>Math.max(.48,measured*.25))return null;
  const box=obs.item.bbox;
  const outlineWidth=box[2]/frame.width*frame.focalSpan*q[2];
  // A close-up face can overlap a far-off chair. Test the apparent head
  // width at that chair, allowing extra width for hair and headsets.
  if(obs.boxHeight>.42&&box[1]+box[3]>=frame.imageHeight-4&&
    (obs.crownWidth/frame.width*frame.focalSpan*q[2]>.19*height||outlineWidth>.85*height))return null;
  if(box[3]>1.4*box[2]&&outlineWidth>.44*height&&obs.item.posture?.supportSource!=='joints')return null;
  const point=pointAtDepth(obs.head,q[2],frame);
  // When feet are cropped, reject a chair that would require an unusually
  // long seated torso to reach the observed face at that chair's depth.
  if(obs.boxHeight>.42&&box[3]>1.42*box[2]&&point[1]-support>.53*height&&
    !(obs.item.posture?.support==='sitting'&&obs.joints[11]&&obs.joints[13]))return null;
  const delta=sub(point,nose);
  // Gates are anatomical distances at each chair's optical depth. A distant
  // row consequently has a smaller image-space gate than a nearby row.
  const lateral=Math.hypot(delta[0],delta[2])/(height*.30);
  const vertical=delta[1]/(height*.17);
  let cost=lateral*lateral+vertical*vertical;
  if(Number.isFinite(measured))cost+=((q[2]-measured)/Math.max(.45,measured*.23))**2;
  if(chair.positionEvidence==='workstation-prior')cost+=.35;
  const seatedSpan=Math.abs(projectVolumePoint([nose[0],bounds.floorY,nose[2]],camera,aspect)[1]-q[1]);
  if(obs.boxHeight>Math.max(.13,seatedSpan*1.34)&&!obs.item.proxy&&obs.joints[11]&&obs.joints[12])cost+=1.2;
  // A tall current detection with its face well above the expected occupant
  // is stronger evidence of someone standing in the aisle.
  if(delta[1]>.115*height&&obs.boxHeight>seatedSpan*.9)cost+=1.65;
  return cost<1.6?{obs,chair,cost}:null;
}

// Minimum total reprojection cost across everyone in the frame. An unassigned
// column per track keeps weak or missing support from forcing a match.
function assignSeats(observations,chairs,frame){
  const rows=[...observations].sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  const n=rows.length,m=chairs.length+n;
  const costs=rows.map(obs=>chairs.map(chair=>chairMatch(obs,chair,frame)?.cost??Infinity)
    .concat(Array(n).fill(1.6)));
  const rowPotential=Array(n+1).fill(0),columnPotential=Array(m+1).fill(0);
  const owner=Array(m+1).fill(0),previous=Array(m+1).fill(0);
  for(let row=1;row<=n;row++){
    owner[0]=row;
    let column=0;
    const used=new Set(),slack=Array(m+1).fill(Infinity);
    do{
      used.add(column);
      const active=owner[column];
      let step=Infinity,next=0;
      for(let j=1;j<=m;j++){
        if(used.has(j))continue;
        const cost=costs[active-1][j-1]-rowPotential[active]-columnPotential[j];
        if(cost<slack[j]){slack[j]=cost;previous[j]=column;}
        if(slack[j]<step){step=slack[j];next=j;}
      }
      for(let j=0;j<=m;j++){
        if(used.has(j)){rowPotential[owner[j]]+=step;columnPotential[j]-=step;}
        else slack[j]-=step;
      }
      column=next;
    }while(owner[column]);
    while(column){
      const parent=previous[column];owner[column]=owner[parent];column=parent;
    }
  }
  const seats=new Map();
  for(let j=1;j<=chairs.length;j++)if(owner[j])seats.set(rows[owner[j]-1].id,{chair:chairs[j-1]});
  return seats;
}

function clearStandingSpace(base,frame){
  return !frame.obstacles.some(o=>{
    const dx=base[0]-o.center[0],dz=base[2]-o.center[2],c=Math.cos(o.yaw||0),s=Math.sin(o.yaw||0);
    return Math.abs(c*dx-s*dz)<o.size[0]/2+.075&&Math.abs(s*dx+c*dz)<o.size[2]/2+.075;
  });
}

function standingBase(obs,frame){
  const {bounds,height,camera,aspect}=frame,floor=bounds.floorY;
  const feet=obs.ankles.map(p=>pointAtHeight(p,floor,frame)).filter(p=>insideRoom(p,bounds));
  if(feet.length&&obs.item.posture?.support!=='sitting'){
    const base=feet.length===2?mid(feet[0],feet[1]):feet[0].slice();
    const q=projectVolumePoint(base,camera,aspect);
    if(q?.[2]>.1){
      const h=pointAtDepth(obs.head,q[2],frame)[1]-floor;
      if(h>height*.65&&h<height*1.35)return {base,evidence:'ankle-floor',height:clamp(h/.92,.78*height,1.16*height)};
    }
  }
  if(['sitting','crouching'].includes(obs.item.posture?.support)&&
    (obs.joints[11]||obs.joints[12])&&(obs.joints[13]||obs.joints[14]))return null;
  const b=obs.item.bbox;
  if(b[1]+b[3]>=frame.imageHeight-4&&obs.crownWidth>0&&b[3]<3*obs.crownWidth&&
    !obs.standing&&!obs.joints[13]&&!obs.joints[14])return null;
  const tallBox=b[3]>b[2]*1.52;
  const visibleTorso=Boolean((obs.joints[5]||obs.joints[6])&&(obs.joints[11]||obs.joints[12]));
  if(!obs.standing&&!visibleTorso&&(!tallBox||obs.boxHeight<.35))return null;
  // A cropped adult in an aisle can have the same head pixel as a seated
  // student in a farther row. Search along that ray using the observed box
  // width, plausible stature, the visible image extent and free floor area.
  const depthFromWidth=.32*height/(frame.focalSpan*b[2]/frame.width);
  const bottom=b[1]+b[3],cropped=bottom>=frame.imageHeight-4;
  let best=null;
  for(let i=0;i<=36;i++){
    const relativeDepth=.55+i*.03,depth=depthFromWidth*relativeDepth;
    const head=pointAtDepth(obs.head,depth,frame),base=[head[0],floor,head[2]];
    if(!insideRoom(base,bounds)||!clearStandingSpace(base,frame))continue;
    const stature=(head[1]-floor)/.92;
    if(stature<height*.79||stature>height*1.15)continue;
    const feetV=projectVolumePoint(base,camera,aspect)[1];
    const visibleSpan=(cropped?Math.min(feetV,1):feetV)-obs.head[1];
    if(visibleSpan<.06||!obs.standing&&obs.boxHeight<visibleSpan*.64)continue;
    const floorError=cropped?Math.max(0,bottom/frame.imageHeight-feetV):Math.abs(feetV-bottom/frame.imageHeight);
    const cost=((stature/height-1)/.09)**2+((relativeDepth-1)/.29)**2+(floorError/.12)**2;
    if(!best||cost<best.cost)best={base,evidence:'standing-height-prior',height:stature,cost};
  }
  return best;
}

function wardrobe(item){
  const p=item.sampledPalette||{};
  const hex=(c,defaultColor)=>/^#[0-9a-f]{6}$/i.test(c)?c:defaultColor;
  return {shirt:hex(p.topHex,'#7793a2'),pants:hex(p.bottomHex,'#414f61'),
    skin:hex(p.skinHex,'#c69c83'),hair:hex(p.hairHex,'#393735'),shoes:'#303741'};
}

function addVisiblePerson(result,obs,frame){
  const d=obs.item.foregroundDepth;
  if(!(d>.12&&d<45))return false;
  const head=pointAtDepth(obs.head,d,frame);
  if(!insideRoom(head,frame.bounds)||head[1]<frame.bounds.floorY||head[1]>frame.bounds.ceilY)return false;
  const b=obs.item.bbox,scale=d*frame.focalSpan/frame.width;
  const width=Math.max(.075,Math.min((obs.crownWidth||b[2]*.43)*scale,.42,b[2]*scale));
  const palette=wardrobe(obs.item),id=obs.id;
  const yaw=Math.atan2(frame.camera.position[0]-head[0],frame.camera.position[2]-head[2]);
  const bodyPixelY=Math.min(b[1]+b[3]*.73,b[1]+width/scale*2.25);
  const bodyUV=referenceUV(b[0]+b[2]/2,bodyPixelY,frame.config);
  const body=pointAtDepth(bodyUV,d,frame),bodyHeight=Math.max(.035,Math.min(width*1.95,(head[1]-body[1])*1.45));
  const part=(role,center,size,color)=>({id:id+'-'+role,entityId:id,role,shape:'ellipsoid',
    center,size,color,yaw,evidence:'visible-region-depth',inferred:true});
  const parts=[part('head',head,[width,width*1.16,width],palette.skin)];
  if(body[1]<head[1]-width*.50&&body[1]-bodyHeight/2>=frame.bounds.floorY){
    parts.push(part('upper-torso',body,[Math.min(width*2.5,b[2]*scale),bodyHeight,width*1.1],palette.shirt));
  }
  parts.push(part('hair',[head[0],head[1]+width*.31,head[2]],[width*1.02,width*.58,width*1.03],palette.hair));
  const min=head.map((_,i)=>Math.min(...parts.map(p=>p.center[i]-p.size[i]/2)));
  const max=head.map((_,i)=>Math.max(...parts.map(p=>p.center[i]+p.size[i]/2)));
  result.parts.push(...parts);
  result.entities.push({id,class:'person',name:'Người',center:mid(min,max),size:sub(max,min),yaw,
    seatId:null,support:'unknown',headingEvidence:'unknown',evidence:'visible-region-depth',
    depth:d,observedJoints:obs.joints.filter(Boolean).length,approximate:true});
  return true;
}

function addPerson(result,obs,base,seat,frame,standing){
  const {camera,aspect,bounds}=frame,chair=seat?.chair;
  const floor=bounds.floorY,id=obs.id,color=wardrobe(obs.item);
  let h=standing?.height||frame.height;
  const seatY=chair?.seatY;
  if(chair){
    const nominal=[base[0],seatY+.45*h,base[2]];
    const seen=pointAtDepth(obs.head,projectVolumePoint(nominal,camera,aspect)[2],frame);
    h=clamp((seen[1]-seatY)/.45,h*.80,h*1.13);
  }
  const monitor=chair&&frame.monitors.get(chair.monitorId);
  const aim=chair?.facing||(monitor?sub(monitor.center,base):null);
  const hasPoseYaw=Number.isFinite(obs.item.viewpoint?.bodyYaw)&&Boolean(obs.joints[5]&&obs.joints[6]);
  const headingEvidence=chair?'workstation':hasPoseYaw?'pose':'unknown';
  const yaw=chair?(aim?Math.atan2(aim[0],aim[2]):chair.yaw||0):
    Math.atan2(camera.position[0]-base[0],camera.position[2]-base[2])+(hasPoseYaw?obs.item.viewpoint.bodyYaw:0)*Math.PI/180;
  const forward=[Math.sin(yaw),0,Math.cos(yaw)],left=[Math.cos(yaw),0,-Math.sin(yaw)];
  const at=(p,s,y,f)=>[p[0]+h*(left[0]*s+forward[0]*f),p[1]+h*y,p[2]+h*(left[2]*s+forward[2]*f)];
  const pelvis=[base[0],chair?seatY+.058*h:floor+.527*h,base[2]];
  const planeDepth=projectVolumePoint(pelvis,camera,aspect)[2];
  const joint=(i,nominal,limit)=>{
    if(!obs.joints[i])return nominal;
    const q=pointAtDepth(obs.joints[i],projectVolumePoint(nominal,camera,aspect)[2],frame);
    return offset(nominal,sub(q,nominal),limit*h);
  };
  const shoulderNominal=at(pelvis,0,.284,chair ? .028 : 0);
  const shoulders=[joint(5,at(shoulderNominal,.103,0,0),.085),joint(6,at(shoulderNominal,-.103,0,0),.085)];
  const collar=mid(shoulders[0],shoulders[1]);
  const nominalHead=at(collar,0,.115,.008);
  const faceOnRay=pointAtDepth(obs.head,projectVolumePoint(nominalHead,camera,aspect)[2],frame);
  const head=offset(nominalHead,sub(faceOnRay,nominalHead),.088*h);
  const parts=[];
  function solid(role,p,size,tint,evidence){
    parts.push({id:id+'-'+role,entityId:id,role,shape:'ellipsoid',center:p,size:mul(size,h),yaw,color:tint,
      evidence,inferred:evidence!=='image-joint'});
  }
  function limb(role,start,end,radius,tint,evidence){
    const r=radius*h;
    parts.push({id:id+'-'+role,entityId:id,role,shape:'limb',start,end,radius:r,center:mid(start,end),
      size:[r*2,length(sub(start,end)),r*2],yaw,color:tint,evidence,inferred:evidence!=='image-joint'});
  }
  const anchored=chair?'seat-constraint':standing.evidence;
  solid('pelvis',pelvis,[.215,.116,.159],color.pants,anchored);
  solid('torso',mid(at(pelvis,0,.03,.008),collar),[.239,.324,.157],color.shirt,
    obs.joints[5]&&obs.joints[6]?'image-joint':'anthropometric');
  limb('neck',at(collar,0,-.015,0),head,.036,color.skin,'anthropometric');
  const headEvidence=obs.joints.slice(0,5).some(Boolean)?'image-joint':'box-estimate';
  solid('head',head,[.124,.152,.127],color.skin,headEvidence);
  solid('hair',at(head,0,.037,headingEvidence==='unknown'?0:-.008),[.127,.083,.128],color.hair,'anthropometric');
  if(headingEvidence!=='unknown')solid('nose',at(head,0,-.004,.061),[.025,.032,.026],color.skin,'anthropometric');
  for(let side=0;side<2;side++){
    const sign=side===0?1:-1,sideName=side===0?'left':'right';
    const shoulder=shoulders[side],hip=at(pelvis,sign*.057,0,0);
    const arm=(i,parent,position,max)=>offset(parent,sub(joint(i,position,.24),parent),max*h);
    const elbow=arm(7+side,shoulder,at(shoulder,sign*.032,-.149,chair ? .045 : .015),.20);
    const wrist=arm(9+side,elbow,at(elbow,-sign*.025,chair ? .019 : -.124,chair ? .135 : .025),.176);
    const evidence=i=>obs.joints[i]?'image-joint':'anthropometric';
    limb(sideName+'-upper-arm',shoulder,elbow,.040,color.shirt,evidence(7+side));
    limb(sideName+'-forearm',elbow,wrist,.031,color.skin,evidence(9+side));
    solid(sideName+'-hand',wrist,[.056,.066,.052],color.skin,evidence(9+side));
    const kneeNominal=at(hip,sign*.011,chair ? -.013 : -.224,chair ? .215 : .014);
    const knee=joint(13+side,kneeNominal,chair ? .07 : .11);
    knee[1]=Math.max(floor+.11*h,knee[1]);
    const footNominal=chair?at(knee,0,0,.017):at([base[0],floor,base[2]],sign*.066,0,.006);
    footNominal[1]=floor+.043*h;
    const ankle=joint(15+side,footNominal,chair ? .055 : .13);
    ankle[1]=clamp(ankle[1],floor+.043*h,floor+(obs.joints[15+side]&&!chair ? .12 : .043)*h);
    const legEvidence=i=>obs.joints[i]?'image-joint':anchored;
    limb(sideName+'-thigh',hip,knee,.056,color.pants,legEvidence(13+side));
    limb(sideName+'-shin',knee,ankle,.039,color.pants,legEvidence(15+side));
    solid(sideName+'-shoe',at(ankle,0,-.014,.039),[.071,.058,.144],color.shoes,legEvidence(15+side));
  }
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
  for(const p of parts){
    for(let i=0;i<3;i++){
      const radius=p.shape==='limb'?p.radius:.5*(i===1?p.size[1]:
        Math.hypot(p.size[i]*Math.cos(yaw),p.size[2-i]*Math.sin(yaw)));
      low[i]=Math.min(low[i],(p.start?Math.min(p.start[i],p.end[i]):p.center[i])-radius);
      high[i]=Math.max(high[i],(p.end?Math.max(p.start[i],p.end[i]):p.center[i])+radius);
    }
  }
  const observedJoints=obs.joints.filter(Boolean).length;
  result.parts.push(...parts);
  result.entities.push({id,class:'person',name:obs.item.name||'Người',center:mid(low,high),size:sub(high,low),
    yaw,headingEvidence,seatId:chair?.id??null,deskId:chair?.deskId??null,monitorId:chair?.monitorId??null,
    support:chair?'seated':'standing',supportY:chair?seatY:floor,depth:planeDepth,observedJoints,
    evidence:chair?'projected-seat':standing.evidence,approximate:true});
}

export function buildVolumePeople({room,items=[],config={}}){
  const result={parts:[],entities:[],unplaced:[]};
  if(!room?.camera||!room.bounds||!(config.width>0&&config.height>0))return result;
  const objects=room.entities||[],camera=room.camera;
  const frame={camera,config,bounds:room.bounds,aspect:config.width/config.height,
    height:clamp(config.humanHeight||1.67,1.05,2.15),forward:unit(sub(camera.target,camera.position)),
    width:config.width,imageHeight:config.height,focalSpan:2*Math.tan(camera.horizontalFov*Math.PI/360),
    obstacles:objects.filter(o=>['chair','desk','dining table','couch','bed'].includes(o.class)&&o.size&&o.center),
    monitors:new Map(objects.map(o=>[o.id,o]))};
  const observations=items.map(o=>readObservation(o,config)).filter(Boolean);
  if(config.requireRegistration&&!config.registration){
    result.unplaced=observations.map(o=>({id:o.id,class:'person',reason:'unregistered-camera'}));
    return result;
  }
  const seats=assignSeats(observations,objects.filter(o=>o.class==='chair'),frame);
  for(const obs of observations){
    const seat=seats.get(obs.id);
    if(seat)addPerson(result,obs,seat.chair.seatCenter||seat.chair.center,seat,frame,null);
    else{
      let standing=standingBase(obs,frame);
      if(standing&&Number.isFinite(obs.item.foregroundDepth)){
        const d=projectVolumePoint(standing.base,camera,frame.aspect)[2],measured=obs.item.foregroundDepth;
        if(Math.abs(d-measured)>Math.max(.55,measured*.28))standing=null;
      }
      if(standing)addPerson(result,obs,standing.base,null,frame,standing);
      else if(!addVisiblePerson(result,obs,frame))result.unplaced.push({id:obs.id,class:'person',reason:'insufficient-support'});
    }
  }
  return result;
}
