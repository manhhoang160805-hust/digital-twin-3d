// Horizontal room coordinates are X/Z. Y=0 is the floor. The image origin is
// top left. With one camera the scale is a prior unless a site survey exists.
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
const add=(a,b)=>a.map((x,i)=>x+b[i]);
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const scaled=(a,k)=>a.map(x=>x*k);
const unit=a=>scaled(a,1/(Math.hypot(...a)||1));
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const median=a=>{const v=[...a].sort((x,y)=>x-y),i=v.length>>1;return v.length%2?v[i]:(v[i]+v[i-1])/2;};

function cameraAxes(camera){
  const forward=unit(sub(camera.target,camera.position));
  const right=unit(cross(forward,camera.up||[0,1,0]));
  return {forward,right,up:cross(right,forward),tan:Math.tan(camera.horizontalFov*Math.PI/360)};
}

export function projectVolumePoint(point,camera,aspect=16/9){
  const {forward,right,up,tan}=cameraAxes(camera),d=sub(point,camera.position),z=dot(d,forward);
  return [.5+dot(d,right)/(2*z*tan),.5-dot(d,up)*aspect/(2*z*tan),z];
}

export function unprojectVolumeRay(u,v,camera,aspect=16/9){
  const {forward,right,up,tan}=cameraAxes(camera);
  return unit(add(forward,add(scaled(right,(2*u-1)*tan),scaled(up,(1-2*v)*tan/aspect))));
}

function intersect(camera,ray,axis,coordinate){
  if(Math.abs(ray[axis])<1e-7)return null;
  const distance=(coordinate-camera.position[axis])/ray[axis];
  return distance>0?add(camera.position,scaled(ray,distance)):null;
}

function calibratedCamera(layout){
  const [w,h]=layout.imageSize;
  const x=layout.vanishingX.map((v,i)=>v-[w/2,h/2][i]);
  const z=layout.vanishingZ.map((v,i)=>v-[w/2,h/2][i]);
  // For orthogonal room directions and square pixels, vx' K^-T K^-1 vz = 0.
  const f=Math.sqrt(-dot(x,z));
  const X=unit([-x[0],-x[1],-f]),Z=unit([-z[0],-z[1],-f]),Y=unit(cross(Z,X));
  const position=[0,layout.priors.cameraHeight,0],forward=[X[2],Y[2],Z[2]];
  return {position,target:add(position,forward),up:[-X[1],-Y[1],-Z[1]],horizontalFov:2*Math.atan(w/(2*f))*180/Math.PI};
}

function entityGeometry(scene,id,category,name,evidence,properties={}){
  const entity={id,class:category,name,evidence,center:[0,0,0],size:[0,0,0],yaw:0,...properties};
  scene.entities.push(entity);
  const start=scene.parts.length;
  function part(role,center,size,color,extra={}){
    scene.parts.push({id,entityId:id,partId:id+'/'+(scene.parts.length-start+1),role,center,size,color,yaw:0,
      ...(entity.boundary?{boundary:entity.boundary}:{}),...extra});
  }
  function finish(){
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    for(let i=start;i<scene.parts.length;i++){
      const p=scene.parts[i],c=Math.abs(Math.cos(p.yaw)),s=Math.abs(Math.sin(p.yaw));
      const ext=[c*p.size[0]+s*p.size[2],p.size[1],s*p.size[0]+c*p.size[2]];
      for(let j=0;j<3;j++){
        min[j]=Math.min(min[j],p.center[j]-ext[j]/2);max[j]=Math.max(max[j],p.center[j]+ext[j]/2);
      }
    }
    entity.center=scaled(add(min,max),.5);entity.size=sub(max,min);
    return entity;
  }
  return {part,finish};
}

function makeDesk(scene,id,x,z,width,depth,height,evidence){
  const floor=scene.bounds.floorY,legHeight=height-.036-floor;
  const g=entityGeometry(scene,id,'desk','Bàn máy',evidence,{topY:height});
  g.part('tabletop',[x,height-.018,z],[width,.036,depth],'#c39766');
  g.part('front-apron',[x,height-.065,z+depth/2-.047],[width-.08,.06,.04],'#627781');
  g.part('rear-apron',[x,height-.065,z-depth/2+.047],[width-.08,.06,.04],'#627781');
  for(const sx of [-1,1])for(const sz of [-1,1]){
    g.part('leg',[x+sx*(width/2-.055),floor+legHeight/2,z+sz*(depth/2-.06)],[.039,legHeight,.039],'#75858a');
  }
  return g.finish();
}

