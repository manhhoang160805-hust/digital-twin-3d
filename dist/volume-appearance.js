// Assign each thumbnail pixel to one current instance. Scanline filling keeps
// ownership explicit even where segmentation contours of adjacent people overlap.
function paintOwner(owners,width,height,polygon,id){
  const ys=polygon.map(p=>p[1]);
  const top=Math.max(0,Math.ceil(Math.min(...ys)-.5));
  const bottom=Math.min(height,Math.ceil(Math.max(...ys)-.5));
  for(let y=top;y<bottom;y++){
    const scanY=y+.5,crossings=[];
    for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
      const [x1,y1]=polygon[j],[x2,y2]=polygon[i];
      if((y1>scanY)!==(y2>scanY))crossings.push(x1+(scanY-y1)*(x2-x1)/(y2-y1));
    }
    crossings.sort((a,b)=>a-b);
    for(let k=0;k+1<crossings.length;k+=2){
      const left=Math.max(0,Math.ceil(crossings[k]-.5)),right=Math.min(width,Math.ceil(crossings[k+1]-.5));
      for(let x=left;x<right;x++){
        const pos=y*width+x;
        owners[pos]=owners[pos]===0?id:-1;
      }
    }
  }
}

export function sampleVolumeShirts(detections,image,sourceWidth,sourceHeight){
  const {width,height,data}=image,sx=width/sourceWidth,sy=height/sourceHeight;
  const owners=new Int32Array(width*height),colors=new Map();
  for(const [i,d] of detections.entries()){
    if(d.polygon?.length>=3)paintOwner(owners,width,height,d.polygon.map(([x,y])=>[x*sx,y*sy]),i+1);
  }
  for(const [i,d] of detections.entries()){
    if(!(d.polygon?.length>=3))continue;
    const [bx,by,bw,bh]=d.bbox,id=i+1;
    // A face visible over a monitor can occupy half the person's box.
    // Use the observed crown span to move the shirt band below the face.
    const crown=d.polygon.filter(p=>p[1]<=by+.11*bh).map(p=>p[0]);
    const headWidth=crown.length>=2?Math.max(...crown)-Math.min(...crown):.23*bw;
    const start=Math.max(.20,Math.min(.58,1.8*headWidth/bh));
    const end=Math.min(.88,Math.max(.38,start+1.2*headWidth/bh));
    const top=Math.max(1,Math.ceil((by+start*bh)*sy)),bottom=Math.min(height-1,Math.ceil((by+end*bh)*sy));
    const left=Math.max(1,Math.floor(bx*sx)),right=Math.min(width-1,Math.ceil((bx+bw)*sx));
    const samples=[],bins=new Uint32Array(512);
    for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
      const p=y*width+x;
      // Leave out mixed edge pixels, including the boundary of an occluder.
      if(owners[p]!==id||owners[p-1]!==id||owners[p+1]!==id||owners[p-width]!==id||owners[p+width]!==id)continue;
      const pos=p*4;
      if(data[pos+3]<240)continue;
      samples.push(pos);
      const bin=((data[pos]>>5)<<6)|((data[pos+1]>>5)<<3)|(data[pos+2]>>5);
      bins[bin]++;
    }
    if(samples.length<12)continue;
    let mode=0;
    for(let b=1;b<bins.length;b++)if(bins[b]>bins[mode])mode=b;
    const r0=(mode>>6)*32+16,g0=((mode>>3)&7)*32+16,b0=(mode&7)*32+16;
    let r=0,g=0,b=0,n=0;
    for(const p of samples){
      if(Math.abs(data[p]-r0)+Math.abs(data[p+1]-g0)+Math.abs(data[p+2]-b0)>81)continue;
      r+=data[p];g+=data[p+1];b+=data[p+2];n++;
    }
    const topHex='#'+[r,g,b].map(v=>Math.round(v/n).toString(16).padStart(2,'0')).join('');
    colors.set(d.polygon,{topHex});
  }
  return colors;
}
