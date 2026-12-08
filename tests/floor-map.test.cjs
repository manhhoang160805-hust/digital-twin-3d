const test=require('node:test');
const assert=require('node:assert/strict');
const api=import('../dist/floor-map.js');

// Pinhole with a pitched camera, 2 m across, 3 m from the first row to the back.
function image(x,z){
  const d=3+z,angle=.28;
  const axial=d*Math.cos(angle)+1.4*Math.sin(angle);
  return [.5+.8*(x-1)/axial,.5+1.1*(1.4*Math.cos(angle)-d*Math.sin(angle))/axial];
}
const corners=[[0,0],[2,0],[2,3],[0,3]].map(([x,z])=>image(x,z));
test('held-out landmarks report errors in original pixels and surveyed metres',async()=>{
  const {fitFloor,checkFloorLandmark}=await api,model=fitFloor(corners,2,3);
  for(const z of [.3,1.2,2.6]){
    const [u,v]=image(.75,z),[u2,v2]=image(.95,z);
    const exact=checkFloorLandmark(model,.75,z,u,v,1280,720);
    assert.ok(exact.errorM<1e-8&&exact.errorPx<1e-8);
    const offset=checkFloorLandmark(model,.75,z,u2,v2,1280,720);
    assert.ok(Math.abs(offset.errorM-.2)<1e-8);
    assert.ok(Math.abs(offset.errorPx-Math.hypot(1280*(u-u2),720*(v-v2)))<1e-8);
  }
  assert.equal(checkFloorLandmark(model,3,1,.5,.5,1280,720),null);
  assert.equal(checkFloorLandmark(model,1,1,0,0,1280,720),null);
});
test('recovers independent interior floor points and preserves row order under perspective',async()=>{
  const {fitFloor,projectFloor}=await api,model=fitFloor(corners,2,3);
  for(const x of [.2,.8,1.5])for(const z of [.15,1.5,2.9]){
    const result=projectFloor(model,...image(x,z));
    assert.ok(Math.hypot(result.x-x,result.z-z)<1e-7);
  }
  assert.equal(projectFloor(model,...image(1,4)),null);
  assert.equal(fitFloor([corners[0],corners[2],corners[1],corners[3]],2,3),null);
  assert.equal(fitFloor(corners.map(()=>corners[0]),2,3),null);
});
test('reports foot position only for observed standing tracks with visible ankles',async()=>{
  const {fitFloor,standingPosition}=await api,model=fitFloor(corners,2,3);
  const [u,v]=image(.5,1.8);
  const p={posture:{support:'standing'},keypoints:[]};
  p.keypoints[15]={x:u*640,y:v*480,score:.9};
  assert.ok(Math.abs(standingPosition(p,model,640,480).z-1.8)<1e-7);
  for(const change of [{predicting:true},{stale:true},{proxy:true},{posture:{support:'sitting'}},{keypoints:[]}]){
    assert.equal(standingPosition({...p,...change},model,640,480),null);
  }
});

test('six measured floor anchors carry the body and 33-point landmarks together',async()=>{
  const {fitFloor,floorCameraFrame,anchorStandingPerson}=await api;
  const cfg={width:800,height:600,fov:64,cameraHeight:1.45,groundOffset:.07};
  const focal=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360));
  const yaw=.24, tilt=.29;
  function camera(x,z){
    const lateral=-1+x*Math.cos(yaw)+z*Math.sin(yaw);
    const forward=3-x*Math.sin(yaw)+z*Math.cos(yaw);
    return [lateral,-1.45*Math.cos(tilt)+forward*Math.sin(tilt),
      -forward*Math.cos(tilt)-1.45*Math.sin(tilt)];
  }
  const uv=([x,y,z])=>[.5+x*focal/(-z*cfg.width),.5-y*focal/(-z*cfg.height)];
  const model=fitFloor([[0,0],[2,0],[2,3],[0,3]].map(([x,z])=>uv(camera(x,z))),2,3);
  const frame=floorCameraFrame(model,4/3,64);assert.ok(frame);
  for(const x of [.3,1.6])for(const z of [.3,1.4,2.7]){
    const ankle={world:[.1,.1,-2]},head={world:[.2,1.8,-2.1]};
    const person={x:.1,y:.1,z:-2,posture:{support:'standing'},points:[],keypoints:[],landmarks:[head,ankle]};
    const expected=camera(x,z),[u,v]=uv(expected);
    person.points[15]=ankle;person.keypoints[15]={x:u*800,y:v*600,score:.99};
    anchorStandingPerson(person,model,frame,cfg);
    assert.ok(person.floorAnchored);
    assert.ok(Math.hypot(person.floorPositionM.x-x,person.floorPositionM.z-z)<1e-8);
    expected[1]+=cfg.cameraHeight-cfg.groundOffset;
    assert.ok(Math.hypot(...ankle.world.map((v,i)=>v-expected[i]))<1e-8);
    assert.ok(Math.abs(head.world[1]-ankle.world[1]-1.7)<1e-8);
    person.missed=true;
    const before=[...head.world];
    anchorStandingPerson(person,model,frame,cfg);
    assert.equal(person.floorPositionM,null);assert.equal(person.floorAnchored,false);
    assert.deepEqual(head.world,before);
  }
  assert.equal(floorCameraFrame({...model,width:8},4/3,64),null);
});
