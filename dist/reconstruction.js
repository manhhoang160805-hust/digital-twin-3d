/* Multi-angle 3D human mesh, semantic indoor object extraction, room plane fitting & occluded space completion. */
(function(root){
const C=root.CVCore||(typeof require==='function'?require('./cv-core.js'):null);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const mul=(a,s)=>a.map(v=>v*s);
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const len=a=>Math.hypot(...a);
const norm=a=>mul(a,1/(len(a)||1));
const mix=(a,b,t)=>add(mul(a,1-t),mul(b,t));
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

function sample(mask,x,y,cfg){
  if(!mask||x<0||y<0||x>=cfg.width||y>=cfg.height)return -1;
  return mask.data[Math.floor(y*mask.height/cfg.height)*mask.width+Math.floor(x*mask.width/cfg.width)];
}

// Estimate per-segment radius from contiguous, matching semantic pixels, not the whole person box.
function shapeFromMask(o,mask,cfg){
  const k=o.keypoints;
  if(!k||!mask)return null;
  const specs=[[5,7,[2,3]],[7,9,[6,7]],[6,8,[4,5]],[8,10,[8,9]],[11,13,[14,15]],[13,15,[18,19]],[12,14,[16,17]],[14,16,[20,21]]];
  const radii={};
  for(const [i,j,labels] of specs){
    const a=k[i],b=k[j];
    if(!C.valid(a,.50)||!C.valid(b,.50))continue;
    const dx=b.x-a.x,dy=b.y-a.y,L=Math.hypot(dx,dy);
    if(L<10)continue;
    const nx=-dy/L,ny=dx/L,values=[];
    for(const t of [.3,.5,.7]){
      const x=a.x+dx*t,y=a.y+dy*t;
      if(!labels.includes(sample(mask,x,y,cfg)))continue;
      const ext=[];
      for(const sign of [-1,1]){
        let d=0;
        while(d<Math.min(L*.5,80)&&labels.includes(sample(mask,x+nx*d*sign,y+ny*d*sign,cfg)))d+=2;
        ext.push(d);
      }
      if(ext.every(d=>d>=2&&d<L*.5))values.push((ext[0]+ext[1])/(2*L));
    }
    if(values.length)radii[i+'-'+j]=clamp(values.sort((a,b)=>a-b)[Math.floor(values.length/2)],.07,.30);
  }
  const torso=[];
  if([5,6,11,12].every(i=>C.valid(k[i],.50))){
    const a={x:(k[11].x+k[12].x)/2,y:(k[11].y+k[12].y)/2},b={x:(k[5].x+k[6].x)/2,y:(k[5].y+k[6].y)/2};
    const dx=b.x-a.x,dy=b.y-a.y,L=Math.hypot(dx,dy),sw=Math.hypot(k[5].x-k[6].x,k[5].y-k[6].y);
    if(L>15&&sw>15){
      for(const t of [.2,.45,.7]){
        const x=a.x+dx*t,y=a.y+dy*t;
        if(![12,13].includes(sample(mask,x,y,cfg)))continue;
        const widths=[];
        for(const sign of [-1,1]){
          let d=0;
          while(d<sw*.9&&[12,13].includes(sample(mask,x-dy/L*d*sign,y+dx/L*d*sign,cfg)))d+=2;
          widths.push(d);
        }
        if(widths.every(d=>d>=4&&d<sw*.9))torso.push((widths[0]+widths[1])/(2*sw));
      }
    }
  }else if([5,6].every(i=>C.valid(k[i],.45))){
    // Upper-body close-up chest width support when hips are outside frame.
    const sw=Math.hypot(k[5].x-k[6].x,k[5].y-k[6].y);
    const mx=(k[5].x+k[6].x)/2,my=(k[5].y+k[6].y)/2+sw*.25;
    if(sw>18&&[12,13].includes(sample(mask,mx,my,cfg))){
      const widths=[];
      for(const sign of [-1,1]){
        let d=0;
        while(d<sw*1.05&&[12,13,2,3,4,5].includes(sample(mask,mx+d*sign,my,cfg)))d+=2;
        widths.push(d);
      }
      if(widths.every(d=>d>=6&&d<sw*1.05))torso.push((widths[0]+widths[1])/(2*sw));
    }
  }
  const torsoScale=torso.length?clamp(torso.sort((a,b)=>a-b)[Math.floor(torso.length/2)]/.46,.88,1.12):1;
  return Object.keys(radii).length||torso.length?{radii,torsoScale,method:'BodyPix 24 parts · visible widths; thickness prior',time:Date.now()}:null;
}

// Close-up silhouette extrusion when shoulders/hips are missing from skeleton keypoints.
// Extrudes only the connected observed person mask; never invents unseen lower limbs.
function visibleBodyMesh(o,mask,cfg){
  if(!mask||!o.points||mask.data.length!==mask.width*mask.height)return null;
  const W=mask.width,H=mask.height,foreground=i=>i>=0&&i<W*H&&mask.data[i]>=0;
  const seeds=o.points.slice(0,7).filter(p=>C.valid(p,.42));
  if(!seeds.length)return null;
  let seed=-1,best=Infinity;
  for(const p of seeds){
    const x=Math.round(p.x/cfg.width*(W-1)),y=Math.round(p.y/cfg.height*(H-1));
    for(let dy=-8;dy<=8;dy++)for(let dx=-8;dx<=8;dx++){
      const xx=x+dx,yy=y+dy,d=dx*dx+dy*dy;
      if(xx<0||yy<0||xx>=W||yy>=H||d>=best)continue;
      const i=yy*W+xx;
      if(foreground(i)){best=d;seed=i;}
    }
  }
  if(seed<0)return null;
  let minX=W,minY=H,maxX=0,maxY=0;
  const selected=new Uint8Array(W*H),queue=[seed];
  selected[seed]=1;
  let torso=0,upperArm=0;
  for(let q=0;q<queue.length;q++){
    const i=queue[q],x=i%W,y=Math.floor(i/W);
    minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
    if(mask.data[i]===12||mask.data[i]===13)torso++;
    else if(mask.data[i]>=2&&mask.data[i]<=5)upperArm++;
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]]){
      const xx=x+dx,yy=y+dy,j=yy*W+xx;
      if(xx>=0&&yy>=0&&xx<W&&yy<H&&!selected[j]&&foreground(j)){selected[j]=1;queue.push(j);}
    }
  }
  if((torso<30&&!(torso>=15&&torso+upperArm>=55))||queue.length<100)return null;
  for(const p of cfg.otherFaces||[]){
    const x=Math.round(p.x/cfg.width*(W-1)),y=Math.round(p.y/cfg.height*(H-1));
    if(x>=0&&y>=0&&x<W&&y<H&&selected[y*W+x])return null;
  }
  const group=id=>id<2?0:id===12||id===13?6:id<12?Math.floor((id-2)/2)+1:7+Math.floor((id-14)/2);
  const rowWidths=new Map();
  for(const i of queue){
    const y=Math.floor(i/W),x=i%W,key=y+':'+group(mask.data[i]),v=rowWidths.get(key);
    if(v){v[0]=Math.min(v[0],x);v[1]=Math.max(v[1],x);}else rowWidths.set(key,[x,x]);
  }
  const step=Math.max(1,Math.ceil(W/96)),gw=Math.floor((W-1)/step)+1,gh=Math.floor((H-1)/step)+1;
  const nodes=new Int32Array(gw*gh).fill(-1),positions=[],vColors=[],indices=[],parts=[],pixels=[],edges=new Map();
  const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360)),depth=clamp(o.depth||1.5,.35,15),cy=cfg.cameraHeight-(cfg.groundOffset||0);
  const project=(u,v,z)=>[(u-cfg.width/2)*z/f,cy-(v-cfg.height/2)*z/f,-z];
  const img=cfg.sampledColors!==false?cfg.imageData:null;
  const samplePx=(u,v)=>{
    if(!img||!img.data)return [.43,.85,.86];
    const ix=clamp(Math.round(u/Math.max(1,cfg.width)*(img.width-1)),0,img.width-1);
    const iy=clamp(Math.round(v/Math.max(1,cfg.height)*(img.height-1)),0,img.height-1);
    const k=(iy*img.width+ix)*4;
    let r=img.data[k]/255,g=img.data[k+1]/255,b=img.data[k+2]/255;
    const luma=.299*r+.587*g+.114*b;
    if(luma<.14){const lift=.14/Math.max(.02,luma);r=Math.min(1,r*lift*.6+.07);g=Math.min(1,g*lift*.6+.07);b=Math.min(1,b*lift*.6+.07);}
    return [r,g,b];
  };
  // Slight yaw depth slant if viewpoint indicates side turn so silhouette aligns with turned upper body.
  const yawRad=(o.viewpoint?.bodyYaw||0)*Math.PI/180;
  const sinYaw=clamp(Math.sin(yawRad),-.65,.65);
  const midMaskX=(minX+maxX)/2;
  for(let y=0;y<gh;y++)for(let x=0;x<gw;x++){
    const mx=x*step,my=y*step,i=my*W+mx;
    if(!selected[i])continue;
    const id=mask.data[i],span=rowWidths.get(my+':'+group(id));
    const center=(span[0]+span[1])/2,radius=Math.max(1,(span[1]-span[0])/2),a=clamp((mx-center)/radius,-1,1);
    const visibleWidth=(span[1]-span[0])/W*cfg.width*depth/f;
    const half=clamp(visibleWidth*(id<2?.44:.30),.012,.20)*Math.sqrt(Math.max(.04,1-a*a));
    const slant=((mx-midMaskX)/W*cfg.width*depth/f)*sinYaw*.35;
    const zCenter=clamp(depth+slant,.25,15);
    const u=mx/(W-1)*cfg.width,v=my/(H-1)*cfg.height,n=positions.length/3;
    nodes[y*gw+x]=n;pixels[n]=[u,v];pixels[n+1]=[u,v];
    positions.push(...project(u,v,Math.max(.2,zCenter-half)),...project(u,v,zCenter+half));
    if(img){const rgb=samplePx(u,v);vColors.push(...rgb,...rgb.map(c=>c*.82));}
  }
  function tri(a,b,c){
    indices.push(a,b,c,c+1,b+1,a+1);parts.push(5,5);
    for(const [i,j] of [[a,b],[b,c],[c,a]]){
      const key=Math.min(i,j)+':'+Math.max(i,j),edge=edges.get(key);
      if(edge)edge.count++;else edges.set(key,{a:i,b:j,count:1});
    }
  }
  for(let y=0;y<gh-1;y++)for(let x=0;x<gw-1;x++){
    const a=nodes[y*gw+x],b=nodes[y*gw+x+1],c=nodes[(y+1)*gw+x],d=nodes[(y+1)*gw+x+1];
    if(a>=0&&b>=0&&c>=0)tri(a,c,b);
    if(b>=0&&c>=0&&d>=0)tri(b,c,d);
  }
  for(const {a,b,count} of edges.values()){
    if(count===1){
      const pa=pixels[a],pb=pixels[b],atEdge=p=>p[0]<2||p[1]<2||p[0]>cfg.width-2||p[1]>cfg.height-2;
      if(atEdge(pa)&&atEdge(pb))continue;
      indices.push(a,b,a+1,b,b+1,a+1);parts.push(5,5);
    }
  }
  if(!indices.length)return null;
  return{
    positions:new Float32Array(positions),
    colors:vColors.length===positions.length?new Float32Array(vColors):null,
    indices:new Uint32Array(indices),
    parts,
    vertices:positions.length/3,
    method:img?'Visible silhouette volume + photo-sampled RGB':'Visible silhouette volume; depth and thickness are priors, not measured body shape',
    silhouette:true,
    visibleBox:[minX*cfg.width/W,minY*cfg.height/H,(maxX-minX+1)*cfg.width/W,(maxY-minY+1)*cfg.height/H],
    torsoPixels:torso,
    visiblePixels:queue.length
  };
}

// ---------- Visual appearance sampling from source image (for photo-true 3D models) ----------
function rgbToHex(rgb){
  if(!rgb||rgb.length<3)return '#6ed8dc';
  return '#'+rgb.slice(0,3).map(v=>clamp(Math.round(v*255),0,255).toString(16).padStart(2,'0')).join('');
}

function sampleRegionRGB(imageData,x0,y0,x1,y1,cfg,filterFn=null,minLuma=.16,maxLuma=.92){
  if(!imageData||!imageData.data||!imageData.width||!imageData.height)return null;
  const W=imageData.width,H=imageData.height,srcW=cfg?.width||W,srcH=cfg?.height||H;
  const sx=W/Math.max(1,srcW),sy=H/Math.max(1,srcH);
  const bx0=clamp(x0,0,srcW-1),by0=clamp(y0,0,srcH-1),bx1=clamp(x1,bx0+1,srcW),by1=clamp(y1,by0+1,srcH);
  const collect=(useFilter,inset)=>{
    const w=bx1-bx0,h=by1-by0;
    const rx0=bx0+w*inset,ry0=by0+h*inset,rx1=bx1-w*inset,ry1=by1-h*inset;
    const pts=[];
    const nx=9,ny=9;
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const px=rx0+(rx1-rx0)*(i+.5)/nx,py=ry0+(ry1-ry0)*(j+.5)/ny;
      if(useFilter&&filterFn&&!filterFn(px,py))continue;
      const ix=clamp(Math.floor(px*sx),0,W-1),iy=clamp(Math.floor(py*sy),0,H-1);
      const off=(iy*W+ix)*4;
      const r=imageData.data[off]/255,g=imageData.data[off+1]/255,b=imageData.data[off+2]/255;
      const luma=.299*r+.587*g+.114*b;
      pts.push({r,g,b,luma});
    }
    return pts;
  };
  let pts=collect(true,0);
  if(pts.length<4&&filterFn)pts=collect(false,.20);
  if(!pts.length)return null;
  pts.sort((a,b)=>a.luma-b.luma);
  // Trimmed mean over middle 45% around luminance median rejects background slivers & specular glare.
  const lo=Math.floor(pts.length*.28),hi=Math.max(lo+1,Math.ceil(pts.length*.73));
  let sr=0,sg=0,sb=0,n=0;
  for(let i=lo;i<hi;i++){sr+=pts[i].r;sg+=pts[i].g;sb+=pts[i].b;n++;}
  let r=sr/n,g=sg/n,b=sb/n;
  const luma=.299*r+.587*g+.114*b;
  if(luma<minLuma){
    const boost=minLuma/Math.max(.025,luma);
    r=clamp(r*Math.min(2.6,boost)*.75+minLuma*.25,0,1);
    g=clamp(g*Math.min(2.6,boost)*.75+minLuma*.25,0,1);
    b=clamp(b*Math.min(2.6,boost)*.75+minLuma*.25,0,1);
  }else if(luma>maxLuma){
    const dim=maxLuma/luma;
    r*=dim;g*=dim;b*=dim;
  }
  return [r,g,b];
}

function pointInPoly2D(px,py,poly){
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const [xi,yi]=poly[i],[xj,yj]=poly[j];
    if(((yi>py)!==(yj>py))&&(px<(xj-xi)*(py-yi)/(yj-yi||1e-6)+xi))inside=!inside;
  }
  return inside;
}

// Samples real per-object RGB color and per-person clothing/hair/skin palette from source image pixels.
function sampleVisualAppearance(items,imageData,bodyMask,cfg){
  if(!items?.length||!imageData||!imageData.data)return items;
  const maskMatch=(px,py,allowed)=>!bodyMask||allowed.includes(sample(bodyMask,px,py,cfg));
  for(const o of items){
    if(o.inferredSeat||o.inferredTable)continue;
    if(o.class!=='person'){
      if(!o.bbox)continue;
      const [bx,by,bw,bh]=o.bbox;
      const small=C.TABLETOP_CLASSES.has(o.class);
      const inset=small?.12:.18;
      const polyFilter=o.polygon?.length>=3?(px,py)=>pointInPoly2D(px,py,o.polygon):null;
      const minL=o.class==='laptop'||o.class==='tv'||o.class==='keyboard'?.18:.16;
      const rgb=sampleRegionRGB(imageData,bx+bw*inset,by+bh*inset,bx+bw*(1-inset),by+bh*(1-inset),cfg,polyFilter,minL,.93);
      if(rgb){
        o.sampledColor=rgb;
        o.sampledHex=rgbToHex(rgb);
      }
      continue;
    }

    // Person visual palette sampling (head/hair, skin, shirt/top, pants/bottom)
    const k=o.keypoints||[];
    const valid2D=i=>C.valid(k[i],.38);
    const [bx,by,bw,bh]=o.bbox||[0,0,64,120];
    const hasMask=Boolean(bodyMask&&bodyMask.data?.length);

    // 1. Shirt / Top region (between shoulders and hips)
    let tx0=bx+bw*.22,ty0=by+bh*.24,tx1=bx+bw*.78,ty1=by+bh*.56;
    if(valid2D(5)&&valid2D(6)){
      const sxMin=Math.min(k[5].x,k[6].x),sxMax=Math.max(k[5].x,k[6].x);
      const sy=(k[5].y+k[6].y)/2,sw=Math.max(14,sxMax-sxMin);
      const hy=valid2D(11)&&valid2D(12)?(k[11].y+k[12].y)/2:Math.min(by+bh,sy+sw*1.15);
      tx0=sxMin+sw*.08;tx1=sxMax-sw*.08;
      ty0=sy+Math.max(4,(hy-sy)*.12);ty1=Math.max(ty0+8,hy-(hy-sy)*.08);
    }
    const top=sampleRegionRGB(imageData,tx0,ty0,tx1,ty1,cfg,hasMask?(px,py)=>maskMatch(px,py,[12,13,2,3,4,5]):null,.18,.92)||[.43,.78,.82];

    // 2. Pants / Bottom region (guard against hidden legs & wooden tables covering thighs in 2D!)
    const legsHidden=o.posture?.style?.legs==='chân khuất'||(!valid2D(13)&&!valid2D(14)&&!o.proxy);
    let bottom=[.23,.28,.35];
    if(!legsHidden){
      let lx0=bx+bw*.24,ly0=by+bh*.58,lx1=bx+bw*.76,ly1=by+bh*.88;
      if((valid2D(11)||valid2D(12))&&(valid2D(13)||valid2D(14))){
        const hips=[11,12].filter(valid2D).map(i=>k[i]);
        const lowers=[13,14,15,16].filter(valid2D).map(i=>k[i]);
        const hipY=hips.reduce((s,p)=>s+p.y,0)/hips.length;
        const lowY=Math.max(...lowers.map(p=>p.y));
        const xs=[...hips,...lowers].map(p=>p.x);
        lx0=Math.min(...xs)-6;lx1=Math.max(...xs)+6;
        // Start slightly below hip line to avoid overhanging shirt hems
        ly0=hipY+Math.max(4,(lowY-hipY)*.18);
        ly1=Math.max(ly0+8,lowY-4);
      }
      const legBox=[lx0,ly0,Math.max(8,lx1-lx0),Math.max(8,ly1-ly0)];
      const tableBlocksLegs=items.some(t=>(t.class==='dining table'||t.class==='desk')&&t.bbox&&C.overlapFraction(legBox,t.bbox)>.38&&(t.depth??9)<=(o.depth??9)+.35);
      // Verify whether BodyPix actually sees leg pixels if a table sits in front of the legs
      let hasLegMaskPx=false;
      if(hasMask){
        for(let gy=0;gy<5&&!hasLegMaskPx;gy++)for(let gx=0;gx<5&&!hasLegMaskPx;gx++){
          const px=lx0+(lx1-lx0)*(gx+.5)/5,py=ly0+(ly1-ly0)*(gy+.5)/5;
          if([14,15,16,17,18,19,20,21].includes(sample(bodyMask,px,py,cfg)))hasLegMaskPx=true;
        }
      }
      if(!tableBlocksLegs||hasLegMaskPx){
        const sampledBot=sampleRegionRGB(imageData,lx0,ly0,lx1,ly1,cfg,hasMask&&hasLegMaskPx?(px,py)=>maskMatch(px,py,[14,15,16,17,18,19,20,21]):null,.16,.88);
        if(sampledBot)bottom=sampledBot;
      }
    }

    // 3. Head / Face skin & Crown hair
    const facingBack=Math.abs(o.viewpoint?.bodyYaw||0)>128;
    let headCx=bx+bw*.5,headCy=by+bh*.14,headR=Math.max(10,Math.min(bw,bh)*.16);
    if(valid2D(0)){
      headCx=k[0].x;headCy=k[0].y;
      if(valid2D(3)&&valid2D(4))headR=Math.max(10,Math.hypot(k[3].x-k[4].x,k[3].y-k[4].y)*.65);
      else if(valid2D(5)&&valid2D(6))headR=Math.max(10,Math.hypot(k[5].x-k[6].x,k[5].y-k[6].y)*.28);
    }
    const hair=sampleRegionRGB(imageData,headCx-headR*.65,headCy-headR*1.15,headCx+headR*.65,headCy-headR*.25,cfg,hasMask?(px,py)=>maskMatch(px,py,[0,1]):null,.14,.85)||[.20,.18,.17];
    const rawSkin=facingBack?hair:sampleRegionRGB(imageData,headCx-headR*.48,headCy-headR*.30,headCx+headR*.48,headCy+headR*.45,cfg,hasMask?(px,py)=>maskMatch(px,py,[0,1]):null,.32,.88);
    const skin=rawSkin||[.82,.68,.58];
    const shoes=[.20,.22,.26];
    o.sampledPalette={
      top,bottom,head:skin,skin,hair,shoes,
      topHex:rgbToHex(top),bottomHex:rgbToHex(bottom),hairHex:rgbToHex(hair),skinHex:rgbToHex(skin)
    };
  }
  return items;
}