function makeScreen(scene,id,x,z,width,top,desk,props={}){
  const bottom=Math.max(desk.topY+.06,top-width*.59);
  const height=top-bottom;
  const g=entityGeometry(scene,id,'monitor','Màn hình',props.evidence||'Biên trên vỏ máy trong ảnh; chiều dày và chân đế ước lượng',
    {deskId:desk.id,frontDirection:[0,0,-1],...props});
  g.part('base',[x,desk.topY+.012,z-.005],[width*.54,.024,.18],'#343b43');
  const stemHeight=bottom+height*.3-desk.topY-.024;
  g.part('stand',[x,desk.topY+.024+stemHeight/2,z+.027],[width*.105,stemHeight,.044],'#454c54');
  g.part('case',[x,bottom+height/2,z],[width,height,.038],'#272c32');
  g.part('back-case',[x,bottom+height*.48,z+.025],[width*.79,height*.62,.024],'#30363a');
  g.part('back-badge',[x,bottom+height*.55,z+.04],[width*.105,height*.16,.008],'#627f43');
  g.part('display',[x,bottom+height*.52,z-.021],[width*.95,height*.90,.006],'#182a37');
  const keyboardWidth=Math.min(width*.83,.47);
  g.part('keyboard',[x,desk.topY+.012,z-.255],[keyboardWidth,.024,.135],'#40464c');
  return g.finish();
}

function makeChair(scene,id,x,z,width,properties={}){
  const floor=scene.bounds.floorY,seatY=properties.seatY??(floor+.445),legHeight=seatY-.044-floor;
  const w=clamp(width,.32,.48),d=w*.88;
  const firstPart=scene.parts.length;
  const g=entityGeometry(scene,id,'chair','Ghế',properties.evidence||'Vị trí ghế ước lượng theo trạm máy',
    {seatY,seatCenter:[x,seatY,z],facing:[0,0,1],...properties});
  g.part('seat',[x,seatY-.022,z],[w,.044,d],'#3965a2');
  for(const sx of [-1,1])for(const sz of [-1,1]){
    g.part('leg',[x+sx*(w/2-.03),floor+legHeight/2,z+sz*(d/2-.03)],[.025,legHeight,.025],'#84969f');
  }
  for(const sx of [-1,1])g.part('back-post',[x+sx*(w/2-.03),seatY+.15,z-d/2],[.025,.31,.025],'#84969f');
  g.part('backrest',[x,seatY+.285,z-d/2],[w,.19,.044],'#3765a3');
  const chair=g.finish();
  // Keep the bounding box in the chair's axes so clearance tests and floor
  // plans use the same pose as the rendered seat and backrest.
  const yaw=Math.atan2(chair.facing[0],chair.facing[2]),c=Math.cos(yaw),s=Math.sin(yaw);
  function faceWorkstation(shape){
    const dx=shape.center[0]-x,dz=shape.center[2]-z;
    shape.center=[x+c*dx+s*dz,shape.center[1],z-s*dx+c*dz];
    shape.yaw=yaw;
  }
  faceWorkstation(chair);
  for(let i=firstPart;i<scene.parts.length;i++)faceWorkstation(scene.parts[i]);
  return chair;
}

function layoutBanks(scene,layout,pixelRay){
  const camera=scene.camera,{deskHeight,screenTop}=layout.priors;
  let precedingRow=Infinity;
  for(const bank of layout.banks){
    const stations=bank.panels.map((p,i)=>{
      const [u,v,r,t]=p.edge,uv=[(u+r)/2,(v+t)/2];
      return {...p,id:bank.name+(i+1),uv,provisional:intersect(camera,pixelRay(...uv),1,screenTop)};
    });
    // Single-image depth can collapse adjacent rows. Allow the fitted panel
    // tops to differ slightly in height, with room for a chair and tabletop.
    const rowZ=Math.min(median(stations.map(s=>s.provisional[2])),precedingRow-1.14);
    precedingRow=rowZ;
    for(const s of stations){
      const [u,v,r,t]=s.edge,left=intersect(camera,pixelRay(u,v),2,rowZ),right=intersect(camera,pixelRay(r,t),2,rowZ);
      s.x=(left[0]+right[0])/2;s.top=(left[1]+right[1])/2;
      s.width=s.partial ? .50 : clamp(right[0]-left[0],.31,.70);
    }
    stations.sort((a,b)=>a.x-b.x);
    // Aisles split rows; each tabletop supports at most two adjacent stations.
    for(let i=0;i<stations.length;){
      const first=stations[i],second=stations[i+1],n=second&&second.x-first.x<.92?2:1;
      const group=stations.slice(i,i+n);
      const left=Math.max(first.x-Math.max(.33,first.width/2+.045),
        i?(stations[i-1].x+first.x)/2+.009:-Infinity);
      const last=group[n-1],next=stations[i+n];
      const right=Math.min(last.x+Math.max(.33,last.width/2+.045),next?(last.x+next.x)/2-.009:Infinity);
      const desk=makeDesk(scene,'desk-'+first.id,(left+right)/2,rowZ-.08,right-left,.66,deskHeight,
        'Hàng bàn từ mép màn hình đồng hướng; chiều sâu, chân và kích thước mặt bàn ước lượng');
      for(const s of group){
        const screen=makeScreen(scene,'screen-'+s.id,s.x,rowZ,s.width,s.top,desk,{
          row:bank.name,panelTopUV:s.uv,partial:!!s.partial});
        const chairZ=rowZ-.64;
        let chairX=s.x;
        if(Number.isFinite(s.seatU)){
          // At the inferred seat depth, constrain horizontal location by the
          // visible chair back or occupant. Preserve a plausible lateral offset.
          const q=intersect(camera,pixelRay(s.seatU,s.uv[1]-12),2,chairZ);
          if(q)chairX+=clamp(q[0]-chairX,-.30,.30);
        }
        makeChair(scene,'chair-'+s.id,chairX,chairZ,s.width*.81,{monitorId:screen.id,deskId:desk.id,row:bank.name,
          positionEvidence:Number.isFinite(s.seatU)?'image-anchor':'workstation-prior',
          facing:unit([screen.center[0]-chairX,0,rowZ-chairZ]),
          evidence:s.blueBack?'Tựa ghế xanh quan sát được; chiều cao mặt ngồi ước lượng':s.seatU?
            'Vị trí ngồi từ đối tượng che khuất bàn; ghế bên dưới ước lượng':'Ghế ước lượng theo trạm máy'});
      }
      i+=n;
    }
  }
}

