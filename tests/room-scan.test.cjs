const test=require('node:test');
const assert=require('node:assert/strict');
const modulePromise=import('../dist/room-scan.js');
const W=640,H=360;
const box=(c,x,y,w,h,s=.8)=>({class:c,bbox:[x,y,w,h],score:s});
const identity={a:1,b:0,dx:0,dy:0};

test('only a registered distinct exposure confirms furniture; each instance can vote once',async()=>{
  const {fuseRoomDetections}=await modulePromise;
  const seat=box('chair',150,160,42,68,.39);
  const desk=box('desk',245,130,90,61,.73);
  const other=box('chair',240,145,44,70,.48);
  const frames=[
    {detections:[seat,desk,box('tv',310,108,58,35,.38)]},
    {registration:{...identity,dx:10/W},detections:[{...seat,bbox:[160,160,42,68]},box('chair',250,145,44,70,.51)]},
    {registration:identity,detections:[other]},
    {registration:null,detections:[box('tv',310,108,58,35,.98)]}
  ];
  const {objects,detectorFrames}=fuseRoomDetections(frames,W,H);
  assert.equal(detectorFrames,3);
  assert.deepEqual(objects.map(o=>[o.class,o.scanHits]),[['desk',1],['chair',2],['chair',2]]);
  assert.deepEqual(objects[2].bbox,other.bbox);
});

test('a transient person never becomes fixed geometry and cannot supply the depth for an occluded object',async()=>{
  const {fuseRoomDetections}=await modulePromise;
  const occupant=box('person',150,100,70,190);
  const hidden=box('chair',150,150,48,60);
  const frames=[{detections:[occupant]},
    {registration:identity,detections:[hidden,box('person',330,91,65,200)]},
    {registration:identity,detections:[hidden]}];
  const {people,objects}=fuseRoomDetections(frames,W,H);
  assert.deepEqual(people,[occupant]);assert.deepEqual(objects,[]);
});

test('paused video keeps its single-frame observations and missing detector results are distinct from an empty scene',async()=>{
  const {fuseRoomDetections}=await modulePromise;
  const d=box('chair',130,150,51,91,.36);
  assert.equal(fuseRoomDetections([{detections:[d]}],W,H).objects[0].scanHits,1);
  assert.equal(fuseRoomDetections([{}],W,H).detectorFrames,0);
});

test('webcam close-up waits for a view with floor or an identifiable support',async()=>{
  const {foregroundFillsRoom}=await modulePromise;
  const person=box('person',90,5,490,355);
  const semantic={labels:['wall','floor'],map:new Uint8Array(100)};
  assert.equal(foregroundFillsRoom([person],[],W,H,semantic),true);
  semantic.map.fill(1,90);
  assert.equal(foregroundFillsRoom([person],[],W,H,semantic),false);
  assert.equal(foregroundFillsRoom([person],[box('desk',4,200,360,60)],W,H),false);
  assert.equal(foregroundFillsRoom([box('person',200,170,50,100)],[],W,H),false);
});

test('a head and shoulders occupying the central third cannot lock a wall-only view',async()=>{
  const {foregroundFillsRoom}=await modulePromise;
  const semantic={labels:['person','wall','floor'],map:new Uint8Array(100).fill(1)};
  semantic.map.fill(0,68);
  assert.equal(foregroundFillsRoom([box('person',130,133,365,225)],[],W,H,semantic),true);
  const empty={...semantic,map:new Uint8Array(100).fill(1)};
  assert.equal(foregroundFillsRoom([],[],W,H,empty),true);
  empty.map.fill(2,65);
  assert.equal(foregroundFillsRoom([],[],W,H,empty),false);
});

test('repeated input frames cannot increase support for an object',async()=>{
  const {fuseRoomDetections}=await modulePromise;
  const d=box('chair',150,160,42,68,.8),sample={detections:[d],frame:{sourceFrame:31}};
  const fused=fuseRoomDetections([sample,{...sample,registration:identity}],W,H);
  assert.equal(fused.detectorFrames,1);
  assert.equal(fused.objects[0].scanHits,1);
});
