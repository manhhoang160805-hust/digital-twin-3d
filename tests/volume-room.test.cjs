const test=require('node:test');
const assert=require('node:assert/strict');
const layout=require('../dist/samples/clip-2-layout.json');
const config={width:640,height:360,humanHeight:1.67};
const roomModule=import('../dist/volume-room.js');

test('registered screens have separate backs, fronts and bases resting on desks',async()=>{
  const {buildVolumeRoom}=await roomModule;
  const {checkVolumeLayout}=await import('../dist/volume-state.js');
  const room=buildVolumeRoom({manifest:{volumeLayout:layout},config});
  assert.equal(room.source,'registered-layout');
  assert.equal(room.metric,false);
  const screens=room.entities.filter(e=>e.class==='monitor');
  assert.equal(screens.length,18);
  for(const screen of screens){
    const desk=room.entities.find(e=>e.id===screen.deskId);
    const parts=room.parts.filter(p=>p.entityId===screen.id);
    const base=parts.find(p=>p.role==='base');
    assert.ok(Math.abs(base.center[1]-base.size[1]/2-desk.topY)<1e-8);
    assert.ok(parts.find(p=>p.role==='back-case').center[2]>parts.find(p=>p.role==='display').center[2]);
  }
  const chairs=room.entities.filter(e=>e.class==='chair');
  assert.equal(new Set(chairs.map(e=>e.seatCenter.join(','))).size,18);
  const fit=checkVolumeLayout(room,layout,{width:1,height:1,depths:[1]});
  assert.equal(fit.endpointCount,34);
  assert.ok(fit.reprojectionRmsPx<1);
  assert.equal(fit.depthOrderCompared,0);
});

test('unregistered footage places its own objects and rests furniture on a shifted floor',async()=>{
  const {buildVolumeRoom}=await roomModule;
  const room=buildVolumeRoom({config,field:{width:2,height:2,depths:[2,2,2,2]},
    cloud:{roomShell:{bounds:{floorY:-.6}}},objects:[
      {id:'office-screen',class:'tv',bbox:[155,128,92,55]},
      {id:'office-chair',class:'chair',bbox:[248,164,56,77]}]});
  assert.equal(room.source,'relative-depth');
  assert.equal(room.entities.filter(e=>e.class==='monitor').length,1);
  assert.ok(room.entities.some(e=>e.id==='office-chair'));
  assert.ok(room.entities.every(e=>!/^screen-[A-D]/.test(e.id)));
  const legs=room.parts.filter(p=>p.role==='leg');
  assert.equal(legs.length,8);
  assert.ok(legs.every(p=>Math.abs(p.center[1]-p.size[1]/2+.6)<1e-8));
});

test('chair backrests point away from their screen and the image box contains rotated corners',async()=>{
  const {buildVolumeRoom,projectVolumePoint}=await roomModule;
  const {volumePartMesh}=await import('../dist/volume-render.js');
  const room=buildVolumeRoom({manifest:{volumeLayout:layout},config});
  const chairs=room.entities.filter(o=>o.class==='chair');
  assert.ok(chairs.some(o=>Math.abs(o.yaw)>.3));
  for(const chair of chairs){
    const parts=room.parts.filter(p=>p.entityId===chair.id);
    const back=parts.find(p=>p.role==='backrest'),seat=parts.find(p=>p.role==='seat');
    const dx=seat.center[0]-back.center[0],dz=seat.center[2]-back.center[2];
    assert.ok(Math.abs(dx/Math.hypot(dx,dz)-chair.facing[0])<1e-8);
    assert.ok(Math.abs(dz/Math.hypot(dx,dz)-chair.facing[2])<1e-8);
    for(const p of parts){
      assert.equal(p.yaw,chair.yaw);
      for(const point of volumePartMesh(p).vertices){
        const [u,v,d]=projectVolumePoint(point,room.camera,config.width/config.height);
        if(d<=0||u<0||u>1||v<0||v>1)continue;
        const [x,y,w,h]=chair.bbox;
        assert.ok(u*config.width>=x-1e-7&&u*config.width<=x+w+1e-7);
        assert.ok(v*config.height>=y-1e-7&&v*config.height<=y+h+1e-7);
      }
    }
  }
});