function wallWindows(scene,layout,pixelRay){
  const b=scene.bounds,windows=[];
  for(const window of layout?.windows||[]){
    const corners=window.corners.map(uv=>intersect(scene.camera,pixelRay(...uv),0,b.leftX));
    if(corners.some(p=>!p))continue;
    const [tl,tr,br,bl]=corners;
    const z0=clamp((tr[2]+br[2])/2,b.backZ+.02,b.frontZ-.02);
    const z1=clamp((tl[2]+bl[2])/2,b.backZ+.02,b.frontZ-.02);
    const y0=clamp((bl[1]+br[1])/2,b.floorY+.02,b.ceilY-.02),y1=clamp((tl[1]+tr[1])/2,b.floorY+.02,b.ceilY-.02);
    if(z1-z0>.12&&y1-y0>.12)windows.push({...window,z0,z1,y0,y1});
  }
  return windows;
}

function addShell(scene,layout,pixelRay){
  const b=scene.bounds,width=b.rightX-b.leftX,depth=b.frontZ-b.backZ,height=b.ceilY-b.floorY;
  const cx=(b.leftX+b.rightX)/2,cz=(b.frontZ+b.backZ)/2,cy=(b.floorY+b.ceilY)/2;
  const shell=(name,role,label,evidence)=>entityGeometry(scene,'room-'+name,role,label,evidence,{boundary:name});
  const floor=shell('floor','floor','Sàn','Mặt phẳng đỡ các vật trong phòng');
  floor.part('slab',[cx,b.floorY-.035,cz],[width,.07,depth],'#b6b4a7');
  for(let x=Math.ceil(b.leftX/.65)*.65;x<b.rightX;x+=.65)
    floor.part('tile-joint',[x,b.floorY+.0005,cz],[.006,.001,depth],'#97998e');
  for(let z=Math.ceil(b.backZ/.65)*.65;z<b.frontZ;z+=.65)
    floor.part('tile-joint',[cx,b.floorY+.0005,z],[width,.001,.006],'#97998e');
  floor.finish();
  const ceiling=shell('ceiling','ceiling','Trần','Cao độ trần ước lượng');
  ceiling.part('slab',[cx,b.ceilY+.035,cz],[width,.07,depth],'#d6d9d4');ceiling.finish();
  const windows=wallWindows(scene,layout,pixelRay);
  for(const boundary of ['left','right','back','front']){
    const g=shell(boundary,'wall',{left:'Tường trái',right:'Tường phải',back:'Tường sau',front:'Tường phía máy quay'}[boundary],
      layout&&['left','back'].includes(boundary)?'Phương tường khớp các đường hội tụ trong ảnh':'Biên khép phòng ước lượng');
    if(boundary==='left'){
      const zs=[...new Set([b.backZ,b.frontZ,...windows.flatMap(w=>[w.z0,w.z1])])].sort((a,b)=>a-b);
      const ys=[...new Set([b.floorY,b.ceilY,...windows.flatMap(w=>[w.y0,w.y1])])].sort((a,b)=>a-b);
      for(let iz=1;iz<zs.length;iz++)for(let iy=1;iy<ys.length;iy++){
        const z=(zs[iz]+zs[iz-1])/2,y=(ys[iy]+ys[iy-1])/2;
        if(windows.some(w=>z>w.z0&&z<w.z1&&y>w.y0&&y<w.y1))continue;
        g.part('plaster',[b.leftX-.045,y,z],[.09,ys[iy]-ys[iy-1],zs[iz]-zs[iz-1]],layout?'#91b7be':'#c6cdcc');
      }
    }else if(boundary==='right'){
      g.part('plaster',[b.rightX+.045,cy,cz],[.09,height,depth],'#c7d3d1');
    }else{
      const back=boundary==='back';
      g.part('plaster',[cx,cy,back?b.backZ-.045:b.frontZ+.045],[width,height,.09],layout&&back?'#a5c5cb':'#c9d1d0');
    }
    g.finish();
  }
  for(const w of windows){
    const x=b.leftX,z=(w.z0+w.z1)/2,y=(w.y0+w.y1)/2,W=w.z1-w.z0,H=w.y1-w.y0;
    const g=entityGeometry(scene,w.id,'window','Cửa sổ','Bốn góc khung cửa trong ảnh trên mặt tường trái',{boundary:'left'});
    const timber='#635347',rail=.045;
    g.part('glass',[x-.018,y,z],[.02,H,W],w.curtain?'#b4cbd1':'#eadcc2');
    for(const zz of [w.z0,w.z1])g.part('jamb',[x+.015,y,zz],[.07,H,rail],timber);
    for(const yy of [w.y0,w.y1])g.part('sill',[x+.02,yy,z],[.085,rail,W],timber);
    for(let i=1;i<=2;i++)g.part('mullion',[x+.015,y,w.z0+W*i/3],[.055,H,rail],timber);
    if(w.curtain){
      for(let i=1;i<=6;i++)g.part('glazing-bar',[x+.016,w.y0+i*H/7,z],[.028,.018,W],'#736c60');
      g.part('valance',[x+.065,w.y1-H*.105,z],[.08,H*.23,W+.08],'#3d7288');
      g.part('curtain',[x+.065,y,w.z0+W*.55],[.078,H,W*.20],'#4c8097');
    }
    g.finish();
  }
}

