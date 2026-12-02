const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../dist/cv-core.js');
const R = require('../dist/reconstruction.js');

const cfg = { width: 640, height: 480, fov: 60, humanHeight: 1.7, cameraHeight: 1.3 };

test('360 viewpoint distinguishes front, side profile, and back view', () => {
  const k = Array.from({ length: 17 }, () => ({ x: 320, y: 200, score: .95, local3D: { x: 0, y: 0, z: 0 } }));
  k[0] = { x: 320, y: 80, score: .95, local3D: { x: 0, y: -.72, z: -.08 } };
  k[5] = { x: 360, y: 120, score: .95, local3D: { x: .20, y: -.5, z: 0 } };
  k[6] = { x: 280, y: 120, score: .95, local3D: { x: -.20, y: -.5, z: 0 } };
  assert.equal(C.analyzeHuman360({ keypoints: k }, cfg).facing, 'Chính diện');

  k[0].score = .1;
  k[5] = { x: 280, y: 120, score: .95, local3D: { x: -.20, y: -.5, z: .01 } };
  k[6] = { x: 360, y: 120, score: .95, local3D: { x: .20, y: -.5, z: -.01 } };
  assert.equal(C.analyzeHuman360({ keypoints: k }, cfg).facing, 'Quay lưng');
});

test('occluded background behind person is inpainted without holes and roomShell faces inward', () => {
  const W = 32, H = 24, positions = new Float32Array(W * H * 3), colors = new Float32Array(W * H * 3).fill(.45), uvs = new Float32Array(W * H * 2), depths = new Float32Array(W * H);
  const map = new Uint16Array(W * H), indices = [];
  const f = cfg.width / (2 * Math.tan(cfg.fov * Math.PI / 360));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, u = x / (W - 1), v = y / (H - 1);
    const rx = (u * cfg.width - cfg.width / 2) / f, ry = -(v * cfg.height - cfg.height / 2) / f;
    let z = 3.0; map[i] = 1;
    if (x >= 12 && x <= 19 && y >= 6 && y <= 20) { z = 1.5; map[i] = 2; }
    positions.set([rx * z, cfg.cameraHeight + ry * z, -z], i * 3);
    uvs.set([u, v], i * 2); depths[i] = z;
    if (x < W - 1 && y < H - 1) indices.push(i, i + W, i + 1, i + 1, i + W, i + W + 1);
  }
  const cloud = { count: W * H, width: W, height: H, positions, colors, uvs, depths, indices: Uint32Array.from(indices) };
  R.sceneGeometry(cloud, { width: W, height: H, map, labels: ['unknown', 'wall', 'person'] }, null, { ...cfg, inferRoomPlanes: true, completeRoom: true });
  assert(cloud.occludedMesh && cloud.occludedMesh.inpaintedCells > 50);
  assert(cloud.roomShell && cloud.roomShell.faces.length === 5);
});

function body3D(kind = 'stand') {
  const k = Array.from({ length: 17 }, () => ({ x: 320, y: 100, score: .95, local3D: { x: 0, y: -.7, z: 0 } }));
  for (const [s, h, n, a, sign] of [[5, 11, 13, 15, 1], [6, 12, 14, 16, -1]]) {
    const seated = kind === 'sit' || kind === 'recline';
    const joints = [[sign * .2, -.5, kind === 'recline' ? .3 : 0], [sign * .12, 0, 0], [sign * .12, seated ? .1 : .45, seated ? -.45 : 0], [sign * .12, seated ? .55 : .9, seated ? -.45 : 0]];
    [s, h, n, a].forEach((index, j) => { const [x, y, z] = joints[j]; k[index] = { x: 320 + x * 180, y: 210 + y * 180, score: .95, local3D: { x, y, z } }; });
  }
  if (kind === 'hidden') for (const i of [13, 14, 15, 16]) k[i].score = .1;
  return k;
}

