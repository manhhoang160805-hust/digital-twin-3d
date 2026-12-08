// Camera startup with a real detector and a synthetic MediaStream. Hold depth
// startup until the UI has actually reported a person from the camera feed.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');

(async()=>{
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||(process.platform==='win32'?'msedge':undefined),
    args:['--autoplay-policy=no-user-gesture-required']});
  let releaseDepth;
  const depthGate=new Promise(resolve=>{releaseDepth=resolve;});
  const page=await browser.newPage();
  try{
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/depth-worker.js*',async route=>{
      await depthGate;
      await route.continue().catch(()=>{});
    });
    await page.goto((process.argv[2]||'http://127.0.0.1:8765')+'/index.html',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#use-server-ai').checked);
    const start=Date.now();
    await page.evaluate(()=>{window.__spatialLab.startSyntheticCamera();});
    await page.waitForFunction(()=>{
      const s=window.__spatialLab.getState();
      return s.cameraKind==='webcam'&&s.objLatency>0&&s.observed2DCount>0&&s.bgRoomBusy&&!s.roomLocked;
    },null,{timeout:60000});
    const first=await page.evaluate(()=>window.__spatialLab.getState());
    assert.equal(first.volume,null);
    console.log(JSON.stringify({phase:'before-room',elapsedMs:Date.now()-start,detected:first.observed2DCount,
      unlocalized:first.unlocalizedCount,serverInferenceMs:first.objLatency}));
    releaseDepth();
    await page.waitForFunction(()=>{
      const s=window.__spatialLab.getState();
      return s.roomLocked&&s.volume?.source==='relative-depth';
    },null,{timeout:180000});
    const download=page.waitForEvent('download');
    await page.locator('#export').click({force:true});
    const scene=JSON.parse(await fs.readFile(await (await download).path(),'utf8'));
    assert.ok(scene.room.scan.detectorFrames>=2,'Multiple registered distinct frames must contribute');
    console.log(JSON.stringify({phase:'room-locked',elapsedMs:Date.now()-start,scan:scene.room.scan}));
    assert.deepEqual(errors,[]);
  }catch(e){
    console.error(await page.evaluate(()=>({state:window.__spatialLab?.getState(),depth:document.querySelector('#depth-info')?.textContent,
      server:document.querySelector('#server-badge')?.textContent})).catch(()=>null));
    throw e;
  }finally{releaseDepth();await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