function addRoomFittings(scene,layout,pixelRay){
  const b=scene.bounds,c=scene.camera;
  const onWall=(uv,wall)=>intersect(c,pixelRay(...uv),wall==='left'?0:2,wall==='left'?b.leftX:b.backZ);
  const clock=layout.clock,clockPos=onWall(clock.center,'back'),edge=onWall([clock.center[0]+clock.widthPx/2,clock.center[1]],'back');
  if(clockPos&&edge){
    const [x,y,z]=clockPos,W=clamp(2*Math.abs(edge[0]-x),.22,.9),H=W*.76;
    const g=entityGeometry(scene,'wall-clock','clock','Đồng hồ','Tâm và biên đồng hồ quan sát trên tường sau',{boundary:'back'});
    g.part('clock-case',[x,y,z+.028],[W,H,.05],'#50463b');
    g.part('clock-face',[x,y,z+.056],[W*.90,H*.87,.009],'#283634');
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6;g.part('index',[x+Math.sin(a)*W*.35,y+Math.cos(a)*H*.35,z+.062],[.012,.018,.006],'#ddd9c8');
    }
    g.part('hand',[x,y+H*.10,z+.067],[.009,H*.20,.006],'#dedac5');g.finish();
  }
  for(const fan of layout.fans){
    const wall=fan.wall,center=onWall(fan.center,wall),e=onWall([fan.center[0]+fan.widthPx/2,fan.center[1]],wall);
    if(!center||!e)continue;
    const r=clamp(Math.hypot(...sub(center,e)),.16,.36),left=wall==='left';
    const g=entityGeometry(scene,fan.id,'fan','Quạt tường','Tâm quạt quan sát; giá đỡ và lồng quạt ước lượng',{boundary:wall});
    const pos=(u,v,n)=>add(center,left?[n,v,u]:[u,v,n]);
    const size=(u,v,n)=>left?[n,v,u]:[u,v,n];
    g.part('mount',pos(0,-r*.35,.06),size(r*.40,r*.55,.12),'#667470');
    g.part('fan-body',pos(0,0,.16),size(r*2,r*2,.11),'#818e8c',{shape:'ellipsoid'});
    for(let k=0;k<3;k++){
      const a=k*2*Math.PI/3;
      g.part('blade',pos(r*.44*Math.cos(a),r*.44*Math.sin(a),.226),size(r*.60,r*.53,.021),'#536968',{shape:'ellipsoid'});
    }
    g.part('hub',pos(0,0,.238),size(r*.43,r*.43,.026),'#a1a8a3',{shape:'ellipsoid'});g.finish();
  }
  const tip=intersect(c,pixelRay(...layout.ceilingFan),1,b.ceilY-.32);
  if(tip){
    const [x,y,z]=tip,g=entityGeometry(scene,'ceiling-fan','fan','Quạt trần','Tâm quạt từ ảnh; sải cánh ước lượng',{boundary:'ceiling'});
    g.part('suspension',[x,(b.ceilY+y)/2,z],[.036,b.ceilY-y,.036],'#909c98');
    g.part('motor',[x,y,z],[.24,.105,.24],'#8d9996',{shape:'ellipsoid'});
    for(let j=0;j<3;j++){
      const angle=.36+j*2*Math.PI/3;
      g.part('blade',[x+Math.sin(angle)*.33,y+.016,z+Math.cos(angle)*.33],[.12,.025,.55],'#84877a',{yaw:angle});
    }
    g.finish();
  }
}

