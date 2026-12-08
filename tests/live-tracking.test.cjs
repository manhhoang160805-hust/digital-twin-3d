const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../dist/cv-core.js');
const {CameraDriftDetector,TwinStateStore}=require('../dist/twin-store.js');
const R=require('../dist/reconstruction.js');

test('an unchanged decoded frame retains its application timestamp',()=>{
  const {SourceFrameClock}=require('../dist/twin-store.js');
  const clock=new SourceFrameClock();
  const first=clock.sample(0,10,0);
  assert.strictEqual(clock.sample(0,600,0),first);
  assert.deepEqual(first,{sourceFrame:0,observedAtMs:10,mediaTimeS:0});
  assert.deepEqual(clock.sample(1,650,.04),{sourceFrame:1,observedAtMs:650,mediaTimeS:.04});
});

test('short timing windows retain their tail and quiet-track jumps remain visible',()=>{
  const profiler=new TwinStateStore().profiler;
  profiler.pushLatency({e2eMs:10});
  profiler.pushLatency({e2eMs:300});
  for(const x of [0,.2])profiler.recordFramePeople([{id:'P1',x,y:0,z:-2,h:1.7,viewpoint:{motionState:'Tĩnh / ổn định'}}]);
  const summary=profiler.summary();
  assert.equal(summary.e2e.p95,300);
  assert.deepEqual(summary.staticDisplacement,{unit:'0.001 scene-unit',samples:1,rms:200,stepsAtLeast120:1});
});

test('replay records a genuinely empty room and distinguishes unavailable observations',()=>{
  const twin=new TwinStateStore(),graph={nodes:[],edges:[]};
  const visible={id:'P1',class:'person',x:0,y:0,z:-2,h:1.7,posture:{support:'standing'}};
  const frame=(t,items,available=true)=>twin.updateFrame(items,graph,t,{live:true,
    observation:{sourceFrame:t,occupancyAvailable:available}});
  frame(100,[visible]);frame(260,[]);frame(270,[]);
  assert.deepEqual(twin.history.map(f=>f.items.length),[1,0]);
  assert.equal(twin.toDittoJSON().features.occupancy.properties.observedPeopleCount,0);
  frame(5000,[],false);
  assert.equal(twin.toDittoJSON().features.occupancy.properties.observedPeopleCount,null);
  assert.ok(!twin.events.some(e=>e.message.includes('rời khỏi')));
  frame(32000,[]);
  assert.deepEqual(twin.history.map(f=>f.t),[32000]);
});

test('box-only people are counted without inferred activity, posture or floor metres',()=>{
  const cfg={width:640,height:480,humanHeight:1.7,cameraHeight:1.3,fov:60};
  const box={id:'O1',class:'person',x:0,y:0,z:-2,h:1.7,w:.55,d:.35,bbox:[200,120,120,160]};
  const desk={...box,id:'M1',class:'desk',z:-1.9};
  for(const seated of [true,false]){
    const person=R.proxySkeleton(box,cfg,seated);
    const graph=C.buildSceneGraph([person,desk]);
    assert.equal(person.posture.support,'unknown');
    assert.ok(!graph.edges.some(e=>e.from===person.id));
    const twin=new TwinStateStore();
    twin.updateFrame([person,desk],graph,200,{live:true});
    const state=twin.toDittoJSON();
    const occupancy=state.features.occupancy.properties;
    assert.deepEqual([occupancy.observedPeopleCount,occupancy.seatedCount,occupancy.standingCount],[1,0,0]);
    const k=state.children['person:O1'].features.kinematics.properties;
    assert.deepEqual([k.floorPositionM,k.status,k.headYaw],[null,'box-only',null]);
  }
});

function detection(id,x,score=.9){
  return {class:'person',track_id:id,score,bbox:[x,10,40,70]};
}

test('two overlapping server IDs survive fusion, deduplication and a crossing',()=>{
  const track=new C.Tracker('P',1000);
  const observations=[detection(0,10),detection(7,16)];
  const tile={class:'person',score:.55,tile:true,bbox:[11,10,40,70]};
  const fused=C.wbf([...observations,tile]);
  assert.deepEqual(C.dedupePeople(fused).map(p=>p.track_id),[0,7]);
  assert.equal(C.samePerson(fused[0],fused[1]),false);
  track.update(fused,0,{still:true});
  const ids=new Map(track.tracks.map(p=>[p.track_id,p.id]));
  track.update([detection(7,0),detection(0,32)],125,{smooth:1});
  for(const p of track.tracks){
    assert.equal(p.id,ids.get(p.track_id));
    assert.equal(p.bbox[0],p.track_id===0?32:0);
  }
});

test('an anonymous tile can refine a box without losing its server ID',()=>{
  const tile={class:'person',score:.95,tile:true,bbox:[10,10,40,70]};
  const [merged]=C.wbf([tile,detection(4,11)]);
  assert.equal(merged.track_id,4);
  assert.equal(merged.tile,false);
});

function scene(pixel){
  const rgba=new Uint8ClampedArray(24*18*4);
  for(let y=0;y<18;y++)for(let x=0;x<24;x++){
    const k=(y*24+x)*4;
    rgba.set([...pixel(x,y),255],k);
  }
  return rgba;
}

test('room lock tolerates exposure changes and detects a persistent spatial change',()=>{
  const detector=new CameraDriftDetector();
  const wall=x=>x<12?50:160;
  const ref=scene(x=>[wall(x),wall(x),wall(x)]);
  const lit=scene(x=>[wall(x)+45,wall(x)+30,wall(x)+15]);
  const moved=scene(x=>[wall(23-x),wall(23-x),wall(23-x)]);
  detector.lockReference(ref,24,18);
  for(let i=0;i<3;i++)assert.equal(detector.evaluate(lit,24,18).recalibrate,false);
  assert.equal(detector.evaluate(moved,24,18).recalibrate,false);
  assert.equal(detector.evaluate(moved,24,18).recalibrate,true);
});

test('refreshes do not multiply inference samples or fabricate displayed-frame latency',()=>{
  const twin=new TwinStateStore();
  twin.profiler.pushLatency({poseMs:18});
  for(let t=100;t<=500;t+=50)twin.updateFrame([],{nodes:[],edges:[]},t,{live:true,poseMs:18,poseRate:10});
  assert.equal(twin.profiler.summary().pose.n,1);
  assert.equal(twin.profiler.summary().e2e.n,0);
  twin.profiler.pushLatency({e2eMs:34});
  assert.equal(twin.profiler.summary().e2e.p95,34);
  assert.equal(twin.profiler.summary().idConsistencyPct,null);
});

test('a single pose consumes only one of two overlapping detector tracks',()=>{
  const pose={class:'person',bbox:[15,10,40,70]};
  const boxes=[detection(3,11),detection(8,19)];
  for(const ordered of [boxes,[...boxes].reverse()]){
    const {matches,extra}=C.associatePersonDetections([pose],ordered);
    assert.equal(matches.size,1);
    assert.equal(extra.length,1);
    assert.notEqual(matches.get(pose).track_id,extra[0].track_id);
  }
  const {matches}=C.associatePersonDetections([pose,{...pose,missed:true}],boxes.slice(0,1));
  assert.equal(matches.size,1);assert.ok(matches.has(pose));
});