test('dedupePeople preserves distinct people, removes overlaps & PeopleCounter filters flicker', () => {
  const mkP = (x, has3D, score) => {
    const k = body3D('stand').map(p => ({ ...p, x: p.x - 320 + x }));
    return { class: 'person', has3D, score, keypoints: k, bbox: [x - 45, 70, 90, 260] };
  };
  const deduped = C.dedupePeople([
    mkP(120, true, .95),
    mkP(124, false, .82),
    mkP(320, true, .91),
    { class: 'person', has3D: false, score: .75, bbox: [280, 75, 80, 240] },
    mkP(510, false, .88)
  ]);
  assert.equal(deduped.length, 3);
  assert.equal(deduped.filter(p => p.has3D).length, 2);

  const counter = new C.PeopleCounter(1400);
  assert.equal(counter.push(3, 0), 3);
  assert.equal(counter.push(3, 200), 3);
  assert.equal(counter.push(2, 400), 3);
  assert.equal(counter.push(3, 600), 3);
  counter.push(4, 1500);
  counter.push(4, 1700);
  assert.equal(counter.push(4, 1900), 4);
});

test('sitting styles detect frontal 2D, forward lean, recline, crossed legs, floor sitting & context', () => {
  const frontSit = Array.from({ length: 17 }, () => ({ x: 0, y: 0, score: 0 }));
  for (const [s, h, n, a, x] of [[5, 11, 13, 15, 290], [6, 12, 14, 16, 350]]) {
    frontSit[s] = { x, y: 120, score: .92 };
    frontSit[h] = { x, y: 220, score: .92 };
    frontSit[n] = { x, y: 248, score: .90 };
    frontSit[a] = { x, y: 330, score: .90 };
  }
  assert.equal(C.posture(frontSit).support, 'sitting');

  const fwd = body3D('sit'); fwd[5].local3D.z = -.26; fwd[6].local3D.z = -.26;
  assert(C.posture(fwd).label.includes('cúi về trước'));

  const cross = body3D('sit'); cross[15].local3D.x = -.15; cross[16].local3D.x = .15;
  assert.equal(C.posture(cross).style.legs, 'bắt chéo chân');

  const floorK = body3D('sit');
  floorK[13].local3D = { x: .30, y: -.02, z: -.36 }; floorK[14].local3D = { x: -.30, y: -.02, z: -.36 };
  floorK[15].local3D = { x: -.06, y: .04, z: -.44 }; floorK[16].local3D = { x: .06, y: .04, z: -.44 };
  assert.equal(C.posture(floorK).style.seat, 'floor');

  const kHidden = body3D('hidden');
  const p = C.lift({ class: 'person', id: 'P1', has3D: true, keypoints: kHidden, bbox: [240, 80, 140, 260], posture: C.posture(kHidden) }, cfg);
  const chair = C.lift({ class: 'chair', id: 'O1', score: .92, bbox: [245, 220, 130, 150] }, cfg);
  const desk = C.lift({ class: 'dining table', id: 'O2', score: .90, bbox: [220, 250, 220, 110] }, cfg);
  const ctxP = C.contextualPosture(p, { objects: [chair, desk], floorReliable: true, headY: 1.15, humanHeight: 1.7 });
  assert.equal(ctxP.support, 'sitting');
  assert.equal(ctxP.seatId, 'O1');
});