function insideOutline(x,y,polygon){
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const [ax,ay]=polygon[i],[bx,by]=polygon[j];
    if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;
  }
  return inside;
}

function observedObject(o,field,config,camera,semantic){
  const b=o.bbox;
  if(!b||b.length!==4||!b.every(Number.isFinite)||b[2]<3||b[3]<3)return null;
  const u=(b[0]+b[2]/2)/config.width,v=(b[1]+b[3]/2)/config.height;
  const aspect=config.width/config.height,axes=cameraAxes(camera);
  const points=[];
  const polygon=o.polygon?.length>=3?o.polygon:null;
  if(field?.depths){
    for(let iy=0;iy<11;iy++)for(let ix=0;ix<13;ix++){
      const px=b[0]+(ix+.5)*b[2]/13,py=b[1]+(iy+.5)*b[3]/11;
      if(polygon&&!insideOutline(px,py,polygon))continue;
      const su=px/config.width,sv=py/config.height;
      if(semantic?.map){
        const label=semantic.labels[semantic.map[clamp(Math.floor(sv*semantic.height),0,semantic.height-1)*semantic.width+
          clamp(Math.floor(su*semantic.width),0,semantic.width-1)]];
        if(label==='person'||o.semanticLabel&&label!==o.semanticLabel)continue;
      }
      const x=clamp(Math.round(su*(field.width-1)),0,field.width-1),y=clamp(Math.round(sv*(field.height-1)),0,field.height-1);
      const d=field.depths[y*field.width+x];
      if(d>.12&&d<40)points.push({px,py,d});
    }
  }
  const depths=points.map(p=>p.d);
  const d=o.surfaceDepth||o.semanticDepth||(depths.length?median(depths):o.depth||-o.z);
  if(!(d>.12&&d<40))return null;
  // A partially occluded table can have its box centre behind someone's back.
  // Back-project a point on the observed surface rather than that empty pixel.
  const cu=points.length?median(points.map(p=>p.px))/config.width:u;
  const cv=points.length?median(points.map(p=>p.py))/config.height:v;
  const ray=unprojectVolumeRay(cu,cv,camera,aspect),position=add(camera.position,scaled(ray,d/dot(ray,axes.forward)));
  const scale=2*d*axes.tan/config.width;
  const sorted=depths.slice().sort((a,b)=>a-b);
  const span=sorted.length?sorted[Math.floor(.85*(sorted.length-1))]-sorted[Math.floor(.15*(sorted.length-1))]:0;
  const observation={bbox:b.slice(),depth:d,depthSource:o.surfaceDepth?'surface-patch':
    o.semanticLabel?'semantic':polygon?'segmentation':'image-region',samples:points.length,
    sourceClass:o.class,semanticLabel:o.semanticLabel};
  return {source:o,id:String(o.id||''),kind:o.class,position,w:b[2]*scale,h:b[3]*scale,span,observation};
}

function nearWallInImage(o,semantic,config){
  if(!semantic?.map)return false;
  const [x,y,w,h]=o.source.bbox;
  let wall=0,total=0;
  for(const [u,v] of [[-.08,.25],[-.08,.75],[1.08,.25],[1.08,.75],[.25,-.1],[.75,-.1],[.25,1.1],[.75,1.1]]){
    const i=Math.floor((x+u*w)/config.width*semantic.width),j=Math.floor((y+v*h)/config.height*semantic.height);
    if(i<0||i>=semantic.width||j<0||j>=semantic.height)continue;
    total++;if(['wall','painting','windowpane'].includes(semantic.labels[semantic.map[j*semantic.width+i]]))wall++;
  }
  return total>=4&&wall>=.63*total;
}

