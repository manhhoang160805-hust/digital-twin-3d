// Exercise the same gallery, video selector and camera button that a user opens.
// Usage: node tests/volume-unmarked-playback.cjs http://127.0.0.1:8765 output-directory
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');

async function seek(page,time){
  await page.evaluate(async t=>{
    const v=document.querySelector('#video');v.pause();
    if(Math.abs(v.currentTime-t)<.001)return;
    await new Promise(r=>{v.addEventListener('seeked',r,{once:true});v.currentTime=t;});
  },time);
}

async function exportScene(page){
  const downloaded=page.waitForEvent('download');
  await page.locator('#export').click({force:true});
  return JSON.parse(await fs.readFile(await (await downloaded).path(),'utf8'));
}

async function snapshot(page,id,kind,out){
  const scene=await exportScene(page);
  assert.equal(scene.representation,'solid-room');
  assert.equal(scene.room.source,'relative-depth');
  assert.ok(scene.room.parts.length>0);
  assert.ok(scene.room.entities.every(o=>!/^screen-[A-D]\d+$/.test(o.id)));
  const state=await page.evaluate(()=>window.__spatialLab.getState());
  const source=await page.evaluate(type=>{
    const el=document.querySelector(type==='image'||type==='frozen'?'#photo':'#video');
    const c=document.createElement('canvas');
    c.width=el.videoWidth||el.naturalWidth;c.height=el.videoHeight||el.naturalHeight;
    c.getContext('2d').drawImage(el,0,0);
    return c.toDataURL('image/jpeg',.94);
  },kind);
  await fs.writeFile(path.join(out,id+'-source.jpg'),Buffer.from(source.split(',')[1],'base64'));
  for(const [button,suffix] of [['top','top'],['left-view','side'],['camera-view','camera']]){
    await page.locator('#'+button).click({force:true});
    const encoded=await page.evaluate(async()=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return document.querySelector('#viewport > canvas').toDataURL();
    });
    await fs.writeFile(path.join(out,id+'-'+suffix+'.png'),Buffer.from(encoded.split(',')[1],'base64'));
  }
  await fs.writeFile(path.join(out,id+'-scene.json'),JSON.stringify(scene,null,2));
  const report={id,kind,roomSource:scene.room.source,classes:state.volume.classes,
    people:scene.people.entities.map(p=>({seat:p.seatId,support:p.support})),
    unplaced:scene.people.unplaced,detected:state.volume.detectedBoxes,time:scene.mediaTimeS,
    roomLocked:state.roomLocked,bounds:scene.room.bounds,scan:scene.room.scan&&{
      alignedFrames:scene.room.scan.alignedFrames,detectorFrames:scene.room.scan.detectorFrames},
    inputTime:kind==='image'?null:await page.evaluate(()=>window.__testCameraVideo?.currentTime??document.querySelector('#video').currentTime)};
  console.log(JSON.stringify(report));
  return report;
}