// Multi-angle 3D anatomical human mesh:
// - Supports full body (with torso twist interpolation between hips and shoulders),
// - Supports upper-body / seated webcam views (shoulders visible, hips out-of-frame),
// - Supports face-only close-ups (BodyPix silhouette OR collar/bust fallback inside observed bbox),
// - Supports 3D oriented head (yaw, pitch, roll + directional nose/visage bridge).
// Every tube of a given resolution uses the same unit circle.
const tubeCircles=new Map();
function tubeCircle(n){
  if(!tubeCircles.has(n)){
    const circle=Array.from({length:n},(_,j)=>{
      const angle=j/n*Math.PI*2;
      return [Math.cos(angle),Math.sin(angle)];
    });
    tubeCircles.set(n,circle);
  }
  return tubeCircles.get(n);
}
function humanMesh(o,cfg){
  const k=o.points;
  if(!k)return null;
  const verts=[],vColors=[],indices=[],parts=[];
  const good=i=>Boolean(k[i])&&k[i].score>=.42&&k[i].world?.every(Number.isFinite);

  // Use BodyPix silhouette volume when shoulders are missing from skeleton (extreme close-up).
  if(cfg.bodyMask&&![5,6].every(good)){
    const visible=visibleBodyMesh(o,cfg.bodyMask,cfg);
    if(visible)return visible;
  }

  const pal=cfg.sampledColors!==false&&o.sampledPalette?o.sampledPalette:null;
  const partRgb=(part,t,backRatio=0)=>{
    if(!pal)return [.43,.85,.86];
    if(part===0||part===1)return pal.top;
    if(part===7)return mix(pal.top,pal.skin,clamp(t*.55,0,.55));
    if(part===6)return pal.bottom;
    if(part===2)return (t>.56||backRatio<-.16)?pal.hair:pal.skin;
    if(part===8||part===3)return pal.skin;
    if(part===4)return pal.shoes||[.20,.22,.26];
    return pal.top;
  };

  // Kinematic bone-length & symmetry regularizer on a working copy W[] (preserves raw o.points for V10-04 pixel reprojection).
  const H=cfg?.humanHeight||1.70;
  const W=k.map(pt=>(pt&&pt.score>=.15&&pt.world?.every(Number.isFinite))?[...pt.world]:null);
  const wGood=i=>Boolean(k[i])&&k[i].score>=.42&&Boolean(W[i]);
  const P=i=>W[i];

  const clampSeg=(a,b,minL,maxL)=>{
    if(!a||!b)return;
    const d=sub(b,a),L=len(d);
    if(L<1e-4)return;
    const target=clamp(L,minL,maxL);
    if(Math.abs(target-L)<1e-4)return;
    const scale=target/L;
    b[0]=a[0]+d[0]*scale;b[1]=a[1]+d[1]*scale;b[2]=a[2]+d[2]*scale;
  };
  const clampPairSym=(iA,iB,minW,maxW)=>{
    if(!wGood(iA)||!wGood(iB))return;
    const mid=mix(W[iA],W[iB],.5),d=sub(W[iB],W[iA]),L=len(d);
    if(L<1e-4)return;
    const t=clamp(L,minW,maxW)*.5/L;
    W[iA]=[mid[0]-d[0]*t,mid[1]-d[1]*t,mid[2]-d[2]*t];
    W[iB]=[mid[0]+d[0]*t,mid[1]+d[1]*t,mid[2]+d[2]*t];
  };
  const shiftChild=(idx,delta)=>{if(W[idx])W[idx]=add(W[idx],delta);};

  clampPairSym(5,6,.20*H,.28*H);
  clampPairSym(11,12,.13*H,.20*H);

  // Regularize torso spine axis [5,6]<->[11,12] while anchoring pelvis position & preventing horizontal ragdoll tilt when seated/standing
  if([5,6,11,12].every(wGood)){
    const hipMid=mix(P(11),P(12),.5),shoMid=mix(P(5),P(6),.5);
    let spine=sub(shoMid,hipMid),spLen=len(spine);
    if(spLen>1e-3){
      const spTgt=clamp(spLen,.25*H,.34*H);
      let spDir=mul(spine,1/spLen);
      const isSupLying=o.posture?.support==='lying';
      const isSeated=o.posture?.support==='sitting';
      const minSpY=isSeated?.78:.55,tgtSpY=isSeated?.86:.68;
      if(!isSupLying&&spDir[1]<minSpY){
        const hMag=Math.hypot(spDir[0],spDir[2]);
        const maxH=Math.sqrt(1-tgtSpY*tgtSpY);
        spDir=hMag>1e-4?[spDir[0]/hMag*maxH,tgtSpY,spDir[2]/hMag*maxH]:[0,1,0];
      }
      const newSho=add(hipMid,mul(spDir,spTgt));
      const delta=sub(newSho,shoMid);
      if(len(delta)>.005){
        shiftChild(5,delta);shiftChild(6,delta);
        for(const ci of [0,1,2,3,4,7,8,9,10])shiftChild(ci,delta);
      }
    }
  }
  // Regularize hierarchical limbs from root -> middle -> tip (preserving observed 3D limb directions!)
  for(const [rootIdx,midIdx,tipIdx,min1,max1,min2,max2] of [
    [5,7,9,.15*H,.205*H,.13*H,.175*H],
    [6,8,10,.15*H,.205*H,.13*H,.175*H],
    [11,13,15,.21*H,.275*H,.20*H,.265*H],
    [12,14,16,.21*H,.275*H,.20*H,.265*H]
  ]){
    if(wGood(rootIdx)&&wGood(midIdx)){
      const oldMid=[...P(midIdx)];
      clampSeg(P(rootIdx),P(midIdx),min1,max1);
      shiftChild(tipIdx,sub(P(midIdx),oldMid));
    }
    if(wGood(midIdx)&&wGood(tipIdx)){
      clampSeg(P(midIdx),P(tipIdx),min2,max2);
    }
  }

  function tube(a,b,rings,sideHint,part,N=8,sideEnd=null){
    const diff=sub(b,a),L=len(diff);
    if(L<.012)return;
    const axis=mul(diff,1/L);
    const outPart=part===7?1:part===8?2:part;
    const circle=tubeCircle(N);
    for(let rIdx=0;rIdx<rings.length;rIdx++){
      const [t,rx,rz]=rings[rIdx];
      const rawSide=sideEnd?mix(sideHint,sideEnd,t):sideHint;
      let sVec=rawSide?sub(rawSide,mul(axis,dot(rawSide,axis))):cross(axis,[0,0,1]);
      if(len(sVec)<.01)sVec=cross(axis,[1,0,0]);
      if(len(sVec)<.01)sVec=cross(axis,[0,1,0]);
      sVec=norm(sVec);
      const front=norm(cross(sVec,axis));
      const center=mix(a,b,t);
      for(let j=0;j<N;j++){
        const dx=circle[j][0]*rx,dz=circle[j][1]*rz;
        verts.push(
          center[0]+(sVec[0]*dx+front[0]*dz),
          center[1]+(sVec[1]*dx+front[1]*dz),
          center[2]+(sVec[2]*dx+front[2]*dz)
        );
        if(pal)vColors.push(...partRgb(part,t,circle[j][1]));
      }
    }
    const base=verts.length/3-rings.length*N;
    for(let r=0;r<rings.length-1;r++){
      for(let j=0;j<N;j++){
        const u=base+r*N+j,v=base+r*N+(j+1)%N,c=u+N,d=v+N;
        indices.push(u,v,c,v,d,c);parts.push(outPart,outPart);
      }
    }
    for(const end of [0,rings.length-1]){
      const center=verts.length/3;
      verts.push(...mix(a,b,rings[end][0]));
      if(pal)vColors.push(...partRgb(part,rings[end][0],end===1?-1:0));
      for(let j=0;j<N;j++){
        const u=base+end*N+j,v=base+end*N+(j+1)%N;
        indices.push(center,...(end===0?[v,u]:[u,v]));parts.push(outPart);
      }
    }
  }

  function jointBall(center,rx,ry,rz,sideVec,upVec,part,N=6){
    if(!center)return;
    const u=norm(upVec&&len(upVec)>.05?upVec:[0,1,0]);
    let sV=sideVec?sub(sideVec,mul(u,dot(sideVec,u))):cross(u,[0,0,1]);
    if(len(sV)<.02)sV=cross(u,[1,0,0]);
    if(len(sV)<.02)sV=cross(u,[0,1,0]);
    sV=norm(sV);
    const fV=norm(cross(sV,u));
    const circle=tubeCircle(N);
    const outPart=part===7?1:part===8?2:part;
    const rings=[[-.68,.72],[0,1.0],[.68,.72]];
    const base=verts.length/3;
    for(const [vy,vr] of rings){
      const cPos=add(center,mul(u,vy*ry));
      for(let j=0;j<N;j++){
        const dx=circle[j][0]*rx*vr,dz=circle[j][1]*rz*vr;
        verts.push(cPos[0]+sV[0]*dx+fV[0]*dz,cPos[1]+sV[1]*dx+fV[1]*dz,cPos[2]+sV[2]*dx+fV[2]*dz);
        if(pal)vColors.push(...partRgb(part,.5+vy*.3,circle[j][1]));
      }
    }
    const botIdx=verts.length/3,topIdx=botIdx+1;
    const pBot=add(center,mul(u,-ry)),pTop=add(center,mul(u,ry));
    verts.push(...pBot);if(pal)vColors.push(...partRgb(part,0,0));
    verts.push(...pTop);if(pal)vColors.push(...partRgb(part,1,-1));
    for(let r=0;r<rings.length-1;r++){
      for(let j=0;j<N;j++){
        const i0=base+r*N+j,i1=base+r*N+(j+1)%N,i2=i0+N,i3=i1+N;
        indices.push(i0,i1,i2,i1,i3,i2);parts.push(outPart,outPart);
      }
    }
    const topRing=base+(rings.length-1)*N;
    for(let j=0;j<N;j++){
      const b0=base+j,b1=base+(j+1)%N,t0=topRing+j,t1=topRing+(j+1)%N;
      indices.push(botIdx,b1,b0,topIdx,t0,t1);parts.push(outPart,outPart);
    }
  }

  let side=[1,0,0],width=.235*H;
  if(wGood(5)&&wGood(6)){
    side=norm(sub(P(6),P(5)));
    width=clamp(len(sub(P(6),P(5))),.21*H,.26*H);
  }else if(wGood(11)&&wGood(12)){
    side=norm(sub(P(12),P(11)));
    width=clamp(len(sub(P(12),P(11)))*1.42,.21*H,.26*H);
  }else if(o.viewpoint?.headBasis){
    side=mul(o.viewpoint.headBasis.right,-1);
    width=.235*H;
  }

  const trunkScale=clamp(o.bodyShape?.torsoScale||1,.88,1.12);
  let torsoUp=[0,1,0];
  let synthHipL=null,synthHipR=null;
  if([5,6,11,12].every(wGood)){
    // Full torso + deltoid shoulder yoke + pelvis cap with smooth shoulder-to-hip twist
    const hip=mix(P(11),P(12),.5),shoulder=mix(P(5),P(6),.5);
    torsoUp=norm(sub(shoulder,hip));
    const sideHip=norm(sub(P(12),P(11))),sideSho=norm(sub(P(6),P(5)));
    const hw=clamp(len(sub(P(12),P(11)))*.64,width*.34,width*.54);
    const trunkRings=[
      [0,hw*.96,width*.27],
      [.16,hw*1.02,width*.30],
      [.40,width*.38,width*.25],
      [.68,width*.47,width*.30],
      [.88,width*.51,width*.28],
      [1,width*.42,width*.21]
    ];
    tube(hip,shoulder,trunkRings.map(([t,x,z])=>[t,x*trunkScale,z]),sideHip,0,10,sideSho);
    tube(P(5),P(6),[[0,.065,.068],[.5,.088,.092],[1,.065,.068]],torsoUp,0,8);
    tube(P(11),P(12),[[0,hw*.38,hw*.35],[.5,hw*.44,hw*.39],[1,hw*.38,hw*.35]],torsoUp,0,8);
    for(const hi of [11,12])jointBall(P(hi),hw*.36,hw*.36,hw*.36,sideHip,torsoUp,6,6);
  }else if([5,6].every(wGood)){
    // Upper-body / desk view: shoulders visible while hips are outside frame or occluded.
    const shoulder=mix(P(5),P(6),.5);
    const seatedDesk=o.posture?.support==='sitting'&&o.posture?.style?.seat!=='floor'&&!o.proxy;
    let drop;
    if(seatedDesk){
      drop=.30*H;
    }else{
      const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360));
      const cy=cfg.cameraHeight-(cfg.groundOffset||0);
      const zTorso=Math.max(.25,-shoulder[2]);
      const bottomPx=o.bbox?Math.min(cfg.height,o.bbox[1]+o.bbox[3]):cfg.height;
      const minObservedY=cy-(bottomPx-cfg.height/2)*zTorso/f;
      drop=clamp(shoulder[1]-minObservedY,width*.45,width*1.12);
    }
    const chestBase=[shoulder[0],shoulder[1]-drop,shoulder[2]];
    torsoUp=norm(sub(shoulder,chestBase));
    const chestRings=[
      [0,width*.39*trunkScale,width*.25],
      [.35,width*.45*trunkScale,width*.29],
      [.78,width*.50*trunkScale,width*.29],
      [1,width*.42*trunkScale,width*.21]
    ];
    tube(chestBase,shoulder,chestRings,side,0,10);
    tube(P(5),P(6),[[0,.064,.068],[.5,.086,.090],[1,.064,.068]],torsoUp,0,8);
    if(seatedDesk){
      const hw=.09*H;
      synthHipL=add(chestBase,mul(side,-hw));
      synthHipR=add(chestBase,mul(side,hw));
      tube(synthHipL,synthHipR,[[0,.068,.064],[.5,.076,.070],[1,.068,.064]],torsoUp,6,8);
    }
  }else if(wGood(0)&&o.bbox){
    // Close-up head + visible collar/shirt inside person bbox before BodyPix finishes.
    const head=P(0),rHead=clamp(H*.056,.082,.104);
    const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360)),cy=cfg.cameraHeight-(cfg.groundOffset||0);
    const zHead=Math.max(.25,-head[2]);
    const bottomPx=Math.min(cfg.height,o.bbox[1]+o.bbox[3]);
    const bottomY=cy-(bottomPx-cfg.height/2)*zHead/f;
    const neckBase=add(head,[0,-rHead*1.45,0]);
    if(neckBase[1]-bottomY>rHead*.55){
      const collarW=clamp((o.bbox[2]*zHead/f)*.44,rHead*1.45,.26);
      const chestBottom=[head[0],Math.max(bottomY,neckBase[1]-collarW*1.15),head[2]];
      tube(chestBottom,neckBase,[
        [0,collarW,collarW*.52],
        [.55,collarW*1.04,collarW*.54],
        [1,rHead*.46,rHead*.44]
      ],side,0,10);
    }
  }

  // Smooth anatomical limbs scaled to human height H (plus shoulder/elbow/knee joint spheres)
  const spec=[
    [5,7,.052,.042,1],[7,9,.039,.028,7],[6,8,.052,.042,1],[8,10,.039,.028,7],
    [11,13,.076,.054,6],[13,15,.052,.034,6],[12,14,.076,.054,6],[14,16,.052,.034,6]
  ];
  for(const [i,j,r0,r1,limbPart] of spec){
    if(!wGood(i)||!wGood(j))continue;
    const L=len(sub(P(j),P(i))),ratio=o.bodyShape?.radii?.[i+'-'+j];
    const r=ratio?clamp(L*ratio,.024,.10):r0*(H/1.7);
    const end=ratio?r*.72:r1*(H/1.7);
    tube(P(i),P(j),[[0,r*.88,r*.85],[.22,r,r*.92],[.66,(r+end)/2,(r+end)*.45],[1,end,end*.9]],side,limbPart,8);
  }
  for(const [jIdx,rJ,pJ] of [[5,.056,0],[6,.056,0],[7,.040,7],[8,.040,7],[13,.053,6],[14,.053,6]]){
    if(wGood(jIdx))jointBall(P(jIdx),rJ*(H/1.7),rJ*(H/1.7),rJ*(H/1.7),side,torsoUp,pJ,6);
  }

  // Oriented 3D Head + Neck + Facial Nose Feature (cranium-centered with cervical guard so upright CCTV heads stay poised!)
  let headCenter=null;
  if(wGood(3)&&wGood(4)){
    const earMid=mix(P(3),P(4),.5);
    headCenter=wGood(0)?mix(earMid,P(0),.16):earMid;
  }else if(wGood(0)){
    headCenter=[...P(0)];
  }else{
    const facePts=[0,1,2,3,4].map(i=>k[i]).filter(p=>p&&p.score>=.15&&p.world?.every(Number.isFinite));
    if(facePts.length){
      headCenter=mul(facePts.reduce((acc,p)=>add(acc,p.world),[0,0,0]),1/facePts.length);
    }else if([5,6].every(wGood)){
      const shMid=mix(P(5),P(6),.5);
      headCenter=add(shMid,mul(torsoUp,clamp(H*.145,.21,.28)));
    }
  }
  if(headCenter){
    const r=clamp(H*.056,.082,.104);
    const shoMid=[5,6].every(wGood)?mix(P(5),P(6),.5):null;
    const neck=shoMid?add(shoMid,mul(torsoUp,-.02)):add(headCenter,[0,-r*1.65,0]);
    let headSide=side;
    if(o.viewpoint?.headBasis){
      headSide=norm(mul(o.viewpoint.headBasis.right,-1));
    }else if(wGood(3)&&wGood(4)){
      headSide=norm(sub(P(4),P(3)));
    }else if(wGood(1)&&wGood(2)){
      headSide=norm(sub(P(2),P(1)));
    }
    // Constrain cervical stretch & excessive depth-noise forward protrusion relative to shoulders!
    if(shoMid){
      const dNeck=sub(headCenter,shoMid);
      const nLen=len(dNeck);
      if(nLen>.02){
        const tgtLen=clamp(nLen,.115*H,.165*H);
        if(Math.abs(tgtLen-nLen)>.005)headCenter=add(shoMid,mul(dNeck,tgtLen/nLen));
      }else{
        headCenter=add(shoMid,mul(torsoUp,.14*H));
      }
      const fwdAxis=norm(cross(mul(side,-1),torsoUp));
      const dAfter=sub(headCenter,shoMid);
      const fwdProj=dot(dAfter,fwdAxis);
      const maxFwd=.045*H;
      if(Math.abs(fwdProj)>maxFwd){
        headCenter=add(headCenter,mul(fwdAxis,(Math.sign(fwdProj)*maxFwd-fwdProj)));
      }
    }
    const head=headCenter;
    let up=norm(sub(head,shoMid||neck));
    if(len(sub(head,shoMid||neck))<.04)up=[0,1,0];
    if(o.viewpoint?.headBasis)up=norm(mix(up,o.viewpoint.headBasis.up,.45));
    let headFront=cross(mul(headSide,-1),up);
    if(len(headFront)<.01)headFront=[0,0,1];
    headFront=norm(headFront);

    const a=add(head,mul(up,-r*.82)),b=add(head,mul(up,r*1.12));
    tube(a,b,[[0,r*.54,r*.58],[.22,r*.84,r*.92],[.54,r*.94,r*1.04],[.84,r*.76,r*.84],[1,.01,.01]],headSide,2,10);
    const noseBase=add(head,mul(headFront,r*.78)),noseTip=add(add(head,mul(up,-r*.08)),mul(headFront,r*1.16));
    tube(noseBase,noseTip,[[0,r*.20,r*.22],[1,r*.07,r*.08]],headSide,8,6);
    tube(neck,add(head,mul(up,-r*.35)),[[0,r*.44,r*.44],[1,r*.42,r*.42]],headSide,8,8);
  }

  // Hands and shoes: always finish wrists & ankles cleanly even without 33-landmark fingers/toes
  const all=o.landmarks;
  const yawRad=Number.isFinite(o.yaw)?o.yaw:(Number.isFinite(o.viewpoint?.bodyYaw)?o.viewpoint.bodyYaw*Math.PI/180:0);
  const footFwd=[Math.sin(yawRad),0,Math.cos(yawRad)];

  // Synthesize natural seated thighs/shins/shoes when a chair-seated person's legs are hidden behind a desk
  const floorBase=Number.isFinite(cfg.floorY)?cfg.floorY:0;
  if(o.posture?.support==='sitting'&&o.posture?.style?.seat!=='floor'&&!o.proxy){
    const sRatio=H/1.7;
    const thighLen=.24*H;
    const hipL=wGood(11)?P(11):synthHipL;
    const hipR=wGood(12)?P(12):synthHipR;
    for(const [hPt,kIdx,aIdx] of [[hipL,13,15],[hipR,14,16]]){
      if(!hPt)continue;
      const needThigh=!wGood(kIdx);
      const needShin=!wGood(aIdx);
      if(!needThigh&&!needShin)continue;
      const kPt=wGood(kIdx)?P(kIdx):[hPt[0]+footFwd[0]*thighLen,Math.max(floorBase+.34*sRatio,hPt[1]-.035*sRatio),hPt[2]+footFwd[2]*thighLen];
      if(needThigh){
        const r0=.074*sRatio,r1=.052*sRatio;
        tube(hPt,kPt,[[0,r0*.88,r0*.85],[.22,r0,r0*.92],[.66,(r0+r1)/2,(r0+r1)*.45],[1,r1,r1*.9]],side,6,8);
        jointBall(kPt,.051*sRatio,.051*sRatio,.051*sRatio,side,torsoUp,6,6);
      }
      if(needShin){
        const aPt=[kPt[0]+footFwd[0]*.035*sRatio,Math.max(floorBase+.04*sRatio,kPt[1]-.24*H),kPt[2]+footFwd[2]*.035*sRatio];
        const r0=.050*sRatio,r1=.033*sRatio;
        tube(kPt,aPt,[[0,r0*.88,r0*.85],[.22,r0,r0*.92],[.66,(r0+r1)/2,(r0+r1)*.45],[1,r1,r1*.9]],side,6,8);
        const shoeA=[aPt[0]-footFwd[0]*.035*sRatio,aPt[1]-.022*sRatio,aPt[2]-footFwd[2]*.035*sRatio];
        const shoeB=[aPt[0]+footFwd[0]*.13*sRatio,shoeA[1]+.005,aPt[2]+footFwd[2]*.13*sRatio];
        tube(shoeA,shoeB,[[0,.038,.034],[.45,.042,.032],[1,.034,.022]],side,4,6);
      }
    }
  }
  for(const [sideTag,wIdx,fIdx,aIdx,toeIdx] of [['L',9,19,15,31],['R',10,20,16,32]]){
    if(wGood(wIdx)){
      const handTip=(all?.[fIdx]?.score>=.42&&all[fIdx].world?.every(Number.isFinite))
        ?clamp(len(sub(all[fIdx].world,P(wIdx))),.06,.11)
        :0;
      if(handTip>0){
        const dir=norm(sub(all[fIdx].world,P(wIdx)));
        tube(P(wIdx),add(P(wIdx),mul(dir,handTip)),[[0,.028,.020],[.5,.034,.022],[1,.018,.014]],side,3,6);
      }else{
        const eIdx=sideTag==='L'?7:8;
        const armDir=wGood(eIdx)?norm(sub(P(wIdx),P(eIdx))):[0,-1,0];
        tube(P(wIdx),add(P(wIdx),mul(armDir,.085*(H/1.7))),[[0,.026,.019],[.55,.032,.020],[1,.016,.012]],side,3,6);
      }
    }
    if(wGood(aIdx)){
      const footLen=.145*(H/1.7);
      const heelPos=add(P(aIdx),mul(footFwd,-.035*(H/1.7)));
      const toePos=(all?.[toeIdx]?.score>=.42&&all[toeIdx].world?.every(Number.isFinite))
        ?add(P(aIdx),mul(norm(sub(all[toeIdx].world,P(aIdx))),footLen))
        :add(P(aIdx),mul(footFwd,footLen));
      const shoeA=[heelPos[0],heelPos[1]-.022*(H/1.7),heelPos[2]];
      const shoeB=[toePos[0],Math.min(shoeA[1]+.01,toePos[1]-.012*(H/1.7)),toePos[2]];
      tube(shoeA,shoeB,[[0,.038,.034],[.45,.042,.032],[1,.034,.022]],side,4,6);
    }
  }

  if(!verts.length)return null;
  return {
    positions:new Float32Array(verts),
    colors:pal&&vColors.length===verts.length?new Float32Array(vColors):null,
    indices:new Uint32Array(indices),
    parts,
    method:(o.bodyShape?'Anatomical V21 mesh + observed widths':'Anatomical V21 mesh + regularized proportions')+(pal?' + sampled attire':''),
    vertices:verts.length/3
  };
}

