// Image coordinates, relative optical depth and camera pitch use the same
// convention for the fixed room and every subsequent foreground exposure.
export function imageCanvas(source,width=source.width,height=source.height){
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  canvas.getContext('2d',{willReadFrequently:true}).drawImage(source,0,0,width,height);
  return canvas;
}

export function personMask(width,height,{detections,semantic,body,boxes}={}){
  const c=document.createElement('canvas');c.width=width;c.height=height;
  const ctx=c.getContext('2d');
  ctx.fillStyle='white';
  if(body||semantic){
    const field=body||semantic;
    const mask=document.createElement('canvas');mask.width=field.width;mask.height=field.height;
    const mc=mask.getContext('2d'),im=mc.createImageData(mask.width,mask.height);
    const person=semantic?.labels?.findIndex(l=>l.toLowerCase()==='person');
    for(let i=0;i<field.width*field.height;i++){
      im.data[4*i+3]=(body?body.data[i]>=0:semantic.map[i]===person)?255:0;
    }
    mc.putImageData(im,0,0);ctx.drawImage(mask,0,0,width,height);
  }
  for(const d of detections||[]){
    if(d.class!=='person'||!d.polygon?.length)continue;
    ctx.beginPath();d.polygon.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
    ctx.closePath();ctx.fill();
  }
  for(const b of boxes||[])ctx.fillRect(...b);
  return c;
}

export function maskedLayer(source,mask,foreground){
  const c=imageCanvas(source),ctx=c.getContext('2d');
  ctx.globalCompositeOperation=foreground?'destination-in':'destination-out';
  ctx.drawImage(mask,0,0,c.width,c.height);
  ctx.globalCompositeOperation='source-over';
  return c;
}

// Match small patches of stationary texture above the desks. Fit similarity
// in pixel coordinates so the same transform can register a mask and the RGB.
function luminance(source,w,h){
  const pixels=imageCanvas(source,w,h).getContext('2d').getImageData(0,0,w,h).data;
  const gray=new Uint8Array(w*h);
  for(let i=0;i<gray.length;i++)gray[i]=(pixels[4*i]+2*pixels[4*i+1]+pixels[4*i+2])/4;
  return gray;
}
export function cameraRegistration(source,plate){
  const w=240,h=Math.round(w*plate.height/plate.width);
  if(!plate._patches){
    const gray=luminance(plate,w,h),points=[];
    for(let top=8;top<h*.72;top+=17)for(let left=8;left<w-15;left+=26){
      let best=0,point=null;
      for(let y=top;y<Math.min(top+15,h-6);y+=2)for(let x=left;x<Math.min(left+21,w-6);x+=2){
        // Corners constrain both directions, unlike a straight monitor edge.
        let xx=0,yy=0,xy=0;
        for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){
          const k=(y+j)*w+x+i,gx=gray[k+1]-gray[k-1],gy=gray[k+w]-gray[k-w];
          xx+=gx*gx;yy+=gy*gy;xy+=gx*gy;
        }
        const score=(xx*yy-xy*xy)/(xx+yy+1);
        if(score>best&&score>2000){best=score;point={x,y};}
      }
      if(point)points.push(point);
    }
    plate._patches={gray,points};
  }
  const {gray,points}=plate._patches,live=luminance(source,w,h),matches=[];
  for(const {x,y} of points){
    let best=Infinity,match;
    for(let dy=Math.max(-10,4-y);dy<=Math.min(10,h-y-5);dy++)for(let dx=Math.max(-12,4-x);dx<=Math.min(12,w-x-5);dx++){
      let error=0;
      for(let j=-3;j<=3;j+=2)for(let i=-3;i<=3;i+=2){
        const k=(y+j)*w+x+i;
        error+=Math.abs(gray[k]-live[k+dy*w+dx]);
      }
      if(error<best){best=error;match={x:x-w/2,y:y-h/2,X:x+dx-w/2,Y:y+dy-h/2};}
    }
    if(best<220)matches.push(match);
  }
  function fit(ps){
    const mean=k=>ps.reduce((a,p)=>a+p[k],0)/ps.length;
    const x=mean('x'),y=mean('y'),X=mean('X'),Y=mean('Y');
    let dot=0,cross=0,sum=0;
    for(const p of ps){
      dot+=(p.x-x)*(p.X-X)+(p.y-y)*(p.Y-Y);
      cross+=(p.x-x)*(p.Y-Y)-(p.y-y)*(p.X-X);
      sum+=(p.x-x)**2+(p.y-y)**2;
    }
    const a=dot/sum,b=cross/sum;
    return {a,b,tx:X-a*x+b*y,ty:Y-b*x-a*y};
  }
  let support=[];
  for(let i=0;i<matches.length;i++)for(let j=i+1;j<matches.length;j++){
    const p=matches[i],q=matches[j];
    if(Math.hypot(p.x-q.x,p.y-q.y)<w*.22)continue;
    const m=fit([p,q]);
    if(Math.abs(m.a-1)>.07||Math.abs(m.b)>.08)continue;
    const inliers=matches.filter(p=>Math.hypot(m.a*p.x-m.b*p.y+m.tx-p.X,m.b*p.x+m.a*p.y+m.ty-p.Y)<1.4);
    if(inliers.length>support.length)support=inliers;
  }
  if(support.length<6||support.length<matches.length*.45)return null;
  const {a,b,tx,ty}=fit(support);
  return {a,b,dx:tx/w,dy:ty/h,support:support.length};
}

