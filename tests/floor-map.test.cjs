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