// Extract additional indoor furniture & architectural fixtures from SegFormer ADE20K + Depth
// when COCO-SSD missed them (desks, cabinets, doors, windows, shelves, swivel chairs, beds, monitors, whiteboards, paintings).
const SEMANTIC_OBJECT_MAP={
  chair:'chair','swivel chair':'chair',armchair:'chair',stool:'chair',seat:'chair',ottoman:'chair',
  bench:'bench',
  table:'dining table',desk:'desk','coffee table':'dining table',counter:'desk',countertop:'desk',bar:'desk',booth:'desk',
  sofa:'couch',couch:'couch',bed:'bed',
  cabinet:'cabinet',wardrobe:'cabinet','chest of drawers':'cabinet',sideboard:'cabinet',chest:'cabinet',drawer:'cabinet',dresser:'cabinet',closet:'cabinet',locker:'cabinet',
  shelf:'shelf',bookcase:'bookcase',rack:'shelf',stand:'shelf',pedestal:'shelf',
  television:'tv','crt screen':'tv',monitor:'tv',computer:'laptop',
  screen:'screen','bulletin board':'screen',blackboard:'screen',mirror:'painting',
  painting:'painting',picture:'painting',poster:'painting',clock:'clock',
  lamp:'lamp',chandelier:'lamp',sconce:'lamp',light:'lamp',
  refrigerator:'refrigerator',stove:'cabinet',oven:'cabinet',microwave:'cabinet',dishwasher:'cabinet',washer:'cabinet',sink:'cabinet',
  door:'door',windowpane:'windowpane',window:'windowpane',blind:'windowpane',
  partition:'partition',fence:'partition',railing:'partition',bannister:'partition',column:'partition',pillar:'partition',
  box:'box',case:'box',crate:'box',basket:'box',ashcan:'box','trash can':'box',suitcase:'backpack',tray:'book',blanket:'pillow',towel:'pillow',
  plant:'potted plant',flora:'potted plant',flower:'potted plant',pot:'potted plant',vase:'vase',
  pillow:'pillow',cushion:'pillow',bag:'backpack',book:'book',bottle:'bottle',fan:'lamp','air conditioner':'tv',radiator:'cabinet',fireplace:'cabinet',sculpture:'vase'
};
const LARGE_SEMANTIC_CLASSES=new Set(['dining table','couch','bed','windowpane','door','refrigerator','cabinet','bookcase','shelf','partition']);

// Workers publish a new result for each segmentation. Cache only the immutable
// image-space components; detector overlap and depth remain frame-dependent.
const componentCache=new WeakMap();
function semanticComponents(semantic){
  const cached=componentCache.get(semantic);
  if(cached&&cached.map===semantic.map&&cached.labels===semantic.labels&&
     cached.width===semantic.width&&cached.height===semantic.height)return cached.components;
  const W=semantic.width,H=semantic.height;
  const visited=new Uint8Array(W*H);
  const components=[];
  for(let start=0;start<W*H;start++){
    if(visited[start])continue;
    const rawId=semantic.map[start];
    const rawLabel=(semantic.labels[rawId]||'').toLowerCase();
    const mapped=SEMANTIC_OBJECT_MAP[rawLabel];
    if(!mapped){visited[start]=1;continue;}
    const queue=[start];
    visited[start]=1;
    let minX=W,minY=H,maxX=0,maxY=0;
    for(let q=0;q<queue.length;q++){
      const idx=queue[q],x=idx%W,y=Math.floor(idx/W);
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
      for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
        const nx=x+dx,ny=y+dy,nIdx=ny*W+nx;
        if(nx>=0&&ny>=0&&nx<W&&ny<H&&!visited[nIdx]&&semantic.map[nIdx]===rawId){
          visited[nIdx]=1;queue.push(nIdx);
        }
      }
    }
    const ratio=queue.length/(W*H);
    const minRatio=LARGE_SEMANTIC_CLASSES.has(mapped)?.0055:.0025;
    if(ratio<minRatio||queue.length<10)continue;
    const samples=[];
    const stride=Math.max(1,Math.floor(queue.length/80));
    for(let k=0;k<queue.length;k+=stride)samples.push(queue[k]);
    components.push({minX,minY,maxX,maxY,rawLabel,mapped,ratio,samples});
  }
  componentCache.set(semantic,{map:semantic.map,labels:semantic.labels,width:W,height:H,components});
  return components;
}

function extractSemanticObjects(semantic,field,existingItems,cfg){
  if(!semantic||!field||!cfg)return [];
  const W=semantic.width,H=semantic.height,found=[];
  let nextIdx=1;
  for(const {minX,minY,maxX,maxY,rawLabel,mapped,ratio,samples} of semanticComponents(semantic)){
    const bbox=[
      minX/W*cfg.width,
      minY/H*cfg.height,
      Math.max(12,(maxX-minX+1)/W*cfg.width),
      Math.max(12,(maxY-minY+1)/H*cfg.height)
    ];
    // Skip if already covered by a primary detector object of compatible category.
    const family=c=>({'dining table':'desk',table:'desk',monitor:'tv',screen:'tv',sofa:'couch'}[c]||c);
    const duplicate=(existingItems||[]).some(e=>family(e.class)===family(mapped)&&e.bbox&&
      (C.iou(e.bbox,bbox)>.28||C.overlapFraction(bbox,e.bbox)>.55));
    if(duplicate)continue;
    // Sample depth strictly on semantic component pixels
    const depths=[];
    for(const idx of samples){
      const u=clamp(Math.round((idx%W)/(W-1)*(field.width-1)),0,field.width-1);
      const v=clamp(Math.round(Math.floor(idx/W)/(H-1)*(field.height-1)),0,field.height-1);
      const d=field.depths[v*field.width+u];
      if(Number.isFinite(d))depths.push(d);
    }
    depths.sort((a,b)=>a-b);
    const medDepth=depths.length?depths[Math.floor(depths.length*.35)]:null;
    found.push({
      id:'S'+(nextIdx++),
      class:mapped,
      semanticLabel:rawLabel,
      score:clamp(.50+Math.min(.38,ratio*2.2),.50,.88),
      bbox,
      semanticSource:true,
      semanticDepth:medDepth
    });
  }
  return found.sort((a,b)=>b.score-a.score).slice(0,26);
}

// Fit a plane by deterministic RANSAC over a candidate index set.
function fitPlaneRansac(cloud,points,minRatio=.52,tolScale=.052){
  if(points.length<45)return null;
  const at=i=>Array.from(cloud.positions.subarray(i*3,i*3+3));
  const step=Math.max(1,Math.floor(points.length/420));
  const subset=points.filter((_,i)=>i%step===0);
  if(subset.length<12)return null;
  let best=null;
  for(let n=0;n<64;n++){
    const a=at(subset[(n*17)%subset.length]);
    const b=at(subset[(n*47+19)%subset.length]);
    const c=at(subset[(n*89+53)%subset.length]);
    let normal=norm(cross(sub(b,a),sub(c,a)));
    if(len(normal)<.9)continue;
    if(normal[2]<0&&Math.abs(normal[2])>.5)normal=mul(normal,-1);
    const offset=dot(normal,a),tol=tolScale*Math.max(.7,Math.abs(a[2]));
    let hits=0,error=0;
    for(const i of subset){
      const p=at(i),d=Math.abs(dot(normal,p)-offset);
      if(d<tol){hits++;error+=d;}
    }
    if(!best||hits>best.hits)best={normal,offset,tol,hits,error,ratio:hits/subset.length};
  }
  if(!best||best.ratio<minRatio)return null;
  return best;
}

function snapPointsToPlane(cloud,points,plane,cfg,blend=.92,tolMul=3.2){
  const origin=[0,cfg.cameraHeight-(cfg.groundOffset||0),0];
  let adjusted=0;
  for(const i of points){
    const p=Array.from(cloud.positions.subarray(i*3,i*3+3));
    const d=dot(plane.normal,p)-plane.offset;
    if(Math.abs(d)<plane.tol*tolMul){
      const ray=sub(p,origin),denom=dot(plane.normal,ray);
      if(Math.abs(denom)>.001){
        const t=(plane.offset-dot(plane.normal,origin))/denom;
        if(t>.62&&t<1.48){
          const target=add(origin,mul(ray,t));
          const snapped=mix(p,target,blend);
          cloud.positions.set(snapped,i*3);
          if(cloud.depths)cloud.depths[i]=-snapped[2];
          adjusted++;
        }
      }
    }
  }
  return adjusted;
}

// Edge-preserving 8-neighbor Gaussian bilateral depth smoother over structural background vertices to eliminate micro-pitting.
function smoothBackgroundGrid(cloud,hidden,groups,passes=3){
  const W=cloud.width,H=cloud.height;
  if(!W||!H)return;
  const offsets=[[-1,0,2],[1,0,2],[0,-1,2],[0,1,2],[-1,-1,1],[1,-1,1],[-1,1,1],[1,1,1]];
  for(let pass=0;pass<passes;pass++){
    const next=new Float32Array(cloud.positions);
    for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){
      const i=y*W+x;
      if(hidden[i]||groups[i]<1||groups[i]>3)continue;
      const z0=-cloud.positions[i*3+2];
      const sigma=Math.max(.08,z0*.065);
      let sx=cloud.positions[i*3]*4,sy=cloud.positions[i*3+1]*4,sz=cloud.positions[i*3+2]*4,sw=4;
      for(const [dx,dy,spatialW] of offsets){
        const nIdx=(y+dy)*W+(x+dx);
        if(hidden[nIdx]||groups[nIdx]!==groups[i])continue;
        const zn=-cloud.positions[nIdx*3+2];
        const diff=zn-z0;
        if(Math.abs(diff)<sigma*2.2){
          const w=spatialW*Math.exp(-((diff*diff)/(sigma*sigma)));
          sx+=cloud.positions[nIdx*3]*w;sy+=cloud.positions[nIdx*3+1]*w;sz+=cloud.positions[nIdx*3+2]*w;sw+=w;
        }
      }
      if(sw>4){
        next[i*3]=sx/sw;next[i*3+1]=sy/sw;next[i*3+2]=sz/sw;
        if(cloud.depths)cloud.depths[i]=-sz/sw;
      }
    }
    cloud.positions.set(next);
  }
}

// Compute per-vertex 3D normals on the structured depth grid.
function computeGridNormals(cloud){
  const W=cloud.width,H=cloud.height,normals=new Float32Array(cloud.count*3);
  const at=(x,y)=>{
    const i=clamp(y,0,H-1)*W+clamp(x,0,W-1);
    return[cloud.positions[i*3],cloud.positions[i*3+1],cloud.positions[i*3+2]];
  };
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const dx=sub(at(x+1,y),at(x-1,y));
    const dy=sub(at(x,y-1),at(x,y+1)); // +Y up in world (v=0 is top, v=H-1 is bottom)
    let n=cross(dx,dy); // right x up = +Z (toward camera)
    const L=len(n);
    if(L>1e-5)n=mul(n,1/L);else n=[0,0,1];
    normals.set(n,(y*W+x)*3);
  }
  return normals;
}