// Occluded tabletops can split into several small instances that the object
// detector misses. Learn the surface colour distribution from table masks in
// this exposure, then accept only coherent, table-height patches in depth.
function additionalTabletops(objects,image,field,semantic,config,camera,floor){
  if(!image?.data||!field?.depths||!semantic?.map)return [];
  const tableNames=new Set(['desk','table','dining table','coffee table']);
  const tables=objects.filter(o=>tableNames.has(o.class)&&o.bbox);
  const w=Math.min(176,image.width),h=Math.max(1,Math.round(w*image.height/image.width));
  const bins=new Uint16Array(w*h),labels=new Array(w*h),seed=new Uint8Array(w*h);
  const foreground=new Uint32Array(512),background=new Uint32Array(512);
  const blocked=new Set(['person','floor','rug','wall','ceiling','cabinet','door','windowpane','chair','sofa','seat','curtain']);
  let count=0;
  for(let i=0;i<bins.length;i++){
    const u=(i%w+.5)/w,v=(Math.floor(i/w)+.5)/h,x=u*config.width,y=v*config.height;
    const k=4*(Math.floor(v*image.height)*image.width+Math.floor(u*image.width));
    const [r,g,b]=[image.data[k],image.data[k+1],image.data[k+2]];
    const bin=(r>>5)*64+(g>>5)*8+(b>>5);
    bins[i]=bin;background[bin]++;
    const label=semantic.labels[semantic.map[Math.floor(v*semantic.height)*semantic.width+Math.floor(u*semantic.width)]];
    labels[i]=label;
    // A mere box includes arms, faces and surrounding background. Only use
    // segmented table pixels for learning a material; never use skin colours
    // from other image regions as priors for furniture.
    if(tableNames.has(label)||!blocked.has(label)&&tables.some(o=>o.polygon?.length>=3&&
      x>=o.bbox[0]&&x<=o.bbox[0]+o.bbox[2]&&y>=o.bbox[1]&&y<=o.bbox[1]+o.bbox[3]&&insideOutline(x,y,o.polygon))){
      seed[i]=1;foreground[bin]++;count++;
    }
  }
  if(count<12)return [];
  const material=new Uint8Array(512);
  for(let i=0;i<512;i++){
    const red=i>>6,green=(i>>3)&7,blue=i&7;
    if(Math.max(red,green,blue)-Math.min(red,green,blue)<1)continue;
    if(foreground[i]>=Math.max(4,.015*count)&&foreground[i]/Math.max(1,background[i])>
      Math.max(.13,1.8*count/bins.length))material[i]=1;
  }
  const occupied=new Uint8Array(w*h),zMap=new Float32Array(w*h),yMap=new Float32Array(w*h);
  const axes=cameraAxes(camera),aspect=config.width/config.height;
  for(let i=0;i<bins.length;i++){
    if(!material[bins[i]]||!seed[i]&&blocked.has(labels[i]))continue;
    const u=(i%w+.5)/w,v=(Math.floor(i/w)+.5)/h;
    const d=field.depths[Math.floor(v*field.height)*field.width+Math.floor(u*field.width)];
    const y=camera.position[1]+d*(axes.forward[1]+axes.up[1]*(1-2*v)*axes.tan/aspect);
    if(!(y>=floor+.28&&y<=floor+1.32))continue;
    occupied[i]=1;zMap[i]=d;yMap[i]=y;
  }
  const candidates=[];
  for(let i=0;i<occupied.length;i++){
    if(!occupied[i])continue;
    const group=[i];occupied[i]=0;
    let left=w,right=0,top=h,bottom=0;
    for(let j=0;j<group.length;j++){
      const k=group[j],x=k%w,y=Math.floor(k/w);
      left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const xx=x+dx,yy=y+dy;
        if(xx<0||xx>=w||yy<0||yy>=h)continue;
        const n=yy*w+xx;
        if(occupied[n]&&Math.abs(zMap[n]-zMap[k])<Math.max(.12,.085*zMap[k])){occupied[n]=0;group.push(n);}
      }
    }
    const width=right-left+1,height=bottom-top+1;
    if(width<7||height<2||width<height*1.6||group.length<Math.max(12,.0011*w*h)||
      group.length/(width*height)<.28)continue;
    const d=median(group.map(k=>zMap[k])),level=median(group.map(k=>yMap[k]));
    if(median(group.map(k=>Math.abs(yMap[k]-level)))>.10)continue;
    const bbox=[left/w*config.width,top/h*config.height,width/w*config.width,height/h*config.height];
    const worldWidth=2*axes.tan*d*width/w;
    if(worldWidth<.31||worldWidth>3.8)continue;
    if(tables.some(o=>{
      const [x,y,bw,bh]=o.bbox;
      const overlap=Math.max(0,Math.min(x+bw,bbox[0]+bbox[2])-Math.max(x,bbox[0]))*
        Math.max(0,Math.min(y+bh,bbox[1]+bbox[3])-Math.max(y,bbox[1]));
      return overlap/(bbox[2]*bbox[3])>.40;
    }))continue;
    candidates.push({id:'table-surface-'+(candidates.length+1),class:'desk',bbox,
      surfaceDepth:d,surfaceHeight:level,coverage:group.length/(width*height),source:'surface-patch'});
  }
  return candidates;
}