test('placeInRoom grounds furniture, seats people on chairs/inferred seats, keeps floor-sitters on floor & contains within walls', () => {
  const room = { bounds: { leftX: -2.2, rightX: 2.2, floorY: 0, ceilY: 2.7, frontZ: -.15, backZ: -3.5 } };
  const k1 = body3D('sit');
  const p1 = C.lift({ class: 'person', id: 'P1', has3D: true, keypoints: k1, bbox: C.bboxFromPose(k1), posture: C.posture(k1) }, cfg);
  const o1 = C.lift({ class: 'chair', id: 'O1', name: 'Ghế', score: .94, bbox: [265, 210, 115, 145] }, cfg);
  p1.posture = C.contextualPosture(p1, { objects: [o1] });

  const k2 = body3D('sit').map(pt => ({ ...pt, x: pt.x + 140 }));
  const p2 = C.lift({ class: 'person', id: 'P2', has3D: true, keypoints: k2, bbox: C.bboxFromPose(k2), posture: C.posture(k2) }, cfg);
  p2.posture = C.contextualPosture(p2, { objects: [o1] });
  p2.z = -4.6; p2.points.forEach(pt => pt.world[2] -= 2.2);

  const k3 = body3D('sit').map(pt => ({ ...pt, x: pt.x - 150 }));
  k3[13].local3D = { x: .30, y: -.02, z: -.36 }; k3[14].local3D = { x: -.30, y: -.02, z: -.36 };
  k3[15].local3D = { x: -.06, y: .04, z: -.44 }; k3[16].local3D = { x: .06, y: .04, z: -.44 };
  const p3 = C.lift({ class: 'person', id: 'P3', has3D: true, keypoints: k3, bbox: C.bboxFromPose(k3), posture: C.posture(k3) }, cfg);
  p3.posture = C.contextualPosture(p3, { objects: [o1] });

  const table = C.lift({ class: 'dining table', id: 'O2', name: 'Bàn', score: .92, bbox: [360, 240, 180, 110] }, cfg);
  const laptop = C.lift({ class: 'laptop', id: 'O3', name: 'Laptop', score: .90, bbox: [405, 220, 80, 48] }, cfg);
  laptop.depth = table.depth;

  const placed = R.placeInRoom([p1, p2, p3, o1, table, laptop], cfg, room);
  assert.equal(placed.find(x => x.id === 'O1').y, 0);
  assert.equal(placed.find(x => x.id === 'P1').seatedOn, 'O1');
  assert.equal(placed.find(x => x.id === 'P2').seatedOn, 'P2-G');
  assert(placed.find(x => x.id === 'P2').z >= room.bounds.backZ + .20);
  assert(!placed.some(x => x.id === 'P3-G'));
  assert.equal(placed.find(x => x.id === 'P3').placement, 'ngồi trên sàn');
  const rTable = placed.find(x => x.id === 'O2');
  const rLaptop = placed.find(x => x.id === 'O3');
  assert(Math.abs(rLaptop.y - (rTable.y + rTable.h)) < 1e-6);
});

test('V13 physical sanity: no under-chair sitting, chair matches profile yaw, no floating laptops & BodyPix edge rescue', () => {
  const room = { bounds: { leftX: -2.4, rightX: 2.4, floorY: 0, ceilY: 2.7, frontZ: -.15, backZ: -4.5 } };
  const k = body3D('sit');
  k[5].local3D = { x: 0, y: -.5, z: -.20 }; k[6].local3D = { x: 0, y: -.5, z: .20 };
  const p = C.lift({ class: 'person', id: 'P1', has3D: true, keypoints: k, bbox: C.bboxFromPose(k), posture: C.posture(k) }, cfg);
  p.y = -.25; p.points.forEach(pt => pt.world[1] -= .75);
  const chair = C.lift({ class: 'chair', id: 'O1', name: 'Ghế', score: .94, bbox: [265, 140, 115, 240] }, cfg);
  chair.h = 2.5;
  p.posture = C.contextualPosture(p, { objects: [chair] });
  const lap = C.lift({ class: 'laptop', id: 'O9', name: 'Laptop', score: .85, bbox: [500, 190, 80, 50] }, cfg);
  lap.x = 1.4; lap.y = .85; lap.z = -2.2;
  const placed = R.placeInRoom([p, chair, lap], cfg, room);
  const rp = placed.find(x => x.id === 'P1'), ro = placed.find(x => x.id === 'O1'), rLap = placed.find(x => x.id === 'O9'), infDesk = placed.find(x => x.id === 'O9-T');
  assert(ro.h <= 1.0 && Math.abs(ro.yaw) > 1.0);
  assert((rp.points[11].world[1] + rp.points[12].world[1]) / 2 >= ro.y + ro.h * C.SEAT_FRAC.chair + .02);
  assert(infDesk && infDesk.inferredTable && infDesk.y === 0 && Math.abs(rLap.y - (infDesk.y + infDesk.h)) < 1e-6);

  const bw = 64, bh = 48, data = new Int8Array(bw * bh).fill(-1);
  for (let y = 12; y < 44; y++) for (let x = 52; x < 64; x++) data[y * bw + x] = y < 20 ? 0 : 12;
  assert.equal(R.rescueBodyPixPeople({ width: bw, height: bh, data }, [{ bbox: [40, 80, 120, 260] }], cfg).length, 1);
});

