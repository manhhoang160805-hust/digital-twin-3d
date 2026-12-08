const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../dist/cv-core.js');

test('visible floor recovers pitch and a scale conditioned on the camera-height prior',async()=>{
  const {fitVisibleFloor}=await import('../dist/volume-depth.js');
  const width=128,height=80,pitch=.45,scale=1.8,cameraHeight=1.55;
  const depths=new Float32Array(width*height),map=new Uint8Array(width*height);
  const tanV=Math.tan(Math.PI/6)*height/width;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const k=y*width+x,r=(1-2*y/height)*tanV;
    depths[k]=cameraHeight/scale/(Math.sin(pitch)-r*Math.cos(pitch));
    if(y>=height/3&&x>width/4)map[k]=1;
  }
  const cfg={width,height,fov:60,cameraHeight};
  const s={width,height,map,labels:['wall','floor']},fit=fitVisibleFloor({width,height,depths},s,cfg);
  assert.ok(Math.abs(fit.pitch-pitch)<.015&&Math.abs(fit.scale-scale)<.04);
  map.fill(0);assert.equal(fitVisibleFloor({width,height,depths},s,cfg),null);
});

test('per-exposure depth aligns on static background and rejects an uninformative wall',async()=>{
  const {alignRoomDepth}=await import('../dist/volume-depth.js');
  const width=80,height=60,relative=Float32Array.from({length:width*height},(_,i)=>(i%width)/width);
  const depths=Float32Array.from(relative,p=>1/(.12+.75*p));
  const scene={width,height,depths},cur={width,height,relative},m={a:1,b:0,dx:0,dy:0};
  const field=alignRoomDepth(cur,scene,m,[{bbox:[5,4,13,20]}],scene);
  assert.ok(Math.abs(field.depths[126]-depths[126])<.001);
  relative.fill(.5);assert.equal(alignRoomDepth(cur,scene,m,[],scene),null);
});

test('a partially occluded segmentation and longer pose box describe one person',async()=>{
  const {fusePersonObservations}=await import('../dist/volume-observations.js');
  const box={id:'D1',class:'person',bbox:[78,80,54,43]},k=Array(17).fill(null);
  for(const [i,x,y] of [[0,97,90],[1,94,87],[2,101,87],[5,85,112],[6,110,111]])k[i]={x,y,score:.95};
  const pose={id:'P1',class:'person',bbox:[62,68,115,230],keypoints:k};
  const fused=fusePersonObservations([pose],[box],C);
  assert.deepEqual(fused.map(o=>o.id),['D1']);assert.deepEqual(fused[0].keypoints,k);
});
