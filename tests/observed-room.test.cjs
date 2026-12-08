const test=require('node:test');
const assert=require('node:assert/strict');
const observed=import('../dist/observed-room.js');

test('room and foreground project onto the same pixel over different depths and camera tilts',async()=>{
  const {roomPoint}=await observed;
  for(const pitch of [-.25,0,.45]){
    const c={y:1.4,aspect:16/9,tanHalfFov:.61,cosPitch:Math.cos(pitch),sinPitch:Math.sin(pitch)};
    for(const [u,v] of [[.02,.92],[.5,.5],[.81,.27]])for(const d of [1.2,3.6]){
      const [x,y,z]=roomPoint(u,v,d,c);
      const dy=(y-c.y)*c.cosPitch-z*c.sinPitch,depth=-((y-c.y)*c.sinPitch+z*c.cosPitch);
      assert.ok(Math.abs(u-(.5+x/(2*depth*c.tanHalfFov)))<1e-6);
      assert.ok(Math.abs(v-(.5-dy*c.aspect/(2*depth*c.tanHalfFov)))<1e-6);
    }
  }
});

test('observed PLY excludes unsupported cells and respects the image selection',async()=>{
  const {observedPLY}=await observed;
  const surface={cells:[0,1],rgba:[80,90,100,255,0,0,0,0],
    positions:new Float32Array(24),uvs:[0,1,0,.5,.5,1,.5,.5,.5,1,.5,.5,1,1,1,.5]};
  const exportBox=box=>observedPLY([null,surface],box,{width:640,height:360});
  assert.match(exportBox(null),/element vertex 4\n/);
  assert.match(exportBox([0,0,320,180]),/element face 1\n/);
  assert.match(exportBox([321,0,319,360]),/element vertex 0\n/);
});
