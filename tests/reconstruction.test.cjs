const test=require('node:test'),assert=require('node:assert/strict'),C=require('../dist/cv-core.js'),R=require('../dist/reconstruction.js');
const cfg={width:640,height:480,fov:60,humanHeight:1.7,cameraHeight:1.3};
for(const cls of ['chair','dining table']){
  const base={class:cls,id:'a',x:0,y:0,z:-3,w:1,h:.85,d:.6,score:.8,bbox:[100,180,80,80]};
  for(const [label,delta,expected] of [
    ['adjacent image regions',{x:.25,bbox:[181,180,80,80]},2],
    ['different rows',{z:-4,bbox:[110,186,75,74]},2],
    ['duplicate observations',{x:.04,bbox:[103,180,80,80]},1],
    ['independent locked IDs',{x:.04,layoutPlaced:true,bbox:[103,180,80,80]},2]
  ]){
    test(cls+' count with '+label,()=>{
      for(const reverse of [false,true]){
        const items=[{...base,layoutPlaced:!!delta.layoutPlaced},{...base,id:'b',...delta}];
        const placed=R.placeInRoom(reverse?items.reverse():items,{...cfg,observedLayout:true},null);
        assert.equal(placed.length,expected);
      }
    });
  }
}
function person(){const points=Array.from({length:17},()=>({score:0,world:[0,0,-3]}));for(const [i,p]of Object.entries({0:[0,1.7,-3],5:[-.2,1.4,-3],6:[.2,1.4,-3],7:[-.3,1.1,-3],8:[.3,1.1,-3],9:[-.3,.9,-3],10:[.3,.9,-3],11:[-.13,.9,-3],12:[.13,.9,-3],13:[-.13,.45,-3],14:[.13,.45,-3],15:[-.13,0,-3],16:[.13,0,-3]}))points[i]={score:.95,world:p};return {points}}
test('body mesh is volumetric, finite, indexed and compact',()=>{const m=R.humanMesh(person(),cfg);assert(m.vertices>300&&m.vertices<1500);assert(m.positions.every(Number.isFinite));assert(m.indices.every(i=>i<m.vertices));const zs=m.positions.filter((_,i)=>i%3===2);assert(Math.max(...zs)-Math.min(...zs)>.2)});
test('uncertain legs are omitted and rotating person rotates mesh volume',()=>{const p=person(),full=R.humanMesh(p,cfg);for(const i of [13,14,15,16])p.points[i].score=.1;const partial=R.humanMesh(p,cfg);assert(partial.indices.length<full.indices.length);const rotated=person();for(const p of rotated.points){const [x,y,z]=p.world;p.world=[z+3,y,-3-x]}const m=R.humanMesh(rotated,cfg);assert.equal(m.positions.length,full.positions.length);assert(m.positions.every(Number.isFinite))});
test('part width requires matching foreground, never borrows the wall or neighboring class',()=>{const k=Array.from({length:17},()=>({score:0}));k[5]={x:200,y:100,score:.9};k[7]={x:200,y:220,score:.9};const data=new Int8Array(640*480).fill(-1);for(let y=100;y<220;y++)for(let x=185;x<215;x++)data[y*640+x]=2;const mask={width:640,height:480,data},s=R.shapeFromMask({keypoints:k},mask,cfg);assert(s.radii['5-7']>.1&&s.radii['5-7']<.2);data.fill(12);assert.equal(R.shapeFromMask({keypoints:k},mask,cfg),null)});
function cloud(){const w=20,h=20,positions=[],uvs=[],indices=[];for(let y=0;y<h;y++)for(let x=0;x<w;x++){positions.push(x*.1,y*.1,-3+Math.sin(x+y)*.006);uvs.push(x/(w-1),y/(h-1));if(x<w-1&&y<h-1){let i=y*w+x;indices.push(i,i+1,i+w)}}return{count:w*h,width:w,height:h,positions:Float32Array.from(positions),uvs:Float32Array.from(uvs),indices:Uint32Array.from(indices),colors:new Float32Array(w*h*3)}}
test('structural plane fit is evidence gated; furniture is not flattened',()=>{const a=cloud(),map=new Uint16Array(400).fill(1),sem={width:20,height:20,map,labels:['unknown','wall']};R.sceneGeometry(a,sem,null,cfg);assert.equal(a.structuralPlanes.length,1);assert(a.structuralPlanes[0].inlierRatio>.9);const b=cloud(),before=b.positions.slice();R.sceneGeometry(b,{...sem,labels:['unknown','chair']},null,cfg);assert.equal(b.structuralPlanes.length,0);assert.deepEqual(b.positions,before)});
test('no triangles cross semantic classes or person mask and PLY omits hidden points',()=>{const a=cloud(),map=new Uint16Array(400).fill(1);for(let i=0;i<400;i++)if(i%20>9)map[i]=2;const mask={width:20,height:20,data:new Int8Array(400).fill(-1)};mask.data[25]=12;R.sceneGeometry(a,{width:20,height:20,map,labels:['unknown','chair','person']},mask,cfg);for(let n=0;n<a.indices.length;n+=3){const ids=Array.from(a.indices.slice(n,n+3));assert(ids.every(i=>!a.hidden[i]));assert(ids.every(i=>a.labels[i]===a.labels[ids[0]]))}const ply=C.cloudPLY(a);assert(ply.includes('element vertex '+Array.from(a.hidden).filter(x=>!x).length))});
test('a fixed chair needs distinct observations and keeps its position through noise and occlusion',()=>{
  const {StaticObjectMap}=require('../dist/twin-store.js');
  const map=new StaticObjectMap();
  const chair={class:'chair',id:'O1',score:.8,bbox:[50,50,70,80],x:0,y:0,z:-3,w:.5,h:.9,d:.5};
  for(const t of [10,20,30])map.ingest([{...chair,seen:10}],t);
  assert.equal(map.getPersistedMissing([],30).length,0);
  for(const t of [40,50])map.ingest([{...chair,seen:t}],t);
  const [fixed]=map.getPersistedMissing([],50);
  assert.ok(fixed.layoutPlaced);
  map.ingest([{...chair,x:.2,seen:60}],60);
  map.ingest([],90000);
  assert.deepEqual(map.getPersistedMissing([],90000),[{...fixed,lastObservedAtMs:60}]);
  map.clear();
  assert.deepEqual(map.getPersistedMissing([],90001),[]);
});
test('a moved chair keeps its room ID after three independent observations at the new position',()=>{
  const {StaticObjectMap}=require('../dist/twin-store.js');
  const map=new StaticObjectMap({maxObjects:1});
  const chair={class:'chair',id:'O1',bbox:[50,50,70,80],x:0,y:0,z:-3,w:.5,h:.9,d:.5};
  const moved={...chair,x:1,bbox:[150,50,70,80]};
  const observe=(o,t)=>map.ingest([{...o,seen:t}],t);
  for(const t of [100,200,300])observe(chair,t);
  const [original]=map.getPersistedMissing([],300);
  observe(moved,400);observe(moved,400);observe(moved,500);
  assert.deepEqual(map.getPersistedMissing([],500),[original]);
  observe(chair,600); // The old location reappears, cancelling the candidate.
  for(const t of [700,800])observe(moved,t);
  assert.equal(map.getPersistedMissing([],800)[0].x,0);
  observe(moved,900);
  const relocated=map.getPersistedMissing([],900);
  assert.deepEqual(relocated.map(o=>[o.id,o.x,o.lastObservedAtMs]),[[original.id,1,900]]);
});
test('observed room keeps the seat stationary and leaves an unsupported sitter unassigned',()=>{
  const options={...cfg,observedLayout:true};
  const seated=()=>({...person(),id:'P1',class:'person',bbox:[120,80,180,300],x:0,y:0,z:-3,w:.5,h:1.7,d:.4,
    posture:{support:'sitting'}});
  const chair={layoutPlaced:true,id:'M1',class:'chair',bbox:[150,240,130,130],x:.14,y:0,z:-3,w:.52,h:.86,d:.46,yaw:.42};
  const fixed=({...o})=>[o.x,o.y,o.z,o.w,o.h,o.d,o.yaw];
  const before=fixed(chair);
  const placed=R.placeInRoom([seated(),chair],options,null);
  assert.equal(placed[0].seatedOn,'M1');
  assert.deepEqual(fixed(chair),before);
  const alone=R.placeInRoom([seated()],options,null);
  assert.equal(alone.length,1);
  assert.equal(alone[0].seatedOn,undefined);
});