// Build an inward-facing 3D room shell (dollhouse backface-culled walls + floor + corner wireframe)
// and inpaint background surfaces behind foreground people so occluded areas have zero black holes/dots.
function buildOcclusionAndRoom(cloud,occludedPerson,planes,cfg,droppedGap=null){
  const W=cloud.width,H=cloud.height;
  const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360));
  const cy=cfg.cameraHeight-(cfg.groundOffset||0);
  const origin=[0,cy,0];
  const bgDepths=new Float32Array(cloud.count);
  for(let i=0;i<cloud.count;i++){
    bgDepths[i]=cloud.depths?cloud.depths[i]:-cloud.positions[i*3+2];
  }

  // 1. Estimate room bounding box from observed background points & fitted planes
  const xs=[],ys=[],zs=[];
  for(let i=0;i<cloud.count;i++){
    if(cloud.hidden?.[i])continue;
    xs.push(cloud.positions[i*3]);
    ys.push(cloud.positions[i*3+1]);
    zs.push(cloud.positions[i*3+2]);
  }
  xs.sort((a,b)=>a-b);ys.sort((a,b)=>a-b);zs.sort((a,b)=>a-b);
  const pct=(arr,q)=>arr.length?arr[clamp(Math.floor(arr.length*q),0,arr.length-1)]:0;

  let floorY=ys.length?Math.min(0,pct(ys,.04)):0;
  let ceilY=ys.length?Math.max(cy+.75,pct(ys,.97),floorY+2.45):2.6;
  let backZ=zs.length?Math.min(-1.6,pct(zs,.05)):-3.2; // most negative Z = farthest wall
  let leftX=xs.length?Math.min(-1.2,pct(xs,.03)):-2.0;
  let rightX=xs.length?Math.max(1.2,pct(xs,.97)):2.0;
  const frontZ=-.15;

  const confirmed={floor:false,ceiling:false,backWall:false,leftWall:false,rightWall:false};
  for(const pl of planes){
    const [nx,ny,nz]=pl.normal;
    if(pl.label==='floor'||ny>.52){
      const yEst=(pl.offset-nz*(backZ*.5))/Math.max(.35,ny);
      if(Number.isFinite(yEst)&&yEst>cy-2.8&&yEst<cy-.15){floorY=yEst;confirmed.floor=true;}
    }else if(pl.label==='ceiling'||ny<-.58){
      const yEst=(pl.offset-nz*(backZ*.5))/Math.min(-.35,ny);
      if(Number.isFinite(yEst)&&yEst>cy+.15&&yEst<cy+3.5){ceilY=yEst;confirmed.ceiling=true;}
    }else if(Math.abs(nz)>=Math.abs(nx)&&Math.abs(nz)>.45){
      const zEst=(pl.offset-ny*cy)/nz;
      if(Number.isFinite(zEst)&&zEst<-.5&&zEst>-14){backZ=Math.min(backZ,zEst);confirmed.backWall=true;}
    }else if(nx>.45){
      const xEst=(pl.offset-ny*cy-nz*(backZ*.5))/nx;
      if(Number.isFinite(xEst)&&xEst<-.3&&xEst>-10){leftX=Math.min(leftX,xEst);confirmed.leftWall=true;}
    }else if(nx<-.45){
      const xEst=(pl.offset-ny*cy-nz*(backZ*.5))/nx;
      if(Number.isFinite(xEst)&&xEst>.3&&xEst<10){rightX=Math.max(rightX,xEst);confirmed.rightWall=true;}
    }
  }
  ceilY=clamp(Math.max(ceilY,floorY+2.2),floorY+2.2,floorY+3.45);
  if(rightX-leftX<2.0){const mid=(leftX+rightX)/2;leftX=mid-1.1;rightX=mid+1.1;}

  // 2. Reconstruct continuous background surface behind foreground people & torn cracks (Occlusion Inpainting)
  // Dilate person mask by 2 grid cells and absorb torn boundary gap cells so zero cracks/holes survive.
  const occDilated=new Uint8Array(occludedPerson);
  for(let pass=0;pass<2;pass++){
    const src=new Uint8Array(occDilated);
    for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){
      const i=y*W+x;
      if(src[i])continue;
      if(src[i-1]||src[i+1]||src[i-W]||src[i+W])occDilated[i]=1;
    }
  }
  if(droppedGap){
    for(let i=0;i<cloud.count;i++)if(droppedGap[i])occDilated[i]=1;
  }
  let occludedCount=0;
  for(let i=0;i<cloud.count;i++){
    if(occDilated[i]){
      occludedCount++;
      cloud.hidden[i]=1;
    }
  }
  // Drop observed surface triangles touching dilated halo vertices so no spikes protrude from the wall
  if(occludedCount>0&&cloud.indices?.length){
    const cleanIx=[];
    for(let n=0;n<cloud.indices.length;n+=3){
      const a=cloud.indices[n],b=cloud.indices[n+1],c=cloud.indices[n+2];
      if(occDilated[a]||occDilated[b]||occDilated[c])continue;
      cleanIx.push(a,b,c);
    }
    cloud.indices=new Uint32Array(cleanIx);
  }
  let occludedMesh=null;
  if(occludedCount>0){
    // Use EXACT rectified pixel rays (rotated by -camPitch) so tilted CCTV cameras NEVER warp occluded walls!
    const camPitch=cloud.camPitch||0,cp=Math.cos(-camPitch),sp=Math.sin(-camPitch);
    const rayAt=(u,v)=>{
      const rx=(u*cfg.width-cfg.width/2)/f,ry0=-(v*cfg.height-cfg.height/2)/f,rz0=-1;
      return [rx,ry0*cp-rz0*sp,ry0*sp+rz0*cp];
    };
    const bgT=new Float32Array(cloud.count);
    for(let i=0;i<cloud.count;i++){
      const r=rayAt(cloud.uvs[i*2],cloud.uvs[i*2+1]);
      const p=[cloud.positions[i*3]-origin[0],cloud.positions[i*3+1]-origin[1],cloud.positions[i*3+2]-origin[2]];
      const denom=dot(r,r)||1;
      bgT[i]=clamp(dot(p,r)/denom,.3,16);
    }
    const filledT=new Float32Array(bgT);
    const hitPlaneId=new Int16Array(cloud.count).fill(-1);
    for(let y=0;y<H;y++){
      for(let x=0;x<W;x++){
        const i=y*W+x;
        if(!occDilated[i])continue;
        const fgT=bgT[i];
        const minValidBgT=occludedPerson[i]?fgT*.92:fgT*.85;
        const rayDir=rayAt(cloud.uvs[i*2],cloud.uvs[i*2+1]);

        // First try confirmed rectified room planes along this exact rotated pixel ray
        let planeT=Infinity,bestPlId=-1;
        for(let pi=0;pi<planes.length;pi++){
          const pl=planes[pi],denom=dot(pl.normal,rayDir);
          if(Math.abs(denom)>1e-3){
            const tHit=(pl.offset-dot(pl.normal,origin))/denom;
            if(tHit>=minValidBgT&&tHit<14&&tHit<planeT){planeT=tHit;bestPlId=pi;}
          }
        }
        // Fallback: intersect bounded room box (floor, ceiling, backWall, sideWalls) along rectified ray
        if(!Number.isFinite(planeT)){
          const candidates=[];
          if(rayDir[2]<-1e-3){const t=(backZ-origin[2])/rayDir[2];if(t>0)candidates.push([t,100]);}
          if(rayDir[1]<-1e-3){const t=(floorY-cy)/rayDir[1];if(t>0)candidates.push([t,101]);}
          if(rayDir[1]>1e-3){const t=(ceilY-cy)/rayDir[1];if(t>0)candidates.push([t,102]);}
          if(rayDir[0]<-1e-3){const t=(leftX-origin[0])/rayDir[0];if(t>0)candidates.push([t,103]);}
          if(rayDir[0]>1e-3){const t=(rightX-origin[0])/rayDir[0];if(t>0)candidates.push([t,104]);}
          const validBoxHits=candidates.filter(([t])=>t>=minValidBgT&&t<15).sort((a,b)=>a[0]-b[0]);
          if(validBoxHits.length){planeT=validBoxHits[0][0];bestPlId=validBoxHits[0][1];}
        }
        hitPlaneId[i]=bestPlId;

        // Gather 4-directional boundary background ray distances & colors from surrounding observed scene
        let sumW=0,sumT=0,sumR=0,sumG=0,sumB=0;
        for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]){
          let sx=x+dx,sy=y+dy,steps=1;
          while(sx>=0&&sy>=0&&sx<W&&sy<H&&steps<Math.max(W,H)){
            const si=sy*W+sx;
            if(!cloud.hidden[si]&&!occDilated[si]&&bgT[si]>=minValidBgT*.92){
              const w=1/steps;
              sumW+=w;sumT+=bgT[si]*w;
              sumR+=cloud.colors[si*3]*w;
              sumG+=cloud.colors[si*3+1]*w;
              sumB+=cloud.colors[si*3+2]*w;
              break;
            }
            sx+=dx;sy+=dy;steps++;
          }
        }
        const boundaryT=sumW>0?sumT/sumW:null;
        const hasPlane=Number.isFinite(planeT);
        const estT=hasPlane&&boundaryT!=null
          ?(confirmed.backWall||confirmed.floor?planeT*.94+boundaryT*.06:planeT*.60+boundaryT*.40)
          :(hasPlane?planeT:(boundaryT??-backZ));
        filledT[i]=clamp(hasPlane?estT:Math.max(fgT+.12,estT),.45,14);
        if(sumW>0){
          cloud.colors[i*3]=(sumR/sumW)*.98;
          cloud.colors[i*3+1]=(sumG/sumW)*.98;
          cloud.colors[i*3+2]=(sumB/sumW)*.99;
        }else{
          cloud.colors[i*3]=.38;cloud.colors[i*3+1]=.48;cloud.colors[i*3+2]=.54;
        }
      }
    }

    // Plane-aware 8-neighbor Gaussian smoothing on depth & colors so inpainted patches have zero stripes/corners stay crisp!
    const smoothOffsets=[[-1,0,2],[1,0,2],[0,-1,2],[0,1,2],[-1,-1,1],[1,-1,1],[-1,1,1],[1,1,1]];
    for(let pass=0;pass<3;pass++){
      const next=new Float32Array(filledT);
      for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){
        const i=y*W+x;
        if(!occDilated[i])continue;
        const pid=hitPlaneId[i];
        let sVal=filledT[i]*4,sW=4;
        for(const [dx,dy,nw] of smoothOffsets){
          const n=(y+dy)*W+(x+dx);
          if(occDilated[n]&&hitPlaneId[n]===pid){sVal+=filledT[n]*nw;sW+=nw;}
        }
        next[i]=sVal/sW;
      }
      filledT.set(next);
    }
    for(let pass=0;pass<2;pass++){
      const nextCol=new Float32Array(cloud.colors);
      for(let y=1;y<H-1;y++)for(let x=1;x<W-1;x++){
        const i=y*W+x;
        if(!occDilated[i])continue;
        const pid=hitPlaneId[i];
        let sr=cloud.colors[i*3]*4,sg=cloud.colors[i*3+1]*4,sb=cloud.colors[i*3+2]*4,sw=4;
        for(const [dx,dy,nw] of smoothOffsets){
          const n=(y+dy)*W+(x+dx);
          if(occDilated[n]&&hitPlaneId[n]===pid){
            sr+=cloud.colors[n*3]*nw;sg+=cloud.colors[n*3+1]*nw;sb+=cloud.colors[n*3+2]*nw;sw+=nw;
          }
        }
        nextCol[i*3]=sr/sw;nextCol[i*3+1]=sg/sw;nextCol[i*3+2]=sb/sw;
      }
      cloud.colors.set(nextCol);
    }

    // Build compact mesh covering occluded cells + 1-ring boundary stitch using RECTIFIED 3D rays!
    const include=new Uint8Array(cloud.count);
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
      const i=y*W+x;
      if(!occDilated[i])continue;
      include[i]=1;
      for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]]){
        const nx=x+dx,ny=y+dy;
        if(nx>=0&&ny>=0&&nx<W&&ny<H){
          const ni=ny*W+nx;
          if(!cloud.hidden[ni])include[ni]=1;
        }
      }
    }
    const planeNormalAt=(pid,vPos)=>{
      let n=pid>=0&&pid<planes.length?[...planes[pid].normal]
        :pid===100?[0,0,1]:pid===101?[0,1,0]:pid===102?[0,-1,0]:pid===103?[1,0,0]:pid===104?[-1,0,0]:[0,0,1];
      if(dot(n,sub(origin,vPos))<0)n=mul(n,-1);
      return n;
    };
    const remap=new Int32Array(cloud.count).fill(-1);
    const pos=[],col=[],normArr=[],idx=[];
    for(let i=0;i<cloud.count;i++){
      if(!include[i])continue;
      remap[i]=pos.length/3;
      let vx,vy,vz,pid=hitPlaneId[i];
      if(occDilated[i]){
        const r=rayAt(cloud.uvs[i*2],cloud.uvs[i*2+1]),t=filledT[i];
        vx=origin[0]+r[0]*t;vy=origin[1]+r[1]*t;vz=origin[2]+r[2]*t;
        pos.push(vx,vy,vz);
        col.push(cloud.colors[i*3],cloud.colors[i*3+1],cloud.colors[i*3+2]);
      }else{
        vx=cloud.positions[i*3];vy=cloud.positions[i*3+1];vz=cloud.positions[i*3+2];
        pos.push(vx,vy,vz);
        col.push(cloud.colors[i*3]*.95,cloud.colors[i*3+1]*.96,cloud.colors[i*3+2]*.98);
        const ix=i%W,iy=(i/W)|0;
        for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]){
          const nx=ix+dx,ny=iy+dy;
          if(nx>=0&&ny>=0&&nx<W&&ny<H){
            const ni=ny*W+nx;
            if(occDilated[ni]&&hitPlaneId[ni]>=0){pid=hitPlaneId[ni];break;}
          }
        }
      }
      const nVec=planeNormalAt(pid,[vx,vy,vz]);
      normArr.push(nVec[0],nVec[1],nVec[2]);
    }
    const vertPos=ri=>[pos[ri*3],pos[ri*3+1],pos[ri*3+2]];
    const addTri=(a,b,c)=>{
      const ra=remap[a],rb=remap[b],rc=remap[c];
      if(ra<0||rb<0||rc<0)return;
      if(!occDilated[a]&&!occDilated[b]&&!occDilated[c])return;
      const ta=filledT[a],tb=filledT[b],tc=filledT[c],minT=Math.min(ta,tb,tc);
      if(Math.max(ta,tb,tc)-minT>=minT*.24)return;
      const pa=vertPos(ra),pb=vertPos(rb),pc=vertPos(rc);
      const maxEdge=Math.max(len(sub(pb,pa)),len(sub(pc,pb)),len(sub(pa,pc)));
      if(maxEdge>Math.max(.55,minT*.24))return;
      idx.push(ra,rb,rc);
    };
    for(let y=0;y<H-1;y++)for(let x=0;x<W-1;x++){
      const a=y*W+x;
      addTri(a,a+W,a+1);
      addTri(a+1,a+W,a+W+1);
    }
    if(idx.length){
      occludedMesh={
        positions:new Float32Array(pos),
        colors:new Float32Array(col),
        normals:new Float32Array(normArr),
        indices:new Uint32Array(idx),
        count:pos.length/3,
        inpaintedCells:occludedCount
      };
    }
  }

  // 3. Build inward-facing 3D Room Shell (Dollhouse walls + floor + ceiling + architectural edges)
  // Sample real room wall & floor tones from observed cloud vertices when photo colors are loaded!
  const L=leftX,R=rightX,B=floorY,T=ceilY,F=frontZ,K=backZ;
  const faceBuckets={floor:[],backWall:[],leftWall:[],rightWall:[],ceiling:[]};
  const tolShell=.26;
  for(let i=0;i<cloud.count;i++){
    if(cloud.hidden?.[i])continue;
    const px=cloud.positions[i*3],py=cloud.positions[i*3+1],pz=cloud.positions[i*3+2];
    const rgb=[cloud.colors[i*3],cloud.colors[i*3+1],cloud.colors[i*3+2]];
    if(Math.abs(py-B)<tolShell)faceBuckets.floor.push(rgb);
    else if(Math.abs(py-T)<tolShell)faceBuckets.ceiling.push(rgb);
    if(Math.abs(pz-K)<tolShell)faceBuckets.backWall.push(rgb);
    if(Math.abs(px-L)<tolShell)faceBuckets.leftWall.push(rgb);
    if(Math.abs(px-R)<tolShell)faceBuckets.rightWall.push(rgb);
  }
  const avgBucket=(arr,fallback)=>{
    if(arr.length<12)return fallback;
    let sr=0,sg=0,sb=0;
    const step=Math.max(1,Math.floor(arr.length/120));
    let n=0;
    for(let i=0;i<arr.length;i+=step){sr+=arr[i][0];sg+=arr[i][1];sb+=arr[i][2];n++;}
    return [clamp(sr/n*.90,.20,.84),clamp(sg/n*.90,.20,.84),clamp(sb/n*.90,.20,.84)];
  };
  const wallFallback=avgBucket(faceBuckets.backWall,confirmed.backWall?[.26,.35,.41]:[.21,.29,.35]);
  const floorRgb=avgBucket(faceBuckets.floor,confirmed.floor?[.22,.31,.36]:[.18,.25,.30]);
  const leftRgb=avgBucket(faceBuckets.leftWall,wallFallback.map(c=>c*.92));
  const rightRgb=avgBucket(faceBuckets.rightWall,wallFallback.map(c=>c*.92));
  const ceilRgb=avgBucket(faceBuckets.ceiling,wallFallback.map(c=>c*.86));

  const shellPos=[],shellCol=[],shellIdx=[],shellNormals=[],facesMeta=[];
  function addQuad(p0,p1,p2,p3,normal,rgb,isConfirmed,name){
    const base=shellPos.length/3;
    for(const p of [p0,p1,p2,p3]){shellPos.push(...p);shellCol.push(...rgb);shellNormals.push(...normal);}
    shellIdx.push(base,base+1,base+2,base,base+2,base+3);
    facesMeta.push({name,normal,center:mul(add(add(p0,p1),add(p2,p3)),.25),pts:[p0,p1,p2,p3],rgb,confirmed:isConfirmed});
  }
  // Expand visual shell quads slightly outside room bounds so they frame the space cleanly without z-fighting over HD walls.
  const sp=.08,Ls=L-sp,Rs=R+sp,Bs=B-.02,Ts=T+sp,Ks=K-sp;
  addQuad([Ls,Bs,F],[Rs,Bs,F],[Rs,Bs,Ks],[Ls,Bs,Ks],[0,1,0],floorRgb,confirmed.floor,'floor');
  addQuad([Ls,Bs,Ks],[Rs,Bs,Ks],[Rs,Ts,Ks],[Ls,Ts,Ks],[0,0,1],wallFallback,confirmed.backWall,'backWall');
  addQuad([Ls,Bs,F],[Ls,Bs,Ks],[Ls,Ts,Ks],[Ls,Ts,F],[1,0,0],leftRgb,confirmed.leftWall,'leftWall');
  addQuad([Rs,Bs,Ks],[Rs,Bs,F],[Rs,Ts,F],[Rs,Ts,Ks],[-1,0,0],rightRgb,confirmed.rightWall,'rightWall');
  addQuad([Ls,Ts,F],[Ls,Ts,Ks],[Rs,Ts,Ks],[Rs,Ts,F],[0,-1,0],ceilRgb,confirmed.ceiling,'ceiling');

  const corners=[
    [L,B,F],[R,B,F],[R,B,K],[L,B,K],
    [L,T,F],[R,T,F],[R,T,K],[L,T,K]
  ];
  const edgePairs=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  const edgeSegments=edgePairs.flatMap(([a,b])=>[...corners[a],...corners[b]]);

  const roomShell={
    positions:new Float32Array(shellPos),
    colors:new Float32Array(shellCol),
    normals:new Float32Array(shellNormals),
    indices:new Uint32Array(shellIdx),
    edges:new Float32Array(edgeSegments),
    faces:facesMeta,
    bounds:{leftX:L,rightX:R,floorY:B,ceilY:T,frontZ:F,backZ:K,width:R-L,height:T-B,depth:F-K},
    confirmed,
    camPitch:cloud.camPitch||0
  };

  // 4. Clip observed & inpainted room vertices strictly inside the orthogonal room box so no slanted
  // wall corner protrudes outside the room shell and no floor triangle dips below the horizontal floor.
  const clipInside=arr=>{
    for(let i=0;i<arr.length;i+=3){
      arr[i]=clamp(arr[i],L,R);
      arr[i+1]=clamp(arr[i+1],B,T);
      arr[i+2]=clamp(arr[i+2],K,F);
    }
  };
  clipInside(cloud.positions);
  if(occludedMesh)clipInside(occludedMesh.positions);

  // 5. Floor-Anchored Canonical 3D Frame: shift entire room vertically so floorY === 0.00m
  // and record exact camOriginY = cy + shiftY so cameraAligned(), lift(), and room stay 100% unified!
  let shiftY=0;
  if(Math.abs(B)>1e-3){
    const rawCamY=cy-B;
    shiftY=rawCamY<.40?-(cy-.40):rawCamY>4.2?-(cy-4.2):-B;
  }
  const shiftArrY=arr=>{if(!arr||Math.abs(shiftY)<1e-4)return;for(let i=1;i<arr.length;i+=3)arr[i]+=shiftY;};
  if(Math.abs(shiftY)>=1e-4){
    shiftArrY(cloud.positions);
    if(occludedMesh)shiftArrY(occludedMesh.positions);
    shiftArrY(roomShell.positions);
    shiftArrY(roomShell.edges);
    for(const fc of roomShell.faces){
      fc.center[1]+=shiftY;
      for(const pt of fc.pts)pt[1]+=shiftY;
    }
    for(const pl of planes){
      pl.offset+=pl.normal[1]*shiftY;
    }
    roomShell.bounds.floorY=B+shiftY;
    roomShell.bounds.ceilY=T+shiftY;
  }
  const exactCamY=cy+shiftY;
  roomShell.camOriginY=exactCamY;
  roomShell.floorShift=shiftY;
  cloud.camOriginY=exactCamY;
  cloud.floorShift=shiftY;

  return {occludedMesh,roomShell};
}

// Enforce Manhattan orthogonality on a fitted plane:
// - floor/ceiling become strictly horizontal (normal = [0, ±1, 0])
// - walls become strictly vertical (ny = 0), snapping nearly parallel walls to exact room axes.
function rectPlane(cloud,points,plane,kind){
  if(!plane||!points.length)return plane;
  const vals=[];
  if(kind==='floor'||kind==='ceiling'){
    const normal=kind==='floor'?[0,1,0]:[0,-1,0];
    for(const i of points){
      const p=Array.from(cloud.positions.subarray(i*3,i*3+3));
      if(Math.abs(dot(plane.normal,p)-plane.offset)<plane.tol*2.0)vals.push(p[1]);
    }
    if(!vals.length)return plane;
    vals.sort((a,b)=>a-b);
    const yMed=vals[Math.floor(vals.length/2)];
    return {...plane,normal,offset:kind==='floor'?yMed:-yMed};
  }
  let nx=plane.normal[0],nz=plane.normal[2];
  const hLen=Math.hypot(nx,nz);
  if(hLen<.25)return plane;
  nx/=hLen;nz/=hLen;
  if(Math.abs(nz)>.93){nx=0;nz=Math.sign(nz)||1;}
  else if(Math.abs(nx)>.93){nx=Math.sign(nx)||1;nz=0;}
  const normal=[nx,0,nz];
  for(const i of points){
    const p=Array.from(cloud.positions.subarray(i*3,i*3+3));
    if(Math.abs(dot(plane.normal,p)-plane.offset)<plane.tol*2.0)vals.push(dot(normal,p));
  }
  if(!vals.length)return plane;
  vals.sort((a,b)=>a-b);
  return {...plane,normal,offset:vals[Math.floor(vals.length/2)]};
}

// Rotate the 3D point cloud around camera origin (0, cy, 0) by -pitchRad to level tilted cameras (e.g. CCTV / slight downward tilt).
function rectifyCloudPitch(cloud,pitchRad,cfg){
  if(Math.abs(pitchRad)<.045)return;
  const cy=cfg.cameraHeight-(cfg.groundOffset||0),c=Math.cos(-pitchRad),s=Math.sin(-pitchRad);
  for(let i=0;i<cloud.count;i++){
    const dy=cloud.positions[i*3+1]-cy,z=cloud.positions[i*3+2];
    const ny=cy+dy*c-z*s,nz=dy*s+z*c;
    cloud.positions[i*3+1]=ny;
    cloud.positions[i*3+2]=nz;
    if(cloud.depths)cloud.depths[i]=Math.max(.2,-nz);
  }
  cloud.camPitch=pitchRad;
}

const WALL_ENVELOPE=new Set(['wall','windowpane','painting','picture','curtain','door']);
const FLOOR_ENVELOPE=new Set(['floor','rug','carpet']);
const FG_FURNITURE_CUTOUT=new Set(['chair','swivel chair','armchair','seat','stool','bench','table','desk','coffee table','sofa','couch','cabinet','plant','potted plant','box','partition','ashcan','trash can','bookcase','shelf']);

function envelopeGroup(label){
  if(!label)return 0;
  const l=label.toLowerCase();
  if(WALL_ENVELOPE.has(l))return 1;
  if(FLOOR_ENVELOPE.has(l))return 2;
  if(l==='ceiling')return 3;
  return 0;
}