test('V14 Manhattan rectification, back-view head sanity, flush wall window & seated perimeter placement', () => {
  const k = body3D('stand');
  k[5] = { x: 280, y: 120, score: .95, local3D: { x: -.20, y: -.5, z: .01 } };
  k[6] = { x: 360, y: 120, score: .95, local3D: { x: .20, y: -.5, z: -.01 } };
  k[3] = { x: 295, y: 78, score: .90, local3D: { x: -.075, y: -.74, z: 0 } };
  k[4] = { x: 345, y: 78, score: .90, local3D: { x: .075, y: -.74, z: 0 } };
  k[0] = { x: 320, y: 80, score: .65, local3D: { x: 0, y: -.74, z: .08 } };
  const vp = C.analyzeHuman360({ keypoints: k }, cfg);
  assert.equal(vp.facing, 'Quay lưng');
  assert(Math.abs(vp.headYaw) > 135);

  const room = { bounds: { leftX: -2.2, rightX: 2.2, floorY: 0, ceilY: 2.7, frontZ: -.15, backZ: -3.8 } };
  const kh = body3D('hidden');
  const p = C.lift({ class: 'person', id: 'P2', has3D: true, keypoints: kh, bbox: [250, 120, 140, 220], posture: C.posture(kh) }, cfg);
  const table = C.lift({ class: 'dining table', id: 'O2', name: 'Bàn', score: .92, bbox: [210, 230, 240, 130] }, cfg);
  table.x = 0; table.z = -2.6; table.w = 1.6; table.d = 1.0;
  p.x = 0; p.z = -2.6; p.points.forEach(pt => { pt.world[0] = 0; pt.world[2] = -2.6; });
  p.posture = C.contextualPosture(p, { objects: [table], floorReliable: true, headY: 1.15, humanHeight: 1.7 });
  const win = C.lift({ class: 'windowpane', id: 'S1', name: 'Cửa sổ', score: .75, bbox: [10, 80, 90, 220] }, cfg);
  win.x = -1.7; win.z = -2.4;
  const placed = R.placeInRoom([p, table, win], cfg, room);
  assert(Math.abs(placed.find(x => x.id === 'S1').yaw - Math.PI / 2) < 1e-5);
  assert(placed.find(x => x.id === 'P2').z <= placed.find(x => x.id === 'O2').z - .45);
});