export function registeredImage(image,m){
  const w=image.width,h=image.height,c=document.createElement('canvas');c.width=w;c.height=h;
  const ctx=c.getContext('2d'),matrix=new DOMMatrix([m.a,m.b,-m.b,m.a,
    w/2+m.dx*w-m.a*w/2+m.b*h/2,h/2+m.dy*h-m.b*w/2-m.a*h/2]);
  ctx.setTransform(matrix.inverse());ctx.drawImage(image,0,0);return c;
}

// A detector may miss a seated person behind a monitor. Recover current color
// where the reference has no observation or the fixed background has changed.
// This mask is appearance evidence only and never contributes to the headcount.
export function addBackgroundChanges(source,plate,mask){
  const w=Math.min(320,source.width),h=Math.round(w*source.height/source.width);
  if(!plate._comparison||plate._comparison.width!==w){
    plate._comparison=imageCanvas(plate,w,h).getContext('2d').getImageData(0,0,w,h);
  }
  const base=plate._comparison.data;
  const small=imageCanvas(source,w,h),ctx=small.getContext('2d');
  const input=ctx.getImageData(0,0,w,h).data,delta=ctx.createImageData(w,h);
  const offsets=[[0,0],[-1,0],[1,0],[0,-1],[0,1]];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4;
    let different=true;
    if(base[i+3]>235){
      for(const [dx,dy] of offsets){
        const sx=Math.max(0,Math.min(w-1,x+dx)),sy=Math.max(0,Math.min(h-1,y+dy)),j=4*(sy*w+sx);
        if(base[j+3]<235)continue;
        const difference=Math.max(Math.abs(base[j]-input[i]),Math.abs(base[j+1]-input[i+1]),Math.abs(base[j+2]-input[i+2]));
        if(difference<27){different=false;break;}
      }
    }
    delta.data[i+3]=different?255:0;
  }
  // Restore small islands of clothing that happen to have the same color as
  // the background. Leave gaps connected to the exterior and large holes open.
  const seen=new Uint8Array(w*h);
  for(let i=0;i<w*h;i++){
    if(seen[i]||delta.data[i*4+3])continue;
    const region=[i];let border=false;seen[i]=1;
    for(let n=0;n<region.length;n++){
      const k=region[n],x=k%w,y=Math.floor(k/w);
      if(!x||x===w-1||!y||y===h-1)border=true;
      for(const j of [x>0?k-1:-1,x+1<w?k+1:-1,k-w,k+w]){
        if(j<0||j>=w*h||seen[j]||delta.data[4*j+3])continue;
        seen[j]=1;region.push(j);
      }
    }
    if(!border&&region.length<w*h*.004)for(const j of region)delta.data[4*j+3]=255;
  }
  ctx.putImageData(delta,0,0);
  mask.getContext('2d').drawImage(small,0,0,mask.width,mask.height);
}

export function roomPoint(u,v,d,camera){
  const halfWidth=d*camera.tanHalfFov;
  const dy=(1-2*v)*halfWidth/camera.aspect;
  return [(2*u-1)*halfWidth,camera.y+dy*camera.cosPitch-d*camera.sinPitch,
    -dy*camera.sinPitch-d*camera.cosPitch];
}

