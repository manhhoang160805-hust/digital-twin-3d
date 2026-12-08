// Integration check against a running local Spatial Lab server with YOLO enabled.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');

async function run(){
  const base=process.argv[2]||'http://127.0.0.1:8765',out=process.argv[3];
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||(process.platform==='win32'?'msedge':undefined),
    args:['--autoplay-policy=no-user-gesture-required']});
  let page;
  try{
    page=await browser.newPage({viewport:{width:1536,height:970},deviceScaleFactor:1});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const state=()=>page.evaluate(()=>window.__spatialLab.getState().volume);
    await page.goto(base+'/index.html?sample=clip-2',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.__spatialLab?.getState().volume?.detectedBoxes>0,{},{timeout:90000});
    async function seek(time,count){
      await page.evaluate(async t=>{
        const v=document.querySelector('video');v.pause();
        await new Promise(resolve=>{v.addEventListener('seeked',resolve,{once:true});v.currentTime=t;});
      },time);
      await page.waitForFunction(([t,n])=>{
        const v=window.__spatialLab.getState().volume;
        return Math.abs((v?.mediaTimeS??-1)-t)<.08&&v.detectedBoxes!=null&&
          (n==null||v.detectedBoxes===n&&v.people.length===n);
      },[time,count],{timeout:30000});
      return state();
    }
    async function view(id,name){
      await page.locator('#'+id).click({force:true});
      // Wait for the geometry to draw after the camera update.
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      if(!out)return;
      const data=await page.evaluate(()=>document.querySelector('#viewport > canvas').toDataURL());
      await fs.writeFile(path.join(out,'volume-'+name+'.png'),Buffer.from(data.split(',')[1],'base64'));
    }
    async function download(id){
      const pending=page.waitForEvent('download');await page.locator('#'+id).click({force:true});
      const file=await pending;
      return fs.readFile(await file.path(),'utf8');
    }
    const first=await seek(10,3);
    assert.equal(first.source,'registered-layout');assert.equal(first.metric,false);
    assert.equal(new Set(first.people.map(p=>p.seatId).filter(Boolean)).size,3);
    await view('perspective','perspective');await view('top','top');await view('left-view','side');await view('camera-view','source-view');
    const second=await seek(122,4);
    await view('camera-view','teacher-camera');await view('top','teacher-top');await view('perspective','teacher');
    console.log('At 10 s',JSON.stringify(first.people));console.log('At 122 s',JSON.stringify(second.people));
    assert.equal(second.people.filter(o=>o.support==='standing').length,1);
    assert.equal(new Set(second.people.map(o=>o.seatId).filter(Boolean)).size,3);
    const occupiedSeats=state=>state.people.map(p=>p.seatId).filter(Boolean).sort();
    assert.deepEqual(occupiedSeats(first),occupiedSeats(second));
    const scene=JSON.parse(await download('export'));
    assert.equal(scene.representation,'solid-room');assert.equal(scene.people.entities.length,4);
    if(out)await fs.writeFile(path.join(out,'scene-122.json'),JSON.stringify(scene,null,2));
    const fullPLY=await download('export-ply'),vertices=s=>Number(s.match(/element vertex (\d+)/)[1]);
    if(out)await fs.writeFile(path.join(out,'phong-may-02m02s.ply'),fullPLY);
    await page.locator('[data-id="screen-B6"]').click({force:true});
    await page.getByRole('button',{name:'Đo từ vật này'}).click({force:true});
    await page.locator('[data-id="desk-A1"]').click({force:true});
    assert.match(await page.locator('#details').innerText(),/Khoảng cách tâm screen-B6 ↔ desk-A1/);
    await page.locator('#isolate').check({force:true});
    const cropped=await download('export-ply');
    assert.ok(vertices(cropped)>0&&vertices(cropped)<vertices(fullPLY));assert.doesNotMatch(fullPLY,/NaN|Infinity/);
    console.log('Fit',scene.room.fit,'PLY vertices',vertices(fullPLY),vertices(cropped));
    await page.locator('#isolate').uncheck({force:true});
    const sample=[];
    for(const time of [0,1,3,6,10,15,20,30,45,120,122,360,900,1500]){
      const s=await seek(time,null).catch(error=>{throw new Error('Seek to '+time+' s failed',{cause:error});});
      sample.push({time,detected:s.detectedBoxes,seated:occupiedSeats(s),
        standing:s.people.filter(o=>o.support==='standing').length,unplaced:s.unplaced.length,
        registrationSupport:s.registrationSupport});
    }
    console.log('Sampled frames',JSON.stringify(sample));
    if(out)await fs.writeFile(path.join(out,'volume-timeline.json'),JSON.stringify(sample,null,2));
    // The three students remain at their monitors. The cropped visitor at
    // 25 minutes shows only head and shoulders; posture is unobservable.
    for(const s of sample){
      const inAisle=s.time===120||s.time===122,closeUp=s.time===1500;
      assert.equal(s.detected,(inAisle||closeUp)?4:3,'detection count at '+s.time);
      assert.deepEqual(s.seated,occupiedSeats(first),'workstations at '+s.time);
      assert.equal(s.standing,inAisle?1:0,'standing at '+s.time);
      assert.equal(s.unplaced,closeUp?1:0,'unplaced at '+s.time);
    }
    await seek(10,3);
    const live=await page.evaluate(async()=>{
      const video=document.querySelector('video'),times=[];
      await video.play();
      const start=performance.now();
      try{
        while(performance.now()-start<12000&&times.length<4){
          await new Promise(resolve=>setTimeout(resolve,100));
          const s=window.__spatialLab.getState().volume;
          if(s?.source==='registered-layout'&&s.detectedBoxes!=null&&s.mediaTimeS>10&&
            (!times.length||s.mediaTimeS>times[times.length-1]))times.push(s.mediaTimeS);
        }
      }finally{video.pause();}
      return times;
    });
    assert.ok(live.length>=3,'fresh detections during uninterrupted video playback');
    console.log('Continuous video timestamps',live);
    await page.locator('#sample-video').selectOption('samples/clip-3.mp4');
    await page.waitForFunction(()=>window.__spatialLab.getState().volume?.source==='relative-depth',null,{timeout:150000});
    const independent=JSON.parse(await download('export'));
    assert.equal(independent.room.source,'relative-depth');
    assert.ok(independent.room.parts.length>0);
    assert.ok(independent.room.entities.every(o=>!/^screen-[A-D]\d+$/.test(o.id)));
    console.log('Other source',independent.room.entities.map(o=>o.class));
    assert.deepEqual(errors,[]);
  }catch(error){
    if(page)console.error('Last state',await page.evaluate(()=>window.__spatialLab?.getState().volume).catch(()=>null));
    throw error;
  }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