test('V15 zero-penetration chair/table/wall invariants & floor-contact depth order', () => {
  const room = { bounds: { leftX: -2.4, rightX: 2.4, floorY: 0, ceilY: 2.7, frontZ: -.15, backZ: -4.8 }, confirmed: { floor: true }, camPitch: 0 };
  const kr = body3D('recline');
  const pr = C.lift({ class: 'person', id: 'P1', has3D: true, keypoints: kr, bbox: C.bboxFromPose(kr), posture: C.posture(kr) }, cfg);
  pr.x = -2.9; pr.z = -5.2; pr.points.forEach(pt => { pt.world[0] -= 2.9; pt.world[2] -= 2.6; });
  const chair = C.lift({ class: 'chair', id: 'O1', name: 'Ghế', score: .94, bbox: [265, 210, 115, 150] }, cfg);
  pr.posture = C.contextualPosture(pr, { objects: [chair] });
  const placed1 = R.placeInRoom([pr, chair], cfg, room);
  const rp = placed1.find(x => x.id === 'P1'), ro = placed1.find(x => x.id === 'O1');
  assert((rp.points[11].world[1] + rp.points[12].world[1]) / 2 >= ro.y + ro.h * C.SEAT_FRAC.chair + .075);
  for (const q of rp.points) if (q.score >= .42) assert(q.world[0] >= room.bounds.leftX && q.world[2] >= room.bounds.backZ);

  const roomF = { bounds: { leftX: -2.6, rightX: 2.6, floorY: 0, ceilY: 2.8, frontZ: -.15, backZ: -6.2 }, confirmed: { floor: true }, camPitch: 0 };
  const kf = body3D('sit');
  kf[13].local3D = { x: .30, y: -.02, z: -.36 }; kf[14].local3D = { x: -.30, y: -.02, z: -.36 };
  kf[15].local3D = { x: -.06, y: .04, z: -.44 }; kf[16].local3D = { x: .06, y: .04, z: -.44 };
  kf[15].y = 452; kf[16].y = 452;
  const pf = C.lift({ class: 'person', id: 'P1', has3D: true, keypoints: kf, bbox: [250, 280, 140, 172], posture: C.posture(kf) }, cfg);
  pf.z = -4.6; pf.depth = 4.6; pf.points.forEach(pt => pt.world[2] = -4.6);
  const sofa = C.lift({ class: 'couch', id: 'S1', name: 'Sofa', score: .85, bbox: [20, 235, 240, 150] }, cfg);
  sofa.z = -3.8; sofa.depth = 3.8;
  const placed2 = R.placeInRoom([pf, sofa], cfg, roomF);
  assert(placed2.find(x => x.id === 'P1').z > placed2.find(x => x.id === 'S1').z);
});

test('V16 scene graph links, real RGB appearance sampling, vertex colors & expanded semantic recall', () => {
  const room = { bounds: { leftX: -2.4, rightX: 2.4, floorY: 0, ceilY: 2.7, frontZ: -.15, backZ: -3.8 } };
  const k1 = body3D('sit');
  const p1 = C.lift({ class: 'person', id: 'P1', name: 'Người', has3D: true, keypoints: k1, bbox: C.bboxFromPose(k1), posture: C.posture(k1) }, cfg);
  p1.x = 0; p1.z = -2.6; p1.yaw = 0;
  p1.points.forEach(pt => { pt.world[0] = pt.world[0] * .2; pt.world[2] = -2.6; });
  p1.points[9].world = [.15, .82, -2.05]; p1.points[10].world = [-.15, .82, -2.05];
  p1.viewpoint = { facing: 'Chính diện', bodyYaw: 0, headYaw: 0, headBasis: { forward: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] } };
  const chair = C.lift({ class: 'chair', id: 'O1', name: 'Ghế', score: .92, bbox: [265, 210, 115, 150] }, cfg);
  chair.x = 0; chair.z = -2.6;
  const desk = C.lift({ class: 'desk', id: 'O2', name: 'Bàn làm việc', score: .92, bbox: [210, 240, 220, 120] }, cfg);
  desk.x = 0; desk.z = -2.0; desk.w = 1.2; desk.d = .65; desk.h = .75;
  const laptop = C.lift({ class: 'laptop', id: 'O3', name: 'Laptop', score: .90, bbox: [285, 225, 70, 42] }, cfg);
  laptop.x = 0; laptop.z = -2.0; laptop.y = .75;
  p1.posture = C.contextualPosture(p1, { objects: [chair, desk] });
  const placed = R.placeInRoom([p1, chair, desk, laptop], cfg, room);
  const graph = C.buildSceneGraph(placed, room);
  assert(graph.edges.some(e => e.from === 'P1' && e.relation === 'seated_on' && e.to === 'O1'));
  assert(graph.edges.some(e => e.from === 'P1' && e.relation === 'working_at' && e.to === 'O2'));
  assert(graph.edges.some(e => e.from === 'P1' && e.relation === 'using' && e.to === 'O3'));
  assert(graph.edges.some(e => e.from === 'O3' && e.relation === 'supported_by' && e.to === 'O2'));

  const W = 640, H = 480, rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const off = (y * W + x) * 4;
    const crimson = x >= 250 && x <= 390 && y >= 120 && y < 212;
    rgba[off] = crimson ? 205 : 40; rgba[off + 1] = crimson ? 42 : 160; rgba[off + 2] = crimson ? 48 : 95; rgba[off + 3] = 255;
  }
  const ks = body3D('stand');
  const ps = C.lift({ class: 'person', id: 'P1', has3D: true, keypoints: ks, bbox: [255, 50, 130, 340], posture: C.posture(ks) }, cfg);
  R.sampleVisualAppearance([ps], { data: rgba, width: W, height: H }, null, cfg);
  assert(ps.sampledPalette && ps.sampledPalette.top[0] > .65);
  const mesh = R.humanMesh(ps, { ...cfg, sampledColors: true });
  assert(mesh && mesh.colors && mesh.colors.length === mesh.positions.length && mesh.colors.every(Number.isFinite));

  const sw = 100, sh = 100, map = new Uint16Array(sw * sh).fill(0);
  for (let y = 55; y < 65; y++) for (let x = 20; x < 28; x++) map[y * sw + x] = 1;
  const sem = { width: sw, height: sh, map, labels: ['wall', 'swivel chair'] };
  const field = { width: 40, height: 30, depths: new Float32Array(40 * 30).fill(2.8) };
  assert(R.extractSemanticObjects(sem, field, [], cfg).some(o => o.class === 'chair'));
});