function sceneGeometry(cloud,semantic,bodyMask,cfg){
  const ids=new Int16Array(cloud.count),groups=new Int16Array(cloud.count),hidden=new Uint8Array(cloud.count),occludedPerson=new Uint8Array(cloud.count);
  for(let i=0;i<cloud.count;i++){
    const u=cloud.uvs[i*2],v=cloud.uvs[i*2+1];
    if(semantic){
      const x=Math.min(semantic.width-1,Math.floor(u*semantic.width));
      const y=Math.min(semantic.height-1,Math.floor(v*semantic.height));
      ids[i]=semantic.map[y*semantic.width+x];
      const label=semantic.labels[ids[i]]?.toLowerCase();
      groups[i]=envelopeGroup(label)||ids[i]+10;
      if(label==='person'){hidden[i]=1;occludedPerson[i]=1;}
      else if(label==='sky')hidden[i]=1;
    }
    if(bodyMask&&sample(bodyMask,u*(cfg.width-1),v*(cfg.height-1),cfg)>=0){
      hidden[i]=1;occludedPerson[i]=1;
    }
    // Also exclude foreground person depth silhouette when personBoxes are supplied (e.g. live 3D mode)
    if(!hidden[i]&&cfg.personBoxes?.length){
      const px=u*cfg.width,py=v*cfg.height,vz=-cloud.positions[i*3+2];
      for(const pb of cfg.personBoxes){
        if(px>=pb.bbox[0]&&px<=pb.bbox[0]+pb.bbox[2]&&py>=pb.bbox[1]&&py<=pb.bbox[1]+pb.bbox[3]){
          if(!pb.depth||vz<=pb.depth+.42){
            hidden[i]=1;occludedPerson[i]=1;break;
          }
        }
      }
    }
  }

  // Foreground depth-halo dilation (2 passes): removes stretched "curtain" triangles along person/furniture silhouettes
  const gW=cloud.width,gH=cloud.height;
  if(semantic&&gW>=32&&gH>=32){
    // 1-pass 3x3 majority speckle cleanup on background pixels so SegFormer pixel noise doesn't punch 4-triangle holes
    const nextIds=new Int16Array(ids),nextGrp=new Int16Array(groups);
    for(let y=1;y<gH-1;y++)for(let x=1;x<gW-1;x++){
      const i=y*gW+x;
      if(hidden[i])continue;
      const lbl=semantic.labels[ids[i]]?.toLowerCase();
      if(lbl==='person'||lbl==='sky'||FG_FURNITURE_CUTOUT.has(lbl))continue;
      const counts=new Map();
      let bestG=0,bestId=0,bestCnt=0;
      for(const ni of [i-1,i+1,i-gW,i+gW]){
        if(hidden[ni])continue;
        const ng=groups[ni];
        if(ng<1||ng>3)continue;
        const c=(counts.get(ng)||0)+1;
        counts.set(ng,c);
        if(c>bestCnt){bestCnt=c;bestG=ng;bestId=ids[ni];}
      }
      if(bestCnt>=3&&bestG!==groups[i]){nextGrp[i]=bestG;nextIds[i]=bestId;}
    }
    ids.set(nextIds);groups.set(nextGrp);
  }
  if(gW>=5&&gH>=5){
    for(let pass=0;pass<2;pass++){
      const nextHidden=new Uint8Array(hidden),nextOcc=new Uint8Array(occludedPerson);
      for(let y=1;y<gH-1;y++)for(let x=1;x<gW-1;x++){
        const i=y*gW+x;
        if(hidden[i])continue;
        let touchesOcc=false;
        for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]]){
          if(occludedPerson[(y+dy)*gW+(x+dx)]){touchesOcc=true;break;}
        }
        if(!touchesOcc)continue;
        let minZ=Infinity,maxZ=-Infinity;
        for(const ni of [i,i-1,i+1,i-gW,i+gW]){
          const zVal=-cloud.positions[ni*3+2];
          if(zVal<minZ)minZ=zVal;
          if(zVal>maxZ)maxZ=zVal;
        }
        if(Number.isFinite(minZ)&&maxZ-minZ>Math.max(.18,minZ*.085)){
          nextHidden[i]=1;nextOcc[i]=1;
        }
      }
      hidden.set(nextHidden);occludedPerson.set(nextOcc);
    }
  }

  // Robust plane fitting on structural classes (supports tilted high-angle cameras & 2 perpendicular walls!)
  const planes=[];
  if(semantic){
    const wallPts=[],wallEnvPts=[],floorPts=[],ceilPts=[];
    for(let i=0;i<cloud.count;i++){
      if(hidden[i])continue;
      const lbl=semantic.labels[ids[i]]?.toLowerCase();
      if(lbl==='wall')wallPts.push(i);
      if(WALL_ENVELOPE.has(lbl))wallEnvPts.push(i);
      else if(FLOOR_ENVELOPE.has(lbl))floorPts.push(i);
      else if(lbl==='ceiling')ceilPts.push(i);
    }
    // 1. Estimate global camera pitch tilt only on high-consensus structural planes so noisy video frames don't tilt people horizontally.
    let pitchEst=0;
    if(Number.isFinite(cfg.floorFit?.pitch))pitchEst=cfg.floorFit.pitch;
    else if(floorPts.length>=60){
      const rawFl=fitPlaneRansac(cloud,floorPts,.44,.062);
      if(rawFl&&rawFl.ratio>=.60){
        const fn=rawFl.normal[1]<0?mul(rawFl.normal,-1):rawFl.normal;
        if(fn[1]>.52)pitchEst=clamp(Math.atan2(fn[2],fn[1]),-.14,.48);
      }
    }else if(wallPts.length>=100){
      const rawW=fitPlaneRansac(cloud,wallPts,.40,.056);
      if(rawW&&rawW.ratio>=.65){
        const wn=rawW.normal[2]<0?mul(rawW.normal,-1):rawW.normal;
        if(wn[2]>.75)pitchEst=clamp(Math.atan2(-wn[1],wn[2]),-.10,.28);
      }
    }
    if(Math.abs(pitchEst)>.05)rectifyCloudPitch(cloud,pitchEst,cfg);

    // 2. Fit Manhattan-orthogonal walls (strictly vertical), floor & ceiling (strictly horizontal) so nothing leans!
    if(wallPts.length>=60){
      const wallARaw=fitPlaneRansac(cloud,wallPts,.40,.056);
      if(wallARaw){
        const wallA=rectPlane(cloud,wallPts,wallARaw,'wall');
        const inliersA=[],rem=[];
        for(const i of wallPts){
          const p=Array.from(cloud.positions.subarray(i*3,i*3+3));
          if(Math.abs(dot(wallA.normal,p)-wallA.offset)<wallA.tol*1.8)inliersA.push(i);
          else rem.push(i);
        }
        const adjA=snapPointsToPlane(cloud,wallEnvPts,wallA,cfg,.98,3.6);
        planes.push({label:'wall',normal:wallA.normal,offset:wallA.offset,inlierRatio:inliersA.length/wallPts.length,adjusted:adjA,approximate:true});
        if(rem.length>=50){
          const wallBRaw=fitPlaneRansac(cloud,rem,.46,.056);
          const ratioB=wallBRaw?wallBRaw.ratio*(rem.length/wallPts.length):0;
          if(wallBRaw&&ratioB>=.14&&Math.abs(dot(wallA.normal,wallBRaw.normal))<.68){
            const wallB=rectPlane(cloud,rem,wallBRaw,'wall');
            const adjB=snapPointsToPlane(cloud,rem,wallB,cfg,.98,3.2);
            planes.push({label:'wall',normal:wallB.normal,offset:wallB.offset,inlierRatio:ratioB,adjusted:adjB,approximate:true});
          }
        }
      }
    }
    if(floorPts.length>=55){
      const flRaw=fitPlaneRansac(cloud,floorPts,.44,.062);
      if(flRaw){
        const fl=rectPlane(cloud,floorPts,flRaw,'floor');
        const adjusted=snapPointsToPlane(cloud,floorPts,fl,cfg,.99,4.0);
        planes.push({label:'floor',normal:fl.normal,offset:fl.offset,inlierRatio:fl.ratio,adjusted,approximate:true});
      }
    }
    if(ceilPts.length>=50){
      const clRaw=fitPlaneRansac(cloud,ceilPts,.48,.058);
      if(clRaw){
        const cl=rectPlane(cloud,ceilPts,clRaw,'ceiling');
        const adjusted=snapPointsToPlane(cloud,ceilPts,cl,cfg,.98,3.6);
        planes.push({label:'ceiling',normal:cl.normal,offset:cl.offset,inlierRatio:cl.ratio,adjusted,approximate:true});
      }
    }
  }else if(cfg.inferRoomPlanes){
    const normals=computeGridNormals(cloud);
    const groupsMap={floor:[],ceiling:[],backWall:[],leftWall:[],rightWall:[]};
    for(let i=0;i<cloud.count;i++){
      if(hidden[i])continue;
      const nx=normals[i*3],ny=normals[i*3+1],nz=normals[i*3+2];
      const y=cloud.positions[i*3+1],cy=cfg.cameraHeight-(cfg.groundOffset||0);
      if(ny>.52&&y<cy-.12)groupsMap.floor.push(i);
      else if(ny<-.58&&y>cy+.12)groupsMap.ceiling.push(i);
      else if(Math.abs(ny)<.46&&nz>.60)groupsMap.backWall.push(i);
      else if(Math.abs(ny)<.46&&nx>.58)groupsMap.leftWall.push(i);
      else if(Math.abs(ny)<.46&&nx<-.58)groupsMap.rightWall.push(i);
    }
    for(const [name,pts] of Object.entries(groupsMap)){
      if(pts.length<55)continue;
      const rawPl=fitPlaneRansac(cloud,pts,.45,.060);
      if(rawPl){
        const kind=name==='floor'||name==='ceiling'?name:'wall';
        const pl=rectPlane(cloud,pts,rawPl,kind);
        const adjusted=snapPointsToPlane(cloud,pts,pl,cfg,.98,3.6);
        planes.push({label:kind,role:name,normal:pl.normal,offset:pl.offset,inlierRatio:pl.ratio,adjusted,approximate:true});
      }
    }
  }

  // Smooth remaining micro-ripples on background grid without crossing depth edges.
  smoothBackgroundGrid(cloud,hidden,groups,3);

  // Filter observed surface triangles: keep co-planar room envelope stitched (wall+window+painting, floor+rug)
  // while relaxing structural wall/floor grazing angles so CCTV walls/floors don't tear into Swiss-cheese holes.
  const ix=[],camOrigin=[0,cfg.cameraHeight-(cfg.groundOffset||0),0];
  for(let n=0;n<cloud.indices.length;n+=3){
    const a=cloud.indices[n],b=cloud.indices[n+1],c=cloud.indices[n+2];
    if(hidden[a]||hidden[b]||hidden[c])continue;
    if(semantic&&(groups[a]!==groups[b]||groups[b]!==groups[c])){
      const anyStruct=(groups[a]>=1&&groups[a]<=3)||(groups[b]>=1&&groups[b]<=3)||(groups[c]>=1&&groups[c]<=3);
      if(anyStruct)continue;
    }
    const isStruct=groups[a]>=1&&groups[a]<=3;
    const pa=[cloud.positions[a*3],cloud.positions[a*3+1],cloud.positions[a*3+2]];
    const pb=[cloud.positions[b*3],cloud.positions[b*3+1],cloud.positions[b*3+2]];
    const pc=[cloud.positions[c*3],cloud.positions[c*3+1],cloud.positions[c*3+2]];
    const za=-pa[2],zb=-pb[2],zc=-pc[2],minZ=Math.min(za,zb,zc);
    if(Math.max(za,zb,zc)-minZ>=minZ*(isStruct?.14:.085))continue;
    const e1=sub(pb,pa),e2=sub(pc,pa),e3=sub(pc,pb);
    const maxEdge=Math.max(len(e1),len(e2),len(e3));
    const onBorder=[a,b,c].some(v=>{const gx=v%gW,gy=(v/gW)|0;return gx===0||gx===gW-1||gy===0||gy===gH-1;});
    if(onBorder&&(Math.max(za,zb,zc)-minZ>=minZ*.085||maxEdge>Math.max(.26,minZ*.11)))continue;
    if(maxEdge>Math.max(isStruct?.42:.28,minZ*(isStruct?.16:.115)))continue;
    if(maxEdge>.15){
      const triN=norm(cross(e1,e2));
      const viewDir=norm(sub(mul(add(add(pa,pb),pc),1/3),camOrigin));
      if(Math.abs(dot(triN,viewDir))<(isStruct?.06:.22))continue;
    }
    ix.push(a,b,c);
  }
  cloud.indices=new Uint32Array(ix);
  cloud.hidden=hidden;
  cloud.structuralPlanes=planes;
  cloud.labels=ids;

  // Build occluded background inpainting & 3D room shell when requested (absorbing crack gaps too!)
  if(cfg.completeRoom){
    const vUsed=new Uint8Array(cloud.count);
    for(let k=0;k<ix.length;k++)vUsed[ix[k]]=1;
    const droppedGap=new Uint8Array(cloud.count);
    if(gW>=5&&gH>=5){
      for(let y=1;y<gH-1;y++)for(let x=1;x<gW-1;x++){
        const i=y*gW+x;
        if(hidden[i]||vUsed[i])continue;
        const lbl=semantic?semantic.labels[ids[i]]?.toLowerCase():'';
        if(lbl==='sky')continue;
        let touchesValid=false;
        for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]){
          const ni=(y+dy)*gW+(x+dx);
          if(vUsed[ni]||occludedPerson[ni]){touchesValid=true;break;}
        }
        if(touchesValid){
          droppedGap[i]=1;
          hidden[i]=1;
        }
      }
    }
    const {occludedMesh,roomShell}=buildOcclusionAndRoom(cloud,occludedPerson,planes,cfg,droppedGap);
    cloud.occludedMesh=occludedMesh;
    cloud.roomShell=roomShell;
  }else{
    cloud.occludedMesh=null;
    cloud.roomShell=null;
  }
  return cloud;
}

// Recover edge-cropped or partially occluded people visible in BodyPix mask that pose/object detectors missed.
function rescueBodyPixPeople(bodyMask,existingPeople,cfg){
  if(!bodyMask||!bodyMask.data||!bodyMask.width||!bodyMask.height)return [];
  const W=bodyMask.width,H=bodyMask.height,visited=new Uint8Array(W*H),found=[];
  for(let start=0;start<W*H;start++){
    if(visited[start]||bodyMask.data[start]<0)continue;
    const queue=[start];visited[start]=1;
    let minX=W,minY=H,maxX=0,maxY=0,corePx=0;
    for(let q=0;q<queue.length;q++){
      const idx=queue[q],x=idx%W,y=Math.floor(idx/W),part=bodyMask.data[idx];
      if(part===0||part===1||part===12||part===13||(part>=2&&part<=5))corePx++;
      if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;
      for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
        const nx=x+dx,ny=y+dy,nIdx=ny*W+nx;
        if(nx>=0&&ny>=0&&nx<W&&ny<H&&!visited[nIdx]&&bodyMask.data[nIdx]>=0){visited[nIdx]=1;queue.push(nIdx);}
      }
    }
    if(queue.length<130||corePx<24)continue;
    const bbox=[minX/W*cfg.width,minY/H*cfg.height,Math.max(18,(maxX-minX+1)/W*cfg.width),Math.max(28,(maxY-minY+1)/H*cfg.height)];
    if(bbox[2]*bbox[3]<900)continue;
    const covered=(existingPeople||[]).some(p=>p.bbox&&(C.iou(p.bbox,bbox)>.16||C.overlapFraction(bbox,p.bbox)>.38||C.overlapFraction(p.bbox,bbox)>.45));
    if(!covered)found.push({class:'person',score:.72,bbox,fromBodyPix:true});
  }
  return found;
}

// ---------- Box-only people and physically consistent placement ----------
// Templates in units of body height: x = person's left, y = up from floor, z = toward camera.
const TEMPLATE_STAND=[[0,.935,.03],[.02,.95,.02],[-.02,.95,.02],[.045,.94,-.01],[-.045,.94,-.01],[.13,.82,0],[-.13,.82,0],[.16,.63,0],[-.16,.63,0],[.17,.48,.02],[-.17,.48,.02],[.09,.52,0],[-.09,.52,0],[.09,.285,.01],[-.09,.285,.01],[.09,.04,0],[-.09,.04,0]];
const TEMPLATE_SIT=[[0,.75,.02],[.02,.765,.01],[-.02,.765,.01],[.045,.755,-.02],[-.045,.755,-.02],[.13,.62,-.02],[-.13,.62,-.02],[.16,.45,.04],[-.16,.45,.04],[.15,.36,.15],[-.15,.36,.15],[.09,.31,0],[-.09,.31,0],[.09,.32,.25],[-.09,.32,.25],[.09,.04,.27],[-.09,.04,.27]];

// A detector box without usable joints still counts as a person: give it a stand/sit body
// sized to the box so it occupies the right place in the room instead of disappearing.
function proxySkeleton(o,cfg,seated){
  const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360)),cy=cfg.cameraHeight-(cfg.groundOffset||0);
  const tpl=seated?TEMPLATE_SIT:TEMPLATE_STAND,topFrac=seated?.8:1.0;
  const cutBottom=o.bbox[1]+o.bbox[3]>=cfg.height-3;
  const H=cutBottom?cfg.humanHeight:clamp(o.h/topFrac,cfg.humanHeight*.7,cfg.humanHeight*1.25);
  const baseY=cutBottom?(o.y+o.h)-topFrac*H:o.y;
  const pts=tpl.map(([x,y,z])=>{
    const world=[o.x+x*H,baseY+y*H,o.z+z*H],d=Math.max(.2,-world[2]);
    const px=cfg.width/2+world[0]*f/d,py=cfg.height/2-(world[1]-cy)*f/d;
    const inFrame=px>=0&&py>=0&&px<=cfg.width&&py<=cfg.height;
    return {x:px,y:py,inFrame,score:inFrame?.5:.05,world,inferred:true};
  });
  return {...o,keypoints:pts,points:pts,landmarks:null,has3D:false,proxy:true,
    posture:{label:'Có người · tư thế chưa rõ',support:'unknown',supportSource:'box',
      reason:'Camera phát hiện người qua hộp bao. Khớp trên hình minh họa được dựng theo kích thước hộp.',
      angles:[],style:{trunk:'',legs:'',seat:''},confidence:'thấp'}};
}

// Physical dimension sanity bounds (in units of humanHeight / 1.7) so noisy depth never creates
// 2.8m-tall chairs or 1m-wide floating laptops.
const PHYS_BOUNDS={
  chair:{w:[.42,.64],h:[.78,.96],d:[.42,.60]},
  bench:{w:[.85,1.80],h:[.42,.55],d:[.38,.55]},
  couch:{w:[1.15,2.30],h:[.76,.98],d:[.75,1.08]},
  'dining table':{w:[.75,2.25],h:[.70,.82],d:[.58,1.15]},
  desk:{w:[.75,1.85],h:[.70,.82],d:[.52,.92]},
  bed:{w:[1.20,2.20],h:[.48,.82],d:[1.60,2.20]},
  cabinet:{w:[.45,1.60],h:[.65,2.05],d:[.32,.65]},
  shelf:{w:[.50,1.80],h:[.80,2.20],d:[.24,.48]},
  bookcase:{w:[.55,1.80],h:[1.00,2.25],d:[.24,.45]},
  tv:{w:[.45,1.45],h:[.30,.90],d:[.06,.16]},
  screen:{w:[.65,2.40],h:[.50,1.40],d:[.04,.10]},
  painting:{w:[.32,1.50],h:[.30,1.15],d:[.03,.08]},
  lamp:{w:[.16,.48],h:[.28,1.65],d:[.16,.48]},
  laptop:{w:[.30,.42],h:[.20,.28],d:[.22,.32]},
  cup:{w:[.07,.11],h:[.09,.15],d:[.07,.11]},
  bottle:{w:[.06,.10],h:[.16,.28],d:[.06,.10]},
  book:{w:[.16,.28],h:[.03,.08],d:[.20,.30]},
  keyboard:{w:[.32,.46],h:[.03,.05],d:[.13,.20]},
  mouse:{w:[.06,.09],h:[.03,.05],d:[.09,.13]},
  'cell phone':{w:[.07,.10],h:[.02,.04],d:[.14,.18]},
  'potted plant':{w:[.20,.46],h:[.35,1.40],d:[.20,.46]},
  backpack:{w:[.24,.42],h:[.32,.52],d:[.14,.28]},
  vase:{w:[.09,.24],h:[.16,.42],d:[.09,.24]},
  pillow:{w:[.26,.52],h:[.12,.26],d:[.22,.46]},
  box:{w:[.22,.72],h:[.22,.78],d:[.20,.65]},
  partition:{w:[.10,2.20],h:[.85,2.30],d:[.08,2.20]},
  unknown_obj:{w:[.08,2.20],h:[.08,2.20],d:[.08,2.20]}
};
const SUPPORT_SURFACES=new Set(['dining table','desk','cabinet','shelf','bookcase','couch','bed']);