async function run(){
  const base=process.argv[2]||'http://127.0.0.1:8765',out=process.argv[3];
  if(!out)throw Error('Supply an output directory for images and scene JSON.');
  await fs.mkdir(out,{recursive:true});
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||(process.platform==='win32'?'msedge':undefined),
    args:['--autoplay-policy=no-user-gesture-required']});
  const cases=process.argv.slice(4);
  const reports=[],failures=[];
  try{
    for(const id of cases.length?cases:['clip-1-frozen','clip-1','clip-3','classroom-rows','desk-side-profile','living-room-mixed','webcam']){
      const page=await browser.newPage({viewport:{width:1536,height:970},deviceScaleFactor:1});
      const errors=[];
      page.on('pageerror',err=>errors.push(err.message));
      try{
        const kind=id==='clip-1-frozen'?'frozen':/^clip-[13]$/.test(id)?'video':id==='webcam'?'webcam':'image';
        // A real video decoded into a MediaStream traverses the webcam entry point
        // without involving the host computer's physical camera or permission state.
        if(kind==='webcam')await page.addInitScript(()=>{
          Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
            const playback=document.createElement('video');
            playback.muted=true;playback.loop=true;playback.playsInline=true;
            playback.src='samples/clip-3.mp4';
            await playback.play();
            window.__testCameraVideo=playback;
            const canvas=document.createElement('canvas');
            canvas.width=playback.videoWidth;canvas.height=playback.videoHeight;
            const ctx=canvas.getContext('2d');
            ctx.drawImage(playback,0,0);
            const draw=setInterval(()=>ctx.drawImage(playback,0,0),50);
            const stream=canvas.captureStream(20);
            stream.getVideoTracks()[0].addEventListener('ended',()=>clearInterval(draw));
            return stream;
          }});
        });
        await page.goto(base+'/index.html'+(kind==='frozen'?'?sample=clip-1':kind==='video'?'?sample='+id:''),{waitUntil:'domcontentloaded'});
        if(kind==='frozen'){
          await page.waitForFunction(()=>document.querySelector('#video').readyState>=2);
          await seek(page,1.5);
          await page.locator('#analyze-depth').click({timeout:120000});
          await page.waitForFunction(()=>{
            const s=window.__spatialLab.getState();
            return s.frozen&&s.roomLocked&&s.volume?.source==='relative-depth'&&
              !document.querySelector('#analyze-depth').disabled;
          },null,{timeout:180000});
          assert.ok(Math.abs(await page.locator('#video').evaluate(v=>v.currentTime)-1.5)<.01);
        }else if(kind==='image'){
          await page.locator('[data-sample="'+id+'"]').click();
          await page.waitForFunction(()=>window.__spatialLab.getState().mode==='image'&&
            window.__spatialLab.getState().volume?.source==='relative-depth'&&
            !document.querySelector('#analyze-depth').disabled,null,{timeout:180000});
        }else{
          if(kind==='webcam')await page.locator('#camera').click();
          if(id==='clip-1'){
            // This recording pans continuously. Hold the actual exposure while
            // the camera-mode scanner collects room evidence for this view.
            await page.waitForFunction(()=>document.querySelector('#video').readyState>=2);
            await seek(page,10);
          }
          await page.waitForFunction(type=>{
            const s=window.__spatialLab.getState();
            return s.cameraKind===(type==='webcam'?'webcam':'videofile')&&s.roomLocked&&
              s.volume?.source==='relative-depth'&&s.volume.detectedBoxes!=null;
          },kind,{timeout:180000});
          if(kind==='video'){
            await seek(page,10);
            await page.waitForFunction(()=>{
              const s=window.__spatialLab.getState();
              return s.roomLocked&&s.volume?.detectedBoxes!=null&&Math.abs(s.volume.mediaTimeS-10)<.08;
            },null,{timeout:35000});
            if(id==='clip-3')await page.waitForTimeout(7000);
          }else{
            // Continue submitting frames through MediaStream, while keeping
            // the subjects and the source/three exported views at one instant.
            await page.evaluate(async()=>{
              const v=window.__testCameraVideo;v.pause();
              await new Promise(r=>{v.addEventListener('seeked',r,{once:true});v.currentTime=10;});
            });
            await page.waitForTimeout(2500);
          }
        }
        reports.push(await snapshot(page,id,kind,out));
        assert.deepEqual(errors,[]);
      }catch(e){
        console.error(id,await page.evaluate(()=>({app:window.__spatialLab?.getState(),status:document.querySelector('#status')?.innerText,
          depth:document.querySelector('#depth-info')?.innerText,server:document.querySelector('#server-badge')?.innerText})).catch(()=>null),errors);
        failures.push(id+': '+e.message);
      }finally{
        await fs.writeFile(path.join(out,'results.json'),JSON.stringify(reports,null,2));
        await page.close();
      }
    }
    await fs.writeFile(path.join(out,'results.json'),JSON.stringify(reports,null,2));
    if(failures.length)throw Error(failures.join('\n'));
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
