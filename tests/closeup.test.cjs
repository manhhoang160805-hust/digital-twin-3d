const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../dist/cv-core.js');
const R=require('../dist/reconstruction.js');

function fixture(){
 const cfg={width:64,height:48,fov:60,humanHeight:1.7,cameraHeight:1.3};
 const data=new Int8Array(64*48).fill(-1);
 for(let y=8;y<25;y++)for(let x=22;x<43;x++)data[y*64+x]=0;
 for(let y=23;y<48;y++)for(let x=5;x<60;x++)data[y*64+x]=12;
 const k=Array.from({length:17},()=>({x:32,y:48,score:0}));
 for(const [i,x,y]of [[0,32,16],[1,28,13],[2,36,13],[3,22,16],[4,42,16]])k[i]={x,y,score:.95};
 const o=C.lift({class:'person',bbox:C.bboxFromPose(k),keypoints:k,has3D:false},cfg);
 return{cfg,mask:{width:64,height:48,data},o};
}

test('visible shirt survives missing shoulders and hips, without inventing lower-body joints',()=>{
 const {cfg,mask,o}=fixture();
 const m=R.humanMesh(o,{...cfg,bodyMask:mask});
 assert.deepEqual(m.visibleBox,[5,8,55,40]);assert.equal(m.silhouette,true);assert(m.torsoPixels>500);assert(m.vertices>500);
 assert(o.points.slice(11).every(p=>p.score===0));
 assert(m.positions.every(Number.isFinite));
 assert(m.indices.every(i=>i>=0&&i<m.vertices));
 const minZ=Math.min(...Array.from(m.positions).filter((_,i)=>i%3===2));
 const maxZ=Math.max(...Array.from(m.positions).filter((_,i)=>i%3===2));
 assert(maxZ-minZ>.02,'the mesh must have thickness');
});

test('every silhouette vertex projects inside the observed frame, including the cropped lower edge',()=>{
 const {cfg,mask,o}=fixture(),m=R.humanMesh(o,{...cfg,bodyMask:mask}),f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360));
 let reachesBottom=false;
 for(let i=0;i<m.positions.length;i+=3){
  const [x,y,z]=m.positions.subarray(i,i+3),d=-z,u=cfg.width/2+x*f/d,v=cfg.height/2+(cfg.cameraHeight-y)*f/d;
  assert(u>=-1e-4&&u<=cfg.width+1e-4);assert(v>=-1e-4&&v<=cfg.height+1e-4);
  if(v>cfg.height-1)reachesBottom=true;
 }
 assert(reachesBottom);
});

test('mask without torso evidence and merged neighbour components are rejected',()=>{
 const {cfg,mask,o}=fixture();
 assert.equal(R.visibleBodyMesh(o,mask,{...cfg,otherFaces:[{x:32,y:30}]}),null);
 const faceOnly={...mask,data:Int8Array.from(mask.data,v=>v===12?-1:v)};
 assert.equal(R.visibleBodyMesh(o,faceOnly,cfg),null);
});

test('face-only depth does not use assumed full body height',()=>{
 const {cfg,o}=fixture();
 const estimate=C.estimateDepth(o,cfg);
 assert(estimate.depth<2);assert.match(estimate.method,/đầu/);
});

test('two people crossing survive reversed detector order and a missing frame',()=>{
  const tracker=new C.Tracker('P',900);
  const person=x=>({class:'person',bbox:[x,0,40,80],score:.9});
  const step=(positions,time)=>tracker.update(positions.map(person),time,{smooth:1});
  step([0,60],0);
  step([15,45],100);
  step([],200);
  const tracks=step([15,45],300);
  assert.equal(tracks.find(t=>t.id==='P1').bbox[0],45);
  assert.equal(tracks.find(t=>t.id==='P2').bbox[0],15);
  tracker.expire(1300);
  assert.equal(tracker.tracks.length,0);
});