// Estimate horizontal 3D yaw angle of furniture from its foreground depth patch using 2D PCA in gravity-aligned XZ space.
function estimateObjectYawPCA(field,item,cfg,camPitch=0){
  if(!field?.depths||!item?.bbox||!cfg?.width||!cfg?.height)return null;
  const f=cfg.width/(2*Math.tan((cfg.fov||60)*Math.PI/360));
  const [bx,by,bw,bh]=item.bbox;
  const poly=item.polygon?.length>=3?item.polygon:null;
  const pointInPoly=(px,py)=>{
    let inside=false;
    for(let i=0,j=poly.length-1;i<poly.length;j=i++){
      const [xi,yi]=poly[i],[xj,yj]=poly[j];
      if(((yi>py)!==(yj>py))&&(px<(xj-xi)*(py-yi)/(yj-yi||1e-6)+xi))inside=!inside;
    }
    return inside;
  };
  let minX=bx+bw*.175,maxX=bx+bw*.825,minY=by+bh*.175,maxY=by+bh*.825;
  if(poly){
    minX=Infinity;minY=Infinity;maxX=-Infinity;maxY=-Infinity;
    for(const [px,py] of poly){minX=Math.min(minX,px);minY=Math.min(minY,py);maxX=Math.max(maxX,px);maxY=Math.max(maxY,py);}
  }
  const samples=[];
  for(let gy=0;gy<7;gy++)for(let gx=0;gx<7;gx++){
    const px=minX+(maxX-minX)*((gx+.5)/7),py=minY+(maxY-minY)*((gy+.5)/7);
    if(poly&&!pointInPoly(px,py))continue;
    const u=clamp(Math.round(px/cfg.width*(field.width-1)),0,field.width-1);
    const v=clamp(Math.round(py/cfg.height*(field.height-1)),0,field.height-1);
    const d=field.depths[v*field.width+u];
    if(Number.isFinite(d)&&d>.25&&d<14)samples.push({px,py,d});
  }
  if(samples.length<10)return null;
  const sortedD=samples.map(s=>s.d).sort((a,b)=>a-b);
  const medD=sortedD[Math.floor(sortedD.length/2)];
  const cp=Math.cos(-camPitch),sp=Math.sin(-camPitch);
  const pts=[];
  for(const s of samples){
    if(s.d>medD+.35)continue;
    const rx=(s.px-cfg.width/2)/f,ry0=-(s.py-cfg.height/2)/f;
    const X=rx*s.d;
    const Z=(ry0*s.d)*sp-s.d*cp;
    if(Number.isFinite(X)&&Number.isFinite(Z))pts.push([X,Z]);
  }
  if(pts.length<10)return null;
  let mx=0,mz=0;
  for(const [x,z] of pts){mx+=x;mz+=z;}
  mx/=pts.length;mz/=pts.length;
  let cxx=0,czz=0,cxz=0;
  for(const [x,z] of pts){const dx=x-mx,dz=z-mz;cxx+=dx*dx;czz+=dz*dz;cxz+=dx*dz;}
  cxx/=pts.length;czz/=pts.length;cxz/=pts.length;
  const tr=cxx+czz,det=cxx*czz-cxz*cxz;
  const disc=Math.sqrt(Math.max(0,tr*tr*.25-det));
  const l1=tr*.5+disc,l2=Math.max(1e-5,tr*.5-disc);
  if(l1/l2<1.85)return null;
  const theta=.5*Math.atan2(2*cxz,cxx-czz);
  let yaw=-theta;
  const normAngle=a=>{while(a>Math.PI)a-=Math.PI*2;while(a<-Math.PI)a+=Math.PI*2;return a;};
  yaw=normAngle(yaw);
  if(Math.sin(yaw)*(-mx)+Math.cos(yaw)*(-mz)<0)yaw=normAngle(yaw+Math.PI);
  for(const snap of [0,Math.PI/2,-Math.PI/2,Math.PI,-Math.PI]){
    if(Math.abs(yaw-snap)<.175)return snap=== -Math.PI?Math.PI:snap;
  }
  return yaw;
}

