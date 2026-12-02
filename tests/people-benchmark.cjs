const { performance } = require('node:perf_hooks');
const { createHash } = require('node:crypto');
const C = require('../dist/cv-core.js');
const R = require('../dist/reconstruction.js');

const cfg = { width: 640, height: 480, fov: 60, cameraHeight: 1.3, humanHeight: 1.7 };
const room = { bounds: { floorY: 0, backZ: -6 }, confirmed: { floor: true } };
const palette = { top: [.2,.3,.4], skin: [.7,.5,.4], bottom: [.3,.2,.1], hair: [.1,.1,.1] };
function detection(index, count, frame) {
  const kind = (index + frame) % 3;
  const cx = 640 * (index + .5) / count;
  const joints = [[0,-.72,-.08],[.03,-.75,-.06],[-.03,-.75,-.06],[.08,-.73,0],[-.08,-.73,0]];
  for (const [width,y,z] of [[.2,-.5,0],[.25,-.27,0],[.26,-.05,-.03],[.12,0,0],[.13,kind===1?.1:.45,kind===1?-.45:0],[.13,kind===1?.55:.9,kind===1?-.45:0]]) {
    for (const sign of [1,-1]) joints.push([width*sign,y,z]);
  }
  const keypoints = joints.map(([x,y,z],i) => ({ x: cx+x*180, y: 220+y*180, local3D: {x,y,z}, score: kind===2 && i>=11 ? .1 : .95 }));
  return { class: 'person', id: 'P'+index, has3D: true, keypoints, bbox: C.bboxFromPose(keypoints), posture: C.posture(keypoints) };
}

for (const count of [1,3,5]) {
  const fixtures = Array.from({length:3}, (_,f) => Array.from({length:count}, (_,i) => detection(i,count,f)));
  const times = { lift: [], placement: [], mesh: [], total: [] };
  const digest = createHash('sha256');
  for (let f=0; f<330; f++) {
    const start = performance.now();
    const people = fixtures[f%3].map(row => C.lift(row,cfg));
    const lifted = performance.now();
    R.placeInRoom(people,cfg,room);
    const placed = performance.now();
    const meshes = people.map(p => {
      p.sampledPalette = palette;
      return R.humanMesh(p,cfg);
    });
    const end = performance.now();
    if (f>=90) {
      times.lift.push(lifted-start);
      times.placement.push(placed-lifted);
      times.mesh.push(end-placed);
      times.total.push(end-start);
    }
    if (f<3) meshes.forEach((m,i) => {
      digest.update(JSON.stringify(people[i].points));
      for (const a of [m.positions,m.colors,m.indices]) digest.update(Buffer.from(a.buffer,a.byteOffset,a.byteLength));
      digest.update(JSON.stringify(m.parts));
    });
  }
  const summary = {};
  for (const [name,samples] of Object.entries(times)) {
    samples.sort((a,b)=>a-b);
    summary[name] = [.5,.95].map(p=>Number(samples[Math.ceil(p*samples.length)-1].toFixed(3)));
  }
  console.log(count, JSON.stringify(summary), digest.digest('hex'));
}
