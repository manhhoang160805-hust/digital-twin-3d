import {pipeline,RawImage,env} from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';
env.allowLocalModels=false;env.backends.onnx.wasm.numThreads=1;env.backends.onnx.wasm.proxy=false;
let segmenter=null,busy=false;
onmessage=async({data:m})=>{if(m.type!=='segment'||busy){m.bitmap?.close();return}busy=true;try{
 if(!segmenter){const opts={device:'wasm',progress_callback:p=>{if(p.status==='progress')postMessage({type:'progress',text:`Đang tải mô hình phân vùng ${Math.round(p.progress||0)}%`})}};try{segmenter=await pipeline('image-segmentation','Xenova/segformer-b0-finetuned-ade-512-512',{...opts,dtype:'q8'});}catch{segmenter=await pipeline('image-segmentation','Xenova/segformer-b0-finetuned-ade-512-512',{...opts,dtype:'fp32'});}}
 postMessage({type:'progress',text:'Đang phân tích tường, sàn và cảnh…'});
 const c=new OffscreenCanvas(m.bitmap.width,m.bitmap.height),ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(m.bitmap,0,0);const image=ctx.getImageData(0,0,c.width,c.height);const output=await segmenter(new RawImage(image.data,c.width,c.height,4));
 const width=160,height=Math.max(2,Math.round(width*c.height/c.width)),map=new Uint16Array(width*height),labels=['Không rõ'],areas=[];
 for(const item of output){const mask=item.mask;if(!mask?.data||!mask.width||!mask.height)continue;const id=labels.length;labels.push(item.label);let count=0;for(let y=0;y<height;y++)for(let x=0;x<width;x++){const mx=Math.min(mask.width-1,Math.floor(x*mask.width/width)),my=Math.min(mask.height-1,Math.floor(y*mask.height/height));if(mask.data[my*mask.width+mx]>127){map[y*width+x]=id;count++}}if(count)areas.push({label:item.label,ratio:count/(width*height)})}
 areas.sort((a,b)=>b.ratio-a.ratio);postMessage({type:'segment',id:m.id,session:m.session,width,height,map,labels,areas},[map.buffer]);
 }catch(e){postMessage({type:'error',id:m.id,session:m.session,message:e.message})}finally{m.bitmap?.close();busy=false}};
