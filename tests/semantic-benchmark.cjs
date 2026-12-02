// Run from Codex with node tests/semantic-benchmark.cjs. No camera or network needed.
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
require('../dist/cv-core.js');
const {extractSemanticObjects}=require('../dist/reconstruction.js');
const width=256,height=192;
const map=new Uint8Array(width*height);
for(let y=40;y<160;y++)for(let x=30;x<220;x++)map[y*width+x]=x<120?1:2;
const semantic={width,height,map,labels:['wall','chair','table']};
const field={width,height,depths:new Float32Array(map.length).fill(3)};
const cfg={width:640,height:480};
const regions=extractSemanticObjects(semantic,field,[],cfg);
assert.equal(regions.length,2);
// A render may mutate its bbox, receive a new depth field, or change viewport.
regions[0].bbox[0]=-1;
const modifiedField={...field,depths:new Float32Array(map.length).fill(5)};
const resized={width:800,height:600};
const warm=extractSemanticObjects(semantic,modifiedField,[],resized);
assert.deepEqual(warm,extractSemanticObjects({...semantic},modifiedField,[],resized));
assert.ok(warm.every(o=>o.semanticDepth===5&&o.bbox[0]>=0));
regions[0].bbox=extractSemanticObjects(semantic,field,[],cfg)[0].bbox;
for(const people of [1,3,5]){
  const tracks=Array.from({length:people},(_,i)=>({class:'person',bbox:[80*i,40,40,160]}));
  const ms=[];
  for(let i=0;i<220;i++){
    const input=i%2?[...tracks,{class:regions[0].class,bbox:regions[0].bbox}]:tracks;
    const start=performance.now();
    const result=extractSemanticObjects(semantic,field,input,cfg);
    const elapsed=performance.now()-start;
    assert.equal(result.length,i%2?1:2);
    if(i>=20)ms.push(elapsed);
  }
  ms.sort((a,b)=>a-b);
  console.log(`${people} people | n=200 | P50 ${ms[99].toFixed(4)} ms | P95 ${ms[189].toFixed(4)} ms`);
}
semantic.map=new Uint8Array(map.length);
assert.deepEqual(extractSemanticObjects(semantic,field,[],cfg),[]);