function addSceneObjects(scene,objects,field,config,semantic,image){
  const seen=[],desks=[],chairs=[],screens=[];
  const category=v=>['tv','screen','monitor','television'].includes(v)?'monitor':v==='computer'?'laptop':
    ['dining table','desk','table','coffee table'].includes(v)?'desk':v;
  const recovered=additionalTabletops(objects,image,field,semantic,config,scene.camera,scene.bounds.floorY);
  for(const source of [...objects,...recovered]){
    const cls=category(source.class);
    if(['person','floor','wall','ceiling'].includes(cls))continue;
    const o=observedObject(source,field,config,scene.camera,semantic);
    if(!o)continue;
    const duplicate=seen.some(q=>{
      if(q.kind!==cls)return false;
      const [x,y,w,h]=q.source.bbox,[X,Y,W,H]=source.bbox;
      const overlap=Math.max(0,Math.min(x+w,X+W)-Math.max(x,X))*Math.max(0,Math.min(y+h,Y+H)-Math.max(y,Y));
      return overlap/Math.max(1,w*h+W*H-overlap)>.55;
    });
    if(duplicate)continue;
    o.kind=cls;o.id=o.id||'obj-'+(seen.length+1);seen.push(o);
  }
  const b=scene.bounds,pad=(v,min,max)=>clamp(v,min+.10,max-.10);
  for(const o of seen){
    const [xx,,zz]=o.position,x=pad(xx,b.leftX,b.rightX),z=pad(zz,b.backZ,b.frontZ);
    if(o.kind==='desk'){
      const top=clamp(o.source.surfaceHeight??o.position[1],b.floorY+.48,b.floorY+1.05);
      const desk=makeDesk(scene,o.id,x,z,clamp(o.w,.35,3.2),clamp(o.span+.12,.38,1.4),top,
        o.source.source==='surface-patch'?'Mảng mặt phẳng cùng màu với bàn trong ảnh, kiểm tra theo độ sâu; biên bàn ước lượng':
        'Vùng bàn và độ sâu quan sát; chiều dày mặt bàn và chân đỡ ước lượng');
      desk.observation=o.observation;desks.push(desk);
    }else if(o.kind==='monitor'||o.kind==='laptop')screens.push({...o,x,z});
    else if(o.kind==='chair')chairs.push({...o,x,z});
    else{
      const [low,high]=o.kind==='couch'?[.64,1.3]:[.10,2.4],height=clamp(o.h,low,high),width=clamp(o.w,.12,3);
      const panel=['painting','picture','windowpane','window','door','clock','blackboard'].includes(o.kind);
      const depth=panel?.035:clamp(o.span>.08?o.span:width*.45,.08,1.3);
      const g=entityGeometry(scene,o.id,o.kind,o.source.name||o.kind,'Vùng nhận diện và độ sâu; chiều dày ước lượng',
        {observation:o.observation});
      if(o.kind==='couch'||o.kind==='bed'){
        g.part('cushion',[x,b.floorY+height*.28,z],[width,height*.56,depth],'#72868b');
        g.part('back',[x,b.floorY+height*.53,z-depth*.42],[width,height*.94,depth*.16],'#64777c');
      }else{
        const grounded=['cabinet','shelf','bookcase','refrigerator','potted plant'].includes(o.kind);
        const y=grounded?b.floorY+height/2:clamp(o.position[1],b.floorY+height/2,b.ceilY-height/2);
        g.part(panel?'panel':'body',[x,y,z],[width,height,depth],panel?'#8e9b9c':'#89929a');
      }
      g.finish();
    }
  }
  for(const o of screens){
    const width=clamp(o.w,.14,o.kind==='laptop'?.75:1.8);
    const wallMounted=o.kind==='monitor'&&(nearWallInImage(o,semantic,config)||
      ['blackboard','bulletin board'].includes(o.source.semanticLabel));
    if(wallMounted){
      const g=entityGeometry(scene,o.id,'monitor','Màn hình treo','Màn hình liền vùng tường; bề dày và gá treo ước lượng',
        {mount:'wall',observation:o.observation});
      g.part('display',[o.x,o.position[1],o.z],[width,clamp(o.h,.13,1.4),.045],'#28343b');g.finish();continue;
    }
    let desk=desks.filter(d=>Math.abs(o.x-d.center[0])<=d.size[0]/2&&Math.abs(o.z-d.center[2])<=d.size[2]/2)
      .sort((a,d)=>Math.hypot(o.x-a.center[0],o.z-a.center[2])-Math.hypot(o.x-d.center[0],o.z-d.center[2]))[0];
    if(!desk){
      const supportY=clamp(o.position[1]-o.h*.45,b.floorY+.48,b.floorY+1.02);
      const corroborated=chairs.some(c=>Math.hypot(c.x-o.x,c.z-o.z)<.95);
      if(corroborated){
        desk=makeDesk(scene,'support-'+o.id,o.x,o.z,width+.22,.60,supportY,
          'Mặt đỡ ước lượng theo thiết bị và ghế ở gần; chưa thấy riêng mặt bàn');
        desk.inferred=true;desks.push(desk);
      }
    }
    const foot=desk?.topY??clamp(o.position[1]-o.h/2,b.floorY+.12,b.ceilY-.12);
    const g=entityGeometry(scene,o.id,o.kind,o.kind==='laptop'?'Laptop':'Màn hình',
      'Thiết bị định vị theo vùng quan sát và độ sâu; hình dạng mặt khuất ước lượng',
      {deskId:desk?.id,mount:desk?'desk':'unresolved',observation:o.observation});
    const h=clamp(o.h,.11,o.kind==='laptop'?.48:1.20);
    if(o.kind==='laptop'){
      g.part('keyboard-base',[o.x,foot+.013,o.z],[width,.026,width*.61],'#52585d');
      g.part('lid',[o.x,foot+.026+h*.43,o.z-width*.24],[width,h*.86,.018],'#3b444b');
    }else{
      g.part('base',[o.x,foot+.012,o.z],[width*.42,.024,.15],'#3c4248');
      g.part('stand',[o.x,foot+h*.15,o.z],[width*.09,h*.3,.025],'#383e44');
      g.part('case',[o.x,foot+h*.57,o.z],[width,h*.84,.04],'#2a323a');
    }
    g.finish();
  }
  for(const o of chairs){
    const near=scene.entities.filter(e=>['monitor','laptop'].includes(e.class)&&e.mount!=='wall'&&Math.hypot(o.x-e.center[0],o.z-e.center[2])<1.25)
      .sort((a,d)=>Math.hypot(o.x-a.center[0],o.z-a.center[2])-Math.hypot(o.x-d.center[0],o.z-d.center[2]))[0];
    makeChair(scene,o.id,o.x,o.z,clamp(o.w,.34,.48),{monitorId:near?.id,deskId:near?.deskId,seatY:b.floorY+.445,
      facing:near?unit([near.center[0]-o.x,0,near.center[2]-o.z]):[0,0,1],
      observation:o.observation,evidence:'Ghế từ vùng quan sát; chiều cao mặt ngồi và mặt sau ước lượng'});
  }
}