test('exported solids have two opposing triangle edges on every mesh edge',async()=>{
  const {volumePartMesh}=await import('../dist/volume-render.js');
  const box={center:[.3,.5,-2],size:[.25,.8,.6],yaw:.37};
  for(const part of [box,{...box,shape:'ellipsoid'},{start:[0,1,0],end:[.25,.4,-.16],radius:.12}]){
    const {vertices,faces}=volumePartMesh(part),edges=new Map();
    assert.ok(vertices.flat().every(Number.isFinite));
    for(const triangle of faces){
      assert.equal(new Set(triangle).size,3);
      for(let i=0;i<3;i++){
        const a=triangle[i],b=triangle[(i+1)%3],key=Math.min(a,b)+'/'+Math.max(a,b);
        const e=edges.get(key)||{count:0,direction:0};
        e.count++;e.direction+=a<b?1:-1;edges.set(key,e);
      }
    }
    for(const e of edges.values())assert.deepEqual(e,{count:2,direction:0});
  }
});

test('thin wall fixtures, wall displays and portable computers use independent depth evidence',async()=>{
  const {buildVolumeRoom}=await roomModule;
  const field={width:32,height:18,depths:new Float32Array(32*18).fill(4)};
  const semantic={width:32,height:18,labels:['wall','desk'],map:new Uint8Array(32*18)};
  for(let y=9;y<18;y++)for(let x=0;x<32;x++)semantic.map[y*32+x]=1;
  const laptop=[355,205,91,64],objects=[
    {id:'tv',class:'tv',bbox:[18,21,120,61]},
    {id:'picture',class:'painting',bbox:[190,20,130,90]},
    {id:'laptop',class:'laptop',bbox:laptop},
    {id:'table',class:'dining table',bbox:[300,185,181,125]}];
  const room=buildVolumeRoom({config,field,semantic,objects});
  const tv=room.entities.find(o=>o.id==='tv'),pc=room.entities.find(o=>o.id==='laptop');
  assert.equal(tv.mount,'wall');assert.equal(tv.deskId,undefined);
  assert.equal(room.entities.filter(o=>o.class==='desk').length,1);
  assert.ok(room.entities.find(o=>o.id==='picture').size[2]<.05);
  assert.equal(pc.class,'laptop');assert.deepEqual(pc.observation.bbox,laptop);
  assert.ok(room.parts.some(p=>p.entityId==='laptop'&&p.role==='keyboard-base'));
});

test('a segmented object samples its outline rather than the occluder at its box centre',async()=>{
  const {buildVolumeRoom}=await roomModule;
  const depths=new Float32Array(64*36).fill(6);
  for(let y=10;y<21;y++)for(let x=10;x<14;x++)depths[y*64+x]=2;
  const object={id:'chair',class:'chair',bbox:[100,100,200,100],
    polygon:[[100,100],[140,100],[140,200],[100,200]]};
  const room=buildVolumeRoom({field:{width:64,height:36,depths},config,objects:[object]});
  const chair=room.entities.find(o=>o.id==='chair');
  assert.equal(chair.observation.depth,2);assert.equal(chair.observation.depthSource,'segmentation');
  assert.deepEqual(chair.observation.bbox,object.bbox);
});

test('a second tabletop needs matching material, a coherent depth patch, and a scene-local table seed',async()=>{
  const {buildVolumeRoom}=await roomModule,w=160,h=90;
  const image={width:w,height:h,data:new Uint8ClampedArray(w*h*4).fill(220)};
  const semantic={width:w,height:h,labels:['background','table'],map:new Uint8Array(w*h)};
  const field={width:w,height:h,depths:new Float32Array(w*h).fill(3)};
  for(let y=72;y<77;y++)for(const left of [12,73])for(let x=left;x<left+25;x++){
    image.data.set([155,99,55,255],(y*w+x)*4);
    if(left===12)semantic.map[y*w+x]=1;
  }
  const room=buildVolumeRoom({config:{...config,width:w,height:h,cameraHeight:1.35},field,
    semantic,imageData:image,objects:[{id:'table',class:'desk',bbox:[12,72,25,5],semanticLabel:'table'}]});
  assert.equal(room.entities.filter(o=>o.class==='desk').length,2);
  const patch=room.entities.find(o=>o.observation?.depthSource==='surface-patch');
  assert.ok(Math.abs(patch.observation.bbox[0]-73)<1);
  assert.equal(patch.observation.depth,3);
  semantic.map.fill(0);
  const withoutSeed=buildVolumeRoom({config,field,semantic,imageData:image});
  assert.ok(withoutSeed.entities.every(o=>o.class!=='desk'));
});
