/* Silhouette & 24-part body segmentation worker; WebGL-accelerated with fast CPU fallback (avoids WASM int32 BatchMatMul bug). */
let model=null,busy=false,backendUsed='cpu';
async function loadModel(backend){
  await tf.setBackend(backend);
  await tf.ready();
  backendUsed=tf.getBackend();
  return bodySegmentation.createSegmenter(bodySegmentation.SupportedModels.BodyPix,{
    architecture:'MobileNetV1',outputStride:16,multiplier:backendUsed==='webgl'?.75:.50,quantBytes:2
  });
}
onmessage=async({data:m})=>{
  if(busy){m.bitmap?.close();return;}
  busy=true;
  let tensor;
  try{
    if(!model){
      postMessage({type:'progress',text:'Đang tải BodyPix · 24 vùng cơ thể…'});
      importScripts(
        'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
        'https://cdn.jsdelivr.net/npm/@tensorflow-models/body-segmentation@1.0.2/dist/body-segmentation.min.js'
      );
      try{model=await loadModel('webgl');}catch{model=await loadModel('cpu');}
    }
    const start=performance.now();
    const max=backendUsed==='webgl'?(m.quality==='fast'?384:512):(m.quality==='fast'?288:360),scale=Math.min(1,max/m.bitmap.width);
    const w=Math.max(16,Math.round(m.bitmap.width*scale)),h=Math.max(16,Math.round(m.bitmap.height*scale));
    const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(m.bitmap,0,0,w,h);
    const rgba=ctx.getImageData(0,0,w,h);
    const makeTensor=()=>tf.tidy(()=>tf.tensor3d(rgba.data,[h,w,4],'int32').slice([0,0,0],[h,w,3]));
    const segOpts={
      multiSegmentation:false,
      segmentBodyParts:true,
      internalResolution:backendUsed==='webgl'?(m.quality==='fast'?'medium':'high'):(m.quality==='fast'?'low':'medium'),
      segmentationThreshold:.48,
      maxDetections:8
    };
    tensor=makeTensor();
    let people;
    try{
      people=await model.segmentPeople(tensor,segOpts);
    }catch(e){
      if(backendUsed!=='cpu'){
        tensor.dispose();
        model=await loadModel('cpu');
        tensor=makeTensor();
        people=await model.segmentPeople(tensor,segOpts);
      }else throw e;
    }
    let mask=null;
    if(people.length){
      const im=await people[0].mask.toImageData();
      const width=224,height=Math.max(2,Math.round(width*im.height/im.width));
      const data=new Int8Array(width*height).fill(-1);
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const i=(Math.min(im.height-1,Math.floor(y*im.height/height))*im.width+Math.min(im.width-1,Math.floor(x*im.width/width)))*4;
        if(im.data[i+3]>127)data[y*width+x]=im.data[i];
      }
      mask={width,height,data};
    }
    postMessage({type:'body',id:m.id,mask,latency:performance.now()-start},mask?[mask.data.buffer]:[]);
  }catch(e){
    postMessage({type:'error',id:m.id,message:e.message});
  }finally{
    tensor?.dispose();
    m.bitmap?.close();
    busy=false;
  }
};