function setImageBounds(entity,camera,w,h){
  let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
  const [x,y,z]=entity.center,[width,height,depth]=entity.size;
  const c=Math.cos(entity.yaw),s=Math.sin(entity.yaw);
  for(const i of [-1,1])for(const j of [-1,1])for(const k of [-1,1]){
    const xyz=[x+(c*width*i+s*depth*k)/2,y+height*j/2,z+(-s*width*i+c*depth*k)/2];
    const [u,v,d]=projectVolumePoint(xyz,camera,w/h);
    if(d<.05)continue;
    l=Math.min(l,u);t=Math.min(t,v);r=Math.max(r,u);b=Math.max(b,v);
  }
  if(r<0||l>1||b<0||t>1)return;
  l=clamp(l,0,1);t=clamp(t,0,1);r=clamp(r,0,1);b=clamp(b,0,1);
  entity.bbox=[l*w,t*h,(r-l)*w,(b-t)*h];
}

export function buildVolumeRoom({field,config={},cloud,manifest,objects=[],semantic,imageData}={}){
  const w=config.width||640,h=config.height||360,layout=manifest?.volumeLayout;
  let camera,bounds,pixelRay;
  if(layout){
    camera=calibratedCamera(layout);
    const [iw,ih]=layout.imageSize;
    pixelRay=(x,y)=>unprojectVolumeRay(x/iw,y/ih,camera,iw/ih);
    const ceilY=layout.priors.ceilingHeight;
    const corner=intersect(camera,pixelRay(...layout.ceilingCornerUV),1,ceilY);
    // The two walls behind the camera lie outside the footage; the margin
    // only closes the model and must not be reported as a surveyed dimension.
    bounds={leftX:corner[0],rightX:1.0,backZ:corner[2],frontZ:1.0,floorY:0,ceilY};
  }else{
    const pitch=cloud?.camPitch||0,eyeY=cloud?.camOriginY??((config.cameraHeight??1.55)-(config.groundOffset||0));
    const position=[0,eyeY,0];
    camera={position,target:[0,eyeY-Math.sin(pitch),-Math.cos(pitch)],up:[0,1,0],horizontalFov:config.fov||62};
    bounds={leftX:-2.4,rightX:2.4,backZ:-4.8,frontZ:.6,floorY:0,ceilY:2.8,...cloud?.roomShell?.bounds};
  }
  bounds.width=bounds.rightX-bounds.leftX;bounds.depth=bounds.frontZ-bounds.backZ;bounds.height=bounds.ceilY-bounds.floorY;
  const scene={parts:[],entities:[],camera,bounds,metric:false,source:layout?'registered-layout':'relative-depth',
    evidence:layout?'Phối cảnh từ đường hội tụ và mép vật thể được đánh dấu trong clip; tỷ lệ theo giả định chiều cao camera, bàn và trần':
      'Mặt phẳng phòng và độ sâu đơn mắt; kích thước và các mặt khuất ước lượng'};
  addShell(scene,layout,pixelRay);
  if(layout){layoutBanks(scene,layout,pixelRay);addRoomFittings(scene,layout,pixelRay);}
  else addSceneObjects(scene,objects,field,{...config,width:w,height:h},semantic,imageData);
  for(const e of scene.entities)setImageBounds(e,camera,w,h);
  return scene;
}
