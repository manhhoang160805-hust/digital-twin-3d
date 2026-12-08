// Coordinates on the image are fractions of its original width and height.
// Coordinates on the floor start at the near-left corner of a measured rectangle.
export function fitFloor(corners,width,depth){
  if(corners.length!==4||![width,depth].every(v=>Number.isFinite(v)&&v>0))return null;
  if(!corners.flat().every(v=>Number.isFinite(v)&&v>=0&&v<=1))return null;
  const turns=corners.map(([x,y],i)=>{
    const [u,v]=corners[(i+1)%4],[a,b]=corners[(i+2)%4];
    return (u-x)*(b-v)-(v-y)*(a-u);
  });
  if(!turns.every(t=>t<-.001))return null;
  const targets=[[0,0],[1,0],[1,1],[0,1]];
  const rows=corners.flatMap(([u,v],i)=>{
    const [x,z]=targets[i];
    return [[u,v,1,0,0,0,-x*u,-x*v,x],[0,0,0,u,v,1,-z*u,-z*v,z]];
  });
  for(let col=0;col<8;col++){
    let pivot=col;
    for(let i=col+1;i<8;i++)if(Math.abs(rows[i][col])>Math.abs(rows[pivot][col]))pivot=i;
    [rows[col],rows[pivot]]=[rows[pivot],rows[col]];
    const divisor=rows[col][col];
    if(Math.abs(divisor)<1e-9)return null;
    rows[col]=rows[col].map(v=>v/divisor);
    for(let i=0;i<8;i++){
      if(i===col)continue;
      const factor=rows[i][col];
      for(let j=col;j<=8;j++)rows[i][j]-=factor*rows[col][j];
    }
  }
  return {width,depth,h:rows.map(r=>r[8])};
}

export function projectFloor(model,u,v){
  const [a,b,c,d,e,f,g,h]=model.h,scale=g*u+h*v+1;
  if(!Number.isFinite(scale)||Math.abs(scale)<1e-8)return null;
  const x=(a*u+b*v+c)/scale,z=(d*u+e*v+f)/scale;
  if(!(x>=-1e-7&&x<=1.0000001&&z>=-1e-7&&z<=1.0000001))return null;
  return {x:x*model.width,z:z*model.depth};
}

// A held-out floor landmark has a surveyed position and an independently clicked pixel.
export function checkFloorLandmark(model,x,z,u,v,width,height){
  if(!model||![x,z,u,v,width,height].every(Number.isFinite)||width<=0||height<=0||
    x<0||x>model.width||z<0||z>model.depth||u<0||u>1||v<0||v>1)return null;
  const [a,b,c,d,e,f,g,h]=model.h,X=x/model.width,Z=z/model.depth;
  const A=a-X*g,B=b-X*h,D=d-Z*g,E=e-Z*h,det=A*E-B*D;
  if(Math.abs(det)<1e-10)return null;
  const expectedU=((X-c)*E-B*(Z-f))/det,expectedV=(A*(Z-f)-D*(X-c))/det;
  const observed=projectFloor(model,u,v);
  if(!observed)return null;
  return {x,z,u,v,expectedU,expectedV,width,height,
    errorM:Math.hypot(x-observed.x,z-observed.z),
    errorPx:Math.hypot((expectedU-u)*width,(expectedV-v)*height)};
}

function standingFeet(person,model,w,h){
  if(!model||person.poseHeld||person.missed||person.stale||person.predicting||person.proxy||person.posture?.support!=='standing')return [];
  const hits=[];
  for(const i of [15,16]){
    const k=person.keypoints?.[i];
    if(!k||!(k.score>=.55)||k.inferred||k.inFrame===false||!(k.y<h-5))continue;
    const p=projectFloor(model,k.x/w,k.y/h);
    if(!p)return [];
    hits.push({i,...p});
  }
  return hits;
}
function centerOfFeet(feet){
  return feet.length?{x:feet.reduce((n,p)=>n+p.x,0)/feet.length,z:feet.reduce((n,p)=>n+p.z,0)/feet.length}:null;
}
export function standingPosition(person,model,w,h){
  return centerOfFeet(standingFeet(person,model,w,h));
}

// Inverse homography columns are homogeneous image rays for a unit rectangle.
// Its two measured side lengths determine the common scale in camera metres.
export function floorCameraFrame(model,aspect,fov){
  if(!model||!(aspect>0&&Number.isFinite(aspect)&&fov>0&&fov<180))return null;
  const [a,b,c,d,e,f,g,h]=model.h;
  const tx=2*Math.tan(fov*Math.PI/360);
  const ray=(u,v,s)=>[(u-.5*s)*tx,(.5*s-v)*tx/aspect,-s];
  const side=ray(e-f*h,f*g-d,d*h-e*g);
  const far=ray(c*h-b,a-c*g,b*g-a*h);
  const origin=ray(b*f-c*e,c*d-a*f,a*e-b*d);
  const sx=Math.hypot(...side)/model.width,sz=Math.hypot(...far)/model.depth;
  const cosine=side.reduce((sum,v,i)=>sum+v*far[i],0)/(sx*sz*model.width*model.depth);
  // An incorrect FOV or non-rectangular selection can still fit all four 2D corners.
  if(!(sx>0&&sz>0&&Math.max(sx,sz)/Math.min(sx,sz)<=1.15&&Math.abs(cosine)<=.15))return null;
  const scale=-Math.sign(origin[2])*2/(sx+sz);
  if(![0,1].every(x=>[0,1].every(z=>scale*(origin[2]+x*side[2]+z*far[2])<-.05)))return null;
  return {origin:origin.map(v=>v*scale),xAxis:side.map(v=>v*scale/model.width),zAxis:far.map(v=>v*scale/model.depth)};
}

export function anchorStandingPerson(person,model,frame,cfg,pitch=0){
  const feet=standingFeet(person,model,cfg.width,cfg.height);
  const floor=person.floorPositionM=centerOfFeet(feet);
  person.floorAnchored=false;
  if(!floor||!frame||!feet.every(({i})=>person.points?.[i]?.world?.every(Number.isFinite)))return;
  const target=frame.origin.map((v,i)=>v+floor.x*frame.xAxis[i]+floor.z*frame.zAxis[i]);
  // Match the pitch correction and camera origin used by placeInRoom.
  const [x,y,z]=target,angle=person._pitchRectified?-pitch:0;
  target[1]=cfg.cameraHeight-(cfg.groundOffset||0)+y*Math.cos(angle)-z*Math.sin(angle);
  target[2]=y*Math.sin(angle)+z*Math.cos(angle);
  const delta=target.map((v,j)=>v-feet.reduce((sum,{i})=>sum+person.points[i].world[j],0)/feet.length);
  person.x+=delta[0];person.y+=delta[1];person.z+=delta[2];
  for(const point of new Set([...(person.points||[]),...(person.landmarks||[])])){
    if(point?.world)point.world=point.world.map((v,j)=>v+delta[j]);
  }
  person.depth=Math.max(.2,-person.z);
  person.floorAnchored=true;
}
