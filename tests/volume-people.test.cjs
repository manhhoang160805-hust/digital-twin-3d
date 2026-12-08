const test=require('node:test');
const assert=require('node:assert/strict');

const modules=Promise.all([import('../dist/volume-room.js'),import('../dist/volume-people.js')]);
const config={width:640,height:360,humanHeight:1.68};
const camera={position:[0,1.85,4],target:[0,1.12,-1],up:[0,1,0],horizontalFov:58};
const chair=(id,x,z)=>({id,class:'chair',center:[x,.46,z],size:[.46,.92,.46],seatY:.45,
  yaw:0,deskId:'desk',monitorId:'monitor-'+id});
const seats=[chair('C1',-.9,0),chair('C2',.9,0)];
const room={camera,bounds:{leftX:-3,rightX:3,floorY:0,ceilY:3,backZ:-3,frontZ:3.5},
  entities:[...seats,...seats.map(s=>({id:s.monitorId,class:'monitor',center:[s.center[0],1.05,.8]}))]};

async function fixture(){
  const [{projectVolumePoint},{buildVolumePeople}]=await modules;
  const pixel=p=>{
    const [u,v]=projectVolumePoint(p,camera,config.width/config.height);
    return {x:u*config.width,y:v*config.height,score:.95};
  };
  const seatObs=(id,seat)=>{
    const head=pixel([seat.center[0],seat.seatY+.45*config.humanHeight,seat.center[2]]);
    const keypoints=Array(17).fill(null);keypoints[0]=head;
    return {id,class:'person',bbox:[head.x-20,head.y-9,40,52],keypoints};
  };
  return {pixel,build:(items,override={})=>buildVolumePeople({room,items,config:{...config,...override}}),seatObs};
}

test('occluded students occupy distinct chairs, touch their seat tops, and face the workstation',async()=>{
  const {build,seatObs}=await fixture();
  const tracks=seats.map((c,i)=>seatObs('P'+i,c));
  const {entities,parts,unplaced}=build(tracks.reverse());
  assert.equal(unplaced.length,0);
  assert.deepEqual(entities.map(e=>e.seatId),['C2','C1']);
  for(const p of entities){
    assert.equal(p.observedJoints,1);
    assert.equal(p.support,'seated');
    const own=parts.filter(s=>s.entityId===p.id);
    const hips=own.find(s=>s.role==='pelvis');
    assert.ok(Math.abs(hips.center[1]-hips.size[1]/2-p.supportY)<1e-6);
    for(const side of ['left','right']){
      const thigh=own.find(s=>s.role===side+'-thigh'),shoe=own.find(s=>s.role===side+'-shoe');
      assert.equal(thigh.evidence,'seat-constraint');
      assert.ok(thigh.end[2]>thigh.start[2]+.2);
      assert.ok(Math.abs(shoe.center[1]-shoe.size[1]/2)<1e-6);
    }
  }
});

test('live ankle observations place a standing person on the floor, independently of nearby furniture',async()=>{
  const {build,pixel}=await fixture(),k=Array(17).fill(null);
  const worldX=-.12,worldZ=-.35,h=1.72;
  for(const [i,x,y] of [[0,0,h*.92],[5,.18,h*.80],[6,-.18,h*.80],
    [11,.10,h*.52],[12,-.10,h*.52],[13,.1,h*.27],[14,-.1,h*.27],[15,.13,0],[16,-.13,0]])
    k[i]=pixel([worldX+x,y,worldZ]);
  const obs={id:8,class:'person',keypoints:k,posture:{support:'standing',supportSource:'joints'},
    bbox:[k[0].x-38,k[0].y-12,76,k[15].y-k[0].y+12]};
  const {entities:[person],parts}=build([obs]);
  assert.equal(person.id,8);assert.equal(person.seatId,null);
  assert.equal(person.evidence,'ankle-floor');
  for(const p of parts)assert.ok(p.center.every(Number.isFinite)&&p.size.every(v=>v>0));
  assert.equal(parts.find(p=>p.role==='left-thigh').evidence,'image-joint');
});

test('registration maps a current exposure back into the seat reference and inferred proxy joints stay excluded',async()=>{
  const {build,seatObs}=await fixture(),p=seatObs('P4',seats[0]);
  const {dx,dy}={dx:.17,dy:.08};
  const shifted={...p,bbox:[p.bbox[0]+dx*640,p.bbox[1]+dy*360,...p.bbox.slice(2)],
    proxy:true,keypoints:p.keypoints.map(k=>k&&({...k,inferred:true}))};
  const {entities:[person]}=build([shifted],{registration:{a:1,b:0,dx,dy}});
  assert.equal(person.seatId,'C1');
  assert.equal(person.observedJoints,0);
});

test('ambiguous fragments and expired identities never create an unsupported body',async()=>{
  const {build,seatObs}=await fixture(),p=seatObs('old',seats[0]);
  const ambiguous={id:'face',class:'person',bbox:[1,8,24,29],proxy:true};
  const result=build([{...p,stale:true},{...p,predicting:true},ambiguous]);
  assert.deepEqual(result.parts,[]);assert.deepEqual(result.entities,[]);
  assert.deepEqual(result.unplaced.map(p=>p.id),['face']);
});

test('a cropped foreground head cannot occupy a distant chair behind it',async()=>{
  const {build,seatObs}=await fixture(),p=seatObs('close',seats[0]);
  const head=p.keypoints[0],top=head.y-30;
  p.bbox=[head.x-85,top,170,360-top];
  p.polygon=[[head.x-62,top+14],[head.x,top],[head.x+62,top+14],
    [head.x+85,360],[head.x-85,360]];
  const result=build([p]);
  assert.equal(result.entities.length,0);
  assert.deepEqual(result.unplaced.map(o=>o.id),['close']);
});

test('a registered room keeps a detected person unplaced when camera alignment fails',async()=>{
  const {build,seatObs}=await fixture(),o=seatObs('P1',seats[0]);
  const result=build([o],{requireRegistration:true,registration:null});
  assert.equal(result.parts.length,0);
  assert.equal(result.unplaced[0].reason,'unregistered-camera');
});