// Separate cells avoid stretching monitor edges into the wall when orbiting.
// The RGBA texture retains the full resolution and excludes unobserved pixels.
export function observedSurface(texture,field,config,pitch,foreground=false){
  const maxWidth=foreground?128:160;
  const w=Math.min(maxWidth,texture.width),h=Math.max(1,Math.round(w*texture.height/texture.width));
  const small=imageCanvas(texture,w,h);
  const rgba=small.getContext('2d').getImageData(0,0,w,h).data;
  const camera={y:config.cameraHeight-config.groundOffset,aspect:texture.width/texture.height,
    tanHalfFov:Math.tan(config.fov*Math.PI/360),sinPitch:Math.sin(pitch),cosPitch:Math.cos(pitch)};
  const xyz=[],uv=[],indices=[],cells=[];
  const depth=(u,v)=>field.depths[Math.round(v*(field.height-1))*field.width+Math.round(u*(field.width-1))];
  // Estimate one distance per connected silhouette. Cap it by the nearest
  // observed surface on that ray so the two independently drawn layers agree.
  const distances=new Float32Array(w*h);
  if(foreground){
    const seen=new Uint8Array(w*h);
    for(let start=0;start<w*h;start++){
      if(seen[start]||!rgba[start*4+3])continue;
      const component=[start],samples=[];seen[start]=1;
      for(let n=0;n<component.length;n++){
        const i=component[n],x=i%w,y=Math.floor(i/w);
        samples.push(depth((x+.5)/w,(y+.5)/h));
        for(const next of [x>0?i-1:-1,x+1<w?i+1:-1,i-w,i+w]){
          if(next<0||next>=w*h||seen[next]||!rgba[next*4+3])continue;
          seen[next]=1;component.push(next);
        }
      }
      samples.sort((a,b)=>a-b);
      const d=samples[Math.floor(samples.length*.25)];
      for(const i of component)distances[i]=d;
    }
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x;
    if(!rgba[i*4+3])continue;
    let d=depth((x+.5)/w,(y+.5)/h);
    if(foreground)d=Math.min(d,distances[i])*.985;
    if(!(d>0))continue;
    const a=xyz.length/3;
    for(const [u,v] of [[x/w,y/h],[x/w,(y+1)/h],[(x+1)/w,y/h],[(x+1)/w,(y+1)/h]]){
      const edge=depth(u,v);
      const z=!foreground&&Math.abs(edge-d)<d*.08?edge:d;
      xyz.push(...roomPoint(u,v,z,camera));uv.push(u,1-v);
    }
    indices.push(a,a+1,a+2,a+2,a+1,a+3);
    cells.push(i);
  }
  return {texture,positions:new Float32Array(xyz),uvs:new Float32Array(uv),
    indices:new Uint32Array(indices),cells,rgba};
}

export function observedPLY(surfaces,box,config){
  const vertices=[],faces=[];
  for(const s of surfaces.filter(Boolean)){
    for(let i=0;i<s.cells.length;i++){
      const k=s.cells[i]*4;
      if(s.rgba[k+3]<128)continue;
      const x=(s.uvs[8*i]+s.uvs[8*i+6])*.5*config.width;
      const y=(1-(s.uvs[8*i+1]+s.uvs[8*i+7])*.5)*config.height;
      if(box&&(x<box[0]||y<box[1]||x>box[0]+box[2]||y>box[1]+box[3]))continue;
      const first=vertices.length,rgb=[s.rgba[k],s.rgba[k+1],s.rgba[k+2]].join(' ');
      for(let j=0;j<4;j++){
        const n=i*12+j*3;
        vertices.push(`${s.positions[n].toFixed(5)} ${s.positions[n+1].toFixed(5)} ${s.positions[n+2].toFixed(5)} ${rgb}`);
      }
      faces.push(`4 ${first} ${first+1} ${first+3} ${first+2}`);
    }
  }
  return ['ply','format ascii 1.0','comment Camera-observed surfaces with estimated relative depth',
    'element vertex '+vertices.length,'property float x','property float y','property float z',
    'property uchar red','property uchar green','property uchar blue','element face '+faces.length,
    'property list uchar int vertex_indices','end_header',...vertices,...faces].join('\n');
}