// Puts people and furniture into one physically consistent, collision-free room:
// - Floor-contact ray depth fusion keeps foreground floor/rug people strictly in front of farther furniture
// - Realistic furniture dimensions strictly grounded on floorY
// - Collision-free chair seating: thighs strictly ON TOP OF seat cushion (+0.085s), backrest strictly behind leaning spine
// - Strict torso+chair vs table/furniture separation (nobody clips through tables, chairs, or walls!)
// - Exact full-joint + rotated-furniture AABB containment inside room walls [leftX..rightX, floorY..ceilY, backZ..frontZ]
// - Laptops/cups/books strictly ON TOP OF tables or grounded inferred desks (NEVER floating!)
function placeInRoom(items,cfg,room){
  const O=[0,cfg.cameraHeight-(cfg.groundOffset||0),0];
  const floorY=room?room.bounds.floorY:0;
  const s=cfg.humanHeight/1.7;
  const f=cfg.width/(2*Math.tan(cfg.fov*Math.PI/360));
  const camPitch=room?.camPitch||cfg.camPitch||0;
  const cp=Math.cos(-camPitch),sp=Math.sin(-camPitch);
  const along=(p,t)=>add(O,mul(sub(p,O),t));
  const rayToHeight=(p,yTarget)=>{const dy=p[1]-O[1];if(Math.abs(dy)<.08)return null;const t=(yTarget-O[1])/dy;return t>.75&&t<1.32?t:null;};
  // Exact rectified camera-ray intersection with the horizontal floor plane y = floorY
  const floorRayZ=(u,v)=>{
    if(!room?.confirmed?.floor)return null;
    const r0y=-(v-cfg.height/2)/f,r0z=-1;
    const ry=r0y*cp-r0z*sp,rz=r0y*sp+r0z*cp;
    if(ry>=-.05)return null;
    const t=(floorY-O[1])/ry;
    if(t<=.45||t>12)return null;
    const zHit=t*rz;
    return zHit<-.55&&zHit>room.bounds.backZ-.6?zHit:null;
  };
  const moveItem=(o,delta)=>{
    o.x+=delta[0];o.y+=delta[1];o.z+=delta[2];
    for(const ps of [o.points,o.landmarks])ps?.forEach(p=>{if(p.world)p.world=add(p.world,delta);});
    o.depth=Math.max(.2,-o.z);
  };
  const moveAlongRay=(o,anchor,t)=>{const target=along(anchor,t);moveItem(o,sub(target,anchor));return target;};
  const scaleObjectAlongRay=(o,t)=>{const p=along([o.x,o.y,o.z],t);o.x=p[0];o.y=p[1];o.z=p[2];o.w*=t;o.h*=t;o.d*=t;o.depth=Math.max(.2,-o.z);};
  const clampObjectDims=o=>{
    const b=PHYS_BOUNDS[o.class];if(!b)return;
    o.w=clamp(o.w,b.w[0]*s,b.w[1]*s);
    o.h=clamp(o.h,b.h[0]*s,b.h[1]*s);
    o.d=clamp(o.d,b.d[0]*s,b.d[1]*s);
  };
  const rawObjects=items.filter(o=>o.class!=='person');
  // Deduplicate box-only/proxy people that collide in 3D XZ with pose-tracked or higher-score people
  const rawPersons=items.filter(o=>o.class==='person').sort((a,b)=>{
    const qa=(a.points&&!a.proxy?20:0)+(a.has3D?5:0)+(a.score||0);
    const qb=(b.points&&!b.proxy?20:0)+(b.has3D?5:0)+(b.score||0);
    return qb-qa;
  });
  const persons=[];
  for(const p of rawPersons){
    const isWeak=!p.points||p.proxy;
    const dup3d=persons.some(q=>{
      const dXZ=Math.hypot(p.x-q.x,p.z-q.z);
      const ov=p.bbox&&q.bbox?Math.max(C.iou(p.bbox,q.bbox),C.overlapFraction(p.bbox,q.bbox)*.8):0;
      return isWeak?(dXZ<.55*s||ov>.42):(dXZ<.28*s&&ov>.55);
    });
    if(!dup3d)persons.push(p);
  }
  const added=[];

  // Gravity-rectify tilted high-angle (CCTV) objects & human 3D joints into the room's leveled coordinate frame
  if(Math.abs(camPitch)>=.045){
    const rectifyPt=pt=>{
      const dy=pt[1]-O[1],z=pt[2];
      return [pt[0],O[1]+dy*cp-z*sp,dy*sp+z*cp];
    };
    const rectifyVec=v=>[v[0],v[1]*cp-v[2]*sp,v[1]*sp+v[2]*cp];
    for(const o of rawObjects){
      if(o.layoutPlaced||o._pitchRectified)continue;
      const rp=rectifyPt([o.x,o.y,o.z]);
      o.x=rp[0];o.y=rp[1];o.z=rp[2];
      o.depth=Math.max(.2,-o.z);
      o._pitchRectified=true;
    }
    for(const p of persons){
      if(p._pitchRectified)continue;
      const rp=rectifyPt([p.x,p.y,p.z]);
      p.x=rp[0];p.y=rp[1];p.z=rp[2];
      p.depth=Math.max(.2,-p.z);
      for(const arr of [p.points,p.landmarks]){
        if(!arr)continue;
        for(const q of arr){
          if(q?.world?.every(Number.isFinite))q.world=rectifyPt(q.world);
        }
      }
      if(p.viewpoint?.headBasis){
        const hb=p.viewpoint.headBasis;
        p.viewpoint={...p.viewpoint,headBasis:{right:rectifyVec(hb.right),up:rectifyVec(hb.up),forward:rectifyVec(hb.forward)}};
      }
      p._pitchRectified=true;
    }
  }

  // 1. Furniture stands strictly on floorY with sane physical dimensions & floor-contact depth consistency.
  for(const o of rawObjects){
    if(o.layoutPlaced)continue;
    clampObjectDims(o);
    if(!C.FLOOR_CLASSES.has(o.class))continue;
    const bottomVisible=o.bbox[1]+o.bbox[3]<cfg.height-6;
    if(bottomVisible&&room?.confirmed?.floor){
      const zFl=floorRayZ(o.bbox[0]+o.bbox[2]/2,o.bbox[1]+o.bbox[3]);
      if(zFl!=null&&Math.abs(o.z-zFl)>.35){
        const nz=o.z*.38+zFl*.62,ratio=nz/Math.min(-.2,o.z);
        o.x*=ratio;o.z=nz;o.depth=Math.max(.2,-o.z);
      }
    }else if(bottomVisible){
      const t=rayToHeight([o.x,o.y,o.z],floorY);
      if(t)scaleObjectAlongRay(o,t);
    }
    o.y=floorY;
    clampObjectDims(o);
    o.placement='đặt trên sàn';
  }

  // 1a. 3D Spatial Object Deduplication: merge multi-crop / semantic duplicates occupying the same physical volume
  // (prevents 4 stacked laptops on 1 desk or 5 redundant chairs crowding 1 office!).
  const objGroup=cls=>(cls==='dining table'||cls==='desk')?'table':cls;
  const sortedObjs=[...rawObjects].sort((a,b)=>((b.semanticSource?0:1)*10+(b.score||0))-((a.semanticSource?0:1)*10+(a.score||0)));
  const objects=[];
  const couches=rawObjects.filter(o=>o.class==='couch');
  const rawTables=rawObjects.filter(o=>o.class==='dining table'||o.class==='desk');
  for(const o of sortedObjs){
    // Reject phantom sofa-throw-pillows misclassified by COCO-SSD as "book" when sitting directly inside a couch with no table!
    if(o.class==='book'&&o.bbox&&couches.length){
      const onCouch=couches.some(c=>c.bbox&&C.overlapFraction(o.bbox,c.bbox)>.55);
      const nearRealTable=rawTables.some(t=>t.bbox&&C.overlapFraction(o.bbox,t.bbox)>.25);
      if(onCouch&&!nearRealTable&&(o.score||0)<.68)continue;
    }
    const g=objGroup(o.class);
    const dup=objects.some(k=>{
      if(objGroup(k.class)!==g)return false;
      const distXZ=Math.hypot(o.x-k.x,o.z-k.z);
      if(cfg.observedLayout&&(g==='chair'||g==='table')){
        if(k.layoutPlaced&&o.layoutPlaced)return k.id===o.id;
        if(!o.bbox||!k.bbox)return false;
        // Adjacent rows can overlap in the image; noisy depth can collapse adjacent columns.
        // Require agreement in both domains before dropping a furniture observation.
        const separationLimit=g==='chair'?.44*s:.55*s;
        return distXZ<separationLimit&&C.iou(o.bbox,k.bbox)>=.38;
      }
      const ov2d=o.bbox&&k.bbox?Math.max(C.iou(o.bbox,k.bbox),C.overlapFraction(o.bbox,k.bbox)*.75):0;
      if(g==='laptop')return distXZ<.36*s||ov2d>.28;
      if(g==='chair')return distXZ<.44*s||ov2d>.34;
      if(g==='cup'||g==='bottle'||g==='book'||g==='cell phone')return distXZ<.18*s||ov2d>.30;
      if(g==='potted plant')return distXZ<.48*s||ov2d>.30;
      if(g==='couch')return distXZ<.85*s||ov2d>.30;
      if(g==='table'){
        const ox=Math.max(0,Math.min(o.x+o.w/2,k.x+k.w/2)-Math.max(o.x-o.w/2,k.x-k.w/2));
        const oz=Math.max(0,Math.min(o.z+o.d/2,k.z+k.d/2)-Math.max(o.z-o.d/2,k.z-k.d/2));
        const minArea=Math.max(.1,Math.min(o.w*o.d,k.w*k.d));
        return (ox*oz)/minArea>.45||(distXZ<.55*s&&ov2d>.25);
      }
      return distXZ<.35*s&&ov2d>.35;
    });
    if(!dup)objects.push(o);
  }

  // 1b. Auto-orient wall-backed large furniture (couch/bed/cabinet/shelf/bookcase) flush against nearest wall
  // so a left-wall sofa faces RIGHT (+X, yaw=+90°) instead of facing sideways into the camera!
  if(room){
    const B=room.bounds,wallPad=.05;
    for(const o of objects){
      if(o.layoutPlaced||!['couch','bed','cabinet','shelf','bookcase'].includes(o.class))continue;
      const dLeft=Math.abs(o.x-B.leftX),dRight=Math.abs(o.x-B.rightX),dBack=Math.abs(o.z-B.backZ);
      let sidePref=null;
      if(o.class==='couch'){
        // Check seated person's facing direction on this sofa as a strong semantic orientation cue
        const sitter=persons.find(p=>p.posture?.support==='sitting'&&p.bbox&&o.bbox&&C.overlapFraction(p.bbox,o.bbox)>.20);
        const sYaw=sitter&&Number.isFinite(sitter.viewpoint?.bodyYaw)?sitter.viewpoint.bodyYaw*Math.PI/180:null;
        if(sYaw!=null&&Math.sin(sYaw)>.48&&dLeft<dRight)sidePref='leftWall';
        else if(sYaw!=null&&Math.sin(sYaw)<-.48&&dRight<dLeft)sidePref='rightWall';
      }
      if(!sidePref){
        if(dLeft<dBack*.92&&dLeft<dRight&&dLeft<1.35*s)sidePref='leftWall';
        else if(dRight<dBack*.92&&dRight<dLeft&&dRight<1.35*s)sidePref='rightWall';
        else sidePref='backWall';
      }
      o.wallSide=sidePref;
      if(sidePref==='leftWall'){
        o.yaw=Math.PI/2;
        o.x=B.leftX+o.d*.5+wallPad;
        o.z=clamp(o.z,B.backZ+o.w*.5+wallPad,B.frontZ-o.w*.5-wallPad);
      }else if(sidePref==='rightWall'){
        o.yaw=-Math.PI/2;
        o.x=B.rightX-o.d*.5-wallPad;
        o.z=clamp(o.z,B.backZ+o.w*.5+wallPad,B.frontZ-o.w*.5-wallPad);
      }else{
        o.yaw=0;
      }
      o.depth=Math.max(.2,-o.z);
    }
  }
  if(cfg.depthField){
    for(const o of objects){
      if(!['dining table','desk','couch','bench','bed','cabinet','bookcase'].includes(o.class))continue;
      if(o.wallSide==='leftWall'||o.wallSide==='rightWall')continue;
      const pcaYaw=estimateObjectYawPCA(cfg.depthField,o,cfg,camPitch);
      if(pcaYaw!=null&&(o.class==='dining table'||o.class==='desk'||o.class==='bench'||Math.abs(pcaYaw)>.18)){
        o.yaw=pcaYaw;
      }
    }
  }

  const tables=objects.filter(o=>o.class==='dining table'||o.class==='desk');

  // 2. People: physically grounded standing, collision-free chair/sofa sitting, or floor-sitting.
  for(const p of persons){
    const k=p.points;if(!k)continue;
    const good=i=>k[i]&&k[i].score>=.42&&k[i].inFrame!==false&&k[i].world?.every(Number.isFinite);
    const sup=p.posture?.support||'unknown';
    const ankles=[15,16].filter(good),hips=[11,12].filter(good),knees=[13,14].filter(good);
    const hipAnchor=()=>{
      if(hips.length)return {p:mul(hips.reduce((a,i)=>add(a,k[i].world),[0,0,0]),1/hips.length),real:true};
      if([5,6].every(good)){const sh=mul(add(k[5].world,k[6].world),.5);return {p:[sh[0],sh[1]-.48*s,sh[2]],real:false};}
      if(good(0))return {p:[k[0].world[0],k[0].world[1]-.68*s,k[0].world[2]],real:false};
      return null;
    };

    const nearDesk2D=tables.find(t=>{
      const pb=p.rawBbox||p.bbox;
      const expanded=[pb[0]-pb[2]*.35,pb[1]+pb[3]*.15,pb[2]*1.7,pb[3]*.85];
      return C.overlapFraction(expanded,t.bbox)>.12||C.overlapFraction(t.bbox,expanded)>.18;
    });
    let yawRad=Number.isFinite(p.viewpoint?.bodyYaw)?p.viewpoint.bodyYaw*Math.PI/180:0;
    if((p.proxy||!p.viewpoint)&&nearDesk2D){
      yawRad=Math.atan2(nearDesk2D.x-p.x,nearDesk2D.z-p.z);
    }
    p.yaw=yawRad;
    const fx=Math.sin(yawRad),fz=Math.cos(yawRad);

    const floorSit=sup==='sitting'&&p.posture?.style?.seat==='floor';

    // Fuse with rectified floor-plane ray intersection whenever floor contact is visible (standing feet or floor-sitter on rug!)
    if(!p.proxy&&room?.confirmed?.floor&&(floorSit||(sup==='standing'&&ankles.length))){
      const contactPts=floorSit?[...ankles,...knees,...hips].filter(i=>k[i]?.y!=null):ankles;
      if(contactPts.length){
        const lowest=contactPts.map(i=>k[i]).sort((a,b)=>b.y-a.y)[0];
        if(lowest.y<cfg.height-5){
          const zFl=floorRayZ(lowest.x,lowest.y);
          if(zFl!=null){
            const targetZ=p.z*.22+zFl*.78,ratio=targetZ/Math.min(-.2,p.z);
            moveItem(p,[p.x*(ratio-1),0,targetZ-p.z]);
          }
        }
      }
    }

    // Align single chair behind person's actual 3D torso/spine so shoulders NEVER pierce backrest & thighs NEVER sink into seat!
    const fitChairToPerson=(seat,hip)=>{
      const frac=C.SEAT_FRAC[seat.class]||.52;
      seat.y=floorY;
      seat.d=clamp(seat.d,.40*s,.50*s);
      seat.w=clamp(seat.w,.42*s,.60*s);
      seat.h=clamp(seat.h,.78*s,.96*s);
      const seatTop=floorY+seat.h*frac;
      // Full glute/thigh vertical clearance (+0.085*s above cushion top)
      const targetHipY=seatTop+.085*s;
      moveItem(p,[0,targetHipY-hip[1],0]);
      hip=hipAnchor().p;
      // Keep visible knees from sinking through cushion top
      const visKnees=[13,14].filter(good).map(i=>k[i].world[1]);
      if(visKnees.length){
        const minKneeY=Math.min(...visKnees);
        if(minKneeY<seatTop+.06*s){
          const liftK=Math.min(.09*s,(seatTop+.065*s)-minKneeY);
          moveItem(p,[0,liftK,0]);
          hip=hipAnchor().p;
        }
      }
      // Keep visible ankles on or above floor
      if(ankles.length){
        const lowA=Math.min(...ankles.map(i=>k[i].world[1]));
        if(lowA<floorY+.01){
          const liftA=Math.min(.10*s,(floorY+.02)-lowA);
          moveItem(p,[0,liftA,0]);
          hip=hipAnchor().p;
          seat.h=clamp((hip[1]-.085*s-floorY)/frac,.78*s,.98*s);
        }
      }
      // Project hips & shoulders onto person's forward axis so backrest sits STRICTLY behind leaning spine!
      const hipFwd=hip[0]*fx+hip[2]*fz;
      const shPts=[5,6].filter(good).map(i=>k[i].world);
      const shFwd=shPts.length?Math.min(...shPts.map(pt=>pt[0]*fx+pt[2]*fz)):hipFwd;
      const backMost=Math.min(hipFwd-.11*s,shFwd-.11*s);
      // Chair backrest inner face sits at seatFwd - seat.d * 0.40; place it strictly <= backMost - 0.02*s
      const idealSeatFwd=Math.min(hipFwd+.03*s,backMost+seat.d*.40-.02*s);
      const deltaFwd=idealSeatFwd-hipFwd;
      seat.x=hip[0]+fx*deltaFwd;
      seat.z=hip[2]+fz*deltaFwd;
      seat.depth=Math.max(.2,-seat.z);
      seat.yaw=yawRad;
      return hip;
    };

    if(sup!=='sitting'&&sup!=='lying'){
      const isUpperBodyOnly=!ankles.length&&(!knees.length||Boolean(p.viewpoint&&/Cận cảnh|Bán thân/.test(p.viewpoint.framing)))&&[5,6,0].some(good);
      const isNearCamera=Math.abs(p.z)<2.15*s||Boolean(p.viewpoint&&/Cận cảnh/.test(p.viewpoint.framing));
      if(sup==='unknown'&&isUpperBodyOnly&&isNearCamera){
        let minVisY=Infinity,maxVisY=-Infinity;
        for(const q of k){
          if(!q||q.score<.42||!q.world?.every(Number.isFinite))continue;
          minVisY=Math.min(minVisY,q.world[1]);
          maxVisY=Math.max(maxVisY,q.world[1]);
        }
        const targetFloorClear=hips.length?(floorY+.68*s):(floorY+.82*s);
        if(Number.isFinite(minVisY)&&minVisY<targetFloorClear){
          const liftY=targetFloorClear-minVisY;
          moveItem(p,[0,liftY,0]);
          if(Number.isFinite(maxVisY))maxVisY+=liftY;
        }
        const ceilLimit=room?room.bounds.ceilY-.10:floorY+1.88*s;
        if(Number.isFinite(maxVisY)&&maxVisY>ceilLimit){
          moveItem(p,[0,ceilLimit-maxVisY,0]);
        }
        p.placement='bán thân trước camera';
      }else if(sup==='unknown'&&isUpperBodyOnly){
        const shPts=[5,6].filter(good).map(i=>k[i].world[1]);
        const visYs=k.filter(q=>q&&q.score>=.42&&q.world?.every(Number.isFinite)).map(q=>q.world[1]);
        const maxVisY=visYs.length?Math.max(...visYs):NaN;
        const shY=shPts.length?(shPts.reduce((a,b)=>a+b,0)/shPts.length):(Number.isFinite(maxVisY)?maxVisY-.22*s:NaN);
        if(Number.isFinite(shY)){
          const minShY=floorY+.96*s,maxShY=floorY+1.38*s;
          if(shY>maxShY)moveItem(p,[0,maxShY-shY,0]);
          else if(shY<minShY)moveItem(p,[0,minShY-shY,0]);
        }
        p.placement='ngồi/đứng sau bàn · chân khuất';
      }else{
        if(ankles.length){
          const a=ankles.map(i=>k[i].world).sort((u,v)=>u[1]-v[1])[0];
          if(!room?.confirmed?.floor){
            const t=rayToHeight(a,floorY+.05*s);
            if(t)moveAlongRay(p,a,t);
          }
          const lowA=Math.min(...ankles.map(i=>k[i].world[1]));
          if(Math.abs(lowA-(floorY+.05*s))>.02)moveItem(p,[0,(floorY+.05*s)-lowA,0]);
        }else{
          const lowVis=Math.min(...k.filter(q=>q.score>=.42&&q.world).map(q=>q.world[1]));
          if(Number.isFinite(lowVis)&&lowVis<floorY)moveItem(p,[0,floorY-lowVis,0]);
        }
        p.placement='chân chạm sàn';
      }
    }else if(sup==='sitting'){
      const anchor=hipAnchor();
      let seat=!cfg.observedLayout&&objects.find(o=>o.id===p.posture?.seatId&&!o._claimedBy);
      if(!seat&&!floorSit){
        // Prefer claiming a real detected chair/sofa within 1.15m (prioritizing 2D overlap + 3D closeness) before spawning fake chairs!
        const seatCands=objects.filter(o=>C.SEAT_CLASSES.has(o.class)&&!o._claimedBy).map(o=>{
          const distXZ=Math.hypot(o.x-p.x,o.z-p.z);
          const ov2d=p.bbox&&o.bbox?C.overlapFraction(p.bbox,o.bbox):0;
          const maxR=o.class==='couch'?Math.max(1.25,o.w*.65):1.15*s;
          if(cfg.observedLayout&&(!anchor?.real||p.proxy||distXZ>maxR||ov2d<.12))return null;
          if(distXZ>maxR&&ov2d<.18)return null;
          const sc=(ov2d>0?ov2d*1.8:0)+(1-Math.min(distXZ,maxR)/maxR);
          return {o,sc};
        }).filter(Boolean).sort((a,b)=>b.sc-a.sc);
        seat=seatCands[0]?.o||null;
      }
      if(anchor&&seat&&!floorSit){
        let hip=anchor.p;
        if(anchor.real&&seat.class==='couch'&&!seat.yaw){
          const tz=seat.z/Math.min(-.2,hip[2]);
          if(tz>.78&&tz<1.28)hip=moveAlongRay(p,hip,tz);
        }
        if(cfg.observedLayout){
          seat._claimedBy=p.id;
          const top=seat.y+seat.h*(C.SEAT_FRAC[seat.class]||.52);
          moveItem(p,[seat.x-hip[0],top+.085*s-hip[1],seat.z-hip[2]]);
        }else if(seat.class==='chair'||seat.class==='bench'||seat.class==='toilet'){
          seat._claimedBy=p.id;
          hip=fitChairToPerson(seat,hip);
        }else if(seat.class==='couch'){
          const frac=C.SEAT_FRAC.couch||.52;
          seat.y=floorY;clampObjectDims(seat);
          const seatTop=floorY+seat.h*frac;
          moveItem(p,[0,(seatTop+.085*s)-hip[1],0]);
          hip=hipAnchor().p;
          // Seat strictly in the couch's LOCAL rotated coordinate frame so side-wall sofas NEVER swallow the sitter!
          const sYaw=seat.yaw||0,sFx=Math.sin(sYaw),sFz=Math.cos(sYaw),sRx=Math.cos(sYaw),sRz=-Math.sin(sYaw);
          const relX=hip[0]-seat.x,relZ=hip[2]-seat.z;
          const locR=clamp(relX*sRx+relZ*sRz,-seat.w*.34,seat.w*.34);
          const locF=clamp(relX*sFx+relZ*sFz,-seat.d*.12,seat.d*.26);
          const targetX=seat.x+sRx*locR+sFx*locF;
          const targetZ=seat.z+sRz*locR+sFz*locF;
          if(Math.abs(targetX-hip[0])>.03||Math.abs(targetZ-hip[2])>.03){
            moveItem(p,[targetX-hip[0],0,targetZ-hip[2]]);
          }
        }
        seat.placement=`dưới hông ${p.id}`;
        p.seatedOn=seat.id;p.placement=`ngồi trên ${seat.name||seat.class} ${seat.id}`;
      }else if(anchor){
        let hip=anchor.p;
        if(floorSit){
          moveItem(p,[0,(floorY+.13*s)-hip[1],0]);
          p.placement='ngồi trên sàn';
        }else if(cfg.observedLayout){
          p.placement='Tư thế ngồi · chưa xác định ghế';
        }else{
          const id=p.id+'-G';
          const infChair={id,class:'chair',name:'Ghế ước lượng',score:.5,inferredSeat:true,semanticSource:true,
            x:hip[0],y:floorY,z:hip[2],w:.46*s,d:.44*s,h:.86*s,yaw:yawRad,bbox:p.bbox,depth:Math.max(.2,-hip[2]),
            depthMethod:'Ghế suy ra từ dáng ngồi (chống xuyên tựa lưng)',approximate:true,placement:`dưới hông ${p.id}`};
          fitChairToPerson(infChair,hip);
          added.push(infChair);
          p.seatedOn=id;p.placement='ngồi trên ghế ước lượng';
        }
      }
    }else if(sup==='lying'){
      const anchor=hipAnchor();
      const bed=objects.find(o=>(o.class==='bed'||o.class==='couch')&&C.overlapFraction(p.bbox,o.bbox)>.25);
      if(anchor){
        const targetY=bed?bed.y+bed.h*(C.SEAT_FRAC[bed.class]||.45)+.12*s:floorY+.12*s;
        moveItem(p,[0,targetY-anchor.p[1],0]);
      }
      p.placement=bed?`nằm trên ${bed.name||bed.class} ${bed.id}`:'nằm trên sàn';
    }

    const low=Math.min(...k.filter(q=>q.score>=.42&&q.world).map(q=>q.world[1]));
    if(Number.isFinite(low)&&low<floorY-.01)moveItem(p,[0,floorY-low,0]);

    // 2a. Synthesize grounded seated legs for confirmed desk-occluded sitters (NOT close-up webcam!)
    const isCloseUp=Boolean(p.viewpoint&&/Cận cảnh/.test(p.viewpoint.framing));
    if(sup==='sitting'&&p.seatedOn&&!p.proxy&&!isCloseUp&&!floorSit&&[5,6].every(good)){
      const curHip=hipAnchor()?.p;
      if(curHip){
        const sx=fz,sz=-fx;
        const seatObj=[...objects,...added].find(x=>x.id===p.seatedOn);
        const seatTopY=seatObj?seatObj.y+seatObj.h*(C.SEAT_FRAC[seatObj.class]||.52):floorY+.45*s;
        for(const [hIdx,nIdx,aIdx,sideSign] of [[11,13,15,1],[12,14,16,-1]]){
          if(!good(hIdx)){
            k[hIdx]={...(k[hIdx]||{}),score:.50,inFrame:true,inferred:true,world:[curHip[0]+sx*sideSign*.11*s,seatTopY+.085*s,curHip[2]+sz*sideSign*.11*s]};
          }
          const hw=k[hIdx].world;
          if(!good(nIdx)){
            k[nIdx]={...(k[nIdx]||{}),score:.50,inFrame:true,inferred:true,world:[hw[0]+fx*.38*s,seatTopY+.08*s,hw[2]+fz*.38*s]};
          }
          const nw=k[nIdx].world;
          if(!good(aIdx)){
            k[aIdx]={...(k[aIdx]||{}),score:.50,inFrame:true,inferred:true,world:[nw[0]+fx*.04*s,floorY+.05*s,nw[2]+fz*.04*s]};
          }
        }
      }
    }
  }

  const allSeatsAndObjs=()=>[...objects,...added];
  const movePersonWithSeat=(p,dx,dz)=>{
    if(Math.abs(dx)<1e-4&&Math.abs(dz)<1e-4)return;
    moveItem(p,[dx,0,dz]);
    if(p.seatedOn){
      const st=allSeatsAndObjs().find(x=>x.id===p.seatedOn&&(x.class==='chair'||x.inferredSeat));
      if(st&&!cfg.observedLayout){st.x+=dx;st.z+=dz;st.depth=Math.max(.2,-st.z);}
    }
  };

  // 2c. Strict ZERO-PENETRATION torso+chair vs table/furniture separation!
  const separateFromFurniture=()=>{
    const blockers=[...objects,...added].filter(o=>['dining table','desk','cabinet','shelf','bookcase','couch'].includes(o.class));
    for(const p of persons){
      const k=p.points||[];
      const torsoPts=[5,6,11,12].map(i=>k[i]).filter(q=>q?.score>=.42&&q.world);
      let tx=torsoPts.length?torsoPts.reduce((a,q)=>a+q.world[0],0)/torsoPts.length:p.x;
      let tz=torsoPts.length?torsoPts.reduce((a,q)=>a+q.world[2],0)/torsoPts.length:p.z;
      const fx=Math.sin(p.yaw||0),fz=Math.cos(p.yaw||0);
      const standing=p.posture?.support==='standing';
      const rT=standing?.28*s:.23*s;
      for(const t of blockers){
        if(p.seatedOn===t.id)continue;
        const isTable=t.class==='dining table'||t.class==='desk';
        if(!isTable&&!standing)continue;
        const hx=t.w*.5+rT+.04*s,hz=t.d*.5+rT+.04*s;
        const cos=Math.cos(t.yaw||0),sin=Math.sin(t.yaw||0);
        const dx=(tx-t.x)*cos-(tz-t.z)*sin,dz=(tx-t.x)*sin+(tz-t.z)*cos;
        if(Math.abs(dx)<hx&&Math.abs(dz)<hz){
          // Push strictly outside along -facing (for seated people at a table) or shortest axis (for standing)
          let px=0,pz=0;
          if(!standing&&isTable){
            const localX=fx*cos-fz*sin,localZ=fx*sin+fz*cos;
            if(Math.abs(localZ)>=Math.abs(localX)){
              pz=(localZ>=0?-hz:hz)-dz;
            }else{
              px=(localX>=0?-hx:hx)-dx;
            }
          }else{
            const penX=hx-Math.abs(dx),penZ=hz-Math.abs(dz);
            if(penX<penZ)px=(dx>=0?1:-1)*penX;
            else pz=(dz>=0?1:-1)*penZ;
          }
          const worldX=px*cos+pz*sin,worldZ=-px*sin+pz*cos;
          movePersonWithSeat(p,worldX,worldZ);
          tx+=worldX;tz+=worldZ;
        }
      }
    }
  };
  separateFromFurniture();

  // 2d. Separate overlapping people gently in XZ so two people never merge into the same volume.
  for(let i=0;i<persons.length;i++)for(let j=i+1;j<persons.length;j++){
    const a=persons[i],b=persons[j],dx=b.x-a.x,dz=b.z-a.z,distXZ=Math.hypot(dx,dz),minD=.46*s;
    if(distXZ<minD){
      const nx=distXZ>.01?dx/distXZ:1,nz=distXZ>.01?dz/distXZ:0,push=(minD-distXZ)*.52;
      movePersonWithSeat(a,-nx*push,-nz*push);
      movePersonWithSeat(b,nx*push,nz*push);
    }
  }

  // 3. EXACT FULL-JOINT + ROTATED-FURNITURE AABB WALL CONTAINMENT (ZERO vertices piercing ANY wall!)
  if(room){
    const B=room.bounds,wallPad=.05;
    const allPlaced=[...persons,...objects,...added];
    // 3a. Wall-mounted windows/doors/paintings/screens flush onto nearest wall; floor furniture clamped by full rotated half-extents.
    for(const o of allPlaced){
      if(o.class==='person'||o.inferredSeat||o.layoutPlaced)continue;
      const isWallMount=C.WALL_MOUNTED_CLASSES.has(o.class)&&(o.class!=='clock'||o.y>floorY+1.1*s);
      if(isWallMount){
        const dLeft=Math.abs(o.x-B.leftX),dRight=Math.abs(o.x-B.rightX),dBack=Math.abs(o.z-B.backZ);
        const roomW=Math.max(1,B.rightX-B.leftX);
        const uCtr=o.bbox&&cfg.width?(o.bbox[0]+o.bbox[2]*.5)/cfg.width:.5;
        let pickWall='backWall';
        if(uCtr>.72&&dRight<roomW*.58&&dRight<=dBack*1.35)pickWall='rightWall';
        else if(uCtr<.28&&dLeft<roomW*.58&&dLeft<=dBack*1.35)pickWall='leftWall';
        else if(dLeft<=dRight&&dLeft<=dBack&&uCtr<.46)pickWall='leftWall';
        else if(dRight<=dLeft&&dRight<=dBack&&uCtr>.54)pickWall='rightWall';
        if(pickWall==='leftWall'){o.x=B.leftX+.05;o.yaw=Math.PI/2;o.z=clamp(o.z,B.backZ+.35,B.frontZ-.35);o.wallSide='leftWall';}
        else if(pickWall==='rightWall'){o.x=B.rightX-.05;o.yaw=-Math.PI/2;o.z=clamp(o.z,B.backZ+.35,B.frontZ-.35);o.wallSide='rightWall';}
        else{o.z=B.backZ+.05;o.yaw=0;o.x=clamp(o.x,B.leftX+.35,B.rightX-.35);o.wallSide='backWall';}
        o.depth=Math.max(.2,-o.z);
        if(o.class==='door')o.y=floorY;
        else if(o.class==='painting'||o.class==='screen'||o.class==='clock')o.y=clamp(o.y,floorY+.85*s,Math.max(floorY+.90*s,B.ceilY-o.h-.12));
        else o.y=clamp(o.y,floorY+.35,Math.max(floorY+.4,B.ceilY-o.h-.1));
        o.placement='gắn trên tường phòng';
        continue;
      }
      if(o._claimedBy)continue; // Claimed single chairs move rigidly with their seated person below!
      const cy=Math.abs(Math.cos(o.yaw||0)),sy=Math.abs(Math.sin(o.yaw||0));
      const hx=Math.min((B.rightX-B.leftX)*.45,(cy*o.w+sy*o.d)*.5+wallPad);
      const hz=Math.min((B.frontZ-B.backZ)*.45,(sy*o.w+cy*o.d)*.5+wallPad);
      o.x=clamp(o.x,B.leftX+hx,B.rightX-hx);
      o.z=clamp(o.z,B.backZ+hz,B.frontZ-hz);
      o.depth=Math.max(.2,-o.z);
      if(C.FLOOR_CLASSES.has(o.class))o.y=floorY;
    }

    // 3b. Every person + their attached chair clamped by EXACT full-joint 3D bounds so zero limb/chair pierces walls!
    for(const p of persons){
      const seat=p.seatedOn?allPlaced.find(x=>x.id===p.seatedOn&&(x.class==='chair'||x.inferredSeat)):null;
      let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity,minY=Infinity;
      const bodyPad=.10*s;
      for(const q of p.points||[]){
        if(!q||q.score<.42||!q.world?.every(Number.isFinite))continue;
        minX=Math.min(minX,q.world[0]-bodyPad);maxX=Math.max(maxX,q.world[0]+bodyPad);
        minZ=Math.min(minZ,q.world[2]-bodyPad);maxZ=Math.max(maxZ,q.world[2]+bodyPad);
        minY=Math.min(minY,q.world[1]);
      }
      if(!Number.isFinite(minX)){minX=p.x-.22*s;maxX=p.x+.22*s;minZ=p.z-.22*s;maxZ=p.z+.22*s;minY=p.y;}
      if(seat){
        const cy=Math.abs(Math.cos(seat.yaw||0)),sy=Math.abs(Math.sin(seat.yaw||0));
        const shx=(cy*seat.w+sy*seat.d)*.5,shz=(sy*seat.w+cy*seat.d)*.5;
        minX=Math.min(minX,seat.x-shx);maxX=Math.max(maxX,seat.x+shx);
        minZ=Math.min(minZ,seat.z-shz);maxZ=Math.max(maxZ,seat.z+shz);
      }
      let sx=0,sz=0;
      if(minX<B.leftX+wallPad)sx=(B.leftX+wallPad)-minX;
      else if(maxX>B.rightX-wallPad)sx=(B.rightX-wallPad)-maxX;
      if(minZ<B.backZ+wallPad)sz=(B.backZ+wallPad)-minZ;
      else if(maxZ>B.frontZ-wallPad)sz=(B.frontZ-wallPad)-maxZ;
      movePersonWithSeat(p,sx,sz);
      if(minY<B.floorY)moveItem(p,[0,B.floorY-minY,0]);
    }
    // Re-check table separation once after wall containment so wall push never overlaps a table
    separateFromFurniture();
    // Final wall clamp guarantee after table separation
    for(const p of persons){
      const seat=p.seatedOn?allPlaced.find(x=>x.id===p.seatedOn&&(x.class==='chair'||x.inferredSeat)):null;
      let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
      const bodyPad=.10*s;
      for(const q of p.points||[]){
        if(!q||q.score<.42||!q.world?.every(Number.isFinite))continue;
        minX=Math.min(minX,q.world[0]-bodyPad);maxX=Math.max(maxX,q.world[0]+bodyPad);
        minZ=Math.min(minZ,q.world[2]-bodyPad);maxZ=Math.max(maxZ,q.world[2]+bodyPad);
      }
      if(seat){
        const cy=Math.abs(Math.cos(seat.yaw||0)),sy=Math.abs(Math.sin(seat.yaw||0));
        const shx=(cy*seat.w+sy*seat.d)*.5,shz=(sy*seat.w+cy*seat.d)*.5;
        minX=Math.min(minX,seat.x-shx);maxX=Math.max(maxX,seat.x+shx);
        minZ=Math.min(minZ,seat.z-shz);maxZ=Math.max(maxZ,seat.z+shz);
      }
      if(!Number.isFinite(minX))continue;
      let sx=0,sz=0;
      if(minX<B.leftX+wallPad)sx=(B.leftX+wallPad)-minX;
      else if(maxX>B.rightX-wallPad)sx=(B.rightX-wallPad)-maxX;
      if(minZ<B.backZ+wallPad)sz=(B.backZ+wallPad)-minZ;
      else if(maxZ>B.frontZ-wallPad)sz=(B.frontZ-wallPad)-maxZ;
      movePersonWithSeat(p,sx,sz);
    }
  }

  // 4. Small/tabletop items & pillows MUST rest strictly on a table or SEAT CUSHION (NEVER backrest top or mid-air!).
  const supports=[...objects,...added].filter(t=>SUPPORT_SURFACES.has(t.class));
  const surfaceTopY=t=>(t.class==='couch'||t.class==='bed'||t.class==='chair'||t.class==='bench')?t.y+t.h*(C.SEAT_FRAC[t.class]||.50):t.y+t.h;
  const inferredTables=[];
  const clampDeskInsideRoom=t=>{
    if(!room)return;
    const B=room.bounds,pad=.06;
    const cy=Math.abs(Math.cos(t.yaw||0)),sy=Math.abs(Math.sin(t.yaw||0));
    const hx=Math.min((B.rightX-B.leftX)*.44,(cy*t.w+sy*t.d)*.5+pad);
    const hz=Math.min((B.frontZ-B.backZ)*.44,(sy*t.w+cy*t.d)*.5+pad);
    t.x=clamp(t.x,B.leftX+hx,B.rightX-hx);
    t.z=clamp(t.z,B.backZ+hz,B.frontZ-hz);
    t.depth=Math.max(.2,-t.z);
  };
  for(const o of objects){
    if(!C.TABLETOP_CLASSES.has(o.class)||o.wallSide)continue;
    clampObjectDims(o);
    const b=o.bbox;
    // Expanded downward 2D probe catches laptops/cups sitting ON TOP of a table edge even when 2D boxes barely overlap!
    const probe=[b[0]-b[2]*.35,b[1],b[2]*1.7,b[3]*2.6];
    let bestTable=null,bestScore=0;
    const allowedSupports=o.class==='pillow'?supports.filter(t=>t.class==='couch'||t.class==='bed'):supports;
    for(const t of allowedSupports){
      const cy=Math.abs(Math.cos(t.yaw||0)),sy=Math.abs(Math.sin(t.yaw||0));
      const tw=cy*t.w+sy*t.d,td=sy*t.w+cy*t.d;
      const ov2d=C.overlapFraction(probe,t.bbox)+C.overlapFraction(b,t.bbox)*1.5;
      const dx=Math.max(0,Math.abs(o.x-t.x)-tw*.55),dz=Math.max(0,Math.abs(o.z-t.z)-td*.55);
      const dist3d=Math.hypot(dx,dz);
      const score=ov2d*2.0+(dist3d<.65?(1-dist3d/.65):0);
      if((ov2d>.08||dist3d<.60)&&score>bestScore){bestTable=t;bestScore=score;}
    }
    if(bestTable){
      o.y=surfaceTopY(bestTable);
      // Clamp cleanly inside support surface's LOCAL rotated footprint!
      const tYaw=bestTable.yaw||0,tFx=Math.sin(tYaw),tFz=Math.cos(tYaw),tRx=Math.cos(tYaw),tRz=-Math.sin(tYaw);
      const relX=o.x-bestTable.x,relZ=o.z-bestTable.z;
      const maxR=Math.max(.04,bestTable.w*.42-o.w*.45),maxF=Math.max(.04,bestTable.d*.38-o.d*.45);
      const locR=clamp(relX*tRx+relZ*tRz,-maxR,maxR);
      let locF=clamp(relX*tFx+relZ*tFz,-maxF,maxF);
      if(o.class==='pillow'&&(bestTable.class==='couch'||bestTable.class==='bed')){
        locF=-bestTable.d*.20; // Tuck pillow neatly against backrest cushion!
        o.yaw=tYaw;
      }else if(bestTable.class==='couch'){
        locF=clamp(locF,-bestTable.d*.12,bestTable.d*.28); // Never place objects inside sofa backrest!
      }
      o.x=bestTable.x+tRx*locR+tFx*locF;
      o.z=bestTable.z+tRz*locR+tFz*locF;
      o.depth=Math.max(.2,-o.z);
      o.supportedBy=bestTable.id;
      o.placement=`trên ${bestTable.name||bestTable.class} ${bestTable.id}`;
    }else if(cfg.observedLayout){
      o.placement='Chưa xác định mặt đỡ';
    }else if((o.y>floorY+.14||['laptop','tv','keyboard','mouse'].includes(o.class))&&o.class!=='pillow'){
      // Never allow laptop/monitor/cup/book to float or drop onto the bare floor: reuse or infer a grounded desk,
      // while still blocking close-up foreground tables and high wall-mounted TVs.
      let infT=inferredTables.find(t=>Math.hypot(t.x-o.x,t.z-o.z)<.85*s);
      const nearSeated=persons.find(p=>p.posture?.support==='sitting'&&Math.hypot(p.x-o.x,p.z-o.z)<1.35*s);
      const blockFgTable=o.y>floorY+1.32*s||(Math.abs(o.z)<1.85*s&&!nearSeated)||(o.class==='tv'&&!nearSeated&&(Math.abs(o.z)<2.2*s||o.w>.85*s));
      if(!infT&&!blockFgTable&&(['laptop','keyboard','mouse','tv','cup','book'].includes(o.class)||nearSeated)){
        const tid=o.id+'-T';
        const tx=nearSeated?clamp(o.x,nearSeated.x-.75*s,nearSeated.x+.75*s):o.x;
        const tz=nearSeated?clamp(o.z,nearSeated.z-.75*s,nearSeated.z+.75*s):o.z;
        const th=clamp(o.y>floorY+.40*s?o.y-floorY:.74*s,.68*s,.78*s);
        infT={id:tid,class:'desk',name:'Bàn ước lượng',score:.5,inferredTable:true,semanticSource:true,
          x:tx,y:floorY,z:tz,w:.92*s,d:.58*s,h:th,yaw:nearSeated?(nearSeated.yaw||0):0,
          bbox:o.bbox,depth:Math.max(.2,-tz),depthMethod:'Bàn suy ra để đỡ vật thể (không để vật lơ lửng)',
          approximate:true,placement:'đặt trên sàn'};
        clampDeskInsideRoom(infT);
        inferredTables.push(infT);added.push(infT);supports.push(infT);
      }
      if(infT){
        o.y=infT.y+infT.h;
        o.x=clamp(o.x,infT.x-infT.w*.42,infT.x+infT.w*.42);
        o.z=clamp(o.z,infT.z-infT.d*.38,infT.z+infT.d*.38);
        o.depth=Math.max(.2,-o.z);
        o.supportedBy=infT.id;
        o.placement=`trên ${infT.name} ${infT.id}`;
      }else{
        o.y=floorY;o.placement='đặt trên sàn';
      }
    }else{
      o.y=floorY;o.placement='đặt trên sàn';
    }
    // Orient laptop/keyboard/monitor to face the nearest seated user!
    if(['laptop','keyboard','tv'].includes(o.class)){
      const user=persons.filter(p=>Math.hypot(p.x-o.x,p.z-o.z)<1.35*s).sort((a,b)=>Math.hypot(a.x-o.x,a.z-o.z)-Math.hypot(b.x-o.x,b.z-o.z))[0];
      if(user)o.yaw=Math.atan2(user.x-o.x,user.z-o.z);
    }
  }

  // 4b. Contextual missing-desk prediction: if a seated person is actively leaning forward working with hands forward
  // and NO desk/table was detected in front of them, predict a compact grounded work desk cleanly in front of their knees.
  const allTables=()=>[...objects,...added].filter(t=>t.class==='dining table'||t.class==='desk'||t.class==='couch'||t.class==='bed');
  for(const p of persons){
    if(p.posture?.support!=='sitting'||p.posture?.style?.seat==='floor'||p.proxy)continue;
    if(p.viewpoint&&/Cận cảnh/.test(p.viewpoint.framing))continue;
    const activeWork=p.posture?.style?.trunk==='cúi về trước'&&p.viewpoint?.gestures?.includes('Tay thao tác phía trước');
    if(!activeWork||cfg.observedLayout)continue;
    const k=p.points||[];
    const wrists=[9,10].map(i=>k[i]).filter(q=>q?.score>=.42&&q.world?.every(Number.isFinite));
    if(!wrists.length)continue;
    const fx=Math.sin(p.yaw||0),fz=Math.cos(p.yaw||0);
    const hipFwd=p.x*fx+p.z*fz;
    const avgW=wrists.reduce((acc,q)=>[acc[0]+q.world[0],acc[1]+q.world[1],acc[2]+q.world[2]],[0,0,0]).map(v=>v/wrists.length);
    const wristFwd=avgW[0]*fx+avgW[2]*fz;
    if(wristFwd<hipFwd+.18*s)continue;
    const hasFrontDesk=allTables().some(t=>{
      if(p.seatedOn===t.id)return false;
      const vx=t.x-p.x,vz=t.z-p.z,d=Math.hypot(vx,vz);
      return d<1.25*s&&((vx*fx+vz*fz)/Math.max(.01,d)>.15||d<.65*s);
    });
    if(hasFrontDesk)continue;
    const dw=.86*s,dd=.52*s,dh=clamp(avgW[1]-floorY-.04*s,.68*s,.78*s);
    const distFront=.28*s+dd*.52;
    const infD={
      id:p.id+'-D',class:'desk',name:'Bàn làm việc ước lượng',score:.5,inferredTable:true,semanticSource:true,
      x:p.x+fx*distFront,y:floorY,z:p.z+fz*distFront,w:dw,d:dd,h:dh,yaw:p.yaw||0,
      bbox:p.bbox,depth:Math.max(.2,-(p.z+fz*distFront)),
      depthMethod:'Bàn làm việc suy ra từ tư thế cúi + tay thao tác phía trước',
      approximate:true,placement:'đặt trên sàn'
    };
    clampDeskInsideRoom(infD);
    added.push(infD);
  }
  for(const o of objects)delete o._claimedBy;
  return [...persons,...objects,...added];
}

