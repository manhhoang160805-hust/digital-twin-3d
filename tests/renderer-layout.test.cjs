const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../dist/reconstruction.js');

// Count the bytes Three.js is asked to refresh. This adapter does not simulate GPU time.
class BufferAttribute {
  constructor(array) { this.array = array; this.bytes = array.byteLength; }
  set needsUpdate(dirty) { if (dirty) this.bytes += this.array.byteLength; }
}
class BufferGeometry {
  attributes = {};
  setIndex(index) { this.index = index; }
  setAttribute(name, attr) { this.attributes[name] = attr; }
  dispose() { this.disposed = true; }
}
const T = { BufferAttribute, BufferGeometry };
const cfg = {humanHeight:1.7, width:640,height:480,cameraHeight:1.3,fov:60};
function surface(frame) {
  const points = [[0,1.7],[.03,1.72],[-.03,1.72],[.08,1.68],[-.08,1.68],
    [.2,1.4],[-.2,1.4],[.25,1.1],[-.25,1.1],[.25,.9],[-.25,.9],
    [.12,.9],[-.12,.9],[.13,.45],[-.13,.45],[.13,0],[-.13,0]]
    .map(([x,y],i) => ({world:[x+frame*.001,y,-3], score:frame%20>=15 && i>=13?.1:.95}));
  const palette = {top:[.4,.3,.2],bottom:[.2,.3,.4],skin:[.6,.5,.4],hair:[.1,.1,.1]};
  return R.humanMesh({points,sampledPalette:palette},cfg);
}
test('renderer preserves changing topology, color and input ownership', async () => {
  const {syncSurfaceLayout} = await import('../dist/renderer.js');
  const mesh = {geometry:new BufferGeometry()};
  const s = surface(0);
  assert.equal(syncSurfaceLayout(T,mesh,s,true),true);
  const g = mesh.geometry;
  g.setAttribute('position',new BufferAttribute(s.positions));
  const indices = g.index, colors = g.attributes.color;
  assert.equal(syncSurfaceLayout(T,mesh,s,true),false);
  assert.equal(indices.bytes,indices.array.byteLength);
  assert.equal(colors.bytes,colors.array.byteLength);
  [s.indices[0],s.indices[1]] = [s.indices[1],s.indices[0]];
  s.colors[3] = .875;
  assert.equal(syncSurfaceLayout(T,mesh,s,true),true);
  assert.equal(g.index,indices);
  assert.equal(g.attributes.color,colors);
  assert.deepEqual(indices.array,s.indices);
  assert.deepEqual(colors.array,s.colors);
  assert.equal(indices.bytes,2*indices.array.byteLength);
  assert.equal(colors.bytes,2*colors.array.byteLength);
  syncSurfaceLayout(T,mesh,s,false);
  assert.ok(g.disposed);
  assert.equal(mesh.geometry.attributes.color,undefined);
  const short = surface(16);
  syncSurfaceLayout(T,mesh,short,true);
  assert.deepEqual(mesh.geometry.index.array,short.indices);
  assert.deepEqual(mesh.geometry.attributes.color.array,short.colors);
});

test('replay reports index and color bytes for 1/3/5 moving people', async t => {
  const {syncSurfaceLayout} = await import('../dist/renderer.js');
  const frames = Array.from({length:120},(_,i)=>surface(i));
  for (const count of [1,3,5]) {
    const meshes = Array.from({length:count},()=>({geometry:new BufferGeometry()}));
    let before=0, after=0;
    for (let f=0;f<frames.length;f++) {
      for (const [i,mesh] of meshes.entries()) {
        const s = frames[(f+i)%frames.length];
        const old = mesh.geometry;
        const oldBytes = (old.index?.bytes||0)+(old.attributes.color?.bytes||0);
        syncSurfaceLayout(T,mesh,s,true);
        const g = mesh.geometry;
        if (!g.attributes.position) g.setAttribute('position',new BufferAttribute(s.positions));
        before += s.indices.byteLength+s.colors.byteLength;
        after += g.index.bytes+g.attributes.color.bytes-(g===old?oldBytes:0);
        assert.deepEqual(g.index.array,s.indices);
        assert.deepEqual(g.attributes.color.array,s.colors);
      }
    }
    assert.ok(after<before);
    t.diagnostic(JSON.stringify({people:count,frames:frames.length,baselineBytes:before,optimizedBytes:after}));
  }
});
