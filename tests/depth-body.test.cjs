const test=require('node:test'),assert=require('node:assert/strict'),C=require('../dist/cv-core.js');
const cfg={width:640,height:480,fov:60,humanHeight:1.7,cameraHeight:1.3};
function body(kind='stand'){
 const k=Array.from({length:17},()=>({x:320,y:100,score:.95,local3D:{x:0,y:-.7,z:0}}));
 for(const [s,h,n,a,sign]of [[5,11,13,15,1],[6,12,14,16,-1]]){
  const seated=kind==='sit'||kind==='recline';
  const joints=[[sign*.2,-.5,kind==='recline'?.3:0],[sign*.12,0,0],[sign*.12,seated?.1:.45,seated?-.45:0],[sign*.12,seated?.55:.9,seated?-.45:0]];
  [s,h,n,a].forEach((index,j)=>{const [x,y,z]=joints[j];k[index]={x:320+x*180,y:210+y*180,score:.95,local3D:{x,y,z}}});
 }
 if(kind==='hidden')for(const i of [13,14,15,16])k[i].score=.1;
 return k;
}
test('3D knees distinguish sitting; reclined torso remains seated',()=>{
 assert.equal(C.posture(body()).support,'standing');assert.equal(C.posture(body('sit')).support,'sitting');
 const recline=C.posture(body('recline'));assert.equal(recline.support,'sitting');assert.equal(recline.trunk,'Ngả sau');assert(recline.tilt>25&&recline.tilt<35);
});
test('missing lower body never becomes sitting because of an overlapping chair',()=>{
 const k=body('hidden'),p={class:'person',bbox:[220,50,150,350],keypoints:k};assert.equal(C.posture(k).support,'unknown');assert.equal(C.posture(k).occluded,true);
 const occ=C.analyzeOcclusion(p,[{class:'chair',id:'O1',bbox:[200,220,190,180]}]);assert.equal(occ.overlapId,'O1');assert.equal(occ.hiddenJoints.length,4);assert.equal(C.posture(k).support,'unknown');
});
test('lifting preserves neural depth, full landmark list and visibility',()=>{
 const k=body('sit'),p={class:'person',has3D:true,keypoints:k,landmarks33:Array.from({length:33},(_,i)=>({...k[i%17]})),bbox:C.bboxFromPose(k)};
 const lifted=C.lift(p,cfg);assert.equal(lifted.landmarks.length,33);assert(Math.abs(lifted.points[15].world[2]-lifted.points[11].world[2])>.4);assert(lifted.landmarks.every(p=>p.world.every(Number.isFinite)));
});
test('tracker propagates 3D updates and never preserves confidence when a joint disappears',()=>{
 const t=new C.Tracker('P',1000),a=body(),p={class:'person',has3D:true,keypoints:a,landmarks33:[...a],bbox:C.bboxFromPose(a),score:.9};t.update([p],0,{still:true});const b=body('hidden');b[5].local3D.z=.4;t.update([{...p,keypoints:b,landmarks33:[...b]}],100,{smooth:.5});assert.equal(t.tracks[0].keypoints[15].score,.1);assert.equal(t.tracks[0].posture.support,'unknown');const z=t.tracks[0].landmarks33[5].local3D.z;assert(z>0&&z<.4,"First live update must smooth from the previous observation");
});
test('depth inverse order, degenerate rejection, color projection and valid export',()=>{
 assert.throws(()=>C.normalizeDepth(new Float32Array(9),3,3));assert.throws(()=>C.normalizeDepth([0,1],3,3));
 const map=C.normalizeDepth(Float32Array.from({length:100},(_,i)=>i),10,10),rgba=new Uint8ClampedArray(400).fill(128);assert(map.depths[90]<map.depths[10]);
 const cloud=C.buildCloud(map,rgba,10,10,cfg,10);assert.equal(cloud.count,100);assert(cloud.positions.every(Number.isFinite));assert(cloud.indices.every(i=>i<cloud.count));
 const text=C.cloudPLY(cloud);assert(text.includes('element vertex 100'));assert.equal(text.split('end_header\n')[1].split('\n').length,100);
 const cropped=C.cloudPLY(cloud,[0,0,320,240],cfg);assert(cropped.includes('element vertex 25'));
});
test('surface never bridges an abrupt depth discontinuity',()=>{
 const depths=Float32Array.from({length:16},(_,i)=>i%4<2?1:7),field={width:4,height:4,depths},rgba=new Uint8ClampedArray(64).fill(100),cloud=C.buildCloud(field,rgba,4,4,cfg,4);
 for(let i=0;i<cloud.indices.length;i+=3){const z=Array.from(cloud.indices.slice(i,i+3),i=>-cloud.positions[i*3+2]);assert.equal(Math.min(...z),Math.max(...z))}
});
test('overlapping arms do not suppress a different person box',()=>{
 const p={bbox:[0,0,500,400],keypoints:[{x:100,y:60,score:.9}]};
 assert(C.samePerson(p,{bbox:[40,10,200,390]}));
 assert(!C.samePerson(p,{bbox:[300,0,180,400]}));
});
test('portrait cloud stays within the same vertex budget as landscape',()=>{
 const field={width:100,height:200,depths:new Float32Array(20000).fill(2)},rgba=new Uint8ClampedArray(80000).fill(100);
 const cloud=C.buildCloud(field,rgba,100,200,cfg,112);assert(cloud.width<=112&&cloud.height<=112);assert(cloud.count<=112*112);
});
test('cross-model check rejects joints mixed from different people',()=>{
 const a=body(),b=body().map(p=>({...p,x:p.x+300}));assert.equal(C.poseAgreement(a,a),0);assert(C.poseAgreement(a,b)>.4);
 const missing=a.map(p=>({...p,score:.1}));assert.equal(C.poseAgreement(a,missing),Infinity);
});
test('camera-aligned 3D reprojects every joint onto its original pixel',()=>{
 const k=body('sit'),p={class:'person',has3D:true,keypoints:k,bbox:C.bboxFromPose(k)};const o=C.lift(p,cfg,.25),f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360));for(const a of o.points){assert(Math.abs(cfg.width/2+a.world[0]*f/-a.world[2]-a.x)<1e-8);assert(Math.abs(cfg.height/2-(a.world[1]-cfg.cameraHeight+.25)*f/-a.world[2]-a.y)<1e-8)}
});
test('cropped people do not require full-height depth or invent visible legs',()=>{
 const k=body();for(const i of [11,12,13,14,15,16]){k[i].y=600;k[i].inFrame=false}const p={class:'person',keypoints:k,bbox:[200,50,180,430]};assert(C.estimateDepth(p,cfg).method.includes('vai'));assert.equal(C.posture(k).support,'unknown');const o=C.lift(p,cfg);assert.equal(o.points[15].inFrame,false);
});
test('camera clipping retains visible part of a crossing limb, rejects outside limbs',()=>{
 const a=[0,1.3,-2],b=[0,-5,-2],line=C.clipCameraBone(a,b,cfg);assert(line);assert.deepEqual(line[0],a);assert(line[1][1]>0);assert.equal(C.clipCameraBone([20,1,-2],[30,1,-2],cfg),null);const poly=C.clipCameraPolygon([[-5,1.3,-2],[5,1.3,-2],[0,-5,-2]],cfg);assert(poly.length>=3);assert(poly.every(p=>Math.abs(p[0])<=-p[2]*Math.tan(Math.PI/6)+1e-8));
});