// Class-agnostic 3D Depth Object Discovery: turns any unlabelled foreground depth clusters protruding
// inside the room (unseen by COCO-SSD or SegFormer) into approximate RGB-colored 3D proxy objects.
function extractUnknownDepthObjects(cloud,semantic,existingItems,room,cfg){
  if(!cloud||!cloud.positions||!cloud.uvs||!room?.bounds||!cloud.width||!cloud.height)return [];
  const W=cloud.width,H=cloud.height,B=room.bounds,list=existingItems||[];
  const people=list.filter(o=>o.class==='person');
  const knownObjs=list.filter(o=>o.class!=='person'&&!o.unknownObject);
  const fgMask=new Uint8Array(cloud.count);

  for(let i=0;i<cloud.count;i++){
    if(cloud.hidden?.[i])continue;
    const px=cloud.positions[i*3],py=cloud.positions[i*3+1],pz=cloud.positions[i*3+2];
    if(!Number.isFinite(px)||!Number.isFinite(py)||!Number.isFinite(pz)||-pz<.35)continue;
    let lbl='';
    if(semantic){
      const sx=Math.min(semantic.width-1,Math.floor(cloud.uvs[i*2]*semantic.width));
      const sy=Math.min(semantic.height-1,Math.floor(cloud.uvs[i*2+1]*semantic.height));
      lbl=(semantic.labels[semantic.map[sy*semantic.width+sx]]||'').toLowerCase();
      if(lbl==='person'||lbl==='sky'||lbl==='ceiling'||WALL_ENVELOPE.has(lbl)||FLOOR_ENVELOPE.has(lbl))continue;
    }
    const uPx=cloud.uvs[i*2]*(cfg?.width||640),vPx=cloud.uvs[i*2+1]*(cfg?.height||480);
    if(people.some(p=>{
      const b=p.bbox;
      return b&&uPx>=b[0]-b[2]*.08&&uPx<=b[0]+b[2]*1.08&&vPx>=b[1]-b[3]*.06&&vPx<=b[1]+b[3]*1.08&&(-pz)<=(p.depth??9)+.45;
    }))continue;
    if(knownObjs.some(o=>{
      const b=o.bbox;
      return b&&uPx>=b[0]-b[2]*.06&&uPx<=b[0]+b[2]*1.06&&vPx>=b[1]-b[3]*.06&&vPx<=b[1]+b[3]*1.06&&Math.abs((-pz)-(o.depth??-o.z))<.65;
    }))continue;

    const dFloor=py-B.floorY,dCeil=B.ceilY-py,dBack=pz-B.backZ,dLeft=px-B.leftX,dRight=B.rightX-px;
    const minWall=Math.min(dBack,dLeft,dRight);
    if(dFloor>.11&&dCeil>.14&&minWall>.13)fgMask[i]=1;
  }

  const visited=new Uint8Array(cloud.count);
  const clusters=[];
  for(let start=0;start<cloud.count;start++){
    if(!fgMask[start]||visited[start])continue;
    const q=[start];visited[start]=1;
    for(let qi=0;qi<q.length;qi++){
      const idx=q[qi],x=idx%W,y=Math.floor(idx/W),z0=cloud.positions[idx*3+2];
      for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
        const nx=x+dx,ny=y+dy,nIdx=ny*W+nx;
        if(nx>=0&&ny>=0&&nx<W&&ny<H&&!visited[nIdx]&&fgMask[nIdx]&&Math.abs(cloud.positions[nIdx*3+2]-z0)<.26){
          visited[nIdx]=1;q.push(nIdx);
        }
      }
    }
    if(q.length>=10&&q.length<=cloud.count*.26)clusters.push(q);
  }
  if(!clusters.length)return [];
  clusters.sort((a,b)=>b.length-a.length);

  const supports=knownObjs.filter(t=>SUPPORT_SURFACES.has(t.class));
  const surfaceTopY=t=>(t.class==='couch'||t.class==='bed'||t.class==='chair'||t.class==='bench')?t.y+t.h*(C.SEAT_FRAC[t.class]||.50):t.y+t.h;
  const volOverlapFrac=(a,b)=>{
    const ox=Math.max(0,Math.min(a.x+a.w/2,b.x+b.w/2)-Math.max(a.x-a.w/2,b.x-b.w/2));
    const oy=Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
    const oz=Math.max(0,Math.min(a.z+a.d/2,b.z+b.d/2)-Math.max(a.z-a.d/2,b.z-b.d/2));
    const iv=ox*oy*oz;
    if(iv<=0)return 0;
    return iv/Math.max(1e-4,Math.min(a.w*a.h*a.d,b.w*b.h*b.d));
  };

  const out=[];
  let nextIdx=1;
  for(const cl of clusters){
    if(out.length>=16)break;
    const xs=[],ys=[],zs=[];
    let minU=1,minV=1,maxU=0,maxV=0,sr=0,sg=0,sb=0;
    for(const i of cl){
      xs.push(cloud.positions[i*3]);
      ys.push(cloud.positions[i*3+1]);
      zs.push(cloud.positions[i*3+2]);
      const u=cloud.uvs[i*2],v=cloud.uvs[i*2+1];
      if(u<minU)minU=u;if(u>maxU)maxU=u;
      if(v<minV)minV=v;if(v>maxV)maxV=v;
      sr+=cloud.colors[i*3];sg+=cloud.colors[i*3+1];sb+=cloud.colors[i*3+2];
    }
    xs.sort((a,b)=>a-b);ys.sort((a,b)=>a-b);zs.sort((a,b)=>a-b);
    const p10=arr=>arr[Math.floor(arr.length*.10)],p90=arr=>arr[Math.min(arr.length-1,Math.floor(arr.length*.90))];
    const x0=p10(xs),x1=p90(xs),y0=p10(ys),y1=p90(ys),z0=p10(zs),z1=p90(zs);
    let w=clamp(x1-x0,.08,2.20),h=clamp(y1-y0,.08,2.20),d=clamp(z1-z0,.08,2.20);
    if(w*h*d<.0035||y1-y0<.08||(w>1.65&&h>1.45))continue;

    let cx=(x0+x1)/2,cz=(z0+z1)/2,y=y0,supportedBy=null,shapeHint='box',name='Vật thể 3D',placement='trong không gian phòng';
    if(y0<=B.floorY+.34){
      y=B.floorY;h=clamp(y1-B.floorY,.16,2.15);placement='đặt trên sàn';
      if(h>1.0&&Math.min(w,d)<.32){shapeHint='partition';name='Vách / Khối ngăn 3D';}
      else if(h>.92){shapeHint='tall_block';name='Khối kệ / tủ 3D';}
      else if(Math.max(w,d)>.68&&h>=.45&&h<=.95){shapeHint='counter';name='Khối bàn / nội thất 3D';}
      else{shapeHint='box';name='Khối vật 3D';}
    }else{
      const sup=supports.filter(t=>Math.abs(cx-t.x)<=t.w*.58+.18&&Math.abs(cz-t.z)<=t.d*.58+.18&&surfaceTopY(t)>=y0-.35&&surfaceTopY(t)<=y0+.22)
        .sort((a,b)=>Math.hypot(a.x-cx,a.z-cz)-Math.hypot(b.x-cx,b.z-cz))[0];
      if(sup){
        y=surfaceTopY(sup);shapeHint='tabletop';name='Vật thể trên bàn 3D';supportedBy=sup.id;
        placement=`trên ${sup.name||sup.class} ${sup.id}`;
      }else if(Math.min(Math.abs(cx-B.leftX),Math.abs(cx-B.rightX),Math.abs(cz-B.backZ))<.28){
        y=clamp(y0,B.floorY+.25,Math.max(B.floorY+.3,B.ceilY-h-.1));
        shapeHint='panel';name='Khối gắn tường 3D';placement='sát tường phòng';
      }
    }

    cx=clamp(cx,B.leftX+w*.5+.04,B.rightX-w*.5-.04);
    cz=clamp(cz,B.backZ+d*.5+.04,B.frontZ-d*.5-.04);

    const n=cl.length;
    let r=sr/n,g=sg/n,b=sb/n;
    const luma=.299*r+.587*g+.114*b;
    if(luma<.16){const boost=.16/Math.max(.025,luma);r=clamp(r*Math.min(2.4,boost),.12,.92);g=clamp(g*Math.min(2.4,boost),.12,.92);b=clamp(b*Math.min(2.4,boost),.12,.92);}
    const rgb=[r,g,b];

    const cW=cfg?.width||640,cH=cfg?.height||480;
    const bbox=[minU*cW,minV*cH,Math.max(10,(maxU-minU)*cW),Math.max(10,(maxV-minV)*cH)];
    const cand={
      id:'U'+(nextIdx++),class:'unknown_obj',shapeHint,name,score:.55,
      x:cx,y,z:cz,w,h,d,yaw:0,bbox,depth:Math.max(.2,-cz),
      sampledColor:rgb,sampledHex:rgbToHex(rgb),
      unknownObject:true,approximate:true,semanticSource:true,
      supportedBy,placement,depthMethod:'Khối 3D nội suy trực tiếp từ phần dư độ sâu'
    };
    if(knownObjs.some(o=>volOverlapFrac(cand,o)>.45))continue;
    if(people.some(p=>volOverlapFrac(cand,p)>.25))continue;
    if(out.some(o=>volOverlapFrac(cand,o)>.45))continue;
    out.push(cand);
  }
  return out;
}

root.Reconstruction={humanMesh,visibleBodyMesh,shapeFromMask,sampleVisualAppearance,extractSemanticObjects,extractUnknownDepthObjects,sceneGeometry,smoothBackgroundGrid,estimateObjectYawPCA,sample,proxySkeleton,placeInRoom,rescueBodyPixPeople};
if(typeof module!=='undefined')module.exports=root.Reconstruction;
})(typeof globalThis!=='undefined'?globalThis:this);
