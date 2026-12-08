const fs = require('node:fs');
const path = require('node:path');
const {CameraDriftDetector} = require('../dist/twin-store.js');
const dir = process.argv[2], bytes = 192*144*4;
const results = {}, times = [];
for (const [file,kind] of JSON.parse(fs.readFileSync(path.join(dir,'clips.json')))) {
  const frames = fs.readFileSync(path.join(dir,file));
  const stat = results[kind] ??= {clips:0, alerts:0, premature:0};
  let alerted = false;
  const detector = new CameraDriftDetector();
  for (let i=0; i<6; i++) {
    const rgba = frames.subarray(i*bytes,(i+1)*bytes);
    const boxes = kind==='occluder' ? [[18*i,30,31,81]] : [];
    if (!i) {detector.lockReference(rgba,192,144,boxes); continue;}
    const start = performance.now();
    const {recalibrate} = detector.evaluate(rgba,192,144,boxes);
    times.push(performance.now()-start);
    if(i<2 && recalibrate)stat.premature++;
    if(i>=2 && recalibrate)alerted=true;
  }
  stat.clips++;
  if(alerted)stat.alerts++;
}
times.sort((a,b)=>a-b);
console.log(JSON.stringify({results,p95Ms:times[Math.ceil(times.length*.95)-1]},null,2));
const assert = require('node:assert/strict');
assert.ok(Object.keys(results).length>0);
for(const [kind,stat] of Object.entries(results)){
  assert.equal(stat.premature,0,kind);
  const stationary=['light','occluder','single_bump'].includes(kind);
  assert.equal(stat.alerts,stationary?0:stat.clips,kind);
}