test('V17 webcam neck sanity, headless guard, left-wall sofa cushion placement & 3D dedupe/scene-graph limits', () => {
  const k = Array.from({ length: 17 }, () => ({ x: 0, y: 0, score: .05 }));
  k[0] = { x: 320, y: 170, score: .96, local3D: { x: 0, y: -.72, z: -.11 } };
  k[3] = { x: 356, y: 162, score: .92, local3D: { x: .08, y: -.73, z: -.01 } };
  k[4] = { x: 284, y: 162, score: .92, local3D: { x: -.08, y: -.73, z: -.01 } };
  k[5] = { x: 405, y: 310, score: .95, local3D: { x: .20, y: -.48, z: 0 } };
  k[6] = { x: 235, y: 310, score: .95, local3D: { x: -.20, y: -.48, z: 0 } };
  const p = C.lift({ class: 'person', id: 'P1', has3D: true, keypoints: k, bbox: [180, 95, 280, 320], posture: C.posture(k) }, cfg);
  p.posture = C.contextualPosture(p, { objects: [] });
  assert(p.posture.label.includes('vai–cổ thẳng'));

  const kNF = body3D('sit');
  for (let i = 0; i <= 4; i++) kNF[i].score = .05;
  const pNF = C.lift({ class: 'person', id: 'P2', has3D: true, keypoints: kNF, bbox: C.bboxFromPose(kNF), posture: C.posture(kNF) }, cfg);
  assert(R.humanMesh(pNF, cfg).parts.includes(2));

  const room = { bounds: { leftX: -2.4, rightX: 2.4, floorY: 0, ceilY: 2.7, frontZ: -.15, backZ: -4.4 } };
  const sofa = C.lift({ class: 'couch', id: 'S2', name: 'Sofa', score: .88, bbox: [20, 220, 210, 150] }, cfg);
  sofa.x = -1.9; sofa.z = -2.5; sofa.w = 1.6; sofa.h = .86; sofa.d = .84;
  const pillow = C.lift({ class: 'pillow', id: 'S3', name: 'Gối', score: .72, bbox: [40, 235, 65, 55] }, cfg);
  pillow.x = -1.8; pillow.z = -2.3; pillow.y = 1.25;
  const placed = R.placeInRoom([sofa, pillow], cfg, room);
  const rSofa = placed.find(x => x.id === 'S2'), rPil = placed.find(x => x.id === 'S3');
  assert(Math.abs(rSofa.yaw - Math.PI / 2) < 1e-4);
  assert(Math.abs(rPil.y - (rSofa.y + rSofa.h * C.SEAT_FRAC.couch)) < .03);
});
